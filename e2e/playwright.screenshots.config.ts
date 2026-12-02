import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config';

/** README screenshots (`npm run screenshots`): separate from the E2E suite, never run in CI. */
export default defineConfig({
  ...baseConfig,
  testDir: './screenshots',
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 90_000 },
  reporter: [['list']],
  projects: [
    {
      name: 'screenshots',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    },
  ],
});
