import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import type { PortfolioData } from '@/lib/types';
import { createDb, type DbHandle } from './client';
import { DbSource } from './source';
import { writePortfolio } from './write';
import { takeTestSuiteLock } from '@/lib/sync/locks';

const url = process.env.DATABASE_URL;

/** The 28 fields that can be missing in a Jira or portfolio import. */
const NULL_CHECKS: ReadonlyArray<readonly [table: string, column: string]> = [
  ...['investment_request_id', 'reported_rag', 'reported_at', 'template', 'risk_tier', 'pod_id', 'owner_id', 'planned_start', 'planned_end'].map((c) => ['deliverable', c] as const),
  ...['investment_request_id', 'reported_rag', 'reported_at', 'owner_id', 'planned_start', 'planned_end'].map((c) => ['pm_node', c] as const),
  ['investment_request', 'owner_id'],
  ['investment_request', 'theme'],
  ['outcome', 'due_date'],
  ['outcome', 'acceptance_owner_id'],
  ['raid_item', 'severity'],
  ['dependency', 'need_by'],
  ['person', 'hub_id'],
  ['outcome', 'weight'],
  ['outcome', 'reported_status'],
  ['evidence', 'observed_at'],
  ['dependency', 'from_hub_id'],
  ['dependency', 'to_hub_id'],
  ['milestone', 'date'],
];

