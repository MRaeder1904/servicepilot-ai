import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { PREPROCESSING_VERSION } from '../config/app-config.js';
import { DB, type Database, type DbOrTx } from '../database/database.module.js';
import { chunkEmbeddings, embeddingSpaces } from '../database/schema.js';
import { AiProviderError, EMBEDDING_PROVIDER, type EmbeddingProvider } from './ai.types.js';

export interface EmbeddingSpace {
  id: string;
  provider: string;
  model: string;
  dimension: number;
  preprocessingVersion: string;
  inputFormatVersion: string;
}

export interface IndexCoverage {
  space: EmbeddingSpace | null;
  embeddedChunks: number;
  searchableChunks: number;
}

/**
 * Manages embedding spaces and chunk embeddings.
 * An embedding space is the combination provider + model + dimension + preprocessing
 * version + input format. Vectors from different spaces are never compared; changing any
 * of these values creates a new space, and documents must be re-indexed (automatically once at
 * startup by the ProcessingWorker, manually via the settings page or `npm run index:real`).
 */
@Injectable()
export class EmbeddingIndexService {
  private readonly logger = new Logger(EmbeddingIndexService.name);
  private cachedSpace: EmbeddingSpace | null = null;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(EMBEDDING_PROVIDER) private readonly provider: EmbeddingProvider | null,
  ) {}

  get enabled(): boolean {
    return this.provider !== null;
  }

  requireProvider(): EmbeddingProvider {
    if (!this.provider) {
      throw new AiProviderError(
        'PROVIDER_NOT_CONFIGURED',
        'Kein Embedding-Anbieter konfiguriert (nur im REAL-Modus verfügbar).',
      );
    }
    return this.provider;
  }

  /** Returns (and creates if needed) the embedding space of the configured provider. */
  async currentSpace(): Promise<EmbeddingSpace | null> {
    if (!this.provider) return null;
    if (this.cachedSpace) return this.cachedSpace;
    const values = {
      provider: this.provider.provider,
      model: this.provider.model,
      dimension: this.provider.dimension,
      preprocessingVersion: PREPROCESSING_VERSION,
      inputFormatVersion: this.provider.inputFormatVersion,
    };
    await this.db.insert(embeddingSpaces).values(values).onConflictDoNothing();
    const [space] = await this.db
      .select()
      .from(embeddingSpaces)
      .where(
        and(
          eq(embeddingSpaces.provider, values.provider),
          eq(embeddingSpaces.model, values.model),
          eq(embeddingSpaces.dimension, values.dimension),
          eq(embeddingSpaces.preprocessingVersion, values.preprocessingVersion),
          eq(embeddingSpaces.inputFormatVersion, values.inputFormatVersion),
        ),
      );
    this.cachedSpace = space!;
    return this.cachedSpace;
  }

  /** Computes embeddings for chunk texts (network call, outside of DB transactions). */
  async embedChunks(items: { title: string; content: string }[]): Promise<number[][]> {
    const provider = this.requireProvider();
    return provider.embedDocuments(items.map((i) => ({ title: i.title, text: i.content })));
  }

  async storeEmbeddings(
    tx: DbOrTx,
    spaceId: string,
    rows: { chunkId: string; embedding: number[] }[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await tx
      .insert(chunkEmbeddings)
      .values(
        rows.map((r) => ({
          chunkId: r.chunkId,
          spaceId,
          dimension: r.embedding.length,
          embedding: r.embedding,
        })),
      )
      .onConflictDoNothing();
  }

  /** Chunks of searchable versions (active + READY) and how many are embedded in the current space. */
  async coverage(): Promise<IndexCoverage> {
    const space = await this.currentSpace();
    const result = await this.db.execute<{ searchable: number; embedded: number }>(sql`
      SELECT count(*)::int AS searchable,
             count(ce.chunk_id)::int AS embedded
      FROM chunks c
      JOIN document_versions v ON v.id = c.document_version_id AND v.status = 'READY'
      JOIN documents d ON d.active_version_id = v.id AND d.status = 'ACTIVE'
      LEFT JOIN chunk_embeddings ce ON ce.chunk_id = c.id AND ce.space_id = ${space?.id ?? null}::uuid
    `);
    const row = result.rows[0] ?? { searchable: 0, embedded: 0 };
    return { space, searchableChunks: row.searchable, embeddedChunks: space ? row.embedded : 0 };
  }

  /**
   * Embeds all chunks of READY versions that have no embedding in the current space yet.
   * Idempotent: existing embeddings are skipped (primary key chunk_id + space_id).
   */
  async indexMissing(onProgress?: (done: number, total: number) => void): Promise<{ indexed: number; total: number }> {
    this.requireProvider();
    const space = (await this.currentSpace())!;
    const missing = await this.db.execute<{ id: string; content: string; title: string }>(sql`
      SELECT c.id, c.content, d.title
      FROM chunks c
      JOIN document_versions v ON v.id = c.document_version_id AND v.status = 'READY'
      JOIN documents d ON d.id = v.document_id
      WHERE NOT EXISTS (
        SELECT 1 FROM chunk_embeddings ce WHERE ce.chunk_id = c.id AND ce.space_id = ${space.id}::uuid
      )
      ORDER BY v.created_at, c.chunk_index
    `);
    const rows = missing.rows;
    let done = 0;
    for (let i = 0; i < rows.length; i += 50) {
      const batch = rows.slice(i, i + 50);
      const vectors = await this.embedChunks(batch);
      await this.storeEmbeddings(
        this.db,
        space.id,
        batch.map((r, idx) => ({ chunkId: r.id, embedding: vectors[idx]! })),
      );
      done += batch.length;
      onProgress?.(done, rows.length);
    }
    if (rows.length > 0) this.logger.log(`${rows.length} Abschnitte im Raum ${space.model} indexiert.`);
    return { indexed: done, total: rows.length };
  }
}
