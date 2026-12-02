import { FinishReason, GenerateContentConfig, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { AiProviderError, LlmJsonRequest, LlmJsonResponse, LlmProvider } from '../ai.types.js';
import { mapGeminiError } from './gemini-errors.js';
import type { GeminiThinkingLevel } from './thinking-level.js';

export interface GeminiLlmOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
  /** Optional; empty = model default. */
  thinkingLevel?: GeminiThinkingLevel;
  /** Injectable fetch – used by tests to verify the real request/response handling offline. */
  fetch?: typeof fetch;
}

const THINKING_LEVEL: Record<GeminiThinkingLevel, ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.XHIGH,
};

/** Finish reasons that mean the response was withheld for policy reasons. */
const BLOCKED: ReadonlySet<string> = new Set([
  FinishReason.SAFETY,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
]);

/**
 * Gemini API via the official @google/genai SDK (`models.generateContent`).
 *
 * - Structured output: `responseMimeType: application/json` + `responseJsonSchema`. The output is
 *   still parsed and validated server-side (Zod), as the Gemini docs recommend.
 * - No sampling parameters: the docs say Gemini 3.6+ / 4 models ignore custom temperature/top_p.
 * - `generateContent` is stateless; Google labels it "legacy" but fully supported and recommends
 *   the Interactions API for new development (which stores interactions unless `store: false`).
 * - The SDK retries 408/429/5xx with exponential backoff; each attempt is bounded by `timeoutMs`.
 */
export class GeminiLlmProvider implements LlmProvider {
  readonly provider = 'gemini';
  readonly model: string;
  private readonly client: GoogleGenAI;

  constructor(private readonly options: GeminiLlmOptions) {
    this.model = options.model;
    this.client = new GoogleGenAI({
      apiKey: options.apiKey,
      httpOptions: {
        timeout: options.timeoutMs,
        retryOptions: { attempts: options.maxRetries + 1 },
        ...(options.fetch ? { fetch: options.fetch } : {}),
      },
    });
  }

  async generateJson(request: LlmJsonRequest): Promise<LlmJsonResponse> {
    const config: GenerateContentConfig = {
      systemInstruction: request.systemInstruction,
      responseMimeType: 'application/json',
      responseJsonSchema: request.jsonSchema,
      ...(this.options.thinkingLevel
        ? { thinkingConfig: { thinkingLevel: THINKING_LEVEL[this.options.thinkingLevel] } }
        : {}),
    };

    let response;
    try {
      response = await this.client.models.generateContent({
        model: this.model,
        contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
        config,
      });
    } catch (err) {
      throw mapGeminiError(err);
    }

    const finishReason = response.candidates?.[0]?.finishReason ?? null;
    const text = response.text;
    if (!text) {
      if (response.promptFeedback?.blockReason || (finishReason && BLOCKED.has(finishReason))) {
        throw new AiProviderError('PROVIDER_BLOCKED', 'Der KI-Anbieter hat die Antwort aus Sicherheitsgründen blockiert.');
      }
      throw new AiProviderError('PROVIDER_EMPTY_RESPONSE', 'Der KI-Anbieter hat keine Antwort geliefert.');
    }

    // Gemini: totalTokenCount = prompt + candidates + tool use + thoughts, i.e. candidatesTokenCount
    // excludes the thinking tokens. Our TokenUsage counts thinking tokens as output (they are
    // billed as output), so both are added up here.
    const u = response.usageMetadata;
    const candidates = u?.candidatesTokenCount ?? null;
    const thoughts = u?.thoughtsTokenCount ?? 0;
    return {
      text,
      finishReason,
      modelVersion: response.modelVersion ?? null,
      usage: u
        ? {
            inputTokens: u.promptTokenCount ?? null,
            outputTokens: candidates === null ? null : candidates + thoughts,
            thinkingTokens: u.thoughtsTokenCount ?? null,
            // Implicit caching: cached tokens are part of promptTokenCount. Gemini reports no
            // separate cache-write tokens for implicit caching.
            cachedInputTokens: u.cachedContentTokenCount ?? 0,
            cacheWriteTokens: null,
            totalTokens: u.totalTokenCount ?? null,
          }
        : null,
    };
  }
}
