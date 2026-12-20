import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import { createDb } from './client';
import { DbSource } from './source';
import { writePortfolio } from './write';

const url = process.env.DATABASE_URL;
const full = fileURLToPath(new URL('./migrations', import.meta.url));

/**
 * Migration 0001 on its own scratch databases (never the shared one, so no lock):
 * a database already at 0000 and holding data, and an empty one.
 */
describe.skipIf(!url)('migration 0001', () => {
  const scratch = `di_migration_test_${process.pid}`;
  let admin: pg.Client;
  let folder0000: string;

  const scratchUrl = () => {
    const u = new URL(url!);
    u.pathname = `/${scratch}`;
    return u.toString();
  };
  async function recreate() {
    await admin.query(`drop database if exists ${scratch} with (force)`);
    await admin.query(`create database ${scratch}`);
  }

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    // A migrations folder that stops at 0000: its journal and files, nothing later.
    folder0000 = mkdtempSync(path.join(tmpdir(), 'di-mig0-'));
    mkdirSync(path.join(folder0000, 'meta'));
    const journal = JSON.parse(readFileSync(path.join(full, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> };
    const first = journal.entries[0]!;
    journal.entries = [first];
    writeFileSync(path.join(folder0000, 'meta/_journal.json'), JSON.stringify(journal));
    cpSync(path.join(full, `${first.tag}.sql`), path.join(folder0000, `${first.tag}.sql`));
  });

  afterAll(async () => {
    await admin?.query(`drop database if exists ${scratch} with (force)`);
    await admin?.end();
    if (folder0000) rmSync(folder0000, { recursive: true, force: true });
  });

  it('takes a database at 0000 that holds data to 0001 without losing it', async () => {
    await recreate();
    const handle = createDb(scratchUrl());
    try {
      await migrate(handle.db, { migrationsFolder: folder0000 });
      const before = await handle.db.execute<{ n: number }>(sql`select count(*)::int n from information_schema.columns where table_schema = 'sync' and table_name = 'sync_run' and column_name = 'mode'`);
      expect(before.rows[0]!.n).toBe(0); // really at 0000

      await handle.db.execute(sql`insert into core.hub (id,name,city,country,continent,latitude,longitude,time_zone,position,source) values ('h1','H','C','X','europe',1,2,'UTC',0,'synthetic'),('h2','H2','C','X','europe',1,2,'UTC',1,'synthetic')`);
      await handle.db.execute(sql`insert into sync.snapshot (id,source_id,source_kind,generated_at,as_of,hero_deliverable_id,workflow_deliverable_id) values ('s1','synthetic','synthetic','2027-01-01T00:00:00Z','2027-01-01','a','b')`);
      await handle.db.execute(sql`insert into sync.sync_run (snapshot_id,system,finished_at,record_count,status,position) values ('s1','work-tracker','2027-01-01T00:00:00Z',5,'succeeded',0),('s1','portfolio-system','2027-01-02T00:00:00Z',7,'succeeded',1)`);

      await migrate(handle.db, { migrationsFolder: full });

      const hubs = await handle.db.execute<{ n: number }>(sql`select count(*)::int n from core.hub`);
      expect(hubs.rows[0]!.n).toBe(2);
      // The old runs are seed runs; the UPDATE gave them their finish time as their start, not the migration time.
      const runs = await handle.db.execute<{ mode: string; source: string; same: boolean; counts: unknown; errors: unknown; findings: unknown; record_count: number }>(
        sql`select mode, source, started_at = finished_at as same, counts, errors, findings, record_count from sync.sync_run order by position`,
      );
      expect(runs.rows).toEqual([
        { mode: 'seed', source: 'synthetic', same: true, counts: {}, errors: [], findings: [], record_count: 5 },
        { mode: 'seed', source: 'synthetic', same: true, counts: {}, errors: [], findings: [], record_count: 7 },
      ]);
      // The old snapshot is untouched.
      const snap = await handle.db.execute<{ id: string }>(sql`select id from sync.snapshot`);
      expect(snap.rows).toEqual([{ id: 's1' }]);
      // A second run does nothing.
      await migrate(handle.db, { migrationsFolder: full });

      // The migrated database takes a full phase 1 load and reads it back.
      const data = createSyntheticPortfolio(DEFAULT_SEED);
      await writePortfolio(handle.db, data);
      expect(await new DbSource(handle.db).load()).toStrictEqual(data);
    } finally {
      await handle.close();
    }
  }, 120_000);

  it('builds an empty database straight to 0001', async () => {
    await recreate();
    const handle = createDb(scratchUrl());
    try {
      await migrate(handle.db, { migrationsFolder: full });
      const raw = await handle.db.execute<{ n: number }>(sql`select count(*)::int n from information_schema.tables where table_schema = 'raw'`);
      expect(raw.rows[0]!.n).toBe(6);
      const labels = await handle.db.execute<{ l: string[] }>(
        sql`select array_agg(enumlabel order by enumsortorder)::text[] l from pg_enum e join pg_type t on t.oid = e.enumtypid where typname = 'sync_status'`,
      );
      expect(labels.rows[0]!.l).toEqual(['running', 'succeeded', 'failed', 'paused', 'rejected']);
      await writePortfolio(handle.db, createSyntheticPortfolio(DEFAULT_SEED));
    } finally {
      await handle.close();
    }
  }, 120_000);
});
