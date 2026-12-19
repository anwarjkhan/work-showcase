import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  dialect: 'postgresql',
  schema: './lib/db/schema/index.ts',
  out: './lib/db/migrations',
  dbCredentials: { url: process.env.DATABASE_URL ?? `postgres://di:di@localhost:${process.env.DI_DB_PORT ?? '55432'}/delivery_intel_dev` },
});
