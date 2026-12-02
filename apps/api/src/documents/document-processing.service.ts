import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { AiProviderError } from '../ai/ai.types.js';
import { EmbeddingIndexService } from '../ai/embedding-index.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AppConfig, PREPROCESSING_VERSION } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { chunks, documents, documentVersions } from '../database/schema.js';
import { FileStorageService } from './file-storage.service.js';
import { chunkDocument } from './processing/chunker.js';
import { extractDocument, ProcessingError } from './processing/extraction.js';
import { kindFromMime } from './processing/file-validation.js';

/**
 * Processing pipeline for one document version:
 * read file -> extract text (with pages) -> normalise -> chunk -> (REAL: embed) -> persist.
 *
 * Persisting happens in ONE transaction: old chunks of the version are removed, new chunks
 * (and embeddings) are inserted, the version becomes READY and – if it is the newest
 * successful version – the active (searchable) one. A failure leaves no partial data, so
 * re-processing is safe and never creates duplicates.
 */
@Injectable()
export class DocumentProcessingService {
  private readonly logger = new Logger(DocumentProcessingService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly storage: FileStorageService,
    private readonly embeddings: EmbeddingIndexService,
    private readonly audit: AuditService,
  ) {}

  /** Atomically claims the next PENDING version (safe with several workers). */
  async claimNext(): Promise<string | null> {
    const result = await this.db.execute<{ id: string }>(sql`
      UPDATE document_versions
         SET status = 'PROCESSING', attempts = attempts + 1, processing_started_at = now(),
             error_code = NULL, error_message = NULL
       WHERE id = (
         SELECT id FROM document_versions WHERE status = 'PENDING'
         ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
       )
      RETURNING id
    `);
    return result.rows[0]?.id ?? null;
  }

  /** Versions stuck in PROCESSING (e.g. after a container restart) are queued again. */
  async requeueStale(olderThanMinutes = 5): Promise<number> {
    const result = await this.db.execute(sql`
      UPDATE document_versions SET status = 'PENDING'
       WHERE status = 'PROCESSING'
         AND processing_started_at < now() - make_interval(mins => ${olderThanMinutes})
    `);
    return result.rowCount ?? 0;
  }

  async process(versionId: string): Promise<void> {
    const [row] = await this.db
      .select({ version: documentVersions, document: documents })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(eq(documentVersions.id, versionId));
    if (!row) return;
    const { version, document } = row;

    try {
      const content = await this.storage.read(version.storagePath);
      const kind = kindFromMime(version.mimeType);
      const extracted = await extractDocument(kind, content);
      const drafts = chunkDocument(extracted.pages, kind, this.config.chunking);
      if (drafts.length === 0) throw new ProcessingError('NO_TEXT', 'Die Datei enthält keinen verwertbaren Text.');

      // REAL mode: embeddings are part of processing (network call before the transaction).
      const space = await this.embeddings.currentSpace();
      const vectors = space
        ? await this.embeddings.embedChunks(drafts.map((d) => ({ title: document.title, content: d.content })))
        : null;

      await this.db.transaction(async (tx) => {
        await tx.delete(chunks).where(eq(chunks.documentVersionId, versionId));
        const inserted = await tx
          .insert(chunks)
          .values(
            drafts.map((d) => ({
              documentVersionId: versionId,
              chunkIndex: d.chunkIndex,
              content: d.content,
              heading: d.heading,
              pageStart: d.pageStart,
              pageEnd: d.pageEnd,
              lineStart: d.lineStart,
              lineEnd: d.lineEnd,
              charCount: d.charCount,
              preprocessingVersion: PREPROCESSING_VERSION,
            })),
          )
          .returning({ id: chunks.id, chunkIndex: chunks.chunkIndex });

        if (space && vectors) {
          const byIndex = new Map(inserted.map((c) => [c.chunkIndex, c.id]));
          await this.embeddings.storeEmbeddings(
            tx,
            space.id,
            drafts.map((d, i) => ({ chunkId: byIndex.get(d.chunkIndex)!, embedding: vectors[i]! })),
          );
        }

        await tx
          .update(documentVersions)
          .set({
            status: 'READY',
            pageCount: extracted.pageCount,
            charCount: extracted.pages.reduce((s, p) => s + p.text.length, 0),
            chunkCount: drafts.length,
            preprocessingVersion: PREPROCESSING_VERSION,
            processedAt: new Date(),
            errorCode: null,
            errorMessage: null,
          })
          .where(eq(documentVersions.id, versionId));

        // Activate this version unless a newer version is already active.
        await tx.execute(sql`
          UPDATE documents d SET active_version_id = ${versionId}::uuid, updated_at = now()
           WHERE d.id = ${document.id}::uuid
             AND (d.active_version_id IS NULL OR (
                  SELECT version_number FROM document_versions WHERE id = d.active_version_id
                 ) < ${version.versionNumber})
        `);

        await this.audit.record(
          {
            actorId: null,
            action: 'document.version.processed',
            entityType: 'document',
            entityId: document.id,
            details: { versionId, versionNumber: version.versionNumber, chunks: drafts.length, embedded: !!space },
          },
          tx,
        );
      });
      this.logger.log(`Dokument "${document.title}" v${version.versionNumber}: ${drafts.length} Abschnitte`);
    } catch (err) {
      const { code, message } = describeError(err);
      this.logger.warn(`Verarbeitung fehlgeschlagen (${document.title} v${version.versionNumber}): ${code}`);
      await this.db
        .update(documentVersions)
        .set({ status: 'FAILED', errorCode: code, errorMessage: message })
        .where(and(eq(documentVersions.id, versionId), eq(documentVersions.status, 'PROCESSING')));
      await this.audit.record({
        actorId: null,
        action: 'document.version.failed',
        entityType: 'document',
        entityId: document.id,
        details: { versionId, code },
      });
    }
  }

  /** Processes all queued versions (used by the worker, CLI and tests). */
  async drain(): Promise<number> {
    let count = 0;
    for (let id = await this.claimNext(); id; id = await this.claimNext()) {
      await this.process(id);
      count++;
    }
    return count;
  }
}

function describeError(err: unknown): { code: string; message: string } {
  if (err instanceof ProcessingError) return { code: err.code, message: err.message };
  if (err instanceof AiProviderError) {
    return { code: `EMBEDDING_${err.code}`, message: `Embeddings konnten nicht erzeugt werden: ${err.message}` };
  }
  if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
    return { code: 'FILE_MISSING', message: 'Die gespeicherte Datei wurde nicht gefunden.' };
  }
  return { code: 'PROCESSING_FAILED', message: 'Unerwarteter Fehler bei der Verarbeitung.' };
}