describe.skipIf(!url)('DbSource: nulls, no snapshot row, soft-deleted references', () => {
  let handle: DbHandle;
  let lock: pg.Client;
  let source: PortfolioData;

  beforeAll(async () => {
    // Test files share one database: take a session lock so they run one at a time.
    lock = new pg.Client({ connectionString: url });
    await lock.connect();
    await takeTestSuiteLock(lock);
    handle = createDb(url);
    await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
    source = createSyntheticPortfolio(DEFAULT_SEED);
  }, 300_000);

  afterAll(async () => {
    // Leave the synthetic book behind, as the other database tests do.
    if (handle) await writePortfolio(handle.db, source);
    await handle?.close();
    await lock?.end();
  });

  const reset = () => writePortfolio(handle.db, source);

  describe('missing import values', () => {
    it('preserves all 28 nulls across load and write without dropping other fields', async () => {
      expect(NULL_CHECKS).toHaveLength(28);
      await reset();
      const expected = structuredClone(source);
      const tables = {
        investment_request: expected.investmentRequests, pm_node: expected.pmNodes,
        deliverable: expected.deliverables, outcome: expected.outcomes, raid_item: expected.raid, dependency: expected.dependencies,
        person: expected.people, evidence: expected.evidence, milestone: expected.milestones,
      };
      for (const [table,column] of NULL_CHECKS) {
        const first = tables[table as keyof typeof tables][0]!;
        const field = column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
        expect(first, table).toHaveProperty(field);
        Object.assign(first, { [field]: null });
        await handle.db.execute(sql`update core.${sql.identifier(table)} set ${sql.identifier(column)} = null where id = ${first.id}`);
      }
      const read = await new DbSource(handle.db).load();
      expect(read).toStrictEqual(expected);
      await writePortfolio(handle.db, read);
      expect(await new DbSource(handle.db).load()).toStrictEqual(expected);
    }, 240_000);

    it('writes and reads back a Jira work product with its issue key, owner and document link', async () => {
      const book = structuredClone(source);
      const stages = Object.values(book.pdlcRuns[0]!.stages);
      const [linked, unlinked] = stages.flatMap((s) => s.workProducts);
      const ownerId = book.people[0]!.id;
      linked!.jira = { key: 'DEMO-501', ownerId, documentLink: 'https://docs.example.com/DEMO-501' };
      unlinked!.jira = { key: 'DEMO-502', ownerId: null, documentLink: null };
      await writePortfolio(handle.db, book);
      const rows = await handle.db.execute(sql`select issue_key, owner_id, document_link from core.pdlc_work_product where issue_key is not null order by issue_key`);
      expect(rows.rows).toEqual([
        { issue_key: 'DEMO-501', owner_id: ownerId, document_link: 'https://docs.example.com/DEMO-501' },
        { issue_key: 'DEMO-502', owner_id: null, document_link: null },
      ]);
      const read = await new DbSource(handle.db).load();
      const products = read.pdlcRuns[0]!.stages;
      const byId = new Map(Object.values(products).flatMap((s) => s.workProducts).map((w) => [w.id, w]));
      expect(byId.get(linked!.id)!.jira).toEqual({ key: 'DEMO-501', ownerId, documentLink: 'https://docs.example.com/DEMO-501' });
      expect(byId.get(unlinked!.id)!.jira).toEqual({ key: 'DEMO-502', ownerId: null, documentLink: null });
    }, 240_000);

    it('still reads a null where the app allows one', async () => {
      await reset();
      await handle.db.execute(sql`update core.investment_request set approved_on = null where id = ${source.investmentRequests[0]!.id}`);
      const read = await new DbSource(handle.db).load();
      expect(read.investmentRequests[0]!.approvedOn).toBeNull();
    }, 240_000);
  });

  describe('no sync.snapshot row', () => {
    const insertRun = (opts: { source: 'jira' | 'portfolio-csv'; system: string; status: string; finishedAt: string | null; records: number; asOf: string | null; position: number }) =>
      handle.db.execute(sql`
        insert into sync.sync_run (snapshot_id, system, finished_at, record_count, status, position, source, mode, as_of, started_at)
        values (null, ${opts.system}::core.source_system_id, ${opts.finishedAt}::timestamptz, ${opts.records}, ${opts.status}::core.sync_status, ${opts.position},
          ${opts.source}::core.row_source, ${opts.source === 'jira' ? 'incremental' : 'import'}::core.sync_mode, ${opts.asOf}::timestamptz,
          coalesce(${opts.asOf}::timestamptz, ${opts.finishedAt}::timestamptz, now()))`);

    async function withoutSnapshot() {
      await reset();
      await handle.db.execute(sql`delete from sync.sync_run`);
      await handle.db.execute(sql`delete from sync.snapshot`);
    }

    it('builds meta from the latest succeeded run of each source', async () => {
      await withoutSnapshot();
      await insertRun({ source: 'jira', system: 'work-tracker', status: 'succeeded', finishedAt: '2026-12-01T08:00:00Z', records: 10, asOf: '2026-12-01T07:55:00Z', position: 0 });
      await insertRun({ source: 'jira', system: 'work-tracker', status: 'succeeded', finishedAt: '2026-12-02T08:00:00Z', records: 64, asOf: '2026-12-02T07:55:00Z', position: 1 });
      await insertRun({ source: 'jira', system: 'work-tracker', status: 'failed', finishedAt: '2026-12-03T08:00:00Z', records: 0, asOf: '2026-12-03T07:55:00Z', position: 2 });
      await insertRun({ source: 'portfolio-csv', system: 'portfolio-system', status: 'succeeded', finishedAt: '2026-12-02T09:00:00Z', records: 12, asOf: '2026-11-27T09:00:00Z', position: 3 });
      await insertRun({ source: 'portfolio-csv', system: 'portfolio-system', status: 'rejected', finishedAt: '2026-12-04T09:00:00Z', records: 0, asOf: null, position: 4 });
      // A newer run still running has no finish time and is ignored.
      await insertRun({ source: 'jira', system: 'work-tracker', status: 'running', finishedAt: null, records: 0, asOf: '2026-12-05T07:55:00Z', position: 5 });

      const read = await new DbSource(handle.db).load();
      expect(read.meta).toEqual({
        sourceId: 'jira',
        sourceKind: 'jira',
        seed: null,
        generatedAt: '2026-12-02T08:00:00.000Z',
        asOf: '2026-12-02',
        freshness: [
          // These runs name no project (as before 12.1): Jira is as of the newest good run's start.
          { system: 'work-tracker', asOf: '2026-12-02T07:55:00.000Z', lastSyncedAt: '2026-12-02T08:00:00.000Z', recordCount: 64, projects: [], lastFailure: null, unreadable: [], waitingForPerson: [], limitMinutes: 15 },
          // The extract's as-of, and the rejected import after it.
          {
            system: 'portfolio-system',
            asOf: '2026-11-27T09:00:00.000Z',
            lastSyncedAt: '2026-12-02T09:00:00.000Z',
            recordCount: 12,
            projects: [],
            lastFailure: { at: '2026-12-04T09:00:00.000Z', kind: 'failed' },
            unreadable: [],
            waitingForPerson: [],
            limitMinutes: 1560,
          },
        ],
        // The type needs an id: the first deliverable by ref.
        heroDeliverableId: [...source.deliverables].sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }))[0]!.id,
        workflowDeliverableId: [...source.deliverables].sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }))[0]!.id,
      });
      // The rest of the book is read as before.
      expect({ ...read, meta: source.meta }).toStrictEqual(source);
    }, 240_000);

    it('uses the newest run when no Jira run has succeeded, and fails clearly when none has', async () => {
      await withoutSnapshot();
      await insertRun({ source: 'portfolio-csv', system: 'portfolio-system', status: 'succeeded', finishedAt: '2026-12-02T09:00:00Z', records: 12, asOf: '2026-11-27T09:00:00Z', position: 0 });
      const read = await new DbSource(handle.db).load();
      expect(read.meta.sourceKind).toBe('jira');
      expect(read.meta.asOf).toBe('2026-11-27');
      expect(read.meta.freshness).toHaveLength(1);

      await handle.db.execute(sql`update sync.sync_run set status = 'paused'`);
      await expect(new DbSource(handle.db).load()).rejects.toThrow(/sync\.snapshot is empty/);
    }, 240_000);

    it('still reads the snapshot when there is one', async () => {
      await reset();
      expect((await new DbSource(handle.db).load()).meta).toStrictEqual(source.meta);
    }, 240_000);
  });

  describe('sync_run finish time', () => {
    const insert = (status: string, finishedAt: string | null) =>
      handle.db.execute(sql`
        insert into sync.sync_run (snapshot_id, system, finished_at, status, source, mode)
        values (null, 'work-tracker', ${finishedAt}::timestamptz, ${status}::core.sync_status, 'jira', 'backfill')`);

    it('lets a running run have no finish time, and the record count and position default to 0', async () => {
      await reset();
      await insert('running', null);
      const r = await handle.db.execute<{ record_count: number; position: number }>(sql`select record_count, position from sync.sync_run where finished_at is null`);
      expect(r.rows).toEqual([{ record_count: 0, position: 0 }]);
    }, 240_000);

    it('refuses a run that is not running and has no finish time', async () => {
      await reset();
      for (const status of ['succeeded', 'failed', 'paused', 'rejected']) {
        await expect(insert(status, null), status).rejects.toMatchObject({ cause: { constraint: 'sync_run_finished_ck' } });
      }
      await expect(insert('failed', '2026-12-01T00:00:00Z')).resolves.toBeDefined();
    }, 240_000);
  });

  describe('the full-replace writer', () => {
    it('clears investment_request_link and reported_status, which hold foreign keys to the tables it replaces', async () => {
      await reset();
      const ir = source.investmentRequests[0]!;
      const person = source.people[0]!;
      await handle.db.execute(sql`insert into core.investment_request_link (ir_id, target_type, target_ref, source) values (${ir.id}, 'deliverable', 'TD-1', 'portfolio-csv')`);
      await handle.db.execute(
        sql`insert into core.reported_status (target_type, target_ref, period_end, rag, reported_by_id, reported_by_email, reported_at, extract_id)
          values ('deliverable', 'TD-1', '2026-11-30', 'green', ${person.id}, 'a@example.com', '2026-12-01T00:00:00Z', 'x')`,
      );
      await reset();
      const n = await handle.db.execute<{ link: number; status: number }>(
        sql`select (select count(*) from core.investment_request_link)::int as link, (select count(*) from core.reported_status)::int as status`,
      );
      expect(n.rows[0]).toEqual({ link: 0, status: 0 });
    }, 240_000);
  });

  describe('references to soft-deleted rows', () => {
    it('drops a stage evidence id whose evidence is soft-deleted', async () => {
      await reset();
      const run = source.pdlcRuns.find((r) => Object.values(r.stages).some((s) => s.evidenceIds.length > 1))!;
      const stage = Object.values(run.stages).find((s) => s.evidenceIds.length > 1)!;
      const gone = stage.evidenceIds[1]!;
      await handle.db.execute(sql`update core.evidence set deleted_at = now() where id = ${gone}`);
      const read = await new DbSource(handle.db).load();
      const readStage = read.pdlcRuns.find((r) => r.id === run.id)!.stages[stage.stageId];
      expect(readStage.evidenceIds).toEqual(stage.evidenceIds.filter((id) => id !== gone));
      expect(read.evidence.map((e) => e.id)).not.toContain(gone);
    }, 240_000);

    it('drops a pod member and a milestone outcome that are soft-deleted', async () => {
      await reset();
      const pod = source.pods.find((p) => p.memberIds.length > 1)!;
      const member = pod.memberIds[1]!;
      const milestone = source.milestones.find((m) => m.outcomeIds.length > 0)!;
      const outcomeId = milestone.outcomeIds[0]!;
      await handle.db.execute(sql`update core.outcome set deleted_at = now() where id = ${outcomeId}`);
      await handle.db.execute(sql`update core.person set deleted_at = now() where id = ${member}`);
      const read = await new DbSource(handle.db).load();
      expect(read.pods.find((p) => p.id === pod.id)!.memberIds).toEqual(pod.memberIds.filter((id) => id !== member));
      expect(read.milestones.find((m) => m.id === milestone.id)!.outcomeIds).toEqual(milestone.outcomeIds.filter((id) => id !== outcomeId));
    }, 240_000);

    it('drops a pod agent identity, a deliverable hub and a core-team seat that are soft-deleted', async () => {
      await reset();
      const pod = source.pods.find((p) => p.agentIdentityIds.length > 0)!;
      const agent = pod.agentIdentityIds[0]!;
      const deliverable = source.deliverables.find((d) => d.hubIds.length > 1 && Object.keys(d.coreTeam).length > 0)!;
      const hub = deliverable.hubIds[0]!;
      const [role, seat] = Object.entries(deliverable.coreTeam)[0]!;
      await handle.db.execute(sql`update core.agent_identity set deleted_at = now() where id = ${agent}`);
      await handle.db.execute(sql`update core.hub set deleted_at = now() where id = ${hub}`);
      await handle.db.execute(sql`update core.person set deleted_at = now() where id = ${seat!.personId}`);
      const read = await new DbSource(handle.db).load();
      expect(read.pods.find((p) => p.id === pod.id)!.agentIdentityIds).toEqual(pod.agentIdentityIds.filter((id) => id !== agent));
      const readDeliverable = read.deliverables.find((d) => d.id === deliverable.id)!;
      expect(readDeliverable.hubIds).toEqual(deliverable.hubIds.filter((id) => id !== hub));
      expect(readDeliverable.coreTeam).not.toHaveProperty(role);
      const expectedTeam = Object.fromEntries(Object.entries(deliverable.coreTeam).filter(([, s]) => s.personId !== seat!.personId));
      expect(readDeliverable.coreTeam).toEqual(expectedTeam);
    }, 240_000);

    it('keeps a reference that has no foreign key, so the rules can report it', async () => {
      await reset();
      const item = source.workItems.find((w) => w.outcomeId !== null)!;
      await handle.db.execute(sql`update core.outcome set deleted_at = now() where id = ${item.outcomeId}`);
      const read = await new DbSource(handle.db).load();
      expect(read.workItems.find((w) => w.key === item.key)!.outcomeId).toBe(item.outcomeId);
    }, 240_000);
  });

  describe('equal positions', () => {
    it('are allowed on an entity table and read in id order', async () => {
      await reset();
      const [a, b, c] = source.hubs.slice(0, 3).map((h) => h.id).sort();
      await handle.db.execute(sql`update core.hub set position = 900 where id in (${a}, ${b}, ${c})`);
      const read = await new DbSource(handle.db).load();
      const tail = read.hubs.filter((h) => [a, b, c].includes(h.id)).map((h) => h.id);
      expect(tail).toEqual([a, b, c]);
      // They sort after every hub that kept a smaller position.
      expect(read.hubs.slice(-3).map((h) => h.id)).toEqual([a, b, c]);
    }, 240_000);
  });
});
