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
 * Minimum cosine similarity per provider, used when RETRIEVAL_MIN_SIMILARITY is not set.
 * Score ranges differ between embedding models, so one value does not fit both.
 * - gemini (gemini-embedding-2, 1536 dim.): set on the DEV split on 02.12.2026. Hits of
 *   expected documents scored 0.63–0.83, all others 0.61–0.76, so no threshold separates
 *   them; 0.65 dropped relevant sections and was discarded. 0.60 is a floor below every
 *   DEV hit that only removes clearly weaker matches.
 * - openai (text-embedding-3-small): uncalibrated starting value.
 */
export const DEFAULT_MIN_SIMILARITY = { gemini: 0.6, openai: 0.5 } as const;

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
      minSimilarity: this.env.RETRIEVAL_MIN_SIMILARITY ?? DEFAULT_MIN_SIMILARITY[this.env.AI_PROVIDER],
      minFtsRank: this.env.RETRIEVAL_MIN_FTS_RANK,
    };
  }

  /** Mailbox settings (no password). The mailbox is only read and receives drafts – nothing is sent. */
  get mail() {
    const e = this.env;
    return {
      enabled: e.MAIL_ENABLED,
      host: e.MAIL_IMAP_HOST ?? null,
      port: e.MAIL_IMAP_PORT,
      security: e.MAIL_IMAP_SECURITY,
      user: e.MAIL_IMAP_USER ?? null,
      passwordConfigured: !!e.MAIL_IMAP_PASSWORD,
      inboxFolder: e.MAIL_INBOX_FOLDER,
      draftsFolder: e.MAIL_DRAFTS_FOLDER ?? null,
      fromAddress: e.MAIL_FROM_ADDRESS ?? null,
      fromName: e.MAIL_FROM_NAME,
      pollIntervalSec: e.MAIL_POLL_INTERVAL_SEC,
      fetchLimit: e.MAIL_FETCH_LIMIT,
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
