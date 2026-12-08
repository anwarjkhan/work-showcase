/**
 * drizzle-kit configuration.
 *
 * - `schema` is the single source of truth for the database (lib/db/schema).
 * - `out` is where `npm run db:generate` writes SQL migrations. They are committed,
 *   reviewed in the pull request, and never edited after they have run anywhere.
 * - DATABASE_URL_MIGRATE connects as the di_owner role. Locally it points at the
 *   Docker database from docker-compose.yml; elsewhere it comes from the secret store.
 */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './lib/db/schema/index.ts',
  out: './lib/db/migrations',
  schemaFilter: ['raw', 'core', 'app', 'sync'],
  strict: true,
  verbose: true,
  dbCredentials: {
    url: process.env.DATABASE_URL_MIGRATE ?? 'postgres://di_owner:localdev@localhost:5432/delivery_intel_dev',
  },
});
