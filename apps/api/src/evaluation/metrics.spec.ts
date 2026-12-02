import { aggregate, ResultRow } from './metrics.js';

const row = (over: Partial<ResultRow>): ResultRow => ({
  status: 'SUCCEEDED',
  categoryCorrect: true,
  answerabilityCorrect: true,
  sourceRecall: 1,
  citedSourceRecall: 1,
  pointCoverage: 1,
  claimsTotal: 2,
  claimsValid: 2,
  latencyMs: 100,
  inputTokens: null,
  outputTokens: null,
  cachedInputTokens: null,
  cacheWriteTokens: null,
  totalTokens: null,
  expectedAnswerability: 'SUFFICIENT',
  predictedAnswerability: 'SUFFICIENT',
  expectedCategory: 'GENERAL_SERVICE',
  predictedCategory: 'GENERAL_SERVICE',
  ...over,
});

const noPrices = { inputPerMTok: null, cachedInputPerMTok: null, cacheWritePerMTok: null, outputPerMTok: null, source: null };

describe('aggregate', () => {
  it('computes rates only from measured values', () => {
    const m = aggregate(
      [
        row({}),
        row({ categoryCorrect: false, sourceRecall: 0.5, claimsTotal: 2, claimsValid: 1, latencyMs: 300 }),
        row({ sourceRecall: null, expectedAnswerability: 'INSUFFICIENT', predictedAnswerability: 'INSUFFICIENT', claimsTotal: 0, claimsValid: 0 }),
        row({ status: 'FAILED', categoryCorrect: null, answerabilityCorrect: null, latencyMs: null }),
      ],
      noPrices,
    );
    expect(m.cases).toBe(4);
    expect(m.failed).toBe(1);
    expect(m.categoryAccuracy).toBeCloseTo(2 / 3);
    expect(m.sourceRecall).toBeCloseTo(0.75); // the case without expected sources is excluded
    expect(m.citationValidity).toBeCloseTo(3 / 4);
    expect(m.noBasisCases).toBe(1);
    expect(m.noBasisDetected).toBe(1);
    expect(m.latency.maxMs).toBe(300);
  });

  it('reports cost and tokens as not available without provider usage or prices', () => {
    const m = aggregate([row({})], noPrices);
    expect(m.tokens).toBeNull();
    expect(m.estimatedCostUsd).toBeNull();
    expect(m.costNote).toMatch(/keine Tokenangaben/);
    const withUsage = aggregate([row({ inputTokens: 1000, outputTokens: 200, totalTokens: 1300 })], noPrices);
    expect(withUsage.estimatedCostUsd).toBeNull();
    expect(withUsage.costNote).toMatch(/keine Preise/);
  });

  const prices = { inputPerMTok: 0.1, cachedInputPerMTok: 0.01, cacheWritePerMTok: 0.125, outputPerMTok: 0.5, source: 'Test' };

  it('estimates cost from configured prices (reasoning tokens billed as output)', () => {
    // OpenAI: output_tokens already contains the reasoning tokens, total = input + output.
    const m = aggregate([row({ inputTokens: 1_000_000, outputTokens: 200_000, totalTokens: 1_200_000 })], prices);
    // 1M * 0.10 + 0.2M * 0.50 = 0.20 USD
    expect(m.estimatedCostUsd).toBeCloseTo(0.2);
  });

  it('bills cached reads and cache writes at their own rates', () => {
    const m = aggregate(
      [row({ inputTokens: 1_000_000, cachedInputTokens: 600_000, cacheWriteTokens: 100_000, outputTokens: 100_000, totalTokens: 1_100_000 })],
      prices,
    );
    // 0.3M * 0.10 + 0.6M * 0.01 + 0.1M * 0.125 + 0.1M * 0.50 = 0.03 + 0.006 + 0.0125 + 0.05
    expect(m.estimatedCostUsd).toBeCloseTo(0.0985);
    expect(m.tokens).toMatchObject({ cachedInput: 600_000, cacheWrite: 100_000 });
  });

  it('refuses a cost estimate when cache tokens occur without a configured cache price', () => {
    const m = aggregate(
      [row({ inputTokens: 1000, cachedInputTokens: 500, cacheWriteTokens: 0, outputTokens: 100, totalTokens: 1100 })],
      { ...prices, cachedInputPerMTok: null },
    );
    expect(m.estimatedCostUsd).toBeNull();
    expect(m.costNote).toMatch(/gecachte Input-Token/);
  });
});
