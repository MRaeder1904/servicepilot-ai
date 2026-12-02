import { Global, Logger, Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config.js';
import { EMBEDDING_PROVIDER, EmbeddingProvider, LLM_PROVIDER, LlmProvider } from './ai.types.js';
import { EmbeddingIndexService } from './embedding-index.service.js';
import { GeminiEmbeddingProvider } from './gemini/gemini-embedding.provider.js';
import { GeminiLlmProvider } from './gemini/gemini-llm.provider.js';
import { OpenAiEmbeddingProvider } from './openai/openai-embedding.provider.js';
import { OpenAiLlmProvider } from './openai/openai-llm.provider.js';

/**
 * Wires the providers for the configured mode.
 * DEMO: no provider is constructed at all, so no external AI call is possible.
 * REAL: the provider selected by AI_PROVIDER (gemini | openai) for both LLM and embeddings.
 * There is never a silent fallback to another provider or to the simulation.
 * Tests override both tokens with test doubles.
 */
@Global()
@Module({
  providers: [
    {
      provide: LLM_PROVIDER,
      inject: [AppConfig],
      useFactory: (config: AppConfig): LlmProvider | null => {
        if (config.mode !== 'REAL') return null;
        const env = config.env;
        new Logger('AI').log(`REAL-Modus: Sprachmodell ${config.ai.model} (${config.ai.label})`);
        const common = { timeoutMs: env.AI_TIMEOUT_MS, maxRetries: env.AI_MAX_RETRIES };
        if (env.AI_PROVIDER === 'gemini') {
          return new GeminiLlmProvider({
            ...common,
            apiKey: env.GEMINI_API_KEY!,
            model: env.GEMINI_MODEL,
            thinkingLevel: env.GEMINI_THINKING_LEVEL,
          });
        }
        return new OpenAiLlmProvider({
          ...common,
          apiKey: env.OPENAI_API_KEY!,
          model: env.OPENAI_MODEL,
          reasoningEffort: env.OPENAI_REASONING_EFFORT,
        });
      },
    },
    {
      provide: EMBEDDING_PROVIDER,
      inject: [AppConfig],
      useFactory: (config: AppConfig): EmbeddingProvider | null => {
        if (config.mode !== 'REAL') return null;
        const env = config.env;
        const ai = config.ai;
        new Logger('AI').log(`REAL-Modus: Embeddings ${ai.embeddingModel} (${ai.embeddingDimensions} Dim., ${ai.label})`);
        const common = { timeoutMs: env.AI_TIMEOUT_MS, maxRetries: env.AI_MAX_RETRIES };
        if (env.AI_PROVIDER === 'gemini') {
          return new GeminiEmbeddingProvider({
            ...common,
            apiKey: env.GEMINI_API_KEY!,
            model: env.GEMINI_EMBEDDING_MODEL,
            dimension: env.GEMINI_EMBEDDING_DIMENSIONS,
          });
        }
        return new OpenAiEmbeddingProvider({
          ...common,
          apiKey: env.OPENAI_API_KEY!,
          model: env.OPENAI_EMBEDDING_MODEL,
          dimension: env.OPENAI_EMBEDDING_DIMENSIONS,
        });
      },
    },
    EmbeddingIndexService,
  ],
  exports: [LLM_PROVIDER, EMBEDDING_PROVIDER, EmbeddingIndexService],
})
export class AiModule {}
