import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, ne, or, sql, SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service.js';
import { AuthUser } from '../auth/auth.types.js';
import { conflict, notFound } from '../common/errors.js';
import { Page } from '../common/validation.js';
import { DB, type Database } from '../database/database.module.js';
import { analysisRuns, approvals, evalCases, inquiries, replyDrafts, users } from '../database/schema.js';
import { DatasetService } from '../evaluation/dataset.service.js';
import { hasUnanalysedFollowUp, loadMailInfo } from '../mail/mail-info.js';
import { AnalysisRunsService } from './analysis-runs.service.js';
import { DraftsService } from './drafts.service.js';
import { CloseInquiryDto, CreateInquiryDto, ListInquiriesQuery } from './inquiries.schemas.js';
import { lockOpenInquiry, openStatus } from './inquiry-state.js';

@Injectable()
export class InquiriesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly runs: AnalysisRunsService,
    private readonly drafts: DraftsService,
    private readonly dataset: DatasetService,
  ) {}

  async create(dto: CreateInquiryDto, user: AuthUser) {
    const [created] = await this.db
      .insert(inquiries)
      .values({ ...dto, createdBy: user.id })
      .returning();
    await this.audit.record({ actorId: user.id, action: 'inquiry.created', entityType: 'inquiry', entityId: created!.id });
    return created!;
  }

  async list(query: ListInquiriesQuery): Promise<Page<unknown>> {
    const filters: SQL[] = [];
    if (query.status === 'OPEN') filters.push(ne(inquiries.status, 'DONE'));
    else if (query.status) filters.push(eq(inquiries.status, query.status));
    if (query.search) {
      const term = `%${query.search.replace(/[%_\\]/g, '\\$&')}%`;
      filters.push(or(ilike(inquiries.subject, term), ilike(inquiries.message, term))!);
    }
    const where = filters.length ? and(...filters) : undefined;

    const latest = this.db
      .selectDistinctOn([analysisRuns.inquiryId], {
        inquiryId: analysisRuns.inquiryId,
        category: analysisRuns.category,
        answerability: analysisRuns.answerability,
        status: analysisRuns.status,
        mode: analysisRuns.mode,
        createdAt: analysisRuns.createdAt,
      })
      .from(analysisRuns)
      .orderBy(analysisRuns.inquiryId, desc(analysisRuns.createdAt))
      .as('latest');

    const [items, [total]] = await Promise.all([
      this.db
        .select({
          id: inquiries.id,
          referenceNumber: inquiries.referenceNumber,
          subject: inquiries.subject,
          customerName: inquiries.customerName,
          building: inquiries.building,
          unit: inquiries.unit,
          status: inquiries.status,
          source: inquiries.source,
          createdAt: inquiries.createdAt,
          updatedAt: inquiries.updatedAt,
          lastFollowUpAt: inquiries.lastFollowUpAt,
          resolution: inquiries.resolution,
          closedAt: inquiries.closedAt,
          /** A follow-up e-mail arrived after the latest analysis (or none was run yet); not for DONE inquiries. */
          newMessage: sql<boolean>`(${inquiries.status} <> 'DONE' and ${inquiries.lastFollowUpAt} is not null and (${latest.createdAt} is null or ${inquiries.lastFollowUpAt} > ${latest.createdAt}))`,
          createdByName: users.displayName,
          latestCategory: latest.category,
          latestAnswerability: latest.answerability,
          latestAnalysisStatus: latest.status,
          latestAnalysisMode: latest.mode,
        })
        .from(inquiries)
        .leftJoin(users, eq(users.id, inquiries.createdBy))
        .leftJoin(latest, eq(latest.inquiryId, inquiries.id))
        .where(where)
        // Latest activity first: a new e-mail of the customer brings an older inquiry back to the top.
        .orderBy(desc(sql`coalesce(${inquiries.lastFollowUpAt}, ${inquiries.createdAt})`), desc(inquiries.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ value: count() }).from(inquiries).where(where),
    ]);
    return { items, total: total?.value ?? 0, page: query.page, pageSize: query.pageSize };
  }

  /** Everything the three-pane workspace needs in one request. */
  async detail(id: string, user: AuthUser) {
    const closer = alias(users, 'closer');
    const [row] = await this.db
      .select({ inquiry: inquiries, createdByName: users.displayName, closedByName: closer.displayName })
      .from(inquiries)
      .leftJoin(users, eq(users.id, inquiries.createdBy))
      .leftJoin(closer, eq(closer.id, inquiries.closedBy))
      .where(eq(inquiries.id, id));
    if (!row) throw notFound('Anfrage nicht gefunden.');
    const latestId = await this.runs.latestId(id);
    const [draft, analyses, approvalList, latestAnalysis, email, newMessage] = await Promise.all([
      this.drafts.get(id),
      this.runs.listForInquiry(id),
      this.drafts.approvals(id),
      latestId ? this.runs.getView(latestId, user.id) : Promise.resolve(null),
      row.inquiry.source === 'EMAIL' ? loadMailInfo(this.db, id) : Promise.resolve(null),
      hasUnanalysedFollowUp(this.db, id),
    ]);
    return {
      inquiry: { ...row.inquiry, createdByName: row.createdByName, closedByName: row.closedByName },
      /** E-mail conversation (received e-mails and stored reply drafts); null for inquiries entered in the form. */
      email,
      /** A follow-up e-mail arrived after the latest analysis – analyse again to consider it (or close the inquiry). */
      newMessage: row.inquiry.status !== 'DONE' && newMessage,
      /** Closing as ANSWERED needs an approved reply. */
      canCloseAsAnswered: approvalList.length > 0,
      draft,
      latestAnalysis,
      analyses,
      approvals: approvalList,
      /** True if the latest successful analysis is newer than the one the draft is based on. */
      newerAnalysisAvailable:
        !!draft &&
        !!latestAnalysis &&
        latestAnalysis.status === 'SUCCEEDED' &&
        latestAnalysis.id !== draft.originAnalysisRunId,
    };
  }

  /**
   * Closes the inquiry: ANSWERED (a reply was approved – sending happens in the e-mail program) or
   * NO_ANSWER (nothing to answer). Nothing is sent. The inquiry becomes read-only until reopened.
   */
  async close(id: string, dto: CloseInquiryDto, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const inquiry = await lockOpenInquiry(tx, id);
      if (dto.resolution === 'ANSWERED') {
        const [approval] = await tx.select({ id: approvals.id }).from(approvals).where(eq(approvals.inquiryId, id)).limit(1);
        if (!approval) {
          throw conflict(
            'NOT_ANSWERED',
            'Als beantwortet lässt sich eine Anfrage erst nach einer Freigabe markieren. Ist keine Antwort nötig, wählen Sie „Ohne Antwort erledigt“.',
          );
        }
      }
      const now = new Date();
      await tx
        .update(inquiries)
        .set({ status: 'DONE', closedAt: now, closedBy: user.id, resolution: dto.resolution, closeNote: dto.note, updatedAt: now })
        .where(eq(inquiries.id, id));
      await this.audit.record(
        {
          actorId: user.id,
          action: 'inquiry.closed',
          entityType: 'inquiry',
          entityId: id,
          details: { resolution: dto.resolution, previousStatus: inquiry.status, note: dto.note },
        },
        tx,
      );
    });
    return this.detail(id, user);
  }

  /** Reopens a DONE inquiry; its status follows the reply draft again (none: NEW). */
  async reopen(id: string, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      const [inquiry] = await tx.select({ status: inquiries.status }).from(inquiries).where(eq(inquiries.id, id)).for('update');
      if (!inquiry) throw notFound('Anfrage nicht gefunden.');
      if (inquiry.status !== 'DONE') throw conflict('INQUIRY_NOT_DONE', 'Die Anfrage ist nicht erledigt.');
      const [draft] = await tx.select({ status: replyDrafts.status }).from(replyDrafts).where(eq(replyDrafts.inquiryId, id));
      const status = openStatus(draft?.status);
      await tx
        .update(inquiries)
        .set({ status, closedAt: null, closedBy: null, resolution: null, closeNote: null, updatedAt: new Date() })
        .where(eq(inquiries.id, id));
      await this.audit.record({ actorId: user.id, action: 'inquiry.reopened', entityType: 'inquiry', entityId: id, details: { status } }, tx);
    });
    return this.detail(id, user);
  }

  async exists(id: string): Promise<void> {
    const [row] = await this.db.select({ id: inquiries.id }).from(inquiries).where(eq(inquiries.id, id));
    if (!row) throw notFound('Anfrage nicht gefunden.');
  }

  /** Prepared example inquiries (inputs only – reference answers are never exposed here). */
  async samples() {
    const version = await this.dataset.currentVersion();
    return this.db
      .select({
        key: evalCases.caseKey,
        subject: evalCases.subject,
        message: evalCases.message,
        customerName: evalCases.customerName,
        building: evalCases.building,
        unit: evalCases.unit,
      })
      .from(evalCases)
      .where(eq(evalCases.datasetVersion, version))
      .orderBy(asc(evalCases.caseKey));
  }
}
