import { loadLocalEnvFile } from '../../src/config/load-env.js';
import { GeminiEmbeddingProvider } from '../../src/ai/gemini/gemini-embedding.provider.js';
import { GeminiLlmProvider } from '../../src/ai/gemini/gemini-llm.provider.js';
import { GeminiThinkingLevel, THINKING_LEVELS } from '../../src/ai/gemini/thinking-level.js';
import { parseModelOutput } from '../../src/analysis/analysis-engine.service.js';
import { modelOutputJsonSchema } from '../../src/analysis/analysis.schema.js';
import { buildUserPrompt, SYSTEM_INSTRUCTION } from '../../src/analysis/prompts/analysis-v1.js';
import { checkQuote } from '../../src/analysis/validation/text-match.js';

loadLocalEnvFile();
const enabled = process.env.RUN_LIVE_TESTS === '1' && !!process.env.GEMINI_API_KEY;

const level = process.env.GEMINI_THINKING_LEVEL;
const thinkingLevel = THINKING_LEVELS.includes(level as GeminiThinkingLevel) ? (level as GeminiThinkingLevel) : undefined;

/**
 * Real calls to the Gemini API (free tier: no costs; paid tier: well below one cent). Run explicitly:
 *   RUN_LIVE_TESTS=1 npm run test:live      (PowerShell: $env:RUN_LIVE_TESTS='1'; npm run test:live)
 */
describe.skipIf(!enabled)('Gemini live smoke test', () => {
  const common = { apiKey: process.env.GEMINI_API_KEY ?? '', timeoutMs: 60_000, maxRetries: 1 };

  it('creates embeddings with the configured model and dimension', async () => {
    const dimension = Number(process.env.GEMINI_EMBEDDING_DIMENSIONS || 1536);
    const provider = new GeminiEmbeddingProvider({
      ...common,
      model: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',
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
    const provider = new GeminiLlmProvider({ ...common, model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', thinkingLevel });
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

describe.runIf(!enabled)('Gemini live smoke test (deaktiviert)', () => {
  it('is skipped without RUN_LIVE_TESTS=1 and GEMINI_API_KEY', () => {
    expect(enabled).toBe(false);
  });
});
