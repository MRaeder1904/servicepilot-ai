import { eq, sql } from 'drizzle-orm';
import { EmbeddingIndexService } from '../../src/ai/embedding-index.service.js';
import { PREPROCESSING_VERSION } from '../../src/config/app-config.js';
import { chunkEmbeddings, chunks, embeddingSpaces } from '../../src/database/schema.js';
import { RetrievalService } from '../../src/retrieval/retrieval.service.js';
import { FakeEmbeddingProvider } from '../support/fake-providers.js';
import { ApiClient, createTestApp, createUser, login, resetDatabase, TestApp } from '../support/test-app.js';

/**
 * REAL-mode retrieval with a controlled embedding adapter against real pgvector:
 * embeddings are stored with their space, cosine search works, other spaces are ignored.
 */
describe('Vector retrieval with pgvector (REAL mode, test embedding adapter)', () => {
  let t: TestApp;
  let admin: ApiClient;
  const embedding = new FakeEmbeddingProvider();

  beforeAll(async () => {
    t = await createTestApp({
      env: { AI_MODE: 'real', GEMINI_API_KEY: 'unused-in-tests', RETRIEVAL_MIN_SIMILARITY: '0.2' },
      embedding,
      llm: null,
    });
    await resetDatabase(t.db);
    await createUser(t.db, 'admin@test.example', 'ADMIN');
    admin = await login(t.http, 'admin@test.example');
    for (const [title, text] of [
      ['Müll', '# Müll\n\nDie Biotonne wird jeden Donnerstag geleert. Altglas gehört in den Glascontainer am Birkenweg.'],
      ['Heizung', '# Heizung\n\nBei Heizungsausfall im Winter rufen Sie den Notdienst. Heizkörper bitte nicht verdecken.'],
    ]) {
      await admin.upload('/api/documents', { name: `${title}.md`, content: Buffer.from(text!) }, { title: title!, category: 'ALLGEMEIN' }).expect(201);
    }
    await t.drain();
  });
  afterAll(() => t.close());

  it('stores embeddings with provider, model, dimension and preprocessing version', async () => {
    const [space] = await t.db.select().from(embeddingSpaces);
    expect(space).toMatchObject({ provider: 'test', model: 'fake-embedding', dimension: 64, preprocessingVersion: PREPROCESSING_VERSION, inputFormatVersion: 'test-bow-v1' });
    const rows = await t.db.select({ n: sql<number>`count(*)::int` }).from(chunkEmbeddings).where(eq(chunkEmbeddings.spaceId, space!.id));
    const total = await t.db.select({ n: sql<number>`count(*)::int` }).from(chunks);
    expect(rows[0]!.n).toBe(total[0]!.n);
    const coverage = await t.app.get(EmbeddingIndexService).coverage();
    expect(coverage).toMatchObject({ embeddedChunks: total[0]!.n, searchableChunks: total[0]!.n });
  });

  it('finds the semantically closest chunk via cosine distance', async () => {
    const result = await t.app.get(RetrievalService).retrieve('Wann wird die Biotonne geleert?');
    expect(result.method).toBe('VECTOR');
    expect(result.chunks[0]!.documentTitle).toBe('Müll');
    expect(result.chunks[0]!.score).toBeGreaterThan(0.2);
  });

  it('never compares vectors from another embedding space', async () => {
    // Insert a foreign space (different model AND dimension) with an embedding that would
    // match the query perfectly if spaces were mixed.
    const [foreign] = await t.db
      .insert(embeddingSpaces)
      .values({ provider: 'other', model: 'other-model', dimension: 3, preprocessingVersion: PREPROCESSING_VERSION, inputFormatVersion: 'x' })
      .returning();
    const [heating] = await t.db.select({ id: chunks.id }).from(chunks).where(sql`${chunks.content} LIKE '%Heizungsausfall%'`);
    await t.db.insert(chunkEmbeddings).values({ chunkId: heating!.id, spaceId: foreign!.id, dimension: 3, embedding: [1, 0, 0] });

    const result = await t.app.get(RetrievalService).retrieve('Biotonne Donnerstag');
    expect(result.embeddingSpaceId).not.toBe(foreign!.id);
    expect(result.chunks[0]!.documentTitle).toBe('Müll'); // no error from mixed dimensions, no cross-space match
  });

  it('enforces the stored dimension at database level', async () => {
    const [space] = await t.db.select().from(embeddingSpaces).where(eq(embeddingSpaces.model, 'fake-embedding'));
    const [any] = await t.db.select({ id: chunks.id }).from(chunks).limit(1);
    await expect(
      t.db.insert(chunkEmbeddings).values({ chunkId: any!.id, spaceId: space!.id, dimension: 64, embedding: [1, 2, 3] }),
    ).rejects.toThrow();
  });

  it('discards weak matches below the similarity threshold', async () => {
    const result = await t.app.get(RetrievalService).retrieve('Quantenphysik Teleskop Raumfahrt');
    expect(result.chunks).toEqual([]);
    expect(result.threshold).toBe(0.2);
  });

  it('index:real is idempotent and only embeds missing chunks', async () => {
    const before = embedding.calls;
    const result = await t.app.get(EmbeddingIndexService).indexMissing();
    expect(result).toEqual({ indexed: 0, total: 0 });
    expect(embedding.calls).toBe(before);
  });
});
