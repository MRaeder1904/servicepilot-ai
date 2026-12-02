import path from 'node:path';
import { Env, parseEnv } from './env.schema.js';

export type AiMode = 'DEMO' | 'REAL';

/**
 * Version of text extraction + normalisation + chunking. Bump whenever the
 * preprocessing changes in a way that changes chunk boundaries or content.
 * Embeddings are stored per preprocessing version, so a bump forces re-indexing.
 */
export const PREPROCESSING_VERSION = 'text-v1';

/**
 * Typed, validated application configuration. Built once from the environment;
 * tests construct it with overrides via {@link AppConfig.fromEnv}.
 */
export class AppConfig {
  readonly env: Env;

  constructor(env: Env) {
    this.env = env;
  }

  static fromEnv(source: Record<string, string | undefined> = process.env): AppConfig {
    return new AppConfig(parseEnv(source));
  }

  get mode(): AiMode {
    return this.env.AI_MODE === 'real' ? 'REAL' : 'DEMO';
  }

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  get uploadDir(): string {
    return path.resolve(this.env.UPLOAD_DIR);
  }

  get dataDir(): string {
    return path.resolve(this.env.DATA_DIR);
  }

  get chunking() {
    return { size: this.env.CHUNK_SIZE, overlap: this.env.CHUNK_OVERLAP };
  }

  get retrieval() {
    return {
      topK: this.env.RETRIEVAL_TOP_K,
      minSimilarity: this.env.RETRIEVAL_MIN_SIMILARITY,
      minFtsRank: this.env.RETRIEVAL_MIN_FTS_RANK,
    };
  }

  /** Settings of the AI provider used in REAL mode (provider-neutral view, no secrets). */
  get ai() {
    const e = this.env;
    if (e.AI_PROVIDER === 'gemini') {
      return {
        provider: 'gemini' as const,
        label: 'Google Gemini',
        apiKeyConfigured: !!e.GEMINI_API_KEY,
        model: e.GEMINI_MODEL,
        embeddingModel: e.GEMINI_EMBEDDING_MODEL,
        embeddingDimensions: e.GEMINI_EMBEDDING_DIMENSIONS,
        reasoningSetting: e.GEMINI_THINKING_LEVEL ?? null,
        reasoningLabel: 'Denkstufe (thinking level)',
        providerStorage: 'keine (generateContent ist zustandslos)',
      };
    }
    return {
      provider: 'openai' as const,
      label: 'OpenAI',
      apiKeyConfigured: !!e.OPENAI_API_KEY,
      model: e.OPENAI_MODEL,
      embeddingModel: e.OPENAI_EMBEDDING_MODEL,
      embeddingDimensions: e.OPENAI_EMBEDDING_DIMENSIONS,
      reasoningSetting: e.OPENAI_REASONING_EFFORT ?? null,
      reasoningLabel: 'Reasoning-Aufwand',
      providerStorage: 'deaktiviert (store: false)',
    };
  }

  /** Configured prices of the ACTIVE provider (null = not configured -> "nicht verfügbar"). */
  get pricing() {
    const e = this.env;
    if (e.AI_PROVIDER === 'gemini') {
      return {
        inputPerMTok: e.GEMINI_PRICE_INPUT_PER_MTOK_USD ?? null,
        cachedInputPerMTok: e.GEMINI_PRICE_CACHED_INPUT_PER_MTOK_USD ?? null,
        // Gemini bills no cache writes for implicit caching (explicit caching is not used).
        cacheWritePerMTok: null,
        outputPerMTok: e.GEMINI_PRICE_OUTPUT_PER_MTOK_USD ?? null,
        embeddingPerMTok: e.GEMINI_PRICE_EMBEDDING_PER_MTOK_USD ?? null,
        source: e.GEMINI_PRICE_SOURCE ?? null,
      };
    }
    return {
      inputPerMTok: e.OPENAI_PRICE_INPUT_PER_MTOK_USD ?? null,
      cachedInputPerMTok: e.OPENAI_PRICE_CACHED_INPUT_PER_MTOK_USD ?? null,
      cacheWritePerMTok: e.OPENAI_PRICE_CACHE_WRITE_PER_MTOK_USD ?? null,
      outputPerMTok: e.OPENAI_PRICE_OUTPUT_PER_MTOK_USD ?? null,
      embeddingPerMTok: e.OPENAI_PRICE_EMBEDDING_PER_MTOK_USD ?? null,
      source: e.OPENAI_PRICE_SOURCE ?? null,
    };
  }
}
