import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { AnalysisEngine, AnalysisOutcome } from '../analysis/analysis-engine.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthUser } from '../auth/auth.types.js';
import { conflict, notFound } from '../common/errors.js';
import { DB, type Database } from '../database/database.module.js';
import {
  analysisRuns,
  analysisSources,
  chunks,
  documents,
  documentVersions,
  draftRevisions,
  feedback,
  inquiries,
  mailMessages,
  replyDrafts,
} from '../database/schema.js';
import { fileDownloadPath, formatLocation } from '../documents/documents.service.js';
import { conversationText } from '../mail/mail-message.js';
import { FeedbackDto } from './inquiries.schemas.js';
import { INQUIRY_DONE_MESSAGE } from './inquiry-state.js';

@Injectable()
export class AnalysisRunsService {
  private readonly logger = new Logger(AnalysisRunsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly engine: AnalysisEngine,
    private readonly audit: AuditService,
  ) {}

  /**
   * Runs an analysis for an inquiry and persists run + sources. The first successful run
   * creates the reply draft. Later runs never overwrite an existing draft – they can only be
   * adopted explicitly (see DraftsService.adopt), which protects edited and approved replies.
   */
  /**
   * Text of the inquiry for the analysis. For e-mail conversations with follow-ups: all e-mails of
   * the customer (oldest first, each follow-up dated); own replies are not part of it.
   */
  private async analysisText(inquiry: typeof inquiries.$inferSelect): Promise<string> {
    if (inquiry.source !== 'EMAIL' || !inquiry.lastFollowUpAt) return inquiry.message;
    const incoming = await this.db
      .select({ body: mailMessages.body, receivedAt: mailMessages.receivedAt, createdAt: mailMessages.createdAt })
      .from(mailMessages)
      .where(and(eq(mailMessages.inquiryId, inquiry.id), eq(mailMessages.direction, 'IN')))
      .orderBy(asc(mailMessages.createdAt), asc(mailMessages.id));
    if (incoming.length < 2) return inquiry.message;
    return conversationText(incoming.map((m) => ({ body: m.body, at: m.receivedAt ?? m.createdAt })));
  }

  async run(inquiryId: string, user: AuthUser) {
    const [inquiry] = await this.db.select().from(inquiries).where(eq(inquiries.id, inquiryId));
    if (!inquiry) throw notFound('Anfrage nicht gefunden.');
    if (inquiry.status === 'DONE') throw conflict('INQUIRY_DONE', INQUIRY_DONE_MESSAGE);

    const [running] = await this.db
      .select({ id: analysisRuns.id })
      .from(analysisRuns)
      .where(
        and(
          eq(analysisRuns.inquiryId, inquiryId),
          eq(analysisRuns.status, 'RUNNING'),
          gt(analysisRuns.createdAt, sql`now() - interval '3 minutes'`),
        ),
      );
    if (running) throw conflict('ANALYSIS_IN_PROGRESS', 'Für diese Anfrage läuft bereits eine Analyse.');

    const descriptor = this.engine.describe();
    const [run] = await this.db
      .insert(analysisRuns)
      .values({
        inquiryId,
        mode: descriptor.mode,
        provider: descriptor.provider,
        model: descriptor.model,
        promptVersion: descriptor.promptVersion,
        retrievalMethod: descriptor.retrievalMethod,
        createdBy: user.id,
      })
      .returning({ id: analysisRuns.id });
    const runId = run!.id;

    let outcome: AnalysisOutcome;
    try {
      outcome = await this.engine.analyze({ ...inquiry, message: await this.analysisText(inquiry) });
    } catch (err) {
      this.logger.error(err instanceof Error ? err.stack : String(err));
      await this.db
        .update(analysisRuns)
        .set({ status: 'FAILED', errorCode: 'INTERNAL_ERROR', errorMessage: 'Interner Fehler bei der Analyse.', completedAt: new Date() })
        .where(eq(analysisRuns.id, runId));
      throw err;
    }

    let draftCreated = false;
    await this.db.transaction(async (tx) => {
      const r = outcome.result;
      await tx
        .update(analysisRuns)
        .set({
          status: outcome.status,
          errorCode: outcome.errorCode,
          errorMessage: outcome.errorMessage,
          embeddingSpaceId: outcome.retrieval?.embeddingSpaceId ?? null,
          category: r?.category ?? null,
          summary: r?.summary ?? null,
          missingInformation: r?.missingInformation ?? null,
          answerability: r?.answerability ?? null,
          answerabilityReason: r?.answerabilityReason ?? null,
          draftReply: r?.draftReply ?? null,
          basisNotice: r?.basisNotice ?? null,
          claims: r?.claims ?? null,
          conflicts: r?.conflicts ?? null,
          warnings: r?.warnings ?? null,
          suspiciousInstructions: r?.suspiciousInstructions ?? null,
          retrievalInfo: outcome.retrieval as Record<string, unknown> | null,
          rawOutput: outcome.rawOutput as object,
          inputTokens: outcome.usage?.inputTokens ?? null,
          outputTokens: outcome.usage?.outputTokens ?? null,
          thinkingTokens: outcome.usage?.thinkingTokens ?? null,
          cachedInputTokens: outcome.usage?.cachedInputTokens ?? null,
          cacheWriteTokens: outcome.usage?.cacheWriteTokens ?? null,
          totalTokens: outcome.usage?.totalTokens ?? null,
          latencyMs: outcome.latencyMs,
          completedAt: new Date(),
        })
        .where(eq(analysisRuns.id, runId));

      if (outcome.sources.length > 0) {
        await tx.insert(analysisSources).values(
          outcome.sources.map((s) => ({
            analysisRunId: runId,
            chunkId: s.chunkId,
            documentId: s.documentId,
            documentVersionId: s.versionId,
            rank: s.rank,
            score: s.score,
            cited: s.cited,
          })),
        );
      }

      if (outcome.status === 'SUCCEEDED' && r) {
        const inserted = await tx
          .insert(replyDrafts)
          .values({
            inquiryId,
            originAnalysisRunId: runId,
            originalText: r.draftReply,
            currentText: r.draftReply,
            updatedBy: user.id,
          })
          .onConflictDoNothing({ target: replyDrafts.inquiryId })
          .returning({ id: replyDrafts.id });
        if (inserted[0]) {
          draftCreated = true;
          await tx.insert(draftRevisions).values({
            draftId: inserted[0].id,
            revision: 1,
            text: r.draftReply,
            changeType: 'AI_GENERATED',
            analysisRunId: runId,
            createdBy: user.id,
          });
          await tx
            .update(inquiries)
            .set({ status: 'IN_REVIEW', updatedAt: new Date() })
            .where(and(eq(inquiries.id, inquiryId), eq(inquiries.status, 'NEW')));
        }
      }

      await this.audit.record(
        {
          actorId: user.id,
          action: outcome.status === 'SUCCEEDED' ? 'analysis.completed' : 'analysis.failed',
          entityType: 'inquiry',
          entityId: inquiryId,
          details: { analysisId: runId, mode: outcome.mode, model: outcome.model, errorCode: outcome.errorCode, draftCreated },
        },
        tx,
      );
    });

    return { analysis: await this.getView(runId, user.id), draftCreated };
  }

