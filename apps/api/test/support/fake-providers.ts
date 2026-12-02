import { createHash } from 'node:crypto';
import {
  EmbeddingInput,
  EmbeddingProvider,
  l2normalize,
  LlmJsonRequest,
  LlmJsonResponse,
  LlmProvider,
} from '../../src/ai/ai.types.js';

/**
 * Controlled test adapters for the provider interfaces. They allow testing the REAL-mode
 * orchestration (retrieval, prompting, validation, persistence) deterministically and offline.
 */

/** Deterministic bag-of-words embedding: texts sharing words get similar vectors. */
export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly provider = 'test';
  readonly inputFormatVersion = 'test-bow-v1';
  calls = 0;

  constructor(
    readonly model = 'fake-embedding',
    readonly dimension = 64,
  ) {}

  vectorize(text: string): number[] {
    const v = Array.from({ length: this.dimension }, () => 0);
    for (const word of text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []) {
      const stem = word.slice(0, 6);
      const h = createHash('md5').update(stem).digest();
      v[h.readUInt16BE(0) % this.dimension]! += 1;
    }
    return l2normalize(v.some((x) => x !== 0) ? v : v.map((_, i) => (i === 0 ? 1 : 0)));
  }

  async embedDocuments(items: EmbeddingInput[]): Promise<number[][]> {
    this.calls++;
    return items.map((i) => this.vectorize(i.text));
  }

  async embedQuery(text: string): Promise<number[]> {
    this.calls++;
    return this.vectorize(text);
  }
}

export interface PromptSource {
  id: string;
  content: string;
}

/** Extracts the sources exactly as the generator received them. */
export function sourcesInPrompt(prompt: string): PromptSource[] {
  return Array.from(prompt.matchAll(/<quelle id="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/quelle>/g), (m) => ({ id: m[1]!, content: m[2]! }));
}

export type FakeResponder = (request: LlmJsonRequest) => string | Error;

export class FakeLlmProvider implements LlmProvider {
  readonly provider = 'test';
  readonly model = 'fake-llm';
  readonly requests: LlmJsonRequest[] = [];

  constructor(private readonly respond: FakeResponder) {}

  async generateJson(request: LlmJsonRequest): Promise<LlmJsonResponse> {
    this.requests.push(request);
    const result = this.respond(request);
    if (result instanceof Error) throw result;
    return {
      text: result,
      // Normalised usage as both adapters report it: input contains cached tokens, output contains reasoning tokens.
      usage: { inputTokens: 1200, outputTokens: 350, thinkingTokens: 50, cachedInputTokens: 400, cacheWriteTokens: 0, totalTokens: 1550 },
      finishReason: 'completed',
      modelVersion: 'fake-llm-001',
    };
  }
}

/** A well-behaved model: cites the first sentence of the first source verbatim. */
export const groundedResponder: FakeResponder = (request) => {
  const sources = sourcesInPrompt(request.prompt);
  const first = sources[0];
  const quote = first ? (first.content.split(/(?<=[.!?])\s/).find((s) => s.length > 30) ?? first.content).slice(0, 180) : '';
  return JSON.stringify({
    category: 'GENERAL_SERVICE',
    summary: 'Testzusammenfassung.',
    missingInformation: [],
    claims: first ? [{ statement: 'Belegte Aussage.', sourceId: first.id, quote }] : [],
    conflicts: [],
    answerability: first ? 'SUFFICIENT' : 'INSUFFICIENT',
    answerabilityReason: 'Test.',
    draftReply: first ? `Guten Tag,\n\n${quote}\n\nMit freundlichen Grüßen` : 'Guten Tag,\n\nwir prüfen Ihr Anliegen.\n\nMit freundlichen Grüßen',
    basisNotice: first ? '' : 'Keine Grundlage.',
    usedSourceIds: first ? [first.id] : [],
    suspiciousInstructions: [],
  });
};
