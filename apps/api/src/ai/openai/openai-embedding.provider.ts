import OpenAI from 'openai';
import {
  AiProviderError,
  EmbeddingInput,
  EmbeddingProvider,
  l2normalize,
} from '../ai.types.js';
import { mapOpenAiError } from './openai-errors.js';

export interface OpenAiEmbeddingOptions {
  apiKey: string;
  model: string;
  dimension: number;
  timeoutMs: number;
  maxRetries: number;
  fetch?: typeof fetch;
}

/** Conservative batch size: chunks are ~900 characters, far below the per-input limit. */
const BATCH_SIZE = 50;

/**
 * OpenAI embeddings (text-embedding-3-small / -large) via the official SDK.
 * - The models have no task types; documents are embedded as "title + blank line + text",
 *   queries as plain text. This format is part of the embedding space (`inputFormatVersion`).
 * - `dimensions` shortens the vector (supported by the text-embedding-3 models).
 * - OpenAI returns unit-length vectors; they are re-normalised anyway, which is harmless
 *   because retrieval uses cosine distance.
 */
export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  readonly provider = 'openai';
  readonly model: string;
  readonly dimension: number;
  readonly inputFormatVersion = 'openai-title-text-v1';
  private readonly client: OpenAI;

  constructor(private readonly options: OpenAiEmbeddingOptions) {
    this.model = options.model;
    this.dimension = options.dimension;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      timeout: options.timeoutMs,
      maxRetries: options.maxRetries,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async embedDocuments(items: EmbeddingInput[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const texts = items.slice(i, i + BATCH_SIZE).map((item) => {
        const title = item.title.trim();
        return title ? `${title}\n\n${item.text}` : item.text;
      });
      vectors.push(...(await this.embed(texts)));
    }
    return vectors;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([text]);
    return vector!;
  }

  private async embed(texts: string[]): Promise<number[][]> {
    let response;
    try {
      response = await this.client.embeddings.create({
        model: this.model,
        input: texts,
        dimensions: this.dimension,
      });
    } catch (err) {
      throw mapOpenAiError(err);
    }
    const data = [...(response.data ?? [])].sort((a, b) => a.index - b.index);
    if (data.length !== texts.length || data.some((d, i) => d.index !== i)) {
      throw new AiProviderError(
        'EMBEDDING_INVALID',
        `Unerwartete Anzahl an Embeddings (${data.length} statt ${texts.length}).`,
      );
    }
    return data.map((d) => {
      // The SDK requests base64 and decodes to a Float32Array; convert to a plain array.
      const values = Array.from(d.embedding ?? [], Number);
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
