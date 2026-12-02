import { defineConfig } from 'vitest/config';

/**
 * Live smoke tests against the real Gemini / OpenAI APIs. Never part of the default test run or
 * CI; each suite only executes with RUN_LIVE_TESTS=1 and its API key (`npm run test:live`).
 */
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/live/**/*.live-spec.ts'],
    testTimeout: 120_000,
  },
});
