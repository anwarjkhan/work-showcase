/**
 * Every advisory lock the sync takes, and the only file that writes a lock key.
 *
 * Order, always: project locks in sorted key order, then (importer only) the feed lock, then the budget lock
 * (released at once), then the writer lock. Only the budget and writer locks wait, and the budget lock is never
 * taken while the writer lock is held, so no two runs can deadlock on these locks.
 *
 * The two-integer form has a key space of its own in Postgres, so a class can never collide with the writer lock.
 */
import { sql } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import type { Database } from '@/lib/db/client';
import { JiraError } from './jira/errors';

/** The writer lock: from the start of the write phase to commit, in the Jira run, the importer and the purge. */
const WRITER = 727202;
/** The classes of the two-integer locks. */
const PROJECT_CLASS = 727203;
const FEED_CLASS = 727204;
const BUDGET_CLASS = 727205;

/** Anything that can run a statement: the database, a transaction, or a connection of a run. */
type Runner = Pick<Database, 'execute'>;

/** Session level, on the lock connection, for the whole run. False when another session holds it. */
export async function tryProjectLock(db: Runner, key: string): Promise<boolean> {
  const found = await db.execute<{ acquired: boolean }>(sql`select pg_try_advisory_lock(${PROJECT_CLASS}, hashtext('jira:' || ${key})) as acquired`);
  return found.rows[0]?.acquired === true;
}

/**
 * Run on the data connection, inside the transaction that is about to commit: every project lock must still be held
 * by the lock connection (`lockPid`). A lock connection that was lost, or ended by the database, has lost them, and
 * another run for the project may be going. Throws, so that the transaction rolls back. 12.2's backfill steps and
 * 13.1's purge call it before their commits too.
 */
export async function assertProjectLocks(db: Runner, lockPid: number, keys: string[]): Promise<void> {
  const wanted = [...new Set(keys)];
  const found = await db.execute<{ n: number }>(sql`select count(distinct objid)::int as n from pg_locks
 where locktype = 'advisory' and classid = ${PROJECT_CLASS} and objsubid = 2 and granted and pid = ${lockPid}
 and database = (select oid from pg_database where datname = current_database())
 and objid in (select hashtext('jira:' || k)::oid from unnest(array[${sql.join(wanted.map((k) => sql`${k}`), sql`, `)}]::text[]) as k)`);
  const expected = (
    await db.execute<{ n: number }>(sql`select count(distinct hashtext('jira:' || k))::int as n from unnest(array[${sql.join(wanted.map((k) => sql`${k}`), sql`, `)}]::text[]) as k`)
  ).rows[0]!.n;
  if ((found.rows[0]?.n ?? 0) < expected) throw new JiraError('The run lost its project lock, so another run for the project may be going. Nothing was saved.');
}

/** Frees every session lock of the connection. */
export async function unlockAll(db: Runner): Promise<void> {
  await db.execute(sql`select pg_advisory_unlock_all()`);
}

/** Transaction level, the first statement of an import. False when another import of the same feed holds it. */
export async function tryFeedLock(db: Runner, feedKey: string): Promise<boolean> {
  const found = await db.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(${FEED_CLASS}, hashtext('feed:' || ${feedKey})) as acquired`);
  return found.rows[0]?.acquired === true;
}

/** Transaction level, on the lock connection, inside a reservation's own short transaction. */
export async function takeBudgetLock(db: Runner): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(${BUDGET_CLASS}, 0)`);
}

