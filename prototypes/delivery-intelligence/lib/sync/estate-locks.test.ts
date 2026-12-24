import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@/lib/db/schema';
import { estateScanHolders, estateScanStillHeld, releaseEstateScanLock, takeEstateLookalikeLockOn, tryEstateScanLock, unlockAllOn } from './locks';
import { openScratch, type Scratch } from './test-db';

describe.skipIf(!process.env.DATABASE_URL)('the estate scan lock', () => {
  let scratch: Scratch;
  let client: pg.Client;
  beforeAll(async () => {
    scratch = await openScratch('di_estl_');
    client = new pg.Client({ connectionString: scratch.url });
    await client.connect();
  }, 60000);
  afterAll(async () => {
    await client?.end();
    await scratch?.close();
  }, 30000);

  it('is held by the one connection that took it, and a second try is refused', async () => {
    const db = drizzle(scratch.probe, { schema });
    const first = await tryEstateScanLock(client);
    expect(first.acquired).toBe(true);
    expect(await estateScanHolders(db)).toEqual([first.pid]);
    expect((await tryEstateScanLock(scratch.probe)).acquired).toBe(false);
    expect(await estateScanStillHeld(db, first)).toBe(true);
    await releaseEstateScanLock(client);
    expect(await estateScanStillHeld(db, first)).toBe(false);
  });

  it('does not take a two-key lock with the same number for the scan lock (objsubid = 1)', async () => {
    const db = drizzle(scratch.probe, { schema });
    await takeEstateLookalikeLockOn(client);
    const me = (await client.query<{ pid: number; since: string }>('select pg_backend_pid() as pid, (select backend_start::text from pg_stat_activity where pid = pg_backend_pid()) as since')).rows[0]!;
    // The lookalike is in pg_locks under this backend, with the same object number.
    expect((await db.execute(sql`select 1 from pg_locks where locktype = 'advisory' and pid = ${me.pid} and objid = (select objid from pg_locks where pid = ${me.pid} and locktype = 'advisory' limit 1)`)).rows.length).toBe(1);
    expect(await estateScanStillHeld(db, me)).toBe(false);
    expect(await estateScanHolders(db)).toEqual([]);
    await unlockAllOn(client);
  });
});
