import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { isPgEnum } from 'drizzle-orm/pg-core';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type DbHandle } from './client';
import * as schema from './schema';
import { ALL_ENUMS } from './schema/enums';
import { takeTestSuiteLock } from '@/lib/sync/locks';

const url = process.env.DATABASE_URL;

describe('enum value lists', () => {
  it.each(ALL_ENUMS.map((e) => [e.name, e.values] as const))('%s has unique values', (_name, values) => {
    expect(new Set(values).size).toBe(values.length);
    expect(values.length).toBeGreaterThan(0);
  });

  it('lists every pgEnum the schema exports, once', () => {
    const exported = (Object.values(schema) as unknown[]).filter(isPgEnum).map((e) => e.enumName).sort();
    expect(ALL_ENUMS.map((e) => e.name).sort()).toEqual(exported);
  });
});

describe.skipIf(!url)('database enums', () => {
  let handle: DbHandle;
  let lock: pg.Client;

  beforeAll(async () => {
    // Test files share one database: take a session lock so they run one at a time.
    lock = new pg.Client({ connectionString: url });
    await lock.connect();
    await takeTestSuiteLock(lock);
    handle = createDb(url);
    await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
  }, 240_000);

  afterAll(async () => {
    await handle?.close();
    await lock?.end();
  });

  it('has the same labels, in the same order, as the TypeScript arrays', async () => {
    const result = await handle.db.execute<{ name: string; labels: string[] }>(sql`
      select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder)::text[] as labels
      from pg_enum e
      join pg_type t on t.oid = e.enumtypid
      join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'core'
      group by t.typname`);
    const inDb = new Map(result.rows.map((r) => [r.name, r.labels]));
    expect([...inDb.keys()].sort()).toEqual(ALL_ENUMS.map((e) => e.name).sort());
    for (const e of ALL_ENUMS) expect(inDb.get(e.name), e.name).toEqual([...e.values]);
  });
});
