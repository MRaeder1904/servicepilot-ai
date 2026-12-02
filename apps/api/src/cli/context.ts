import 'reflect-metadata';
import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadLocalEnvFile } from '../config/load-env.js';

/** Creates a Nest application context (no HTTP server, no background worker) for CLI tasks. */
export async function createCliContext(overrides: Record<string, string> = {}): Promise<INestApplicationContext> {
  loadLocalEnvFile();
  Object.assign(process.env, { WORKER_ENABLED: 'false', ...overrides });
  const { AppModule } = await import('../app.module.js');
  return NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
}

export async function runCli(task: () => Promise<void>): Promise<void> {
  try {
    await task();
    process.exit(0);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
