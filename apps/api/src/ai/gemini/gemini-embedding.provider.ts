import { GoogleGenAI } from '@google/genai';
import { AiProviderError, EmbeddingInput, EmbeddingProvider, l2normalize } from '../ai.types.js';
import { mapGeminiError } from './gemini-errors.js';

export interface GeminiEmbeddingOptions {
  apiKey: string;
  model: string;
  dimension: number;
  timeoutMs: number;
  maxRetries: number;
  fetch?: typeof fetch;
}

const BATCH_SIZE = 50;

/**
 * Gemini embeddings (`models.embedContent`).
 * - gemini-embedding-2 (default) does not support `taskType`; per the official docs the task is
 *   written into the text: documents `title: {title} | text: {content}` (`title: none` without a
 *   title), queries `task: search result | query: {content}`.
 * - gemini-embedding-001 uses `taskType` RETRIEVAL_DOCUMENT / RETRIEVAL_QUERY instead.
 * - Each text is sent as its own Content object: gemini-embedding-2 would aggregate several parts
 *   of a single Content into ONE embedding.
 * Vectors are L2-normalised (the docs require this for reduced dimensions of
 * gemini-embedding-001; for gemini-embedding-2 it is a no-op).
 */
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly provider = 'gemini';
  readonly model: string;
  readonly dimension: number;
  readonly inputFormatVersion: string;
  private readonly client: GoogleGenAI;
  private readonly usesTaskType: boolean;

  constructor(private readonly options: GeminiEmbeddingOptions) {
    this.model = options.model;
    this.dimension = options.dimension;
    this.usesTaskType = options.model.startsWith('gemini-embedding-001');
    this.inputFormatVersion = this.usesTaskType ? 'gemini-tasktype-v1' : 'gemini-embed-2-prefix-v1';
    this.client = new GoogleGenAI({
      apiKey: options.apiKey,
      httpOptions: {
        timeout: options.timeoutMs,
        retryOptions: { attempts: options.maxRetries + 1 },
        ...(options.fetch ? { fetch: options.fetch } : {}),
      },
    });
  }

  async embedDocuments(items: EmbeddingInput[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const texts = items
        .slice(i, i + BATCH_SIZE)
        .map((item) => (this.usesTaskType ? item.text : `title: ${item.title.trim() || 'none'} | text: ${item.text}`));
      vectors.push(...(await this.embed(texts, 'RETRIEVAL_DOCUMENT')));
    }
    return vectors;
  }

  async embedQuery(text: string): Promise<number[]> {
    const input = this.usesTaskType ? text : `task: search result | query: ${text}`;
    const [vector] = await this.embed([input], 'RETRIEVAL_QUERY');
    return vector!;
  }

  private async embed(texts: string[], taskType: string): Promise<number[][]> {
    let response;
    try {
      response = await this.client.models.embedContent({
        model: this.model,
        contents: texts.map((text) => ({ role: 'user', parts: [{ text }] })),
        config: {
          outputDimensionality: this.dimension,
          ...(this.usesTaskType ? { taskType } : {}),
        },
      });
    } catch (err) {
      throw mapGeminiError(err);
    }
    const embeddings = response.embeddings ?? [];
    if (embeddings.length !== texts.length) {
      throw new AiProviderError(
        'EMBEDDING_INVALID',
        `Unerwartete Anzahl an Embeddings (${embeddings.length} statt ${texts.length}).`,
      );
    }
    return embeddings.map((e) => {
      const values = e.values ?? [];
      if (values.length !== this.dimension || values.some((v) => !Number.isFinite(v))) {
        throw new AiProviderError(
          'EMBEDDING_INVALID',
          `Ungültiges Embedding (Dimension ${values.length}, erwartet ${this.dimension}).`,
        );
      }
      return l2normalize(values);
    });
  }
}
