import pg from 'pg';
import { loadLocalEnvFile } from '../../src/config/load-env.js';
import { runMigrations } from '../../src/database/migrate.js';
import { testDatabaseUrl } from './test-env.js';

/**
 * Prepares a dedicated test database on the real PostgreSQL/pgvector instance:
 * creates it if needed, drops all objects and applies the versioned migrations.
 */
export default async function setup(): Promise<void> {
  loadLocalEnvFile();
  const url = new URL(testDatabaseUrl());
  const dbName = url.pathname.slice(1);
  if (!/^[a-z0-9_]+_test$/.test(dbName)) {
    throw new Error(`Refusing to reset "${dbName}": test database names must end with "_test".`);
  }

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await client.end();
  await runMigrations(url.toString());
}
