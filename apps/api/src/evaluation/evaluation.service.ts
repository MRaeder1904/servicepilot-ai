import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { AnalysisEngine } from '../analysis/analysis-engine.service.js';
import { AuditService } from '../audit/audit.service.js';
import { conflict, notFound } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { evalCases, evalResults, evalRuns, users } from '../database/schema.js';
import { DatasetService, EvalSplit } from './dataset.service.js';
import { aggregate, ResultRow, scoreCase } from './metrics.js';

export interface RatingDto {
  correctness: number;
  completeness: number;
  groundedness: number;
  clarity: number;
  comment?: string | null;
}

/**
 * Runs the regular analysis pipeline over evaluation cases and stores per-case results.
 * Runs are labelled with mode, provider, model, prompt version and dataset version, so
 * DEMO (simulated) and REAL (measured model) results are never mixed up.
 */
@Injectable()
export class EvaluationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EvaluationService.name);
  private readonly active = new Map<string, Promise<void>>();

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly engine: AnalysisEngine,
    private readonly dataset: DatasetService,
    private readonly audit: AuditService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.db
      .update(evalRuns)
      .set({ status: 'FAILED', errorMessage: 'Abgebrochen (Neustart der Anwendung).', finishedAt: new Date() })
      .where(eq(evalRuns.status, 'RUNNING'));
  }

  /** Starts a run in the background and returns immediately. */
  async start(split: EvalSplit, actorId: string | null) {
    const [running] = await this.db.select({ id: evalRuns.id }).from(evalRuns).where(eq(evalRuns.status, 'RUNNING'));
    if (running) throw conflict('EVALUATION_RUNNING', 'Es läuft bereits eine Evaluation.');

    const cases = await this.dataset.cases(split);
    if (cases.length === 0) throw conflict('DATASET_EMPTY', 'Keine Evaluationsfälle vorhanden (Seed ausführen).');
    const d = this.engine.describe();
    const env = this.config.env;
    const [run] = await this.db
      .insert(evalRuns)
      .values({
        mode: d.mode,
        provider: d.provider,
        model: d.model,
        embeddingModel: d.mode === 'REAL' ? `${this.config.ai.embeddingModel} (${this.config.ai.embeddingDimensions})` : null,
        retrievalMethod: d.retrievalMethod,
        promptVersion: d.promptVersion,
        datasetVersion: await this.dataset.currentVersion(),
        split,
        totalCases: cases.length,
        startedBy: actorId,
        config: {
          topK: env.RETRIEVAL_TOP_K,
          minSimilarity: d.mode === 'REAL' ? this.config.retrieval.minSimilarity : null,
          minFtsRank: d.mode === 'DEMO' ? env.RETRIEVAL_MIN_FTS_RANK : null,
          chunkSize: env.CHUNK_SIZE,
          chunkOverlap: env.CHUNK_OVERLAP,
          // OpenAI: reasoning effort, Gemini: thinking level (null = model default)
          reasoningEffort: d.mode === 'REAL' ? this.config.ai.reasoningSetting : null,
        },
      })
      .returning();
    await this.audit.record({ actorId, action: 'evaluation.started', entityType: 'evaluation', entityId: run!.id, details: { split, mode: d.mode } });

    const job = this.execute(run!.id, cases).finally(() => this.active.delete(run!.id));
    this.active.set(run!.id, job);
    return run!;
  }

  /** Waits for a background run (used by the CLI and tests). */
  async wait(runId: string): Promise<void> {
    await this.active.get(runId);
  }

  private async execute(runId: string, cases: (typeof evalCases.$inferSelect)[]): Promise<void> {
    try {
      for (const c of cases) {
        // Only the inquiry fields are passed on – never the reference data.
        const outcome = await this.engine.analyze({
          subject: c.subject,
          message: c.message,
          customerName: c.customerName,
          building: c.building,
          unit: c.unit,
        });
        const score = scoreCase(c, outcome);
        const r = outcome.result;
        await this.db.insert(evalResults).values({
          runId,
          caseId: c.id,
          status: outcome.status,
          errorCode: outcome.errorCode,
          errorMessage: outcome.errorMessage,
          predictedCategory: r?.category ?? null,
          predictedAnswerability: r?.answerability ?? null,
          retrievedDocumentKeys: score.retrievedDocumentKeys,
          citedDocumentKeys: score.citedDocumentKeys,
          claimsTotal: score.claimsTotal,
          claimsValid: score.claimsValid,
          categoryCorrect: score.categoryCorrect,
          answerabilityCorrect: score.answerabilityCorrect,
          sourceRecall: score.sourceRecall,
          citedSourceRecall: score.citedSourceRecall,
          pointCoverage: score.pointCoverage,
          output: r
            ? {
                summary: r.summary,
                missingInformation: r.missingInformation,
                draftReply: r.draftReply,
                basisNotice: r.basisNotice,
                claims: r.claims,
                conflicts: r.conflicts,
                warnings: r.warnings,
                sources: outcome.sources.map((s) => ({ documentKey: s.documentKey, documentTitle: s.documentTitle, location: s.location, score: s.score, cited: s.cited })),
              }
            : { sources: outcome.sources.map((s) => ({ documentKey: s.documentKey, score: s.score })) },
          latencyMs: outcome.latencyMs,
          inputTokens: outcome.usage?.inputTokens ?? null,
          outputTokens: outcome.usage?.outputTokens ?? null,
          cachedInputTokens: outcome.usage?.cachedInputTokens ?? null,
          cacheWriteTokens: outcome.usage?.cacheWriteTokens ?? null,
          totalTokens: outcome.usage?.totalTokens ?? null,
        });
        await this.db
          .update(evalRuns)
          .set({ completedCases: sql`${evalRuns.completedCases} + 1` })
          .where(eq(evalRuns.id, runId));
      }
      const metrics = aggregate(await this.resultRows(runId), this.config.pricing);
      await this.db
        .update(evalRuns)
        .set({ status: 'COMPLETED', metrics, finishedAt: new Date() })
        .where(eq(evalRuns.id, runId));
    } catch (err) {
      this.logger.error(err instanceof Error ? err.stack : String(err));
      await this.db
        .update(evalRuns)
        .set({ status: 'FAILED', errorMessage: 'Evaluation wegen eines internen Fehlers abgebrochen.', finishedAt: new Date() })
        .where(eq(evalRuns.id, runId));
    }
  }

  private async resultRows(runId: string): Promise<ResultRow[]> {
    return this.db
      .select({
        status: evalResults.status,
        categoryCorrect: evalResults.categoryCorrect,
        answerabilityCorrect: evalResults.answerabilityCorrect,
        sourceRecall: evalResults.sourceRecall,
        citedSourceRecall: evalResults.citedSourceRecall,
        pointCoverage: evalResults.pointCoverage,
        claimsTotal: evalResults.claimsTotal,
        claimsValid: evalResults.claimsValid,
        latencyMs: evalResults.latencyMs,
        inputTokens: evalResults.inputTokens,
        outputTokens: evalResults.outputTokens,
        cachedInputTokens: evalResults.cachedInputTokens,
        cacheWriteTokens: evalResults.cacheWriteTokens,
        totalTokens: evalResults.totalTokens,
        expectedAnswerability: evalCases.expectedAnswerability,
        predictedAnswerability: evalResults.predictedAnswerability,
        expectedCategory: evalCases.expectedCategory,
        predictedCategory: evalResults.predictedCategory,
      })
      .from(evalResults)
      .innerJoin(evalCases, eq(evalCases.id, evalResults.caseId))
      .where(eq(evalResults.runId, runId));
  }

  async list(mode?: 'DEMO' | 'REAL') {
    return this.db
      .select({
        id: evalRuns.id,
        mode: evalRuns.mode,
        provider: evalRuns.provider,
        model: evalRuns.model,
        embeddingModel: evalRuns.embeddingModel,
        promptVersion: evalRuns.promptVersion,
        datasetVersion: evalRuns.datasetVersion,
        split: evalRuns.split,
        status: evalRuns.status,
        totalCases: evalRuns.totalCases,
        completedCases: evalRuns.completedCases,
        metrics: evalRuns.metrics,
        startedAt: evalRuns.startedAt,
        finishedAt: evalRuns.finishedAt,
        startedByName: users.displayName,
      })
      .from(evalRuns)
      .leftJoin(users, eq(users.id, evalRuns.startedBy))
      .where(mode ? eq(evalRuns.mode, mode) : undefined)
      .orderBy(desc(evalRuns.startedAt))
      .limit(50);
  }

  async get(runId: string) {
    const [run] = await this.db
      .select({ run: evalRuns, startedByName: users.displayName })
      .from(evalRuns)
      .leftJoin(users, eq(users.id, evalRuns.startedBy))
      .where(eq(evalRuns.id, runId));
    if (!run) throw notFound('Evaluationslauf nicht gefunden.');
    const results = await this.db
      .select({
        result: evalResults,
        caseKey: evalCases.caseKey,
        split: evalCases.split,
        subject: evalCases.subject,
        message: evalCases.message,
        expectedCategory: evalCases.expectedCategory,
        expectedAnswerability: evalCases.expectedAnswerability,
        expectedDocumentKeys: evalCases.expectedDocumentKeys,
        expectedPoints: evalCases.expectedPoints,
        tags: evalCases.tags,
      })
      .from(evalResults)
      .innerJoin(evalCases, eq(evalCases.id, evalResults.caseId))
      .where(eq(evalResults.runId, runId))
      .orderBy(asc(evalCases.split), asc(evalCases.caseKey));

    const rated = results.filter((r) => r.result.ratedAt !== null);
    const avg = (key: 'ratingCorrectness' | 'ratingCompleteness' | 'ratingGroundedness' | 'ratingClarity') =>
      rated.length === 0 ? null : rated.reduce((s, r) => s + (r.result[key] ?? 0), 0) / rated.length;
    return {
      ...run.run,
      startedByName: run.startedByName,
      manualRatings: {
        rated: rated.length,
        total: results.length,
        correctness: avg('ratingCorrectness'),
        completeness: avg('ratingCompleteness'),
        groundedness: avg('ratingGroundedness'),
        clarity: avg('ratingClarity'),
      },
      results: results.map(({ result, ...c }) => ({ ...result, case: c })),
    };
  }

  async rate(resultId: string, dto: RatingDto, userId: string) {
    const [updated] = await this.db
      .update(evalResults)
      .set({
        ratingCorrectness: dto.correctness,
        ratingCompleteness: dto.completeness,
        ratingGroundedness: dto.groundedness,
        ratingClarity: dto.clarity,
        ratingComment: dto.comment ?? null,
        ratedBy: userId,
        ratedAt: new Date(),
      })
      .where(and(eq(evalResults.id, resultId), eq(evalResults.status, 'SUCCEEDED')))
      .returning({ id: evalResults.id, runId: evalResults.runId });
    if (!updated) throw notFound('Ergebnis nicht gefunden oder nicht bewertbar.');
    return { id: updated.id };
  }
}
