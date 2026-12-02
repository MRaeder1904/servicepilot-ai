import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Loads the project-level .env for local development (outside Docker).
 * Variables that are already set in the environment take precedence.
 */
export function loadLocalEnvFile(): void {
  const file = path.resolve(import.meta.dirname, '../../../../.env');
  if (!existsSync(file)) return;
  const before = { ...process.env };
  process.loadEnvFile(file);
  for (const [key, value] of Object.entries(before)) {
    if (value !== undefined) process.env[key] = value;
  }
}
