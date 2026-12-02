import os from 'node:os';
import path from 'node:path';

export function testDatabaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? 'postgres://servicepilot:servicepilot@localhost:5432/servicepilot_test';
}

export const uploadDir = path.join(os.tmpdir(), 'servicepilot-test-uploads');
export const dataDir = path.resolve(import.meta.dirname, '../../../../data');

/** Environment for integration tests. The background worker is off; tests drain the queue explicitly. */
export function testEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl(),
    UPLOAD_DIR: uploadDir,
    DATA_DIR: dataDir,
    AI_MODE: 'demo',
    DEMO_ACCOUNTS_ENABLED: 'false',
    WORKER_ENABLED: 'false',
    SWAGGER_ENABLED: 'false',
    CHUNK_SIZE: '900',
    CHUNK_OVERLAP: '150',
    // Fixed thresholds: tests check retrieval logic, not the calibration of the demo data.
    RETRIEVAL_MIN_FTS_RANK: '0.05',
    ...overrides,
  };
}
