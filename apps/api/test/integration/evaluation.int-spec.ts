import { EvaluationService } from '../../src/evaluation/evaluation.service.js';
import { DatasetService } from '../../src/evaluation/dataset.service.js';
import { FakeEmbeddingProvider, FakeLlmProvider, groundedResponder } from '../support/fake-providers.js';
import { createTestApp, createUser, login, resetDatabase, TestApp } from '../support/test-app.js';

async function waitForRun(t: TestApp, id: string) {
  await t.app.get(EvaluationService).wait(id);
}

describe('Evaluation runs keep DEMO and REAL results apart', () => {
  let demo: TestApp;

  beforeAll(async () => {
    demo = await createTestApp();
    await resetDatabase(demo.db);
    await createUser(demo.db, 'admin@test.example', 'ADMIN');
    await demo.app.get(DatasetService).sync();
  });
  afterAll(() => demo.close());

  it('runs the held-out TEST split in DEMO mode and reports measured values only', async () => {
    const admin = await login(demo.http, 'admin@test.example');
    const dataset = (await admin.get('/api/evaluation/dataset').expect(200)).body;
    expect(dataset.bySplit.TEST).toBeGreaterThanOrEqual(10);
    expect(dataset.total).toBeGreaterThanOrEqual(30);

    const run = (await admin.post('/api/evaluation/runs', { split: 'TEST' }).expect(201)).body;
    await waitForRun(demo, run.id);
    const result = (await admin.get(`/api/evaluation/runs/${run.id}`).expect(200)).body;
    expect(result).toMatchObject({ status: 'COMPLETED', mode: 'DEMO', provider: 'demo-simulator', promptVersion: 'demo-rules-v1', datasetVersion: dataset.version, split: 'TEST' });
    expect(result.results).toHaveLength(dataset.bySplit.TEST);
    expect(result.results.every((r: { case: { split: string } }) => r.case.split === 'TEST')).toBe(true);
    expect(result.metrics.tokens).toBeNull();
    expect(result.metrics.estimatedCostUsd).toBeNull();
    expect(result.metrics.costNote).toMatch(/nicht verfügbar/);
    expect(typeof result.metrics.categoryAccuracy).toBe('number');
    expect(result.manualRatings).toMatchObject({ rated: 0, correctness: null });

    // manual rating
    const first = result.results.find((r: { status: string }) => r.status === 'SUCCEEDED');
    await admin.put(`/api/evaluation/results/${first.id}/rating`, { correctness: 4, completeness: 3, groundedness: 5, clarity: 4 }).expect(200);
    await admin.put(`/api/evaluation/results/${first.id}/rating`, { correctness: 9, completeness: 3, groundedness: 5, clarity: 4 }).expect(400);
    const rated = (await admin.get(`/api/evaluation/runs/${run.id}`).expect(200)).body;
    expect(rated.manualRatings).toMatchObject({ rated: 1, correctness: 4, groundedness: 5 });
  });

  it('labels REAL runs separately and never passes reference data to the generator', async () => {
    const llm = new FakeLlmProvider(groundedResponder);
    const real = await createTestApp({ env: { AI_MODE: 'real', AI_PROVIDER: 'openai', OPENAI_API_KEY: 'unused', OPENAI_PRICE_INPUT_PER_MTOK_USD: '0.10', OPENAI_PRICE_CACHED_INPUT_PER_MTOK_USD: '0.01', OPENAI_PRICE_CACHE_WRITE_PER_MTOK_USD: '0.125', OPENAI_PRICE_OUTPUT_PER_MTOK_USD: '0.50', GEMINI_PRICE_INPUT_PER_MTOK_USD: '0', GEMINI_PRICE_OUTPUT_PER_MTOK_USD: '0' }, llm, embedding: new FakeEmbeddingProvider() });
    try {
      const admin = await login(real.http, 'admin@test.example');
      const run = (await admin.post('/api/evaluation/runs', { split: 'DEV' }).expect(201)).body;
      await waitForRun(real, run.id);
      const result = (await admin.get(`/api/evaluation/runs/${run.id}`).expect(200)).body;
      expect(result).toMatchObject({ status: 'COMPLETED', mode: 'REAL', provider: 'test', model: 'fake-llm', promptVersion: 'analysis-v1' });
      const n = result.results.length;
      expect(result.metrics.tokens).toMatchObject({ total: 1550 * n, cachedInput: 400 * n, cacheWrite: 0 });
      // per case: 800 uncached * 0.10 + 400 cached * 0.01 + 350 output * 0.50 (USD per 1M tokens)
      expect(result.metrics.estimatedCostUsd).toBeCloseTo((n * (800 * 0.1 + 400 * 0.01 + 350 * 0.5)) / 1_000_000, 10);

      // Reference data (expected points, expected documents, notes) never appears in any prompt.
      const cases = (await admin.get('/api/evaluation/dataset').expect(200)).body.cases;
      const prompts = llm.requests.map((r) => r.prompt).join('\n');
      for (const c of cases.filter((x: { split: string }) => x.split === 'DEV')) {
        if (c.notes) expect(prompts).not.toContain(c.notes);
      }
      expect(prompts).not.toMatch(/expected|Referenz|SUFFICIENT|INSUFFICIENT/);

      const demoRuns = (await admin.get('/api/evaluation/runs?mode=DEMO').expect(200)).body;
      const realRuns = (await admin.get('/api/evaluation/runs?mode=REAL').expect(200)).body;
      expect(demoRuns.every((r: { mode: string }) => r.mode === 'DEMO')).toBe(true);
      expect(realRuns.map((r: { id: string }) => r.id)).toEqual([run.id]);
    } finally {
      await real.close();
    }
  });
});
