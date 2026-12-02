import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb, createPool } from './database.module.js';

/** Applies all versioned SQL migrations from apps/api/drizzle (idempotent). */
export async function runMigrations(connectionString: string): Promise<void> {
  const pool = createPool(connectionString);
  try {
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle') });
  } finally {
    await pool.end();
  }
}
