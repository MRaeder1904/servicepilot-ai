import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { EmbeddingIndexService } from '../ai/embedding-index.service.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { formatLocation } from '../documents/documents.service.js';

export type RetrievalMethod = 'FULLTEXT' | 'VECTOR';

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentKey: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  content: string;
  heading: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  lineStart: number | null;
  lineEnd: number | null;
  location: string;
  score: number;
  rank: number;
}

export interface RetrievalResult {
  method: RetrievalMethod;
  chunks: RetrievedChunk[];
  /** Candidates before the score threshold was applied. */
  candidateCount: number;
  discardedBelowThreshold: number;
  threshold: number;
  topK: number;
  topScore: number | null;
  embeddingSpaceId: string | null;
  /** REAL mode: searchable chunks vs. chunks embedded in the current space. */
  coverage: { embedded: number; searchable: number } | null;
}

/** Minimal German stop word list for building the OR full-text query (Postgres removes more). */
const STOPWORDS = new Set(
  'aber alle als also am an auch auf aus bei bin bis bitte da damit dann das dass dem den der des die dies diese diesem dieser doch dort du durch ein eine einem einen einer es für gibt habe haben hallo hat ich ihr ihre ihnen im in ist ja jetzt kann können mal man mein meine meinem meiner mich mir mit muss nach nicht noch nun nur ob oder ohne sehr sich sie sind so über um und uns unser unsere vom von vor war was weil wenn wie wir wird wo wurde zu zum zur guten tag freundlichen grüßen danke vielen dank liebe lieber geehrte geehrter damen herren'.split(
    ' ',
  ),
);

/** Query words are truncated to this many characters and matched as prefixes. */
export const FTS_PREFIX_LENGTH = 6;

/**
 * Builds a safe tsquery string "w1:* | w2:* | …" from free text (letters/digits only).
 * German compounds ("Schlüsselbund", "Wohnungsschlüssel") rarely match exactly, so words are
 * truncated and matched as prefixes – a deliberate recall/precision trade-off for the DEMO
 * retriever (calibrated on the DEV split only).
 */
export function buildOrTsQuery(text: string): string | null {
  const words = (text.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(
    (w) => !STOPWORDS.has(w),
  );
  const prefixes = [...new Set(words.map((w) => w.slice(0, FTS_PREFIX_LENGTH)))].slice(0, 40);
  return prefixes.length ? prefixes.map((p) => `${p}:*`).join(' | ') : null;
}

interface ChunkRow {
  chunk_id: string;
  document_id: string;
  document_key: string;
  document_title: string;
  version_id: string;
  version_number: number;
  content: string;
  heading: string | null;
  page_start: number | null;
  page_end: number | null;
  line_start: number | null;
  line_end: number | null;
  score: number;
  [key: string]: unknown;
}

/**
 * Only chunks of searchable versions are considered:
 * document ACTIVE (not archived) AND version is the document's active version AND READY.
 */
const SEARCHABLE_JOIN = sql`
  JOIN document_versions v ON v.id = c.document_version_id AND v.status = 'READY'
  JOIN documents d ON d.id = v.document_id AND d.active_version_id = v.id AND d.status = 'ACTIVE'
`;

@Injectable()
export class RetrievalService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
    private readonly embeddings: EmbeddingIndexService,
  ) {}

  async retrieve(queryText: string): Promise<RetrievalResult> {
    return this.config.mode === 'REAL' ? this.vectorSearch(queryText) : this.fullTextSearch(queryText);
  }

  /** DEMO: PostgreSQL full-text search (german config), ranked with ts_rank_cd normalised to 0..1. */
  async fullTextSearch(queryText: string): Promise<RetrievalResult> {
    const { topK, minFtsRank } = this.config.retrieval;
    const tsQuery = buildOrTsQuery(queryText);
    const empty: RetrievalResult = {
      method: 'FULLTEXT',
      chunks: [],
      candidateCount: 0,
      discardedBelowThreshold: 0,
      threshold: minFtsRank,
      topK,
      topScore: null,
      embeddingSpaceId: null,
      coverage: null,
    };
    if (!tsQuery) return empty;

    const result = await this.db.execute<ChunkRow>(sql`
      SELECT c.id AS chunk_id, d.id AS document_id, d.key AS document_key, d.title AS document_title,
             v.id AS version_id, v.version_number, c.content, c.heading,
             c.page_start, c.page_end, c.line_start, c.line_end,
             ts_rank_cd(c.tsv, q, 32)::float8 AS score
        FROM chunks c ${SEARCHABLE_JOIN},
             to_tsquery('german', ${tsQuery}) q
       WHERE c.tsv @@ q
       ORDER BY score DESC, c.id
       LIMIT ${topK * 3}
    `);
    return this.finish(empty, result.rows, minFtsRank);
  }

  /** REAL: exact cosine search with pgvector inside the current embedding space only. */
  async vectorSearch(queryText: string): Promise<RetrievalResult> {
    const { topK, minSimilarity } = this.config.retrieval;
    const space = await this.embeddings.currentSpace();
    const provider = this.embeddings.requireProvider();
    const coverage = await this.embeddings.coverage();
    const base: RetrievalResult = {
      method: 'VECTOR',
      chunks: [],
      candidateCount: 0,
      discardedBelowThreshold: 0,
      threshold: minSimilarity,
      topK,
      topScore: null,
      embeddingSpaceId: space!.id,
      coverage: { embedded: coverage.embeddedChunks, searchable: coverage.searchableChunks },
    };
    const queryVector = await provider.embedQuery(queryText);
    const vectorLiteral = `[${queryVector.join(',')}]`;

    // Exact (sequential) scan – adequate for a few thousand chunks. An HNSW index would be a
    // per-space partial expression index and is only worth it for much larger corpora.
    const result = await this.db.execute<ChunkRow>(sql`
      SELECT c.id AS chunk_id, d.id AS document_id, d.key AS document_key, d.title AS document_title,
             v.id AS version_id, v.version_number, c.content, c.heading,
             c.page_start, c.page_end, c.line_start, c.line_end,
             (1 - (ce.embedding <=> ${vectorLiteral}::vector))::float8 AS score
        FROM chunk_embeddings ce
        JOIN chunks c ON c.id = ce.chunk_id
        ${SEARCHABLE_JOIN}
       WHERE ce.space_id = ${space!.id}::uuid
       ORDER BY ce.embedding <=> ${vectorLiteral}::vector, c.id
       LIMIT ${topK * 3}
    `);
    return this.finish(base, result.rows, minSimilarity);
  }

  private finish(base: RetrievalResult, rows: ChunkRow[], threshold: number): RetrievalResult {
    const above = rows.filter((r) => r.score >= threshold);
    const selected = above.slice(0, base.topK);
    return {
      ...base,
      candidateCount: rows.length,
      discardedBelowThreshold: rows.length - above.length,
      topScore: rows[0]?.score ?? null,
      chunks: selected.map((r, i) => {
        const loc = {
          pageStart: r.page_start,
          pageEnd: r.page_end,
          lineStart: r.line_start,
          lineEnd: r.line_end,
        };
        return {
          chunkId: r.chunk_id,
          documentId: r.document_id,
          documentKey: r.document_key,
          documentTitle: r.document_title,
          versionId: r.version_id,
          versionNumber: r.version_number,
          content: r.content,
          heading: r.heading,
          ...loc,
          location: formatLocation(loc),
          score: Math.round(r.score * 10000) / 10000,
          rank: i + 1,
        };
      }),
    };
  }
}
