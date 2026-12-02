/**
 * Provider-neutral interfaces for language models and embeddings.
 * Implementations: Gemini and OpenAI (real), test doubles (tests). The DEMO mode uses no provider at all.
 */

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');
export const EMBEDDING_PROVIDER = Symbol('EMBEDDING_PROVIDER');

export interface TokenUsage {
  /** All input tokens, including cached and cache-write tokens. */
  inputTokens: number | null;
  /** All output tokens, including reasoning tokens. */
  outputTokens: number | null;
  /** Reasoning tokens (informational, part of `outputTokens`). */
  thinkingTokens: number | null;
  /** Input tokens read from the provider's prompt cache (cheaper rate). */
  cachedInputTokens: number | null;
  /** Input tokens written to the provider's prompt cache (own rate). */
  cacheWriteTokens: number | null;
  totalTokens: number | null;
}

export interface LlmJsonRequest {
  systemInstruction: string;
  prompt: string;
  /** JSON Schema the response must follow (structured output). */
  jsonSchema: Record<string, unknown>;
}

export interface LlmJsonResponse {
  /** Raw text as returned by the model – parsed and validated by the caller. */
  text: string;
  usage: TokenUsage | null;
  finishReason: string | null;
  modelVersion: string | null;
}

export interface LlmProvider {
  readonly provider: string;
  readonly model: string;
  generateJson(request: LlmJsonRequest): Promise<LlmJsonResponse>;
}

export interface EmbeddingInput {
  title: string;
  text: string;
}

export interface EmbeddingProvider {
  readonly provider: string;
  readonly model: string;
  readonly dimension: number;
  /** Identifies how texts are formatted for the model (task prefixes, task types …). */
  readonly inputFormatVersion: string;
  embedDocuments(items: EmbeddingInput[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export type AiErrorCode =
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_UNREACHABLE'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_AUTH'
  | 'PROVIDER_BAD_REQUEST'
  | 'PROVIDER_MODEL_NOT_FOUND'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_BLOCKED'
  | 'PROVIDER_EMPTY_RESPONSE'
  | 'PROVIDER_ERROR'
  | 'EMBEDDING_INVALID'
  | 'INVALID_MODEL_OUTPUT'
  | 'PROVIDER_NOT_CONFIGURED';

export class AiProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export function l2normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0));
  return norm === 0 ? vector : vector.map((v) => v / norm);
}
