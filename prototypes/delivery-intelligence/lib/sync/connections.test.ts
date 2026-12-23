import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@/lib/db/schema';
import { JiraError } from './jira/errors';
import { openRunConnections, readDbConnection } from './connections';
import { takeWriterLock, tryFeedLock, tryProjectLock, unlockAll, writerLockWaiters } from './locks';
import { openScratch, type Scratch } from './test-db';

describe('L12 SYNC_DB_CONNECTION', () => {
  it('is direct by default, and session-pooler is allowed', () => {
    expect(readDbConnection({})).toBe('direct');
    expect(readDbConnection({ SYNC_DB_CONNECTION: '' })).toBe('direct');
    expect(readDbConnection({ SYNC_DB_CONNECTION: 'direct' })).toBe('direct');
    expect(readDbConnection({ SYNC_DB_CONNECTION: 'session-pooler' })).toBe('session-pooler');
  });
  it.each(['transaction-pooler', 'foo', 'Direct', 'session_pooler'])('refuses %s, naming the variable and why', (value) => {
    expect(() => readDbConnection({ SYNC_DB_CONNECTION: value })).toThrow(JiraError);
    expect(() => readDbConnection({ SYNC_DB_CONNECTION: value })).toThrow(/SYNC_DB_CONNECTION.*direct connection or session pooling/);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('the two connections of a run', () => {
  let scratch: Scratch;
  // A pool that nothing listens to: the only listeners are the ones openRunConnections adds.
  let pool: pg.Pool;
  beforeAll(async () => {
    scratch = await openScratch('di_conn_');
    pool = new pg.Pool({ connectionString: scratch.url, max: 6 });
  }, 60000);
  afterAll(async () => {
    await pool?.end();
    await scratch?.close();
  }, 30000);

  const show = async (client: pg.PoolClient, name: string) => (await client.query<Record<string, string>>('show ' + name)).rows[0]![name]!;
  const backends = async (names: string) =>
    (await scratch.admin.query<{ n: number }>(`select count(*)::int n from pg_stat_activity where datname=$1 and application_name=$2`, [scratch.name, names]))
      .rows[0]!.n;

  it('L11 sets the keepalives on both, no idle limit on data and one minute on lock, whatever the database says', async () => {
    await scratch.admin.query(`alter database ${scratch.name} set idle_in_transaction_session_timeout = '5min'`);
    try {
      const conns = await openRunConnections(pool, 'run-1');
      try {
        for (const client of [conns.lock, conns.data]) {
          expect(await show(client, 'tcp_keepalives_idle')).toMatch(/^30(s)?$/);
          expect(await show(client, 'tcp_keepalives_interval')).toMatch(/^10(s)?$/);
          expect(await show(client, 'tcp_keepalives_count')).toBe('3');
          expect(await show(client, 'application_name')).toBe('di-sync:run-1');
          expect(await show(client, 'idle_session_timeout')).toBe('0');
        }
        expect(await show(conns.data, 'idle_in_transaction_session_timeout')).toBe('0');
        expect(await show(conns.lock, 'idle_in_transaction_session_timeout')).toBe('1min');
        // They are two connections of the pool.
        const pids = await Promise.all([conns.lock, conns.data].map(async (c) => (await c.query('select pg_backend_pid() p')).rows[0].p));
        expect(new Set(pids).size).toBe(2);
        // drizzle works over each.
        expect((await conns.lockDb.execute(sql`select 1 as one`)).rows[0]).toEqual({ one: 1 });
        expect((await conns.dataDb.execute(sql`select 2 as two`)).rows[0]).toEqual({ two: 2 });
      } finally {
        await conns.release();
      }
    } finally {
      await scratch.admin.query(`alter database ${scratch.name} reset idle_in_transaction_session_timeout`);
    }
  });

  it('puts every session setting back before a connection returns to the pool', async () => {
    // The data connection and the lock connection come back, so look at both: take two clients.
    await scratch.admin.query(`alter database ${scratch.name} set idle_session_timeout = '1h'`);
    try {
      await pool.end().catch(() => {});
      pool = new pg.Pool({ connectionString: scratch.url, max: 6 });
      const conns = await openRunConnections(pool, 'run-2');
      await conns.release();
      const both = [await pool.connect(), await pool.connect()];
      try {
        for (const again of both) {
          expect(await show(again, 'application_name')).not.toMatch(/^di-sync/);
          expect(await show(again, 'tcp_keepalives_idle')).not.toMatch(/^30/);
          expect(await show(again, 'tcp_keepalives_interval')).not.toMatch(/^10/);
          expect(await show(again, 'tcp_keepalives_count')).not.toBe('3');
          // Back to the database's own defaults, whatever the run had set.
          expect(await show(again, 'idle_session_timeout')).toBe('1h');
          expect(await show(again, 'idle_in_transaction_session_timeout')).toBe('0');
        }
      } finally {
        for (const again of both) again.release();
      }
    } finally {
      await scratch.admin.query(`alter database ${scratch.name} reset idle_session_timeout`);
    }
  });

  it('release frees the project locks of the lock connection even though the connection stays alive', async () => {
    const conns = await openRunConnections(pool, 'run-3');
    expect(await tryProjectLock(conns.lockDb, 'ZED')).toBe(true);
    expect(await tryProjectLock(conns.lockDb, 'ZED')).toBe(true); // the same session may take it again
    const other = await pool.connect();
    try {
      expect(await tryProjectLock(drizzleOf(other), 'ZED')).toBe(false);
    } finally {
      other.release();
    }
    await conns.release();
    expect(await tryProjectLock(drizzleOf(scratch.probe), 'ZED')).toBe(true);
    await unlockAll(drizzleOf(scratch.probe));
  });

  const alive = async (pids: number[]) =>
    (await scratch.admin.query<{ n: number }>('select count(*)::int n from pg_stat_activity where pid = any($1)', [pids])).rows[0]!.n;
  const pidsOf = async (...clients: pg.PoolClient[]) => Promise.all(clients.map(async (c) => (await c.query('select pg_backend_pid() p')).rows[0].p as number));

  it('release destroys both connections when it is given an error, and keeps them otherwise', async () => {
    const kept = await openRunConnections(pool, 'run-4a');
    const keptPids = await pidsOf(kept.lock, kept.data);
    await kept.release();
    expect(await alive(keptPids)).toBe(2);
    const conns = await openRunConnections(pool, 'run-4');
    const pids = await pidsOf(conns.lock, conns.data);
    expect(await backends('di-sync:run-4')).toBe(2);
    await conns.release(new Error('the data connection said something unexpected'));
    await expect.poll(() => alive(pids), { timeout: 5000 }).toBe(0);
  });

  it('keeps the process alive when a connection of a run is lost, destroys it, and the pool carries on', async () => {
    const conns = await openRunConnections(pool, 'run-5');
    // The pool has nobody listening to a connection that is in use: the run itself must.
    expect(conns.lock.listenerCount('error')).toBeGreaterThan(0);
    expect(conns.data.listenerCount('error')).toBeGreaterThan(0);
    const pid = (await conns.data.query('select pg_backend_pid() p')).rows[0].p as number;
    await scratch.admin.query('select pg_terminate_backend($1)', [pid]);
    // The next statement on the lost connection is refused; the event itself does not end the process.
    await expect(conns.data.query('select 1')).rejects.toThrow();
    await conns.release();
    await expect.poll(() => backends('di-sync'), { timeout: 5000 }).toBe(0);
    const c = await pool.connect();
    expect((await c.query('select 1 as one')).rows[0]).toEqual({ one: 1 });
    c.release();
  });

  it('a lock connection that is lost frees its project locks', async () => {
    const conns = await openRunConnections(pool, 'run-6');
    expect(await tryProjectLock(conns.lockDb, 'LOST')).toBe(true);
    const pid = (await conns.lock.query('select pg_backend_pid() p')).rows[0].p as number;
    await scratch.admin.query('select pg_terminate_backend($1)', [pid]);
    await expect.poll(() => tryProjectLock(drizzleOf(scratch.probe), 'LOST'), { timeout: 5000 }).toBe(true);
    await unlockAll(drizzleOf(scratch.probe));
    await conns.release();
  });

  it('feed and writer locks: a second import of a feed is refused, the writer lock waits', async () => {
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      const da = drizzleOf(a),
        db = drizzleOf(b);
      await a.query('begin');
      expect(await tryFeedLock(da, 'csv-folder')).toBe(true);
      await b.query('begin');
      expect(await tryFeedLock(db, 'csv-folder')).toBe(false);
      expect(await tryFeedLock(db, 'other-feed')).toBe(true);
      await b.query('rollback');
      await takeWriterLock(da);
      await b.query('begin');
      const waiting = takeWriterLock(db);
      await expect.poll(() => writerLockWaiters(da), { timeout: 5000 }).toBe(1);
      await a.query('commit');
      await waiting;
      await b.query('commit');
    } finally {
      a.release();
      b.release();
    }
  });
});

function drizzleOf(client: pg.PoolClient | pg.Client) {
  return drizzle(client, { schema });
}
