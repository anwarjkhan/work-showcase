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
