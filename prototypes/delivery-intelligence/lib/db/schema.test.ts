import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import type { PortfolioData } from '@/lib/types';
import { createDb, type Database, type DbHandle } from './client';
import * as t from './schema';
import { writePortfolio } from './write';
import { takeTestSuiteLock } from '@/lib/sync/locks';

const url = process.env.DATABASE_URL;

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
const ROLLBACK = new Error('rollback');

/** The constraints and tables migration 0001 adds. */
describe.skipIf(!url)('migration 0001 constraints', () => {
  let handle: DbHandle;
  let lock: pg.Client;
  let db: Database;
  let source: PortfolioData;

  beforeAll(async () => {
    // Test files share one database: take a session lock so they run one at a time.
    lock = new pg.Client({ connectionString: url });
    await lock.connect();
    await takeTestSuiteLock(lock);
    handle = createDb(url);
    db = handle.db;
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
    source = createSyntheticPortfolio(DEFAULT_SEED);
    await writePortfolio(db, source);
  }, 300_000);

  afterAll(async () => {
    await handle?.close();
    await lock?.end();
  });

  /** Runs the statements in a transaction that is always rolled back; returns the constraint the database refused, or null when it accepted all. */
  async function attempt(run: (tx: Tx) => Promise<unknown>): Promise<string | null> {
    let refused: string | null = null;
    try {
      await db.transaction(async (tx) => {
        await run(tx);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) {
        const cause = (error as { cause?: { constraint?: string; message?: string } }).cause;
        refused = cause?.constraint ?? `unexpected: ${cause?.message ?? String(error)}`;
      }
    }
    return refused;
  }
  async function one<T>(rows: Promise<T[]>): Promise<T> {
    const row = (await rows)[0];
    if (!row) throw new Error('fixture row missing');
    return row;
  }

  it('investment_request_link: one live request per target, and only the known target types', async () => {
    const [a, b] = source.investmentRequests;
    const row = { irId: a!.id, targetType: 'deliverable', targetRef: 'TD-9001', source: 'portfolio-csv' as const };
    expect(await attempt((tx) => tx.insert(t.investmentRequestLink).values(row))).toBeNull();
    // A second live request for the same target is refused, whichever request it is.
    expect(await attempt((tx) => tx.insert(t.investmentRequestLink).values([row, { ...row, irId: b!.id }]))).toBe('investment_request_link_target_uq');
    // Once the first is soft-deleted, another request may claim the target.
    expect(
      await attempt(async (tx) => {
        await tx.insert(t.investmentRequestLink).values({ ...row, deletedAt: '2026-12-01T00:00:00Z' });
        await tx.insert(t.investmentRequestLink).values({ ...row, irId: b!.id });
      }),
    ).toBeNull();
    expect(await attempt((tx) => tx.insert(t.investmentRequestLink).values({ ...row, targetType: 'node' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.investmentRequestLink).values({ ...row, targetType: 'deliverables' }))).toBe('investment_request_link_target_type_ck');
    expect(await attempt((tx) => tx.insert(t.investmentRequestLink).values({ ...row, targetType: 'investment_request' }))).toBe('investment_request_link_target_type_ck');
  });

  it('reported_status: the target types, the commentary on red and amber, one row per period', async () => {
    const row = { targetType: 'deliverable', targetRef: 'TD-9001', periodEnd: '2026-11-30', rag: 'green' as const, reportedByEmail: 'a@example.com', reportedAt: '2026-12-01T00:00:00Z', extractId: 'x' };
    expect(await attempt((tx) => tx.insert(t.reportedStatus).values(row))).toBeNull();
    for (const targetType of ['investment_request', 'initiative', 'node']) {
      expect(await attempt((tx) => tx.insert(t.reportedStatus).values({ ...row, targetType })), targetType).toBeNull();
    }
    expect(await attempt((tx) => tx.insert(t.reportedStatus).values({ ...row, targetType: 'deliverables' }))).toBe('reported_status_target_type_ck');
    for (const rag of ['red', 'amber'] as const) {
      expect(await attempt((tx) => tx.insert(t.reportedStatus).values({ ...row, rag, commentary: null })), rag).toBe('reported_status_commentary_ck');
      expect(await attempt((tx) => tx.insert(t.reportedStatus).values({ ...row, rag, commentary: '   ' })), rag).toBe('reported_status_commentary_ck');
      expect(await attempt((tx) => tx.insert(t.reportedStatus).values({ ...row, rag, commentary: 'Vendor late.' })), rag).toBeNull();
    }
    expect(await attempt((tx) => tx.insert(t.reportedStatus).values({ ...row, rag: 'green', commentary: null }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.reportedStatus).values([row, row]))).toBe('reported_status_pk');
    expect(await attempt((tx) => tx.insert(t.reportedStatus).values([row, { ...row, periodEnd: '2026-12-31' }]))).toBeNull();
  });

  it('person.email: unique, and lower case', async () => {
    const [p1, p2] = source.people;
    expect(await attempt((tx) => tx.execute(sql`update core.person set email = 'ann@example.com' where id = ${p1!.id}`))).toBeNull();
    expect(
      await attempt(async (tx) => {
        await tx.execute(sql`update core.person set email = 'ann@example.com' where id = ${p1!.id}`);
        await tx.execute(sql`update core.person set email = 'ann@example.com' where id = ${p2!.id}`);
      }),
    ).toBe('person_email_unique');
    expect(await attempt((tx) => tx.execute(sql`update core.person set email = 'Ann@Example.com' where id = ${p1!.id}`))).toBe('person_email_lower_ck');
    // Two people with no email are fine.
    expect(await attempt((tx) => tx.execute(sql`update core.person set email = null where id in (${p1!.id}, ${p2!.id})`))).toBeNull();
  });

  it('pod.jira_option and agent_identity.account_id: unique where set', async () => {
    const [p1, p2] = source.pods;
    expect(
      await attempt(async (tx) => {
        await tx.execute(sql`update core.pod set jira_option = 'Alpha' where id = ${p1!.id}`);
        await tx.execute(sql`update core.pod set jira_option = 'Alpha' where id = ${p2!.id}`);
      }),
    ).toBe('pod_jira_option_unique');
    expect(await attempt((tx) => tx.execute(sql`update core.pod set jira_option = null`))).toBeNull();
    const [a1, a2] = source.agentIdentities;
    expect(
      await attempt(async (tx) => {
        await tx.execute(sql`update core.agent_identity set account_id = 'acct-1' where id = ${a1!.id}`);
        await tx.execute(sql`update core.agent_identity set account_id = 'acct-1' where id = ${a2!.id}`);
      }),
    ).toBe('agent_identity_account_id_unique');
  });

  it('deliverable.ref: unique among live rows only', async () => {
    const base = await one(db.select().from(t.deliverable).limit(1));
    const row = { ...base, id: 'TD-T9', position: 900_001, jiraId: null };
    // Two live deliverables with one ref are refused.
    expect(await attempt((tx) => tx.insert(t.deliverable).values(row))).toBe('deliverable_ref_live_uq');
    // After the first is soft-deleted, the ref can be used again.
    expect(
      await attempt(async (tx) => {
        await tx.execute(sql`update core.deliverable set deleted_at = now() where id = ${base.id}`);
        await tx.insert(t.deliverable).values(row);
      }),
    ).toBeNull();
    // The new live row holds the ref now: a third is refused.
    expect(
      await attempt(async (tx) => {
        await tx.execute(sql`update core.deliverable set deleted_at = now() where id = ${base.id}`);
        await tx.insert(t.deliverable).values(row);
        await tx.insert(t.deliverable).values({ ...row, id: 'TD-T10', position: 900_002 });
      }),
    ).toBe('deliverable_ref_live_uq');
  });

  it('position is no longer unique on entity tables', async () => {
    const hub = await one(db.select().from(t.hub).limit(1));
    expect(await attempt((tx) => tx.insert(t.hub).values({ ...hub, id: 'hub-dup' }))).toBeNull();
    const item = await one(db.select().from(t.workItem).limit(1));
    expect(await attempt((tx) => tx.insert(t.workItem).values({ ...item, key: 'ZZ-77', jiraId: null }))).toBeNull();
    const pos = await db.execute<{ n: number }>(sql`
      select count(*)::int n from pg_constraint c join pg_namespace s on s.oid = c.connamespace
      where s.nspname = 'core' and c.contype = 'u' and c.conname like '%\_position\_uq'`);
    // Only child tables keep a position key.
    const names = await db.execute<{ conname: string }>(sql`
      select c.conname from pg_constraint c join pg_namespace s on s.oid = c.connamespace
      where s.nspname = 'core' and c.contype = 'u' and c.conname like '%\_position\_uq' order by 1`);
    expect(names.rows.map((r) => r.conname)).toEqual(['pdlc_move_position_uq', 'pdlc_review_decision_position_uq', 'pdlc_review_position_uq']);
    expect(pos.rows[0]!.n).toBe(3);
  });

  it('raid_item.severity and dependency.need_by accept null', async () => {
    const raid = await one(db.select().from(t.raidItem).limit(1));
    expect(await attempt((tx) => tx.insert(t.raidItem).values({ ...raid, id: 'RD-T1', key: 'ZZ-T1', jiraId: null, severity: null }))).toBeNull();
    const dep = await one(db.select().from(t.dependency).limit(1));
    expect(await attempt((tx) => tx.insert(t.dependency).values({ ...dep, id: 'DP-T1', jiraId: null, needBy: null }))).toBeNull();
  });

  it('sync.status_map: keyed by site, workflow and status id', async () => {
    const row = { site: 'cloud-1', statusId: '10001', statusName: 'Closed', workflow: 'pdlc', mapsTo: 'closed' };
    expect(await attempt((tx) => tx.insert(t.statusMap).values([row, { ...row, workflow: 'raid' }, { ...row, site: 'cloud-2' }]))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.statusMap).values([row, row]))).toBe('status_map_pk');
  });

  it('raw.jira_changelog: the author account type is optional', async () => {
    const base = { historyId: 1, issueId: 2, created: '2026-12-01T00:00:00Z', items: [] };
    expect(await attempt((tx) => tx.insert(t.jiraChangelog).values({ ...base, authorAccountId: 'a1', authorAccountType: 'app' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.jiraChangelog).values(base))).toBeNull();
  });

  it('sync_run is indexed for the newest succeeded run of each source', async () => {
    const r = await db.execute<{ indexdef: string }>(sql`select indexdef from pg_indexes where schemaname = 'sync' and indexname = 'sync_run_source_finished_idx'`);
    expect(r.rows[0]?.indexdef).toMatch(/\(source, finished_at DESC/);
    expect(r.rows[0]?.indexdef).toMatch(/succeeded/);
  });

  it('the full-replace writer clears sync_cursor, field_map and status_map', async () => {
    await db.execute(sql`insert into sync.sync_cursor (project_key, last_updated) values ('DEMO', now())`);
    await db.execute(sql`insert into sync.field_map (site, logical_name, field_id, field_name) values ('s', 'deliverableId', 'customfield_1', 'Deliverable ID')`);
    await db.execute(sql`insert into sync.status_map (site, workflow, status_id, status_name, maps_to) values ('s', 'pdlc', '1', 'Open', 'x')`);
    await writePortfolio(db, source);
    const n = await db.execute<{ c: number; f: number; s: number }>(
      sql`select (select count(*) from sync.sync_cursor)::int c, (select count(*) from sync.field_map)::int f, (select count(*) from sync.status_map)::int s`,
    );
    expect(n.rows[0]).toEqual({ c: 0, f: 0, s: 0 });
  });
});
