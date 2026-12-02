import { defineConfig } from 'vitest/config';

/** Unit tests: pure logic, no database, no network. */
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts'],
  },
});
