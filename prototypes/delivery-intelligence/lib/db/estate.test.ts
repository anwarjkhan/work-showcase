import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { currentScan } from '@/lib/estate/current';
import { createDb, type DbHandle } from './client';
import * as t from './schema';

const url = process.env.DATABASE_URL;
const SITE = '00000000-0000-0000-0000-000000000001';
const FP = 'ab12' + 'c'.repeat(60);
const OTHER = 'ab13' + 'c'.repeat(60);

/** Its own database: the migration is applied to a fresh one, and no other test file can see these rows. */
describe.skipIf(!url)('estate tables', () => {
  const scratch = `di_estate_test_${process.pid}`;
  let admin: pg.Client;
  let h: DbHandle;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`drop database if exists ${scratch} with (force)`);
    await admin.query(`create database ${scratch}`);
    const u = new URL(url!);
    u.pathname = `/${scratch}`;
    h = createDb(u.toString());
    await migrate(h.db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
  }, 60_000);
  afterAll(async () => {
    await h?.close();
    await admin?.query(`drop database if exists ${scratch} with (force)`);
    await admin?.end();
  });
  beforeEach(async () => {
    await h.db.execute(sql`truncate estate.scan_run, estate.approved_map cascade`);
  });

  type Run = typeof t.estateScanRun.$inferInsert;
  const run = async (values: Partial<Run> = {}) => {
    const status = values.status ?? 'complete';
    const [row] = await h.db
      .insert(t.estateScanRun)
      .values({
        site: SITE,
        kind: 'full',
        status,
        startedAt: '2026-12-01T00:00:00Z',
        finishedAt: status === 'running' ? null : '2026-12-01T01:00:00Z',
        templateVersion: '0.3.0',
        fingerprintVersion: 1,
        requestBudget: 100,
        ...values,
      })
      .returning();
    return row!.id;
  };
  const project = (runId: string, values: Partial<typeof t.estateProject.$inferInsert> = {}) =>
    h.db.insert(t.estateProject).values({ runId, projectId: '1', key: 'AAA', name: 'A', style: 'company', ...values });
  const configuration = (runId: string, values: Partial<typeof t.estateConfiguration.$inferInsert> = {}) =>
    h.db.insert(t.estateConfiguration).values({ runId, fingerprint: FP, shortId: 'cfg-ab12', resolved: {}, ...values });
  const scheme = (runId: string, values: Partial<typeof t.estateScheme.$inferInsert> = {}) =>
    h.db.insert(t.estateScheme).values({ runId, kind: 'workflow-scheme', externalId: '7', raw: { a: 1 }, contentHash: FP, ...values });
  const score = (runId: string, values: Partial<typeof t.estateDimensionScore.$inferInsert> = {}) =>
    h.db.insert(t.estateDimensionScore).values({ runId, fingerprint: FP, dimension: 'fields', total: 1.75, items: 2, ...values });
  const gap = (runId: string, values: Partial<typeof t.estateGap.$inferInsert> = {}) =>
    h.db.insert(t.estateGap).values({ runId, position: 0, fingerprint: FP, dimension: 'fields', kind: 'missing', item: 'Pod', action: 'Add it', ...values });
  const usage = (runId: string, filled: number | null, total: number | null) =>
    h.db.insert(t.estateUsageCount).values({ runId, projectId: '1', field: 'Pod', filled, total });
  const suggested = (runId: string, values: Partial<typeof t.estateSuggestedMap.$inferInsert> = {}) =>
    h.db.insert(t.estateSuggestedMap).values({ runId, fingerprint: FP, itemKind: 'field', templateItem: 'Pod', candidate: 'pod', match: 'same-words', ...values });
  const approved = (values: Partial<typeof t.estateApprovedMap.$inferInsert> = {}) =>
    h.db
      .insert(t.estateApprovedMap)
      .values({ site: SITE, fingerprint: FP, itemKind: 'field', templateItem: 'Pod', candidate: 'pod', approvedBy: 'person-1', approvedAt: '2026-12-01T00:00:00Z', ...values });
  /** Refused by the named rule, not by some other one. */
  const refused = (work: PromiseLike<unknown>, constraint: string) =>
    expect(Promise.resolve(work)).rejects.toMatchObject({ cause: { constraint } });

  it('keeps the rules of a scan run', async () => {
    const base = await run();
    await run({ kind: 'delta', basedOn: base });
    await run({ kind: 'project', projectKey: 'AAA' });
    await run({ status: 'running' });
    await run({ status: 'partial' });
    await refused(run({ kind: 'delta' }), 'scan_run_based_on_ck');
    await refused(run({ basedOn: base }), 'scan_run_based_on_ck');
    await refused(run({ kind: 'project' }), 'scan_run_project_ck');
    await refused(run({ projectKey: 'AAA' }), 'scan_run_project_ck');
    await refused(run({ status: 'running', finishedAt: '2026-12-01T01:00:00Z' }), 'scan_run_finished_ck');
    await refused(run({ finishedAt: null }), 'scan_run_finished_ck');
    await refused(run({ requestBudget: 0 }), 'scan_run_budget_ck');
    await refused(run({ requestCount: -1 }), 'scan_run_budget_ck');
    await refused(run({ kind: 'weekly' as never }), 'scan_run_kind_ck');
    await refused(run({ status: 'done' as never }), 'scan_run_status_ck');
  });

  it('shows the newest complete full or delta scan of the site, and nothing else', async () => {
    expect(await currentScan(h.db, SITE)).toBeNull();
    const first = await run();
    const day = (n: number) => ({ startedAt: `2026-12-0${n}T00:00:00Z`, finishedAt: `2026-12-0${n}T01:00:00Z` });
    await run({ ...day(3), status: 'partial' });
    await run({ ...day(4), status: 'failed' });
    await run({ startedAt: '2026-12-05T00:00:00Z', status: 'running' });
    await run({ ...day(6), kind: 'project', projectKey: 'AAA' }); // E44
    await run({ ...day(7), site: 'another-site' });
    expect((await currentScan(h.db, SITE))?.id).toBe(first);
    const delta = await run({ ...day(2), kind: 'delta', basedOn: first });
    expect((await currentScan(h.db, SITE))?.id).toBe(delta);
  });

  it('says why a unit was not read, and only then', async () => {
    const id = await run();
    const unit = (state: 'pending' | 'done' | 'not-read', reason: string | null, externalId: string) =>
      h.db.insert(t.estateScanUnit).values({ runId: id, kind: 'workflow-scheme', externalId, state, reason });
    await unit('pending', null, '1');
    await unit('not-read', 'Jira refused access (403).', '2');
    await refused(unit('not-read', null, '3'), 'scan_unit_reason_ck');
    await refused(unit('done', 'x', '3'), 'scan_unit_reason_ck');
    await refused(unit('pending', null, '1'), 'scan_unit_pk');
    await refused(unit('lost' as never, null, '3'), 'scan_unit_state_ck');
  });

  it('keeps what was not read apart from zero', async () => {
    const id = await run();
    await project(id);
    await usage(id, null, null);
    await scheme(id, { raw: null, contentHash: null });
    await configuration(id);
    await score(id, { total: null, items: null });
    const [p] = await h.db.select().from(t.estateProject);
    expect([p!.archived, p!.issueCount, p!.epicLevelCount, p!.extraTypeCount, p!.boardCount, p!.class]).toEqual([null, null, null, null, null, null]);
    const [s] = await h.db.select().from(t.estateDimensionScore);
    expect([s!.total, s!.items]).toEqual([null, null]);
    await refused(scheme(id, { externalId: '8', contentHash: null }), 'scheme_read_ck');
    await refused(scheme(id, { externalId: '8', raw: null }), 'scheme_read_ck');
    await refused(scheme(id, { externalId: '8', contentHash: 'abc' }), 'scheme_hash_ck');
    await refused(scheme(id, { externalId: '8', kind: 'board' as never }), 'scheme_kind_ck');
    await refused(score(id, { dimension: 'links', items: null }), 'dimension_score_read_ck');
  });

  it('keeps quarter points exactly, and never more than the items', async () => {
    const id = await run();
    await configuration(id);
    await score(id, { total: 198.25, items: 199 });
    expect((await h.db.select().from(t.estateDimensionScore))[0]!.total).toBe(198.25);
    await refused(score(id, { dimension: 'links', total: 2.25, items: 2 }), 'dimension_score_total_ck');
    await refused(score(id, { dimension: 'links', total: -1 }), 'dimension_score_total_ck');
    await refused(score(id, { dimension: 'usage' as never }), 'dimension_score_dimension_ck');
  });

  it('lets a new project use the key of one that has gone', async () => {
    const id = await run();
    await project(id, { goneAt: '2026-12-01T00:00:00Z' });
    await project(id, { projectId: '2' });
    await refused(project(id, { projectId: '3' }), 'project_key_uq');
    await refused(project(id, { projectId: '4', key: 'BBB', issueCount: -1 }), 'project_counts_ck');
    await refused(project(id, { projectId: '4', key: 'BBB', style: 'other' as never }), 'project_style_ck');
    await refused(project(id, { projectId: '4', key: 'BBB', class: 'ready' as never }), 'project_class_ck');
  });

  it('keeps a configuration id honest, and never classes one as incompatible', async () => {
    const id = await run();
    await configuration(id);
    await configuration(id, { fingerprint: OTHER, shortId: 'cfg-ab13', class: 'not-assessed' });
    const third = 'ff00' + 'c'.repeat(60);
    await refused(configuration(id, { fingerprint: third, shortId: 'cfg-ab12' }), 'configuration_short_id_ck');
    await refused(configuration(id, { fingerprint: third, shortId: 'cfg-ff0' }), 'configuration_short_id_ck');
    await refused(configuration(id, { fingerprint: 'FF00', shortId: 'cfg-ff00' }), 'configuration_fingerprint_ck');
    await refused(configuration(id, { fingerprint: third, shortId: 'cfg-ff00', class: 'incompatible' }), 'configuration_class_ck');
  });

  it('ties links to rows of the same scan', async () => {
    const a = await run();
    const b = await run({ status: 'partial' });
    await project(a);
    await configuration(b);
    await scheme(b);
    const link = (runId: string) => h.db.insert(t.estateProjectConfiguration).values({ runId, projectId: '1', fingerprint: FP });
    await refused(link(a), 'project_configuration_configuration_fk');
    await refused(link(b), 'project_configuration_project_fk');
    const uses = (runId: string) => h.db.insert(t.estateProjectScheme).values({ runId, projectId: '1', kind: 'workflow-scheme', externalId: '7' });
    await refused(uses(a), 'project_scheme_scheme_fk');
    await scheme(a);
    await uses(a);
    await configuration(a);
    await link(a);
    await refused(link(a), 'project_configuration_pk');
  });

  it('gives a gap to a configuration, or for usage to a project', async () => {
    const id = await run();
    await project(id);
    await configuration(id);
    await gap(id, { changeKind: 'field-scheme' });
    const low = { fingerprint: null, projectId: '1', dimension: 'usage', kind: 'low-usage' } as const;
    await gap(id, { position: 1, ...low });
    await refused(gap(id, { position: 2, projectId: '1' }), 'gap_owner_ck');
    await refused(gap(id, { position: 2, fingerprint: null }), 'gap_owner_ck');
    await refused(gap(id, { position: 2, ...low, projectId: null }), 'gap_owner_ck');
    await refused(gap(id, { position: 2, ...low, kind: 'missing' }), 'gap_usage_ck');
    await refused(gap(id, { position: 2, kind: 'low-usage' }), 'gap_usage_ck');
    await refused(gap(id, { position: 2, kind: 'odd' as never }), 'gap_kind_ck');
    await refused(gap(id, { position: 2, dimension: 'speed' as never }), 'gap_dimension_ck');
    await refused(gap(id, { position: 2, changeKind: 'odd' as never }), 'gap_change_kind_ck');
    await refused(gap(id), 'gap_pk');
  });

  it('stores usage counts together, and lets an approximate count pass its total', async () => {
    const id = await run();
    await project(id);
    await usage(id, 51, 50);
    await h.db.delete(t.estateUsageCount);
    await refused(usage(id, 1, null), 'usage_count_ck');
    await refused(usage(id, null, 1), 'usage_count_ck');
    await refused(usage(id, -1, 1), 'usage_count_ck');
  });

  it('holds several suggestions for one item, and names the workflow of a status', async () => {
    const id = await run();
    await configuration(id);
    await suggested(id);
    await suggested(id, { candidate: 'POD' });
    await suggested(id, { itemKind: 'status', workflow: 'delivery-item', templateItem: 'In review', candidate: 'Peer Review', match: 'alias' });
    await refused(suggested(id, { itemKind: 'status' }), 'suggested_map_workflow_ck');
    await refused(suggested(id, { workflow: 'x' }), 'suggested_map_workflow_ck');
    await refused(suggested(id, { candidate: 'p', match: 'guess' as never }), 'suggested_map_match_ck');
    await refused(suggested(id, { candidate: 'p', itemKind: 'link' as never }), 'suggested_map_item_kind_ck');
  });

  it('keeps an approved map after its scan goes, one live map each way, and needs a person', async () => {
    const id = await run();
    await configuration(id);
    await approved();
    await h.db.delete(t.estateScanRun).where(eq(t.estateScanRun.id, id));
    expect(await h.db.select().from(t.estateConfiguration)).toHaveLength(0); // the scan's own rows go with it
    expect(await h.db.select().from(t.estateApprovedMap)).toHaveLength(1);
    await refused(approved({ candidate: 'squad' }), 'approved_map_item_uq');
    await refused(approved({ templateItem: 'Risk Tier' }), 'approved_map_candidate_uq');
    await approved({ site: 'another-site' });
    await approved({ fingerprint: OTHER });
    await h.db.update(t.estateApprovedMap).set({ lapsedAt: '2026-12-02T00:00:00Z' });
    await approved({ candidate: 'squad' });
    await refused(approved({ templateItem: 'Risk Tier', candidate: 'tier', approvedBy: ' ' }), 'approved_map_person_ck');
    await refused(approved({ templateItem: 'Risk Tier', candidate: 'tier', fingerprint: 'x' }), 'approved_map_fingerprint_ck');
    await refused(approved({ itemKind: 'status', templateItem: 'Done', candidate: 'Finished' }), 'approved_map_workflow_ck');
    await refused(approved({ templateItem: 'Risk Tier', candidate: 'tier', itemKind: 'link' as never }), 'approved_map_item_kind_ck');
  });
});
