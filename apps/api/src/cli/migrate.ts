import { loadLocalEnvFile } from '../config/load-env.js';
import { runMigrations } from '../database/migrate.js';
import { runCli } from './context.js';

await runCli(async () => {
  loadLocalEnvFile();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL fehlt.');
  await runMigrations(url);
  console.log('Migrationen angewendet.');
});
