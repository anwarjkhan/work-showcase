import { fileURLToPath } from 'node:url';
import { is, sql } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import type { PortfolioData } from '@/lib/types';
import { createDb, type DbHandle } from './client';
import { DbSource } from './source';
import * as schema from './schema';
import { writePortfolio } from './write';
import { takeTestSuiteLock } from '@/lib/sync/locks';

const url = process.env.DATABASE_URL;

const books: Array<[string, () => PortfolioData]> = [
  ['the default book', () => createSyntheticPortfolio(DEFAULT_SEED)],
  ['the book with Treasury loaded', () => createSyntheticPortfolio(DEFAULT_SEED, { functions: ['treasury'] })],
];

describe.skipIf(!url)('DbSource contract', () => {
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

  describe.each(books)('%s', (_name, build) => {
    it('reads back identical to what SyntheticSource holds', async () => {
      const source = build();
      const before = structuredClone(source);
      await writePortfolio(handle.db, source);
      const read = await new DbSource(handle.db).load();
      expect(read).toStrictEqual(source);
      expect(source).toStrictEqual(before); // the writer did not mutate its input
    }, 240_000);
  });

  it('writing the same snapshot twice leaves the same row counts', async () => {
    const data = createSyntheticPortfolio(DEFAULT_SEED);
    const tables = (Object.values(schema) as unknown[])
      .filter((v): v is PgTable => is(v, PgTable))
      .map((table) => getTableConfig(table))
      .filter((c) => c.schema === 'core' || c.schema === 'sync');
    expect(tables.length).toBeGreaterThan(30);
    const counts = async () => {
      const out: Record<string, number> = {};
      for (const c of tables) {
        const r = await handle.db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from "${c.schema}"."${c.name}"`));
        out[`${c.schema}.${c.name}`] = r.rows[0]?.n ?? -1;
      }
      return out;
    };
    await writePortfolio(handle.db, data);
    const first = await counts();
    await writePortfolio(handle.db, data);
    expect(await counts()).toEqual(first);
    expect(first['core.work_item']).toBe(data.workItems.length);
    expect(first['sync.snapshot']).toBe(1);
  }, 240_000);

  it('fails clearly when no snapshot has been written', async () => {
    await writePortfolio(handle.db, createSyntheticPortfolio(DEFAULT_SEED));
    await handle.db.execute(sql`delete from sync.sync_run`);
    await handle.db.execute(sql`delete from sync.snapshot`);
    await expect(new DbSource(handle.db).load()).rejects.toThrow(/sync\.snapshot is empty/);
  }, 240_000);

  it('does not return soft-deleted rows, and nothing else changes', async () => {
    const source = createSyntheticPortfolio(DEFAULT_SEED);
    await writePortfolio(handle.db, source);
    const workItem = source.workItems[Math.floor(source.workItems.length / 2)]!;
    const evidence = source.evidence[Math.floor(source.evidence.length / 3)]!;
    // A deliverable with a governance record, a full core team and several epics.
    const deliverable = source.deliverables.find((d) => d.governance && d.epicKeys.length > 1 && Object.keys(d.coreTeam).length === 4) ?? source.deliverables[3]!;

    // The soft-deleted evidence must be listed on a stage, or the dropped-reference check below would pass emptily.
    const listed = source.pdlcRuns.some((r) => Object.values(r.stages).some((s) => s.evidenceIds.includes(evidence.id)));
    expect(listed).toBe(true);

    await handle.db.execute(sql`update core.work_item set deleted_at = now() where key = ${workItem.key}`);
    await handle.db.execute(sql`update core.evidence set deleted_at = now() where id = ${evidence.id}`);
    await handle.db.execute(sql`update core.deliverable set deleted_at = now() where id = ${deliverable.id}`);

    const read = await new DbSource(handle.db).load();
    expect(read.workItems.map((w) => w.key)).not.toContain(workItem.key);
    expect(read.evidence.map((e) => e.id)).not.toContain(evidence.id);
    expect(read.deliverables.map((d) => d.id)).not.toContain(deliverable.id);
    expect(read).toStrictEqual({
      ...source,
      workItems: source.workItems.filter((w) => w.key !== workItem.key),
      evidence: source.evidence.filter((e) => e.id !== evidence.id),
      deliverables: source.deliverables.filter((d) => d.id !== deliverable.id),
      // A reference to a soft-deleted row that has a foreign key is dropped.
      pdlcRuns: source.pdlcRuns.map((r) => ({
        ...r,
        stages: Object.fromEntries(Object.entries(r.stages).map(([id, st]) => [id, { ...st, evidenceIds: st.evidenceIds.filter((e) => e !== evidence.id) }])) as typeof r.stages,
      })),
    });
  }, 240_000);

  it('does not return the children of a soft-deleted parent', async () => {
    const source = createSyntheticPortfolio(DEFAULT_SEED);
    await writePortfolio(handle.db, source);
    const milestone = source.milestones.find((m) => m.outcomeIds.length > 0 || m.workItemKeys.length > 0)!;
    const run = source.pdlcRuns[0]!;
    await handle.db.execute(sql`update core.milestone set deleted_at = now() where id = ${milestone.id}`);
    await handle.db.execute(sql`update core.pdlc_run set deleted_at = now() where id = ${run.id}`);
    const read = await new DbSource(handle.db).load();
    expect(read.milestones.map((m) => m.id)).not.toContain(milestone.id);
    expect(read.pdlcRuns.map((r) => r.id)).not.toContain(run.id);
    expect(read.milestones).toStrictEqual(source.milestones.filter((m) => m.id !== milestone.id));
    expect(read.pdlcRuns).toStrictEqual(source.pdlcRuns.slice(1));
  }, 240_000);
});
