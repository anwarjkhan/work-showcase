import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from './client';

const url = process.env.DATABASE_URL;
const full = fileURLToPath(new URL('./migrations', import.meta.url));
const journal = JSON.parse(readFileSync(path.join(full, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> };
const TABLES = ['held_release', 'held_slot', 'scrub_marker', 'withheld_ref'];

describe('the migration journal for 13.1', () => {
  it('has restricted_issues as migration 0007', () => {
    expect(journal.entries.find((e) => e.idx === 7)?.tag).toBe('0007_restricted_issues');
  });
});

/** Migration `restricted_issues` (13.1): on a database at the migration before it, and on an empty one. */
describe.skipIf(!url)('migration 0007 restricted_issues', () => {
  const scratch = `di_migration_0007_${process.pid}`;
  let admin: pg.Client;
  let upTo0006: string;
  const address = () => {
    const u = new URL(url!);
    u.pathname = '/' + scratch;
    return u.toString();
  };
  const recreate = async () => {
    await admin.query(`drop database if exists ${scratch} with (force)`);
    await admin.query(`create database ${scratch}`);
  };
  const tables = (db: ReturnType<typeof createDb>['db']) =>
    db.execute<{ name: string }>(sql`select table_name as name from information_schema.tables where table_schema = 'sync' and table_name in ('held_release', 'held_slot', 'scrub_marker', 'withheld_ref') order by 1`);
  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    upTo0006 = mkdtempSync(path.join(tmpdir(), 'di-mig6-'));
    mkdirSync(path.join(upTo0006, 'meta'));
    const kept = journal.entries.filter((e) => e.idx <= 6);
    writeFileSync(path.join(upTo0006, 'meta/_journal.json'), JSON.stringify({ ...JSON.parse(readFileSync(path.join(full, 'meta/_journal.json'), 'utf8')), entries: kept }));
    for (const { tag } of kept) cpSync(path.join(full, tag + '.sql'), path.join(upTo0006, tag + '.sql'));
  });
  afterAll(async () => {
    await admin?.query(`drop database if exists ${scratch} with (force)`);
    await admin?.end();
    if (upTo0006) rmSync(upTo0006, { recursive: true, force: true });
  });

  it('adds the four tables and the append-only trigger to a database at 0006, keeps its runs, and a second run does nothing', async () => {
    await recreate();
    const handle = createDb(address());
    try {
      await migrate(handle.db, { migrationsFolder: upTo0006 });
      expect((await tables(handle.db)).rows).toEqual([]);
      await handle.db.execute(sql`insert into sync.sync_run (system,source,mode,status,started_at,finished_at) values ('work-tracker','jira','backfill','succeeded','2026-12-01T09:00:00Z','2026-12-01T09:05:00Z')`);
      await migrate(handle.db, { migrationsFolder: full });
      expect((await tables(handle.db)).rows.map((r) => r.name)).toEqual(TABLES);
      expect((await handle.db.execute(sql`select 1 from sync.sync_run`)).rows).toHaveLength(1);
      const trigger = await handle.db.execute<{ n: number }>(sql`select count(*)::int n from pg_trigger where tgname = 'held_release_append_only' and not tgisinternal`);
      expect(trigger.rows[0]!.n).toBe(1);
      await migrate(handle.db, { migrationsFolder: full });
      expect((await tables(handle.db)).rows.map((r) => r.name)).toEqual(TABLES);
    } finally {
      await handle.close();
    }
  });

  it('applies the whole chain to an empty database', async () => {
    await recreate();
    const handle = createDb(address());
    try {
      await migrate(handle.db, { migrationsFolder: full });
      expect((await tables(handle.db)).rows.map((r) => r.name)).toEqual(TABLES);
    } finally {
      await handle.close();
    }
  });
});
