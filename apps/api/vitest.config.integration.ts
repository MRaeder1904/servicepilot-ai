import { defineConfig } from 'vitest/config';

/**
 * Integration tests against a real PostgreSQL + pgvector instance (TEST_DATABASE_URL,
 * default: servicepilot_test on localhost:5432 – start it with `npm run dev:db`).
 * Files run sequentially because they share one database.
 */
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.int-spec.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
