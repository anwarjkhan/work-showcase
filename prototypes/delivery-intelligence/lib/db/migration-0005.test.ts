import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

describe('the migration journal', () => {
  it('runs without gaps, and every entry has its file and its snapshot', () => {
    expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i));
    for (const { idx, tag } of journal.entries) {
      expect(existsSync(path.join(full, tag + '.sql')), tag).toBe(true);
      expect(existsSync(path.join(full, 'meta', String(idx).padStart(4, '0') + '_snapshot.json')), tag).toBe(true);
    }
    expect(journal.entries.map((e) => e.tag)).toContain('0005_sync_run_projects');
  });
});

/** Migration `sync_run_projects` (12.1): on a database at the migration before it, and on an empty one. */
describe.skipIf(!url)('migration 0005 sync_run_projects', () => {
  const scratch = `di_migration_0005_${process.pid}`;
  let admin: pg.Client;
  let upTo0004: string;
  const address = () => {
    const u = new URL(url!);
    u.pathname = '/' + scratch;
    return u.toString();
  };
  const recreate = async () => {
    await admin.query(`drop database if exists ${scratch} with (force)`);
    await admin.query(`create database ${scratch}`);
  };
  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    upTo0004 = mkdtempSync(path.join(tmpdir(), 'di-mig4-'));
    mkdirSync(path.join(upTo0004, 'meta'));
    const kept = journal.entries.filter((e) => e.idx <= 4);
    writeFileSync(path.join(upTo0004, 'meta/_journal.json'), JSON.stringify({ ...JSON.parse(readFileSync(path.join(full, 'meta/_journal.json'), 'utf8')), entries: kept }));
    for (const { tag } of kept) cpSync(path.join(full, tag + '.sql'), path.join(upTo0004, tag + '.sql'));
  });
  afterAll(async () => {
    await admin?.query(`drop database if exists ${scratch} with (force)`);
    await admin?.end();
    if (upTo0004) rmSync(upTo0004, { recursive: true, force: true });
  });

  it('marks every run that was running as interrupted, leaves the others, and gives each project_keys of none', async () => {
    await recreate();
    const handle = createDb(address());
    try {
      await migrate(handle.db, { migrationsFolder: upTo0004 });
      const cols = await handle.db.execute<{ n: number }>(sql`select count(*)::int n from information_schema.columns where table_schema='sync' and table_name='sync_run' and column_name='project_keys'`);
      expect(cols.rows[0]!.n).toBe(0); // really at 0004
      await handle.db.execute(sql`insert into sync.sync_run (id,system,source,mode,status,started_at,finished_at,errors) values
        ('00000000-0000-0000-0000-000000000001','work-tracker','jira','incremental','running','2026-12-01T10:00:00Z',null,'[]'),
        ('00000000-0000-0000-0000-000000000002','work-tracker','jira','backfill','succeeded','2026-12-01T09:00:00Z','2026-12-01T09:05:00Z','[]'),
        ('00000000-0000-0000-0000-000000000003','work-tracker','jira','backfill','failed','2026-12-01T08:00:00Z','2026-12-01T08:05:00Z','[{"code":"X","message":"x"}]')`);
      await migrate(handle.db, { migrationsFolder: full });
      const rows = await handle.db.execute<{ id: string; status: string; project_keys: string[]; errors: unknown; finished: boolean }>(
        sql`select id, status, project_keys, errors, finished_at = started_at as finished from sync.sync_run order by id`,
      );
      expect(rows.rows).toEqual([
        { id: '00000000-0000-0000-0000-000000000001', status: 'failed', project_keys: [], errors: [{ code: 'interrupted', message: 'The last Jira sync was interrupted.' }], finished: true },
        { id: '00000000-0000-0000-0000-000000000002', status: 'succeeded', project_keys: [], errors: [], finished: false },
        { id: '00000000-0000-0000-0000-000000000003', status: 'failed', project_keys: [], errors: [{ code: 'X', message: 'x' }], finished: false },
      ]);
      const index = await handle.db.execute<{ def: string }>(sql`select indexdef def from pg_indexes where indexname='sync_run_project_keys_idx'`);
      expect(index.rows[0]!.def).toMatch(/USING gin \(project_keys\)/);
      // A second run does nothing, and a new run may name its projects.
      await migrate(handle.db, { migrationsFolder: full });
      await handle.db.execute(sql`insert into sync.sync_run (system,source,mode,status,project_keys) values ('work-tracker','jira','backfill','running','{AB,CD}')`);
      const found = await handle.db.execute<{ n: number }>(sql`select count(*)::int n from sync.sync_run where project_keys && array['CD']::text[]`);
      expect(found.rows[0]!.n).toBe(1);
    } finally {
      await handle.close();
    }
  }, 120_000);

  it('builds an empty database straight to the end of the chain', async () => {
    await recreate();
    const handle = createDb(address());
    try {
      await migrate(handle.db, { migrationsFolder: full });
      const col = await handle.db.execute<{ t: string; d: string; nullable: string }>(
        sql`select data_type t, column_default d, is_nullable nullable from information_schema.columns where table_schema='sync' and table_name='sync_run' and column_name='project_keys'`,
      );
      expect(col.rows[0]).toMatchObject({ t: 'ARRAY', nullable: 'NO' });
    } finally {
      await handle.close();
    }
  }, 120_000);
});
