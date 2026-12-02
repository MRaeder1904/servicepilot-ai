import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ANSWERABILITY, CATEGORIES } from '../analysis/analysis.schema.js';
import { AppConfig } from '../config/app-config.js';
import { DB, type Database } from '../database/database.module.js';
import { evalCases } from '../database/schema.js';

const datasetSchema = z.object({
  version: z.string().min(1),
  description: z.string().optional(),
  cases: z
    .array(
      z.object({
        key: z.string().min(1).max(40),
        split: z.enum(['DEV', 'TEST']),
        subject: z.string().min(1),
        message: z.string().min(1),
        customerName: z.string().nullable().optional(),
        building: z.string().nullable().optional(),
        unit: z.string().nullable().optional(),
        expected: z.object({
          category: z.enum(CATEGORIES),
          documents: z.array(z.string()),
          answerability: z.enum(ANSWERABILITY),
          points: z.array(z.string()),
        }),
        tags: z.array(z.string()).default([]),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});
export type Dataset = z.infer<typeof datasetSchema>;
export type EvalSplit = 'DEV' | 'TEST' | 'ALL';

/**
 * Versioned evaluation dataset (data/eval/dataset.json). The file is the source of truth;
 * the seed mirrors it into eval_cases. Reference data (expected category, documents,
 * answerability, points) is only used for scoring and never given to the generator.
 */
@Injectable()
export class DatasetService {
  private cached: Dataset | null = null;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: AppConfig,
  ) {}

  load(): Dataset {
    if (!this.cached) {
      const file = path.join(this.config.dataDir, 'eval', 'dataset.json');
      this.cached = datasetSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    }
    return this.cached;
  }

  async currentVersion(): Promise<string> {
    return this.load().version;
  }

  /** Mirrors the dataset file into the database (idempotent upsert). */
  async sync(): Promise<number> {
    const dataset = this.load();
    for (const c of dataset.cases) {
      const values = {
        datasetVersion: dataset.version,
        caseKey: c.key,
        split: c.split,
        subject: c.subject,
        message: c.message,
        customerName: c.customerName ?? null,
        building: c.building ?? null,
        unit: c.unit ?? null,
        expectedCategory: c.expected.category,
        expectedDocumentKeys: c.expected.documents,
        expectedAnswerability: c.expected.answerability,
        expectedPoints: c.expected.points,
        tags: c.tags,
        notes: c.notes ?? null,
      };
      await this.db
        .insert(evalCases)
        .values(values)
        .onConflictDoUpdate({ target: [evalCases.datasetVersion, evalCases.caseKey], set: values });
    }
    return dataset.cases.length;
  }

  async cases(split: EvalSplit) {
    const version = await this.currentVersion();
    return this.db
      .select()
      .from(evalCases)
      .where(and(eq(evalCases.datasetVersion, version), split === 'ALL' ? undefined : eq(evalCases.split, split)))
      .orderBy(asc(evalCases.split), asc(evalCases.caseKey));
  }

  async summary() {
    const version = await this.currentVersion();
    const rows = await this.db
      .select({ split: evalCases.split, category: evalCases.expectedCategory, n: sql<number>`count(*)::int` })
      .from(evalCases)
      .where(eq(evalCases.datasetVersion, version))
      .groupBy(evalCases.split, evalCases.expectedCategory);
    const bySplit = { DEV: 0, TEST: 0 };
    const byCategory: Record<string, number> = {};
    for (const r of rows) {
      bySplit[r.split] += r.n;
      byCategory[r.category] = (byCategory[r.category] ?? 0) + r.n;
    }
    return { version, total: bySplit.DEV + bySplit.TEST, bySplit, byCategory, cases: await this.cases('ALL') };
  }
}
