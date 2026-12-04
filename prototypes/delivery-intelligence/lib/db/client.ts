/** Database connection from `DATABASE_URL`. Server and script use only; the static app never imports this. */
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  db: Database;
  /** Ends the connection pool. */
  close: () => Promise<void>;
}

export function createDb(url: string | undefined = process.env.DATABASE_URL): DbHandle {
  if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env, or export DATABASE_URL, and run `npm run db:up`.');
  const pool = new Pool({ connectionString: url });
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}
