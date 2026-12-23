/** Database connection from `DATABASE_URL`. Server and script use only; the static app never imports this. */
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  db: Database;
  /** The pool behind `db`. A Jira run takes its two dedicated connections from it. */
  pool: Pool;
  /** A connection of its own, for a lock that must outlive a transaction. The caller releases it. */
  connect: () => Promise<PoolClient>;
  /** Ends the connection pool. */
  close: () => Promise<void>;
}

export function createDb(url: string | undefined = process.env.DATABASE_URL): DbHandle {
  if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env, or export DATABASE_URL, and run `npm run db:up`.');
  const pool = new Pool({ connectionString: url });
  // A lost connection also raises an event, and Node ends the process when nobody listens for it. The failure is not
  // hidden: the next query on that connection is refused. The pool listens only while a connection is idle.
  pool.on('error', () => {});
  pool.on('connect', (client) => client.on('error', () => {}));
  return { db: drizzle(pool, { schema }), pool, connect: () => pool.connect(), close: () => pool.end() };
}
