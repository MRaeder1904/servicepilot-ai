import { AppConfig } from './app-config.js';
import { parseEnv } from './env.schema.js';

describe('parseEnv', () => {
  const base = { DATABASE_URL: 'postgres://x' };

  it('defaults to DEMO mode without demo accounts and to Gemini as provider', () => {
    const env = parseEnv(base);
    expect(env.AI_MODE).toBe('demo');
    expect(env.DEMO_ACCOUNTS_ENABLED).toBe(false);
    expect(env.AI_PROVIDER).toBe('gemini');
    expect(env.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(env.GEMINI_EMBEDDING_MODEL).toBe('gemini-embedding-2');
    expect(env.GEMINI_EMBEDDING_DIMENSIONS).toBe(1536);
    expect(env.OPENAI_MODEL).toBe('gpt-6-luna');
    expect(env.OPENAI_EMBEDDING_MODEL).toBe('text-embedding-3-small');
    expect(env.OPENAI_EMBEDDING_DIMENSIONS).toBe(1536);
  });

  it('uses the calibrated similarity threshold of the provider unless one is set', () => {
    expect(AppConfig.fromEnv(base).retrieval.minSimilarity).toBe(0.6);
    expect(AppConfig.fromEnv({ ...base, AI_PROVIDER: 'openai' }).retrieval.minSimilarity).toBe(0.5);
    expect(AppConfig.fromEnv({ ...base, RETRIEVAL_MIN_SIMILARITY: '' }).retrieval.minSimilarity).toBe(0.6);
    expect(AppConfig.fromEnv({ ...base, AI_PROVIDER: 'openai', RETRIEVAL_MIN_SIMILARITY: '0.3' }).retrieval.minSimilarity).toBe(0.3);
    expect(() => parseEnv({ ...base, RETRIEVAL_MIN_SIMILARITY: '1.5' })).toThrow(/RETRIEVAL_MIN_SIMILARITY/);
  });

  it('requires the API key of the selected provider in REAL mode', () => {
    expect(() => parseEnv({ ...base, AI_MODE: 'real' })).toThrow(/GEMINI_API_KEY/);
    expect(() => parseEnv({ ...base, AI_MODE: 'real', OPENAI_API_KEY: 'x' })).toThrow(/GEMINI_API_KEY/);
    expect(parseEnv({ ...base, AI_MODE: 'real', GEMINI_API_KEY: 'test' }).AI_MODE).toBe('real');
    expect(() => parseEnv({ ...base, AI_MODE: 'real', AI_PROVIDER: 'openai', GEMINI_API_KEY: 'x' })).toThrow(/OPENAI_API_KEY/);
    expect(parseEnv({ ...base, AI_MODE: 'real', AI_PROVIDER: 'openai', OPENAI_API_KEY: 'test' }).AI_PROVIDER).toBe('openai');
    expect(() => parseEnv({ ...base, AI_PROVIDER: 'claude' })).toThrow(/AI_PROVIDER/);
  });

  it('treats empty optional values as unset and validates enums and chunk overlap', () => {
    const env = parseEnv({ ...base, GEMINI_PRICE_INPUT_PER_MTOK_USD: '', OPENAI_REASONING_EFFORT: '', GEMINI_THINKING_LEVEL: '' });
    expect(env.GEMINI_PRICE_INPUT_PER_MTOK_USD).toBeUndefined();
    expect(env.OPENAI_REASONING_EFFORT).toBeUndefined();
    expect(env.GEMINI_THINKING_LEVEL).toBeUndefined();
    expect(parseEnv({ ...base, OPENAI_REASONING_EFFORT: 'low' }).OPENAI_REASONING_EFFORT).toBe('low');
    expect(() => parseEnv({ ...base, OPENAI_REASONING_EFFORT: 'LOW' })).toThrow(/OPENAI_REASONING_EFFORT/);
    expect(parseEnv({ ...base, GEMINI_THINKING_LEVEL: 'high' }).GEMINI_THINKING_LEVEL).toBe('high');
    expect(() => parseEnv({ ...base, GEMINI_THINKING_LEVEL: 'HIGH' })).toThrow(/GEMINI_THINKING_LEVEL/);
    expect(() => parseEnv({ ...base, CHUNK_SIZE: '400', CHUNK_OVERLAP: '300' })).toThrow(/CHUNK_OVERLAP/);
  });
});

describe('AppConfig provider view', () => {
  const prices = {
    DATABASE_URL: 'postgres://x',
    GEMINI_PRICE_INPUT_PER_MTOK_USD: '0',
    GEMINI_PRICE_CACHED_INPUT_PER_MTOK_USD: '0',
    GEMINI_PRICE_OUTPUT_PER_MTOK_USD: '0',
    GEMINI_PRICE_SOURCE: 'Gemini Free Tier',
    OPENAI_PRICE_INPUT_PER_MTOK_USD: '0.10',
    OPENAI_PRICE_CACHE_WRITE_PER_MTOK_USD: '0.125',
    OPENAI_PRICE_OUTPUT_PER_MTOK_USD: '0.50',
    OPENAI_PRICE_SOURCE: 'OpenAI Standard',
  };

  it('uses only the prices of the active provider', () => {
    const gemini = new AppConfig(parseEnv(prices));
    expect(gemini.pricing).toEqual({
      inputPerMTok: 0,
      cachedInputPerMTok: 0,
      cacheWritePerMTok: null,
      outputPerMTok: 0,
      embeddingPerMTok: null,
      source: 'Gemini Free Tier',
    });
    const openai = new AppConfig(parseEnv({ ...prices, AI_PROVIDER: 'openai' }));
    expect(openai.pricing).toMatchObject({ inputPerMTok: 0.1, cacheWritePerMTok: 0.125, outputPerMTok: 0.5, source: 'OpenAI Standard' });
  });

  it('describes the active provider without exposing secrets', () => {
    const ai = new AppConfig(parseEnv({ DATABASE_URL: 'x', GEMINI_API_KEY: 'secret', GEMINI_THINKING_LEVEL: 'low' })).ai;
    expect(ai).toMatchObject({ provider: 'gemini', apiKeyConfigured: true, model: 'gemini-3.5-flash-lite', reasoningSetting: 'low' });
    expect(JSON.stringify(ai)).not.toContain('secret');
  });
});
