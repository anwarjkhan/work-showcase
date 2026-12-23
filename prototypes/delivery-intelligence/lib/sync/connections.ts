/**
 * The two dedicated connections of a Jira run (packet 12, 2.1).
 *
 * - `lock` holds the session-level project locks for the whole run and writes the run's record outside the data
 *   transaction. Each of its statements is its own transaction.
 * - `data` runs the data transactions. Its main transaction writes the run's final status as its last statement,
 *   so the data and the status commit together.
 *
 * The keepalive settings are server-side, so the server notices a lost client in about a minute (30 + 3 x 10
 * seconds) and drops its locks. The `pg` keepalive options only let the client notice a dead server.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';
import type { Database } from '@/lib/db/client';
import * as schema from '@/lib/db/schema';
import { JiraError } from './jira/errors';
import { unlockAll } from './locks';

export interface RunConnections {
  lock: PoolClient;
  lockDb: Database;
  /** The server's process id of the lock connection: `assertProjectLocks` asks `pg_locks` who holds the project locks. */
  lockPid: number;
  data: PoolClient;
  dataDb: Database;
  /** Unlocks everything on `lock`, then releases both. Destroys a connection that saw an error. */
  release(error?: unknown): Promise<void>;
}

/** `idle_session_timeout` (Postgres 14 and later) ends a session that sits outside a transaction, which is where the lock connection is for the whole run, so a firm default of it would free the locks. 0 overrides it. */
const BOTH = ['SET tcp_keepalives_idle = 30', 'SET tcp_keepalives_interval = 10', 'SET tcp_keepalives_count = 3', 'SET idle_session_timeout = 0'];
/** The data transaction waits through whole client calls that can last hours, so no fixed limit is safe. 0 overrides the database's own default. */
const DATA_ONLY = ['SET idle_in_transaction_session_timeout = 0'];
/** The lock connection is in a transaction only for a budget reservation, which lasts milliseconds. */
const LOCK_ONLY = ["SET idle_in_transaction_session_timeout = '1min'"];
const RESET = [
  'tcp_keepalives_idle',
  'tcp_keepalives_interval',
  'tcp_keepalives_count',
  'application_name',
  'idle_session_timeout',
  'idle_in_transaction_session_timeout',
];

/** `direct` or `session-pooler`. Session advisory locks cannot work behind a transaction pooler. */
export function readDbConnection(env: Readonly<Record<string, string | undefined>> = process.env): 'direct' | 'session-pooler' {
  const value = (env.SYNC_DB_CONNECTION ?? '').trim();
  if (value === '' || value === 'direct') return 'direct';
  if (value === 'session-pooler') return 'session-pooler';
  throw new JiraError('SYNC_DB_CONNECTION is not valid. Session advisory locks need a direct connection or session pooling.');
}

export async function openRunConnections(pool: Pool, runId: string): Promise<RunConnections> {
  const taken: PoolClient[] = [];
  const failed = new Set<PoolClient>();
  // A lost connection raises an event, and Node ends the process when nobody listens for it. The failure is not
  // hidden: the next query on that connection is refused, and the connection is destroyed, not returned to the pool.
  const listeners = new Map<PoolClient, () => void>();
  function take(client: PoolClient) {
    const listener = () => void failed.add(client);
    client.on('error', listener);
    listeners.set(client, listener);
    taken.push(client);
    return client;
  }
  function discard() {
    for (const client of taken) {
      client.removeListener('error', listeners.get(client)!);
      client.on('error', () => {});
      client.release(true);
    }
  }
  let lock: PoolClient, data: PoolClient;
  let lockPid: number;
  try {
    lock = take(await pool.connect());
    data = take(await pool.connect());
    // The run's id in the name makes `pg_stat_activity` readable during an incident.
    const name = `SET application_name = '${('di-sync:' + runId).replace(/[^A-Za-z0-9:_-]/g, '')}'`;
    for (const text of [...BOTH, name, ...LOCK_ONLY]) await lock.query(text);
    for (const text of [...BOTH, name, ...DATA_ONLY]) await data.query(text);
    lockPid = (await lock.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;
  } catch (e) {
    discard();
    throw e;
  }
  let released = false;
  return {
    lock,
    lockDb: drizzle(lock, { schema }),
    lockPid,
    data,
    dataDb: drizzle(data, { schema }),
    async release(error) {
      if (released) return;
      released = true;
      const destroy = new Set<PoolClient>(error === undefined ? failed : taken);
      for (const client of failed) destroy.add(client);
      for (const client of [lock, data]) {
        if (destroy.has(client)) continue;
        try {
          if (client === lock) await unlockAll(drizzle(client, { schema }));
          // Never leave a session setting on a connection that goes back to the pool.
          for (const name of RESET) await client.query('RESET ' + name);
        } catch {
          destroy.add(client);
        }
      }
      for (const client of taken) {
        client.removeListener('error', listeners.get(client)!);
        // A destroyed connection can still raise a late event, and nobody would listen for it.
        if (destroy.has(client)) client.on('error', () => {});
        client.release(destroy.has(client));
      }
    },
  };
}
