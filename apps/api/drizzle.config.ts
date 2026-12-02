import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://servicepilot:servicepilot@localhost:5432/servicepilot',
  },
  strict: true,
  verbose: true,
});