/** Transaction level. Everything written to a table that projects share comes after it. Waits. */
export async function takeWriterLock(db: Runner): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(${WRITER})`);
}

/** For tests: how many sessions wait for the writer lock. */
export async function writerLockWaiters(db: Runner): Promise<number> {
  const found = await db.execute<{ n: number }>(sql`select count(*)::int n from pg_locks where locktype = 'advisory' and objid = ${WRITER}
 and classid = 0 and objsubid = 1 and not granted and database = (select oid from pg_database where datname = current_database())`);
  return found.rows[0]?.n ?? 0;
}

/** For tests only: database test files that share one database take turns, so each holds this for the whole file. */
const TEST_SUITE = 727209;
export async function takeTestSuiteLock(client: { query(text: string): Promise<unknown> }): Promise<void> {
  await client.query(`select pg_advisory_lock(${TEST_SUITE})`);
}

/*
 * The estate scan's locks. They are single-key, so their numbers must not be one of the classes above.
 * The scan lock is a session lock held by the scan's own connection; the write gate closes the window between a
 * write's check that the scan still holds it and the write's commit (see lib/estate/scan.ts).
 */
const ESTATE_SCAN = 727206;
export const ESTATE_WRITE_GATE = 727207;

/** A connection that can run a parameterised statement, such as a `pg` client. */
type Connection = Pick<PoolClient, 'query'>;

/** Who holds the estate scan lock: its backend, and when that backend started, because a pid can be used again. */
export interface EstateHolder {
  pid: number;
  since: string | null;
}

/** Session level. Not acquired: another connection holds it. */
export async function tryEstateScanLock(connection: Connection): Promise<{ acquired: boolean } & EstateHolder> {
  const { rows } = await connection.query<{ acquired: boolean; pid: number; since: string | null }>(
    'select pg_try_advisory_lock($1) as acquired, pg_backend_pid() as pid, (select backend_start::text from pg_stat_activity where pid = pg_backend_pid()) as since',
    [ESTATE_SCAN],
  );
  return { acquired: rows[0]?.acquired === true, pid: rows[0]!.pid, since: rows[0]!.since };
}

/** Gives the estate scan lock back. Rejects when the connection is gone. */
export async function releaseEstateScanLock(connection: Connection): Promise<void> {
  await connection.query('select pg_advisory_unlock($1)', [ESTATE_SCAN]);
}

/** Waits for every write of the scan before that holds the gate, then lets go of it at once. */
export async function waitEstateWriteGate(connection: Connection): Promise<void> {
  await connection.query('select pg_advisory_lock($1)', [ESTATE_WRITE_GATE]);
  await connection.query('select pg_advisory_unlock($1)', [ESTATE_WRITE_GATE]);
}

/** Transaction level, shared: a write of the scan, or of the approvals, holds it for its whole transaction. */
export async function takeEstateGateShared(db: Runner): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock_shared(${ESTATE_WRITE_GATE})`);
}

/** Transaction level, exclusive: waits for every write of the scan in flight, and holds off the next one, until commit. Approvals take it. */
export async function takeEstateGateExclusive(db: Runner): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(${ESTATE_WRITE_GATE})`);
}

/** The same, exclusively, on a connection already in a transaction. For tests that play an approval. */
export async function takeEstateGateExclusiveOn(connection: Connection): Promise<void> {
  await connection.query('select pg_advisory_xact_lock($1)', [ESTATE_WRITE_GATE]);
}

/** The same on a connection already in a transaction. For tests that play a write. */
export async function takeEstateGateSharedOn(connection: Connection): Promise<void> {
  await connection.query('select pg_advisory_xact_lock_shared($1)', [ESTATE_WRITE_GATE]);
}

/** Whether this transaction's session holds the gate shared. For tests. */
export async function estateGateHeldShared(db: Runner): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and objid = ${ESTATE_WRITE_GATE}
 and objsubid = 1 and mode = 'ShareLock' and granted and pid = pg_backend_pid()`);
  return rows[0]?.n ?? 0;
}

/** Whether the backend that took the estate scan lock still holds it, and is still the same backend. */
export async function estateScanStillHeld(db: Runner, holder: EstateHolder): Promise<boolean> {
  const { rows } = await db.execute<{ held: boolean }>(sql`
    select exists (
      select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid
      where l.locktype = 'advisory' and l.objid = ${ESTATE_SCAN} and l.objsubid = 1 and l.granted and l.pid = ${holder.pid}
        and a.backend_start::text is not distinct from ${holder.since}
        and l.database = (select oid from pg_database where datname = current_database())
    ) as held`);
  return rows[0]?.held === true;
}

/** For tests: the sessions that hold the estate scan lock. */
export async function estateScanHolders(db: Runner): Promise<number[]> {
  const { rows } = await db.execute<{ pid: number }>(sql`select pid from pg_locks where locktype = 'advisory' and objid = ${ESTATE_SCAN}
 and objsubid = 1 and granted and database = (select oid from pg_database where datname = current_database())`);
  return rows.map((r) => r.pid);
}

/** For tests: takes the estate scan lock on a connection, as another scan would. */
export async function takeEstateScanLockOn(connection: Connection): Promise<boolean> {
  return (await tryEstateScanLock(connection)).acquired;
}

/** For tests: frees every session lock of a connection. */
export async function unlockAllOn(connection: Connection): Promise<void> {
  await connection.query('select pg_advisory_unlock_all()');
}

/** For tests: a two-key lock whose second key is the estate scan lock's number, which must not count as that lock. */
export async function takeEstateLookalikeLockOn(connection: Connection): Promise<void> {
  await connection.query('select pg_advisory_lock(1, $1)', [ESTATE_SCAN]);
}