  async listForInquiry(inquiryId: string) {
    return this.db
      .select({
        id: analysisRuns.id,
        status: analysisRuns.status,
        mode: analysisRuns.mode,
        model: analysisRuns.model,
        category: analysisRuns.category,
        answerability: analysisRuns.answerability,
        errorCode: analysisRuns.errorCode,
        createdAt: analysisRuns.createdAt,
      })
      .from(analysisRuns)
      .where(eq(analysisRuns.inquiryId, inquiryId))
      .orderBy(desc(analysisRuns.createdAt));
  }

  async latestId(inquiryId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: analysisRuns.id })
      .from(analysisRuns)
      .where(eq(analysisRuns.inquiryId, inquiryId))
      .orderBy(desc(analysisRuns.createdAt))
      .limit(1);
    return row?.id ?? null;
  }

  /** Full analysis incl. sources with their excerpts and the current user's feedback. */
  async getView(runId: string, userId: string) {
    const [run] = await this.db.select().from(analysisRuns).where(eq(analysisRuns.id, runId));
    if (!run) throw notFound('Analyse nicht gefunden.');
    const sources = await this.db
      .select({
        chunkId: analysisSources.chunkId,
        rank: analysisSources.rank,
        score: analysisSources.score,
        cited: analysisSources.cited,
        content: chunks.content,
        heading: chunks.heading,
        pageStart: chunks.pageStart,
        pageEnd: chunks.pageEnd,
        lineStart: chunks.lineStart,
        lineEnd: chunks.lineEnd,
        documentId: documents.id,
        documentTitle: documents.title,
        activeVersionId: documents.activeVersionId,
        versionId: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
      })
      .from(analysisSources)
      .innerJoin(chunks, eq(chunks.id, analysisSources.chunkId))
      .innerJoin(documentVersions, eq(documentVersions.id, analysisSources.documentVersionId))
      .innerJoin(documents, eq(documents.id, analysisSources.documentId))
      .where(eq(analysisSources.analysisRunId, runId))
      .orderBy(asc(analysisSources.rank));
    const [fb] = await this.db
      .select({ rating: feedback.rating, comment: feedback.comment, updatedAt: feedback.updatedAt })
      .from(feedback)
      .where(and(eq(feedback.analysisRunId, runId), eq(feedback.userId, userId)));

    const { rawOutput: _raw, ...rest } = run;
    return {
      ...rest,
      sources: sources.map(({ activeVersionId, ...s }) => ({
        ...s,
        location: formatLocation(s),
        isCurrentVersion: activeVersionId === s.versionId,
        downloadUrl: fileDownloadPath(s.documentId, s.versionId),
      })),
      feedback: fb ?? null,
    };
  }

  async getRaw(runId: string) {
    const [run] = await this.db
      .select({ id: analysisRuns.id, rawOutput: analysisRuns.rawOutput, retrievalInfo: analysisRuns.retrievalInfo })
      .from(analysisRuns)
      .where(eq(analysisRuns.id, runId));
    if (!run) throw notFound('Analyse nicht gefunden.');
    return run;
  }

  async saveFeedback(runId: string, dto: FeedbackDto, user: AuthUser) {
    const [run] = await this.db.select({ id: analysisRuns.id, inquiryId: analysisRuns.inquiryId }).from(analysisRuns).where(eq(analysisRuns.id, runId));
    if (!run) throw notFound('Analyse nicht gefunden.');
    await this.db
      .insert(feedback)
      .values({ analysisRunId: runId, userId: user.id, rating: dto.rating, comment: dto.comment ?? null })
      .onConflictDoUpdate({
        target: [feedback.analysisRunId, feedback.userId],
        set: { rating: dto.rating, comment: dto.comment ?? null, updatedAt: new Date() },
      });
    await this.audit.record({
      actorId: user.id,
      action: 'analysis.feedback',
      entityType: 'inquiry',
      entityId: run.inquiryId,
      details: { analysisId: runId, rating: dto.rating },
    });
    return { rating: dto.rating, comment: dto.comment ?? null };
  }
}
