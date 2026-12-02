import { loadLocalEnvFile } from '../../src/config/load-env.js';
import { OpenAiEmbeddingProvider } from '../../src/ai/openai/openai-embedding.provider.js';
import { OpenAiLlmProvider } from '../../src/ai/openai/openai-llm.provider.js';
import { REASONING_EFFORTS, ReasoningEffort } from '../../src/ai/openai/reasoning-effort.js';
import { parseModelOutput } from '../../src/analysis/analysis-engine.service.js';
import { modelOutputJsonSchema } from '../../src/analysis/analysis.schema.js';
import { buildUserPrompt, SYSTEM_INSTRUCTION } from '../../src/analysis/prompts/analysis-v1.js';
import { checkQuote } from '../../src/analysis/validation/text-match.js';

loadLocalEnvFile();
const enabled = process.env.RUN_LIVE_TESTS === '1' && !!process.env.OPENAI_API_KEY;

const effort = process.env.OPENAI_REASONING_EFFORT;
const reasoningEffort = REASONING_EFFORTS.includes(effort as ReasoningEffort) ? (effort as ReasoningEffort) : undefined;

/**
 * Real calls to the OpenAI API (costs well below one cent). Run explicitly:
 *   RUN_LIVE_TESTS=1 npm run test:live      (PowerShell: $env:RUN_LIVE_TESTS='1'; npm run test:live)
 */
describe.skipIf(!enabled)('OpenAI live smoke test', () => {
  const common = { apiKey: process.env.OPENAI_API_KEY ?? '', timeoutMs: 60_000, maxRetries: 1 };

  it('creates embeddings with the configured model and dimension', async () => {
    const dimension = Number(process.env.OPENAI_EMBEDDING_DIMENSIONS || 1536);
    const provider = new OpenAiEmbeddingProvider({
      ...common,
      model: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
      dimension,
    });
    const [doc] = await provider.embedDocuments([{ title: 'Mülltrennung', text: 'Die Biotonne wird jeden Donnerstag geleert.' }]);
    const query = await provider.embedQuery('Wann wird die Biotonne geleert?');
    const unrelated = await provider.embedQuery('Wie hoch ist der Mount Everest?');
    expect(doc).toHaveLength(dimension);
    const cos = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
    expect(cos(doc!, query)).toBeGreaterThan(cos(doc!, unrelated));
  });

  it('returns schema-valid structured output with a verifiable citation', async () => {
    const provider = new OpenAiLlmProvider({ ...common, model: process.env.OPENAI_MODEL || 'gpt-6-luna', reasoningEffort });
    const chunkId = '0b0c5b0e-0000-4000-8000-000000000001';
    const content = 'Bioabfall (braune Tonne): Abholung jeden Donnerstag. Plastiktüten sind in der Biotonne nicht erlaubt.';
    const response = await provider.generateJson({
      systemInstruction: SYSTEM_INSTRUCTION,
      prompt: buildUserPrompt({ subject: 'Biotonne', message: 'An welchem Tag wird die Biotonne geleert?' }, [
        {
          chunkId, documentId: 'd', documentKey: 'muelltrennung', documentTitle: 'Mülltrennung', versionId: 'v', versionNumber: 1,
          content, heading: null, pageStart: null, pageEnd: null, lineStart: 1, lineEnd: 2, location: 'Z. 1–2', score: 0.9, rank: 1,
        },
      ]),
      jsonSchema: modelOutputJsonSchema,
    });
    const output = parseModelOutput(response.text, response.finishReason);
    expect(output.claims.some((c) => c.sourceId === chunkId && checkQuote(c.quote, content) === 'FOUND')).toBe(true);
    expect(response.usage?.inputTokens).toBeGreaterThan(0);
    console.log('Live-Ergebnis:', {
      model: response.modelVersion,
      finishReason: response.finishReason,
      usage: response.usage,
      category: output.category,
      answerability: output.answerability,
    });
  });
});

describe.runIf(!enabled)('OpenAI live smoke test (deaktiviert)', () => {
  it('is skipped without RUN_LIVE_TESTS=1 and OPENAI_API_KEY', () => {
    expect(enabled).toBe(false);
  });
});
