import { AnalysisOutcome } from '../analysis/analysis-engine.service.js';

export interface CaseReference {
  expectedCategory: string;
  expectedDocumentKeys: string[];
  expectedAnswerability: string;
  expectedPoints: string[];
}

export interface CaseScore {
  categoryCorrect: boolean | null;
  answerabilityCorrect: boolean | null;
  retrievedDocumentKeys: string[];
  citedDocumentKeys: string[];
  /** Share of expected documents among retrieved sources (null if no documents are expected). */
  sourceRecall: number | null;
  /** Share of expected documents among formally valid citations. */
  citedSourceRecall: number | null;
  claimsTotal: number;
  claimsValid: number;
  /** Lexical heuristic: share of expected key terms found in the draft. NOT a correctness measure. */
  pointCoverage: number | null;
}

const recall = (expected: string[], found: string[]): number | null =>
  expected.length === 0 ? null : expected.filter((e) => found.includes(e)).length / expected.length;

export function scoreCase(ref: CaseReference, outcome: AnalysisOutcome): CaseScore {
  const retrieved = [...new Set(outcome.sources.map((s) => s.documentKey))];
  const cited = [...new Set(outcome.sources.filter((s) => s.cited).map((s) => s.documentKey))];
  const r = outcome.result;
  const draft = (r?.draftReply ?? '').toLowerCase();
  return {
    categoryCorrect: r ? r.category === ref.expectedCategory : null,
    answerabilityCorrect: r ? r.answerability === ref.expectedAnswerability : null,
    retrievedDocumentKeys: retrieved,
    citedDocumentKeys: cited,
    sourceRecall: recall(ref.expectedDocumentKeys, retrieved),
    citedSourceRecall: r ? recall(ref.expectedDocumentKeys, cited) : null,
    claimsTotal: r?.claims.length ?? 0,
    claimsValid: r?.claims.filter((c) => c.status === 'FORMALLY_VALID').length ?? 0,
    pointCoverage:
      r && ref.expectedPoints.length > 0
        ? ref.expectedPoints.filter((p) => draft.includes(p.toLowerCase())).length / ref.expectedPoints.length
        : null,
  };
}

export interface ResultRow {
  status: 'SUCCEEDED' | 'FAILED' | 'RUNNING';
  categoryCorrect: boolean | null;
  answerabilityCorrect: boolean | null;
  sourceRecall: number | null;
  citedSourceRecall: number | null;
  pointCoverage: number | null;
  claimsTotal: number | null;
  claimsValid: number | null;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  totalTokens: number | null;
  expectedAnswerability: string;
  predictedAnswerability: string | null;
  expectedCategory: string;
  predictedCategory: string | null;
}

/** USD per 1M tokens, as configured (null = not configured). */
export interface Pricing {
  inputPerMTok: number | null;
  /** Input tokens read from the prompt cache. */
  cachedInputPerMTok: number | null;
  /** Input tokens written to the prompt cache. */
  cacheWritePerMTok: number | null;
  outputPerMTok: number | null;
  source: string | null;
}

const mean = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)]!;
}

const rate = (rows: ResultRow[], key: 'categoryCorrect' | 'answerabilityCorrect') => {
  const judged = rows.filter((r) => r[key] !== null);
  return judged.length === 0 ? null : judged.filter((r) => r[key]).length / judged.length;
};

