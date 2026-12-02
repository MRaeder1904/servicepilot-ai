import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, or, sql, SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { AuthUser } from '../auth/auth.types.js';
import { notFound } from '../common/errors.js';
import { Page } from '../common/validation.js';
import { DB, type Database } from '../database/database.module.js';
import { analysisRuns, evalCases, inquiries, users } from '../database/schema.js';
import { DatasetService } from '../evaluation/dataset.service.js';
import { hasUnanalysedFollowUp, loadMailInfo } from '../mail/mail-info.js';
import { AnalysisRunsService } from './analysis-runs.service.js';
import { DraftsService } from './drafts.service.js';
import { CreateInquiryDto, ListInquiriesQuery } from './inquiries.schemas.js';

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
    if (query.status) filters.push(eq(inquiries.status, query.status));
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
          /** A follow-up e-mail arrived after the latest analysis (or none was run yet). */
          newMessage: sql<boolean>`(${inquiries.lastFollowUpAt} is not null and (${latest.createdAt} is null or ${inquiries.lastFollowUpAt} > ${latest.createdAt}))`,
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
    const [row] = await this.db
      .select({ inquiry: inquiries, createdByName: users.displayName })
      .from(inquiries)
      .leftJoin(users, eq(users.id, inquiries.createdBy))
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
      inquiry: { ...row.inquiry, createdByName: row.createdByName },
      /** E-mail conversation (received e-mails and stored reply drafts); null for inquiries entered in the form. */
      email,
      /** A follow-up e-mail arrived after the latest analysis – analyse again to consider it. */
      newMessage,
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
