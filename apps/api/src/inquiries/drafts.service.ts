import { Inject, Injectable } from '@nestjs/common';
import { alias } from 'drizzle-orm/pg-core';
import { and, desc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { AuthUser } from '../auth/auth.types.js';
import { badRequest, conflict, notFound } from '../common/errors.js';
import { DB, type Database, type DbOrTx } from '../database/database.module.js';
import { analysisRuns, approvals, draftRevisions, inquiries, replyDrafts, users } from '../database/schema.js';
import { AdoptAnalysisDto, RevisionActionDto, SaveDraftDto } from './inquiries.schemas.js';
import { lockOpenInquiry } from './inquiry-state.js';

/**
 * Reply drafts with optimistic locking. `revision` counts content versions; every write
 * states the revision it is based on (`expectedRevision`). A mismatch means someone else
 * changed the draft in the meantime -> 409 REVISION_CONFLICT, nothing is overwritten.
 */
@Injectable()
export class DraftsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async get(inquiryId: string) {
    const updater = alias(users, 'updater');
    const approver = alias(users, 'approver');
    const [row] = await this.db
      .select({
        draft: replyDrafts,
        updatedByName: updater.displayName,
        approvedByName: approver.displayName,
      })
      .from(replyDrafts)
      .leftJoin(updater, eq(updater.id, replyDrafts.updatedBy))
      .leftJoin(approver, eq(approver.id, replyDrafts.approvedBy))
      .where(eq(replyDrafts.inquiryId, inquiryId));
    if (!row) return null;
    return { ...row.draft, updatedByName: row.updatedByName, approvedByName: row.approvedByName };
  }

  private async requireDraft(inquiryId: string, tx: DbOrTx = this.db) {
    const [draft] = await tx.select().from(replyDrafts).where(eq(replyDrafts.inquiryId, inquiryId));
    if (!draft) throw notFound('Für diese Anfrage gibt es noch keinen Antwortentwurf.');
    return draft;
  }

  private async revisionConflict(inquiryId: string, expected: number) {
    const draft = await this.get(inquiryId);
    if (!draft) throw notFound('Für diese Anfrage gibt es noch keinen Antwortentwurf.');
    if (draft.revision !== expected) {
      return conflict(
        'REVISION_CONFLICT',
        'Der Entwurf wurde zwischenzeitlich geändert. Bitte laden Sie den aktuellen Stand, bevor Sie fortfahren.',
        { currentRevision: draft.revision, updatedBy: draft.updatedByName, updatedAt: draft.updatedAt },
      );
    }
    return conflict('DRAFT_APPROVED', 'Der Entwurf ist bereits freigegeben. Bearbeiten Sie ihn erst nach erneutem Öffnen.', {
      currentRevision: draft.revision,
    });
  }

  async save(inquiryId: string, dto: SaveDraftDto, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      // A DONE inquiry is read-only until it is reopened (also fixes the lock order: inquiry, then draft).
      await lockOpenInquiry(tx, inquiryId);
      const [updated] = await tx
        .update(replyDrafts)
        .set({ currentText: dto.text, revision: dto.expectedRevision + 1, updatedBy: user.id, updatedAt: new Date() })
        .where(
          and(
            eq(replyDrafts.inquiryId, inquiryId),
            eq(replyDrafts.revision, dto.expectedRevision),
            eq(replyDrafts.status, 'DRAFT'),
          ),
        )
        .returning({ id: replyDrafts.id, revision: replyDrafts.revision });
      if (!updated) throw await this.revisionConflict(inquiryId, dto.expectedRevision);
      await tx.insert(draftRevisions).values({
        draftId: updated.id,
        revision: updated.revision,
        text: dto.text,
        changeType: 'EDITED',
        createdBy: user.id,
      });
      await this.audit.record(
        { actorId: user.id, action: 'draft.saved', entityType: 'inquiry', entityId: inquiryId, details: { revision: updated.revision } },
        tx,
      );
    });
    return this.get(inquiryId);
  }

  /** Approves exactly the given revision and stores an immutable copy of its text. */
  async approve(inquiryId: string, dto: RevisionActionDto, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      // A DONE inquiry is read-only until it is reopened (also fixes the lock order: inquiry, then draft).
      await lockOpenInquiry(tx, inquiryId);
      const now = new Date();
      const [approved] = await tx
        .update(replyDrafts)
        .set({ status: 'APPROVED', approvedRevision: dto.expectedRevision, approvedAt: now, approvedBy: user.id })
        .where(
          and(
            eq(replyDrafts.inquiryId, inquiryId),
            eq(replyDrafts.revision, dto.expectedRevision),
            eq(replyDrafts.status, 'DRAFT'),
          ),
        )
        .returning();
      if (!approved) throw await this.revisionConflict(inquiryId, dto.expectedRevision);
      if (approved.currentText.trim().length === 0) {
        throw badRequest('DRAFT_EMPTY', 'Ein leerer Entwurf kann nicht freigegeben werden.');
      }
      await tx.insert(approvals).values({
        draftId: approved.id,
        inquiryId,
        revision: approved.revision,
        text: approved.currentText,
        analysisRunId: approved.originAnalysisRunId,
        approvedBy: user.id,
        approvedAt: now,
      });
      await tx.update(inquiries).set({ status: 'APPROVED', updatedAt: now }).where(eq(inquiries.id, inquiryId));
      await this.audit.record(
        { actorId: user.id, action: 'draft.approved', entityType: 'inquiry', entityId: inquiryId, details: { revision: approved.revision } },
        tx,
      );
    });
    return this.get(inquiryId);
  }

  /** Re-opens an approved draft for editing. The approval record itself stays unchanged. */
  async reopen(inquiryId: string, dto: RevisionActionDto, user: AuthUser) {
    await this.db.transaction(async (tx) => {
      // A DONE inquiry is read-only until it is reopened (also fixes the lock order: inquiry, then draft).
      await lockOpenInquiry(tx, inquiryId);
      const [reopened] = await tx
        .update(replyDrafts)
        .set({ status: 'DRAFT', updatedBy: user.id, updatedAt: new Date() })
        .where(
          and(
            eq(replyDrafts.inquiryId, inquiryId),
            eq(replyDrafts.revision, dto.expectedRevision),
            eq(replyDrafts.status, 'APPROVED'),
          ),
        )
        .returning({ id: replyDrafts.id });
      if (!reopened) {
        const draft = await this.requireDraft(inquiryId, tx);
        throw draft.revision !== dto.expectedRevision
          ? await this.revisionConflict(inquiryId, dto.expectedRevision)
          : conflict('DRAFT_NOT_APPROVED', 'Der Entwurf ist nicht freigegeben.');
      }
      await tx.update(inquiries).set({ status: 'IN_REVIEW', updatedAt: new Date() }).where(eq(inquiries.id, inquiryId));
      await this.audit.record({ actorId: user.id, action: 'draft.reopened', entityType: 'inquiry', entityId: inquiryId }, tx);
    });
    return this.get(inquiryId);
  }

  /**
   * Explicitly replaces the draft with the result of a (newer) analysis. An approved draft
   * is only replaced with `reopenApproved: true`, so approvals are never overwritten silently.
   */
  async adopt(inquiryId: string, dto: AdoptAnalysisDto, user: AuthUser) {
    const [run] = await this.db
      .select()
      .from(analysisRuns)
      .where(and(eq(analysisRuns.id, dto.analysisId), eq(analysisRuns.inquiryId, inquiryId)));
    if (!run) throw notFound('Analyse nicht gefunden.');
    if (run.status !== 'SUCCEEDED' || run.draftReply === null) {
      throw conflict('ANALYSIS_NOT_USABLE', 'Diese Analyse enthält keinen verwendbaren Entwurf.');
    }

    await this.db.transaction(async (tx) => {
      // A DONE inquiry is read-only until it is reopened (also fixes the lock order: inquiry, then draft).
      await lockOpenInquiry(tx, inquiryId);
      const [existing] = await tx.select().from(replyDrafts).where(eq(replyDrafts.inquiryId, inquiryId)).for('update');
      if (!existing) {
        const [created] = await tx
          .insert(replyDrafts)
          .values({ inquiryId, originAnalysisRunId: run.id, originalText: run.draftReply!, currentText: run.draftReply!, updatedBy: user.id })
          .returning({ id: replyDrafts.id });
        await tx.insert(draftRevisions).values({ draftId: created!.id, revision: 1, text: run.draftReply!, changeType: 'ADOPTED_FROM_ANALYSIS', analysisRunId: run.id, createdBy: user.id });
      } else {
        if (dto.expectedRevision !== undefined && existing.revision !== dto.expectedRevision) {
          throw await this.revisionConflict(inquiryId, dto.expectedRevision);
        }
        if (existing.status === 'APPROVED' && !dto.reopenApproved) {
          throw conflict(
            'DRAFT_APPROVED',
            'Die Antwort ist bereits freigegeben. Bestätigen Sie ausdrücklich, dass ein neuer Entwurf begonnen werden soll.',
            { currentRevision: existing.revision },
          );
        }
        const revision = existing.revision + 1;
        await tx
          .update(replyDrafts)
          .set({
            originAnalysisRunId: run.id,
            originalText: run.draftReply!,
            currentText: run.draftReply!,
            revision,
            status: 'DRAFT',
            updatedBy: user.id,
            updatedAt: new Date(),
          })
          .where(eq(replyDrafts.id, existing.id));
        await tx.insert(draftRevisions).values({ draftId: existing.id, revision, text: run.draftReply!, changeType: 'ADOPTED_FROM_ANALYSIS', analysisRunId: run.id, createdBy: user.id });
      }
      await tx.update(inquiries).set({ status: 'IN_REVIEW', updatedAt: new Date() }).where(eq(inquiries.id, inquiryId));
      await this.audit.record(
        { actorId: user.id, action: 'draft.adopted', entityType: 'inquiry', entityId: inquiryId, details: { analysisId: run.id } },
        tx,
      );
    });
    return this.get(inquiryId);
  }

  async revisions(inquiryId: string) {
    const draft = await this.requireDraft(inquiryId);
    return this.db
      .select({
        revision: draftRevisions.revision,
        text: draftRevisions.text,
        changeType: draftRevisions.changeType,
        analysisRunId: draftRevisions.analysisRunId,
        createdAt: draftRevisions.createdAt,
        createdByName: users.displayName,
      })
      .from(draftRevisions)
      .innerJoin(users, eq(users.id, draftRevisions.createdBy))
      .where(eq(draftRevisions.draftId, draft.id))
      .orderBy(desc(draftRevisions.revision));
  }

  async approvals(inquiryId: string) {
    return this.db
      .select({
        id: approvals.id,
        revision: approvals.revision,
        text: approvals.text,
        approvedAt: approvals.approvedAt,
        approvedByName: users.displayName,
        analysisRunId: approvals.analysisRunId,
      })
      .from(approvals)
      .innerJoin(users, eq(users.id, approvals.approvedBy))
      .where(eq(approvals.inquiryId, inquiryId))
      .orderBy(desc(approvals.approvedAt));
  }
}