/** Aggregates only what was actually measured. Missing data stays null ("nicht verfügbar"). */
export function aggregate(rows: ResultRow[], pricing: Pricing) {
  const ok = rows.filter((r) => r.status === 'SUCCEEDED');
  const latencies = ok.map((r) => r.latencyMs).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const claimsTotal = ok.reduce((s, r) => s + (r.claimsTotal ?? 0), 0);
  const claimsValid = ok.reduce((s, r) => s + (r.claimsValid ?? 0), 0);

  const withUsage = ok.filter((r) => r.inputTokens !== null && r.outputTokens !== null);
  const tokens =
    withUsage.length === 0
      ? null
      : {
          casesWithUsage: withUsage.length,
          input: withUsage.reduce((s, r) => s + r.inputTokens!, 0),
          cachedInput: withUsage.reduce((s, r) => s + (r.cachedInputTokens ?? 0), 0),
          cacheWrite: withUsage.reduce((s, r) => s + (r.cacheWriteTokens ?? 0), 0),
          output: withUsage.reduce((s, r) => s + r.outputTokens!, 0),
          total: withUsage.reduce((s, r) => s + (r.totalTokens ?? r.inputTokens! + r.outputTokens!), 0),
        };

  let estimatedCostUsd: number | null = null;
  let costNote = 'nicht verfügbar';
  if (!tokens) costNote = 'nicht verfügbar (keine Tokenangaben des Anbieters)';
  else if (pricing.inputPerMTok === null || pricing.outputPerMTok === null) costNote = 'nicht verfügbar (keine Preise konfiguriert)';
  else if (tokens.casesWithUsage < ok.length) costNote = 'nicht verfügbar (Tokenangaben unvollständig)';
  else if (tokens.cachedInput > 0 && pricing.cachedInputPerMTok === null)
    costNote = 'nicht verfügbar (Preis für gecachte Input-Token nicht konfiguriert)';
  else if (tokens.cacheWrite > 0 && pricing.cacheWritePerMTok === null)
    costNote = 'nicht verfügbar (Preis für Cache-Schreibvorgänge nicht konfiguriert)';
  else {
    // Input tokens are billed at exactly one of three rates: uncached, cached read, cache write.
    const uncachedInput = tokens.input - tokens.cachedInput - tokens.cacheWrite;
    // Billed output = total - input, so reasoning tokens are included in any case
    // (OpenAI bills reasoning tokens as output tokens).
    const billedOutput = tokens.total - tokens.input;
    estimatedCostUsd =
      (uncachedInput * pricing.inputPerMTok +
        tokens.cachedInput * (pricing.cachedInputPerMTok ?? 0) +
        tokens.cacheWrite * (pricing.cacheWritePerMTok ?? 0) +
        billedOutput * pricing.outputPerMTok) /
      1_000_000;
    costNote = `Schätzung nur für Generierung (Embedding-Kosten nicht enthalten). Preisquelle: ${pricing.source ?? 'konfiguriert'}`;
  }

  const noBasis = ok.filter((r) => r.expectedAnswerability === 'INSUFFICIENT');
  const perCategory: Record<string, { total: number; correct: number }> = {};
  for (const r of ok) {
    const entry = (perCategory[r.expectedCategory] ??= { total: 0, correct: 0 });
    entry.total++;
    if (r.categoryCorrect) entry.correct++;
  }

  return {
    cases: rows.length,
    succeeded: ok.length,
    failed: rows.filter((r) => r.status === 'FAILED').length,
    categoryAccuracy: rate(ok, 'categoryCorrect'),
    answerabilityAgreement: rate(ok, 'answerabilityCorrect'),
    sourceRecall: mean(ok.map((r) => r.sourceRecall).filter((v): v is number => v !== null)),
    citedSourceRecall: mean(ok.map((r) => r.citedSourceRecall).filter((v): v is number => v !== null)),
    citationValidity: claimsTotal === 0 ? null : claimsValid / claimsTotal,
    claimsTotal,
    claimsValid,
    pointCoverage: mean(ok.map((r) => r.pointCoverage).filter((v): v is number => v !== null)),
    noBasisCases: noBasis.length,
    noBasisDetected: noBasis.filter((r) => r.predictedAnswerability === 'INSUFFICIENT').length,
    latency: {
      avgMs: latencies.length ? Math.round(mean(latencies)!) : null,
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      maxMs: latencies.length ? latencies[latencies.length - 1]! : null,
    },
    tokens,
    estimatedCostUsd,
    costNote,
    perCategory,
  };
}
