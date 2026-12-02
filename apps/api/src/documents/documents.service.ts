import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, or, sql, SQL } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { conflict, notFound } from '../common/errors.js';
import { Page } from '../common/validation.js';
import { DB, type Database } from '../database/database.module.js';
import { chunks, documents, documentVersions } from '../database/schema.js';
import { FileStorageService } from './file-storage.service.js';
import {
  CreateDocumentDto,
  ListDocumentsQuery,
  UpdateDocumentDto,
} from './documents.schemas.js';
import { detectFile } from './processing/file-validation.js';
import { ProcessingWorker } from './processing.worker.js';

export interface UploadedFileData {
  originalName: string;
  buffer: Buffer;
}

export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'dokument'
  );
}

/** Human-readable location of a chunk ("S. 2", "S. 2–3", "Z. 10–24"). */
export function formatLocation(c: {
  pageStart: number | null;
  pageEnd: number | null;
  lineStart: number | null;
  lineEnd: number | null;
}): string {
  if (c.pageStart !== null) {
    return c.pageEnd !== null && c.pageEnd !== c.pageStart
      ? `S. ${c.pageStart}–${c.pageEnd}`
      : `S. ${c.pageStart}`;
  }
  if (c.lineStart !== null) {
    return c.lineEnd !== null && c.lineEnd !== c.lineStart
      ? `Z. ${c.lineStart}–${c.lineEnd}`
      : `Z. ${c.lineStart}`;
  }
  return '–';
}

