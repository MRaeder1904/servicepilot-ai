import { eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chunks, documentVersions } from '../../src/database/schema.js';
import { DocumentProcessingService } from '../../src/documents/document-processing.service.js';
import { RetrievalService } from '../../src/retrieval/retrieval.service.js';
import { dataDir } from '../support/test-env.js';
import { ApiClient, createTestApp, createUser, login, resetDatabase, TestApp } from '../support/test-app.js';

const pdf = readFileSync(path.join(dataDir, 'knowledge/einzug-auszug.pdf'));
const scan = readFileSync(path.resolve(import.meta.dirname, '../fixtures/scan-ohne-text.pdf'));
const md = (body: string) => Buffer.from(body, 'utf8');

describe('Knowledge documents: processing, versions and searchability (DEMO mode)', () => {
  let t: TestApp;
  let admin: ApiClient;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.db);
    await createUser(t.db, 'admin@test.example', 'ADMIN');
    admin = await login(t.http, 'admin@test.example');
  });
  afterAll(() => t.close());

  const upload = async (name: string, content: Buffer, title: string) => {
    const res = await admin.upload('/api/documents', { name, content }, { title, category: 'ALLGEMEIN', description: 'Test' }).expect(201);
    return res.body as { id: string; versionId: string };
  };

  it('processes a PDF and keeps document title, version and page numbers on every chunk', async () => {
    const { id, versionId } = await upload('merkblatt.pdf', pdf, 'Merkblatt Einzug');
    let detail = (await admin.get(`/api/documents/${id}`).expect(200)).body;
    expect(detail.versions[0].status).toBe('PENDING');
    expect(detail.activeVersionId).toBeNull(); // not searchable before processing

    expect(await t.drain()).toBe(1);
    detail = (await admin.get(`/api/documents/${id}`).expect(200)).body;
    expect(detail.versions[0]).toMatchObject({ status: 'READY', pageCount: 3, isActive: true });
    expect(detail.activeVersionId).toBe(versionId);

    const rows = await t.db.select().from(chunks).where(eq(chunks.documentVersionId, versionId));
    expect(rows.length).toBe(3);
    expect(rows.map((r) => r.pageStart)).toEqual([1, 2, 3]);
    const kaution = rows.find((r) => r.content.includes('Mietkaution'))!;
    const chunk = (await admin.get(`/api/chunks/${kaution.id}`).expect(200)).body;
    expect(chunk).toMatchObject({ documentTitle: 'Merkblatt Einzug', versionNumber: 1, location: 'S. 3', isCurrentVersion: true });
    const file = await admin.get(chunk.downloadUrl).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
  });

  it('keeps line numbers for Markdown and text files', async () => {
    const { versionId } = await upload('regeln.md', md('# Regeln\n\nStand: heute\n\n## Fahrräder\n\nFahrräder gehören in den Fahrradkeller im Untergeschoss und nicht in das Treppenhaus des Hauses, weil es ein Fluchtweg ist.'), 'Regeln');
    await t.drain();
    const [row] = await t.db.select().from(chunks).where(eq(chunks.documentVersionId, versionId));
    expect(row).toMatchObject({ lineStart: 1, lineEnd: 7, pageStart: null, heading: 'Regeln > Fahrräder' });
  });

  it('marks scanned PDFs as failed with an understandable message and allows a controlled retry', async () => {
    const { id, versionId } = await upload('scan.pdf', scan, 'Eingescanntes Dokument');
    await t.drain();
    const detail = (await admin.get(`/api/documents/${id}`).expect(200)).body;
    expect(detail.versions[0]).toMatchObject({ status: 'FAILED', errorCode: 'PDF_NO_TEXT_LAYER', attempts: 1 });
    expect(detail.versions[0].errorMessage).toMatch(/keine auslesbare Textebene/);
    expect(detail.activeVersionId).toBeNull();

    await admin.post(`/api/documents/${id}/versions/${versionId}/reprocess`).expect(201);
    await t.drain();
    const again = (await admin.get(`/api/documents/${id}`).expect(200)).body;
    expect(again.versions[0]).toMatchObject({ status: 'FAILED', attempts: 2 });
    const count = await t.db.select({ n: sql<number>`count(*)::int` }).from(chunks).where(eq(chunks.documentVersionId, versionId));
    expect(count[0]!.n).toBe(0);
    // READY versions cannot be "reprocessed" via the API
    const ready = (await admin.get('/api/documents?search=Merkblatt').expect(200)).body.items[0];
    const readyDetail = (await admin.get(`/api/documents/${ready.id}`).expect(200)).body;
    await admin.post(`/api/documents/${ready.id}/versions/${readyDetail.versions[0].id}/reprocess`).expect(409);
  });

  it('re-processing a version never creates duplicate chunks', async () => {
    const { versionId } = await upload('idem.md', md('# Idempotenz\n\n' + 'Dieser Absatz wird mehrfach verarbeitet und darf nur einmal vorkommen. '.repeat(30)), 'Idempotenz');
    await t.drain();
    const before = await t.db.select({ n: sql<number>`count(*)::int` }).from(chunks).where(eq(chunks.documentVersionId, versionId));
    await t.db.update(documentVersions).set({ status: 'PROCESSING' }).where(eq(documentVersions.id, versionId));
    await t.app.get(DocumentProcessingService).process(versionId);
    const after = await t.db.select({ n: sql<number>`count(*)::int` }).from(chunks).where(eq(chunks.documentVersionId, versionId));
    expect(before[0]!.n).toBeGreaterThan(1);
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('searches only the active, successfully processed version of active documents', async () => {
    const retrieval = t.app.get(RetrievalService);
    const { id } = await upload('waschkueche.md', md('# Waschküche\n\nDie Waschküche ist montags bis samstags von 8 bis 18 Uhr geöffnet. Zitronenfalter mögen Lavendel.'), 'Waschküche');
    await t.drain();
    let result = await retrieval.retrieve('Wann ist die Waschküche geöffnet? Zitronenfalter');
    expect(result.chunks.some((c) => c.content.includes('Zitronenfalter'))).toBe(true);

    // A new version replaces the old content once it is processed.
    await admin.upload(`/api/documents/${id}/versions`, { name: 'waschkueche.md', content: md('# Waschküche\n\nDie Waschküche ist täglich von 7 bis 20 Uhr geöffnet. Schwalbenschwanz bevorzugt Fenchel.') }).expect(201);
    result = await retrieval.retrieve('Zitronenfalter Lavendel');
    expect(result.chunks.some((c) => c.content.includes('Zitronenfalter'))).toBe(true); // v2 still pending -> v1 stays active
    await t.drain();
    result = await retrieval.retrieve('Zitronenfalter Lavendel Schwalbenschwanz');
    expect(result.chunks.some((c) => c.content.includes('Zitronenfalter'))).toBe(false);
    expect(result.chunks.find((c) => c.content.includes('Schwalbenschwanz'))?.versionNumber).toBe(2);

    // Identical upload is rejected instead of creating a duplicate version.
    const dup = await admin.upload(`/api/documents/${id}/versions`, { name: 'w.md', content: md('# Waschküche\n\nDie Waschküche ist täglich von 7 bis 20 Uhr geöffnet. Schwalbenschwanz bevorzugt Fenchel.') }).expect(409);
    expect(dup.body.code).toBe('DUPLICATE_VERSION');

    // Archived documents are not searchable.
    await admin.post(`/api/documents/${id}/archive`).expect(201);
    result = await retrieval.retrieve('Schwalbenschwanz Fenchel');
    expect(result.chunks).toHaveLength(0);
    await admin.post(`/api/documents/${id}/activate`).expect(201);
    result = await retrieval.retrieve('Schwalbenschwanz Fenchel');
    expect(result.chunks.length).toBeGreaterThan(0);
  });

  it('returns an empty result (no basis) for unrelated queries', async () => {
    const result = await t.app.get(RetrievalService).retrieve('Quantenchromodynamik Gluonen');
    expect(result.method).toBe('FULLTEXT');
    expect(result.chunks).toEqual([]);
  });

  it('validates uploads by content and size', async () => {
    const fake = await admin.upload('/api/documents', { name: 'fake.pdf', content: md('kein pdf') }, { title: 'Fake', category: 'ALLGEMEIN' }).expect(422);
    expect(fake.body.code).toBe('FILE_CONTENT_MISMATCH');
    const type = await admin.upload('/api/documents', { name: 'x.docx', content: md('x') }, { title: 'Docx', category: 'ALLGEMEIN' }).expect(422);
    expect(type.body.code).toBe('UNSUPPORTED_FILE_TYPE');
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 'a');
    await admin.upload('/api/documents', { name: 'big.txt', content: big }, { title: 'Groß', category: 'ALLGEMEIN' }).expect(413);
    const noTitle = await admin.upload('/api/documents', { name: 'x.md', content: md('# x') }, { category: 'ALLGEMEIN' }).expect(400);
    expect(noTitle.body.code).toBe('VALIDATION_FAILED');
  });
});