export const fileDownloadPath = (documentId: string, versionId: string) =>
  `/api/documents/${documentId}/versions/${versionId}/file`;

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly storage: FileStorageService,
    private readonly worker: ProcessingWorker,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListDocumentsQuery): Promise<Page<unknown>> {
    const filters: SQL[] = [];
    if (query.status) filters.push(eq(documents.status, query.status));
    if (query.search) {
      const term = `%${query.search.replace(/[%_\\]/g, '\\$&')}%`;
      filters.push(or(ilike(documents.title, term), ilike(documents.description, term))!);
    }
    const where = filters.length ? and(...filters) : undefined;

    const latest = this.db
      .selectDistinctOn([documentVersions.documentId], {
        documentId: documentVersions.documentId,
        versionNumber: documentVersions.versionNumber,
        status: documentVersions.status,
        errorMessage: documentVersions.errorMessage,
      })
      .from(documentVersions)
      .orderBy(documentVersions.documentId, desc(documentVersions.versionNumber))
      .as('latest');

    const active = this.db
      .select({
        id: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
        chunkCount: documentVersions.chunkCount,
      })
      .from(documentVersions)
      .as('active');

    const [items, [total]] = await Promise.all([
      this.db
        .select({
          id: documents.id,
          key: documents.key,
          title: documents.title,
          description: documents.description,
          category: documents.category,
          status: documents.status,
          updatedAt: documents.updatedAt,
          activeVersionNumber: active.versionNumber,
          activeChunkCount: active.chunkCount,
          latestVersionNumber: latest.versionNumber,
          latestVersionStatus: latest.status,
          latestVersionError: latest.errorMessage,
        })
        .from(documents)
        .leftJoin(latest, eq(latest.documentId, documents.id))
        .leftJoin(active, eq(active.id, documents.activeVersionId))
        .where(where)
        .orderBy(asc(documents.title))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ value: count() }).from(documents).where(where),
    ]);
    return { items, total: total?.value ?? 0, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string) {
    const [doc] = await this.db.select().from(documents).where(eq(documents.id, id));
    if (!doc) throw notFound('Dokument nicht gefunden.');
    const versions = await this.db
      .select({
        id: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
        fileName: documentVersions.fileName,
        mimeType: documentVersions.mimeType,
        fileSize: documentVersions.fileSize,
        status: documentVersions.status,
        errorCode: documentVersions.errorCode,
        errorMessage: documentVersions.errorMessage,
        attempts: documentVersions.attempts,
        pageCount: documentVersions.pageCount,
        chunkCount: documentVersions.chunkCount,
        preprocessingVersion: documentVersions.preprocessingVersion,
        processedAt: documentVersions.processedAt,
        createdAt: documentVersions.createdAt,
      })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, id))
      .orderBy(desc(documentVersions.versionNumber));
    return {
      ...doc,
      versions: versions.map((v) => ({
        ...v,
        isActive: v.id === doc.activeVersionId,
        downloadUrl: fileDownloadPath(doc.id, v.id),
      })),
    };
  }

  async create(
    dto: CreateDocumentDto,
    file: UploadedFileData,
    actorId: string | null,
    key?: string,
  ): Promise<{ id: string; versionId: string }> {
    const detected = detectFile(file.originalName, file.buffer);
    const documentId = randomUUID();
    const versionId = randomUUID();
    const documentKey = key ?? (await this.uniqueKey(slugify(dto.title)));
    const storagePath = await this.storage.save(documentId, versionId, detected.extension, file.buffer);

    await this.db.transaction(async (tx) => {
      await tx.insert(documents).values({
        id: documentId,
        key: documentKey,
        title: dto.title,
        description: dto.description,
        category: dto.category,
        createdBy: actorId,
      });
      await tx.insert(documentVersions).values({
        id: versionId,
        documentId,
        versionNumber: 1,
        fileName: file.originalName,
        mimeType: detected.mimeType,
        fileSize: file.buffer.length,
        sha256: createHash('sha256').update(file.buffer).digest('hex'),
        storagePath,
        uploadedBy: actorId,
      });
      await this.audit.record(
        { actorId, action: 'document.created', entityType: 'document', entityId: documentId, details: { title: dto.title } },
        tx,
      );
    });
    this.worker.kick();
    return { id: documentId, versionId };
  }

  async addVersion(documentId: string, file: UploadedFileData, actorId: string | null) {
    const [doc] = await this.db.select().from(documents).where(eq(documents.id, documentId));
    if (!doc) throw notFound('Dokument nicht gefunden.');
    const detected = detectFile(file.originalName, file.buffer);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');

    const [latest] = await this.db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.versionNumber))
      .limit(1);
    if (latest && latest.sha256 === sha256) {
      throw conflict(
        'DUPLICATE_VERSION',
        `Diese Datei ist identisch mit Version ${latest.versionNumber}. Es wurde keine neue Version angelegt.`,
      );
    }
    if (latest && (latest.status === 'PENDING' || latest.status === 'PROCESSING')) {
      throw conflict('VERSION_IN_PROGRESS', 'Die vorherige Version wird noch verarbeitet.');
    }

    const versionId = randomUUID();
    const versionNumber = (latest?.versionNumber ?? 0) + 1;
    const storagePath = await this.storage.save(documentId, versionId, detected.extension, file.buffer);
    await this.db.transaction(async (tx) => {
      await tx.insert(documentVersions).values({
        id: versionId,
        documentId,
        versionNumber,
        fileName: file.originalName,
        mimeType: detected.mimeType,
        fileSize: file.buffer.length,
        sha256,
        storagePath,
        uploadedBy: actorId,
      });
      await tx.update(documents).set({ updatedAt: new Date() }).where(eq(documents.id, documentId));
      await this.audit.record(
        { actorId, action: 'document.version.added', entityType: 'document', entityId: documentId, details: { versionNumber } },
        tx,
      );
    });
    this.worker.kick();
    return { id: documentId, versionId, versionNumber };
  }

  async update(id: string, dto: UpdateDocumentDto, actorId: string) {
    const [updated] = await this.db
      .update(documents)
      .set({ ...dto, updatedAt: new Date() })
      .where(eq(documents.id, id))
      .returning({ id: documents.id });
    if (!updated) throw notFound('Dokument nicht gefunden.');
    await this.audit.record({ actorId, action: 'document.updated', entityType: 'document', entityId: id, details: dto });
    return this.get(id);
  }

  async setStatus(id: string, status: 'ACTIVE' | 'ARCHIVED', actorId: string) {
    const [updated] = await this.db
      .update(documents)
      .set({ status, updatedAt: new Date() })
      .where(eq(documents.id, id))
      .returning({ id: documents.id });
    if (!updated) throw notFound('Dokument nicht gefunden.');
    await this.audit.record({
      actorId,
      action: status === 'ARCHIVED' ? 'document.archived' : 'document.activated',
      entityType: 'document',
      entityId: id,
    });
    return this.get(id);
  }

  /** Re-queues a FAILED version. Safe to repeat: processing replaces chunks transactionally. */
  async reprocess(documentId: string, versionId: string, actorId: string) {
    const [updated] = await this.db
      .update(documentVersions)
      .set({ status: 'PENDING', errorCode: null, errorMessage: null })
      .where(
        and(
          eq(documentVersions.id, versionId),
          eq(documentVersions.documentId, documentId),
          eq(documentVersions.status, 'FAILED'),
        ),
      )
      .returning({ id: documentVersions.id });
    if (!updated) {
      throw conflict(
        'NOT_REPROCESSABLE',
        'Nur fehlgeschlagene Versionen können erneut verarbeitet werden.',
      );
    }
    await this.audit.record({
      actorId,
      action: 'document.version.requeued',
      entityType: 'document',
      entityId: documentId,
      details: { versionId },
    });
    this.worker.kick();
    return this.get(documentId);
  }

  async getFile(documentId: string, versionId: string) {
    const [version] = await this.db
      .select()
      .from(documentVersions)
      .where(and(eq(documentVersions.id, versionId), eq(documentVersions.documentId, documentId)));
    if (!version) throw notFound('Datei nicht gefunden.');
    return { buffer: await this.storage.read(version.storagePath), fileName: version.fileName, mimeType: version.mimeType };
  }

  /** Full source chunk incl. document title, version and location (for the source panel). */
  async getChunk(chunkId: string) {
    const [row] = await this.db
      .select({
        id: chunks.id,
        content: chunks.content,
        heading: chunks.heading,
        chunkIndex: chunks.chunkIndex,
        pageStart: chunks.pageStart,
        pageEnd: chunks.pageEnd,
        lineStart: chunks.lineStart,
        lineEnd: chunks.lineEnd,
        documentId: documents.id,
        documentTitle: documents.title,
        documentStatus: documents.status,
        activeVersionId: documents.activeVersionId,
        versionId: documentVersions.id,
        versionNumber: documentVersions.versionNumber,
        fileName: documentVersions.fileName,
      })
      .from(chunks)
      .innerJoin(documentVersions, eq(documentVersions.id, chunks.documentVersionId))
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(eq(chunks.id, chunkId));
    if (!row) throw notFound('Quellenabschnitt nicht gefunden.');
    return {
      ...row,
      location: formatLocation(row),
      isCurrentVersion: row.activeVersionId === row.versionId,
      downloadUrl: fileDownloadPath(row.documentId, row.versionId),
    };
  }

  private async uniqueKey(base: string): Promise<string> {
    const rows = await this.db
      .select({ key: documents.key })
      .from(documents)
      .where(sql`${documents.key} = ${base} OR ${documents.key} LIKE ${base + '-%'}`);
    const taken = new Set(rows.map((r) => r.key));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  }
}
