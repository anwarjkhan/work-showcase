/**
 * Restricted issues on Postgres (packet 12-13, section 6; cases R01 to R33 that need a database). The fake Jira
 * answers `level is not EMPTY` with only the restricted issues and `level is EMPTY` with only the open ones, unless a
 * test makes it ignore or refuse the filter. Every restricted issue carries the marker `ZQXMARK`, and the search
 * `traces()` looks for it, the restricted keys, ids and Deliverable ID in every row of every raw, core and sync table.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { DEMO_CLOCK } from '@/lib/config/clock';
import { GATE_ROLE, PDLC_STAGES } from '@/lib/config/pdlc';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { DbSource } from '@/lib/db/source';
import { applyPortfolioAssignments } from '@/lib/db/upsert';
import { computeAll } from '@/lib/engine';
import { describeWorkflow } from '@/lib/agents/workflow';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { WorkflowScreen } from '@/components/workflow/WorkflowScreen';
import { HELD_RETURNED_WORDS, HELD_WORDS } from '@/components/workflow/bits';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import { openScratch, emptySyncTables, type Scratch } from '../test-db';
import { CsvFolderFeed } from '../portfolio/csv-folder-feed';
import { importExtract } from '../portfolio/import';
import { HoldRefused, releaseHold } from './held';
import { ACCT, FIELD_MAP_A, edit, fixtureIssue, move, outwardLink, inwardLink, productIssue, RUN_AT } from './normalise/test-input';
import { coreTablesWithJiraId, PURGED_BY_JIRA_ID } from './purge';
import { byCode, sandboxDirectory, sandboxIssues } from './sandbox-book';
import { LEVEL_REFUSED, runJiraSync, type JiraResult } from './run';
import { CLOUD_ID, fakeJira } from './test-fake';
import type { JiraChangelogHistory, JiraIssue } from './types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const MARK = 'ZQXMARK';
const REF = 'TD-987654321';
const LEVEL = { id: '10100', name: 'Restricted' };
const restrict = (i: JiraIssue): JiraIssue => ({ ...i, fields: { ...i.fields, security: LEVEL } });
const open = (i: JiraIssue): JiraIssue => {
  const copy = structuredClone(i);
  delete (copy.fields as { security?: unknown }).security;
  return copy;
};
const base = () => structuredClone(sandboxIssues);
const D = fixtureIssue('DEMO-2');
const T1 = fixtureIssue('DEMO-1');
const BTV = PDLC_STAGES.find((s) => s.name === 'Build, Test & Validate')!.id;

/** One restricted issue of each issue type (R01), all under one restricted deliverable with its own Deliverable ID. */
function family(): JiraIssue[] {
  let n = 0;
  const of = (from: JiraIssue, parent: JiraIssue | null, fields: Record<string, unknown> = {}) => {
    n += 1;
    return edit(from, { id: String(98700 + n), key: 'DEMO-' + (9870 + n), parent, noLinks: true, fields: { summary: `${MARK} ${n} ${from.fields.issuetype.name}`, ...fields } });
  };
  const theme = of(fixtureIssue('DEMO-1'), null);
  const initiative = of(fixtureIssue('DEMO-2'), T1);
  const deliverable = of(fixtureIssue('DEMO-4'), D, { deliverableId: REF });
  const epic = of(fixtureIssue('DEMO-10'), deliverable, { deliverableId: REF });
  const story = of(fixtureIssue('DEMO-23'), epic);
  const subtask = of(fixtureIssue('DEMO-21'), story);
  const outcome = of(fixtureIssue('DEMO-41'), deliverable);
  const criterion = of(fixtureIssue('DEMO-45'), outcome);
  const review = of(fixtureIssue('DEMO-67'), deliverable);
  const evidence = of(fixtureIssue('DEMO-82'), deliverable);
  const raid = of(fixtureIssue('DEMO-90'), deliverable);
  const dependency = of(fixtureIssue('DEMO-101'), deliverable);
  const milestone = of(fixtureIssue('DEMO-111'), deliverable);
  const product = edit(productIssue('Test results', 'Complete', 'DEMO-9884'), { id: '98714', parent: deliverable, fields: { summary: `${MARK} 14 Work Product` } });
  return [theme, initiative, deliverable, epic, story, subtask, outcome, criterion, review, evidence, raid, dependency, milestone, product].map(restrict);
}
const FAMILY = family();
const FAMILY_IDS = FAMILY.map((i) => i.id);
const FAMILY_KEYS = FAMILY.map((i) => i.key);
const [THEME, INITIATIVE, DELIVERABLE, EPIC, STORY, SUBTASK, OUTCOME] = FAMILY;

/** Tables the purge keeps by design: the three PTS tables (R28). */
const PTS = ['raw.portfolio_import', 'core.investment_request_link', 'core.reported_status'];

const url = process.env.DATABASE_URL;
describe.skipIf(!url)('restricted issues on isolated Postgres', () => {
  let scratch: Scratch;
  let db: Database;
  beforeAll(async () => {
    scratch = await openScratch();
    db = scratch.handle.db;
  }, 60000);
  afterAll(async () => {
    await scratch?.close();
  }, 30000);
  beforeEach(async () => {
    await emptySyncTables(scratch.handle);
    await db.execute(sql`truncate sync.held_slot, sync.withheld_ref, sync.scrub_marker, core.investment_request_link, core.investment_request cascade`);
    // held_release refuses update, delete and truncate (R33). Only a test empties it, with its truncate trigger off.
    await db.execute(sql`alter table sync.held_release disable trigger user`);
    await db.execute(sql`truncate sync.held_release`);
    await db.execute(sql`alter table sync.held_release enable trigger user`);
  });

  type Fake = ReturnType<typeof fakeJira>;
  const options = { pointsPerHour: 100_000_000, cloudId: CLOUD_ID, config: JIRA_CONFIG, projectKeys: ['DEMO'], boardIds: [42], directory: sandboxDirectory, now: RUN_AT };
  const run = (fake: Fake, mode: 'backfill' | 'incremental' | 'reconcile' = 'backfill', over: Partial<Parameters<typeof runJiraSync>[0]> = {}) =>
    runJiraSync({ ...options, pool: scratch.handle.pool, client: fake.client, mode, ...over });
  const withIssues = (issues: JiraIssue[], histories: { issueId: string; changeHistories: JiraChangelogHistory[] }[] = []) => {
    const fake = fakeJira();
    fake.state.issues = issues;
    fake.state.histories = histories;
    return fake;
  };

  /** Every raw, core and sync table (but the PTS tables) whose rows hold any of `needles`, as `schema.table: count`. */
  async function traces(needles: string[] = [MARK, REF, ...FAMILY_KEYS, ...FAMILY_IDS], keep: string[] = PTS) {
    const tables = await db.execute<{ name: string }>(sql`select table_schema || '.' || table_name as name from information_schema.tables
      where table_type = 'BASE TABLE' and table_schema in ('raw', 'core', 'sync') order by 1`);
    // A key or id counts only as a whole word: DEMO-9871 is not DEMO-98710.
    const words = needles.map((w) => '(^|[^A-Za-z0-9])' + w.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&') + '($|[^0-9])');
    const found: Record<string, number> = {};
    for (const { name } of tables.rows) {
      if (keep.includes(name)) continue;
      const [schema, table] = name.split('.');
      const hit = await db.execute<{ n: number }>(
        sql`select count(*)::int n from ${sql.identifier(schema!)}.${sql.identifier(table!)} x where x::text ~ any (select jsonb_array_elements_text(${JSON.stringify(words)}::jsonb))`,
      );
      if (hit.rows[0]!.n) found[name] = hit.rows[0]!.n;
    }
    return found;
  }
  const rawIssue = async (id: string) =>
    (await db.execute<{ payload: JiraIssue }>(sql`select payload from raw.jira_issue where jira_id = ${Number(id)}`)).rows[0]?.payload;
  const deletedTraces = async (id: string) =>
    (await db.execute<{ n: number }>(sql`select count(*)::int n from raw.jira_issue where jira_id = ${Number(id)} and deleted_at is not null`)).rows[0]!.n;
  const named = (r: JiraResult, key: string) => [...r.errors, ...r.findings].filter((n) => JSON.stringify(n).includes(key));

  it('R01 R02 a restricted issue of each type leaves no trace, and the book is the book without them', async () => {
    const without = await run(withIssues(base()));
    expect(without.status).toBe('succeeded');
    const plain = { counts: without.counts, errors: byCode(without.errors), findings: byCode(without.findings) };
    const plainBook = computeAll(await new DbSource(db).load(), DEMO_CLOCK);
    await emptySyncTables(scratch.handle);
    const fake = withIssues([...base(), ...FAMILY]);
    const result = await run(fake);
    expect(result.status).toBe('succeeded');
    // The restricted query found them all.
    expect(fake.state.requests[0]!.jql).toBe('project in ("DEMO") AND level is not EMPTY');
    expect(fake.state.requests[0]!.fields).toEqual(['id', 'key', 'security', FIELD_MAP_A.deliverableId]);
    expect(await traces()).toEqual({});
    expect({ counts: result.counts, errors: byCode(result.errors), findings: byCode(result.findings) }).toEqual(plain);
    const book = computeAll(await new DbSource(db).load(), DEMO_CLOCK);
    expect(book.portfolio).toEqual(plainBook.portfolio);
    expect(Object.keys(book.deliverables).sort()).toEqual(Object.keys(plainBook.deliverables).sort());
  });

  it('R03 a Jira that ignores the filter, in the search and the reconcile id list: dropped before writing', async () => {
    const fake = withIssues([...base(), ...FAMILY]);
    fake.state.ignoreLevel = true;
    expect((await run(fake)).status).toBe('succeeded');
    expect(await traces()).toEqual({});
    const reconcile = await run(fake, 'reconcile');
    expect(reconcile.status).toBe('succeeded');
    expect(await traces()).toEqual({});
  });

  it('R04 a stored issue that gains a level is purged everywhere, past findings and nested dependents included', async () => {
    const opened = FAMILY.map(open);
    expect((await run(withIssues([...base(), ...opened]))).status).toBe('succeeded');
    expect(Object.keys(await traces())).toContain('raw.jira_issue');
    // A past run's finding naming the story, with the sub-task as its dependent, and one naming an open issue too.
    const [past] = await db.select({ id: t.syncRun.id }).from(t.syncRun);
    const finding = {
      code: 'retirements',
      message: `${STORY!.key}, DEMO-20 (retirements, work_item).`,
      table: 'work_item',
      issueKeys: [STORY!.key, 'DEMO-20'],
      issueIds: [Number(STORY!.id), 20020],
      dependents: [{ ofId: Number(STORY!.id), ofKey: STORY!.key, table: 'work_item', issueIds: [Number(SUBTASK!.id)], issueKeys: [SUBTASK!.key] }],
    };
    await db.execute(sql`update sync.sync_run set findings = findings || ${JSON.stringify([finding])}::jsonb where id = ${past!.id}`);
    const result = await run(withIssues([...base(), ...FAMILY]), 'incremental', { now: '2026-11-21T00:00:00Z' });
    expect(result.status).toBe('succeeded');
    expect(await traces()).toEqual({});
    const [after] = await db.select({ findings: t.syncRun.findings }).from(t.syncRun).where(sql`id = ${past!.id}`);
    expect((after!.findings as { code: string }[]).find((f) => f.code === 'retirements')).toMatchObject({ issueKeys: ['DEMO-20'], issueIds: [20020], message: 'DEMO-20 (retirements, work_item).' });
    expect((after!.findings as { code: string }[]).find((f) => f.code === 'retirements')).not.toHaveProperty('dependents');
  });

  it('R05 the purge stands when the run then fails', async () => {
    expect((await run(withIssues([...base(), ...FAMILY.map(open)]))).status).toBe('succeeded');
    const fake = withIssues([...base(), ...FAMILY]);
    fake.state.hooks.before = (kind) => {
      if (kind === 'changelog') throw new Error('network gone');
    };
    const failed = await run(fake, 'incremental');
    expect(failed.status).toBe('failed');
    expect(await traces()).toEqual({});
  });

  it('R06 R07 a reconcile that pauses still purges, the restricted issues are not in its pause list, and 20% restricted does not pause it', async () => {
    const stories = base().filter((i) => i.fields.issuetype.name === 'Story');
    const everything = base();
    expect((await run(withIssues([...everything, ...FAMILY.map(open)]))).status).toBe('succeeded');
    // R07: every family issue gains a level (more than 20% of what was added), and nothing else goes: no pause.
    const seven = await run(withIssues([...everything, ...FAMILY]), 'reconcile');
    expect(seven.status).toBe('succeeded');
    expect(await traces()).toEqual({});
    // R06: put them back open, then restrict them while ten open stories disappear: the reconcile pauses on the ten only.
    expect((await run(withIssues([...everything, ...FAMILY.map(open)]))).status).toBe('succeeded');
    const gone = new Set(stories.slice(0, 10).map((s) => s.id));
    const paused = await run(withIssues([...everything.filter((i) => !gone.has(i.id)), ...FAMILY]), 'reconcile');
    expect(paused.status).toBe('paused');
    expect(await traces()).toEqual({});
    const listed = paused.findings.flatMap((f) => [...(f.issueKeys ?? []), ...(f.issueIds ?? []).map(String)]);
    for (const k of [...FAMILY_KEYS, ...FAMILY_IDS]) expect(listed).not.toContain(k);
    expect(listed.length).toBeGreaterThan(0);
  });

  it('R08 an open issue linked to a restricted one, both ways: the link is gone with its key, title and status', async () => {
    const a = fixtureIssue('DEMO-20');
    const out = outwardLink('Delivers', '59901', { id: STORY!.id, key: STORY!.key });
    (out.outwardIssue as unknown as Record<string, unknown>).fields = { summary: STORY!.fields.summary, status: STORY!.fields.status };
    const inn = inwardLink('Delivers', '59902', { id: DELIVERABLE!.id, key: DELIVERABLE!.key });
    (inn.inwardIssue as unknown as Record<string, unknown>).fields = { summary: DELIVERABLE!.fields.summary, status: { name: 'Hush status' } };
    a.fields.issuelinks = [...a.fields.issuelinks, out, inn];
    const issues = base().map((i) => (i.id === a.id ? a : i));
    expect((await run(withIssues([...issues, ...FAMILY]))).status).toBe('succeeded');
    expect(await traces([...FAMILY_KEYS, ...FAMILY_IDS, MARK, 'Hush status'])).toEqual({});
    const stored = await rawIssue(a.id);
    expect(stored!.fields.issuelinks.map((l) => l.id)).not.toContain('59901');
    expect(stored!.fields.issuelinks.map((l) => l.id)).not.toContain('59902');
  });

  it('R09 open children of a restricted deliverable are not written and name only themselves; a work item under it has no deliverable, parent or Epic', async () => {
    const outcome = edit(fixtureIssue('DEMO-42'), { parent: DELIVERABLE });
    const raid = edit(fixtureIssue('DEMO-92'), { parent: DELIVERABLE });
    const milestone = edit(fixtureIssue('DEMO-111'), { parent: DELIVERABLE, noLinks: true });
    const story = edit(fixtureIssue('DEMO-24'), { parent: EPIC });
    const children = [outcome, raid, milestone, story];
    const ids = new Set(children.map((c) => c.id));
    const result = await run(withIssues([...base().filter((i) => !ids.has(i.id)), ...children, ...FAMILY]));
    expect(result.status).toBe('succeeded');
    expect(await traces()).toEqual({});
    for (const child of [outcome, raid, milestone]) {
      const about = result.errors.filter((e) => JSON.stringify(e).includes(child.key));
      expect(about.map((e) => e.code)).toEqual(['unresolved-deliverable']);
      expect(about[0]!.issueKeys ?? [child.key]).toEqual([child.key]);
    }
    expect((await db.execute(sql`select 1 from core.outcome where jira_id = ${Number(outcome.id)} union all select 1 from core.raid_item where jira_id = ${Number(raid.id)} union all select 1 from core.milestone where jira_id = ${Number(milestone.id)}`)).rows).toEqual([]);
    const [w] = (await db.execute<{ deliverable_id: string | null; parent_key: string | null; epic_key: string | null }>(sql`select deliverable_id, parent_key, epic_key from core.work_item where jira_id = ${Number(story.id)}`)).rows;
    expect(w).toEqual({ deliverable_id: null, parent_key: null, epic_key: null });
  });

  it('R10 history of an open issue that mentions a restricted one is not stored', async () => {
    const history = (id: string, item: JiraChangelogHistory['items'][number]): JiraChangelogHistory => ({ ...move(id, '2026-11-10T10:00:00.000+0000', ACCT.ada, 'To do', 'In progress'), items: [item] });
    const histories = [
      {
        issueId: '20040',
        changeHistories: [
          history('91001', { field: 'Link', fieldtype: 'jira', from: null, fromString: null, to: STORY!.key, toString: `This issue delivers ${STORY!.key}` }),
          history('91002', { field: 'Parent', fieldtype: 'jira', from: EPIC!.id, fromString: EPIC!.key, to: '20003', toString: 'DEMO-3' }),
          history('91003', { field: 'summary', fieldtype: 'jira', from: null, fromString: 'Old title', to: null, toString: 'Ledger exported nightly' }),
        ],
      },
    ];
    expect((await run(withIssues([...base(), ...FAMILY], histories))).status).toBe('succeeded');
    expect(await traces()).toEqual({});
    // Only what the normaliser reads is kept (6.2 item 5): the link and summary items go, and no item names the restricted issues.
    const kept = await db.execute<{ id: string; items: JiraChangelogHistory['items'] }>(sql`select history_id id, items from raw.jira_changelog where issue_id = 20040 and history_id in ('91001','91002','91003') order by 1`);
    expect(kept.rows.flatMap((r) => r.items).filter((i) => ['Link', 'summary'].includes(i.field))).toEqual([]);
    expect(JSON.stringify(kept.rows)).not.toMatch(new RegExp([STORY!.key, EPIC!.key, EPIC!.id].join('|')));
  });

  it('R11 when the level is removed, the issue is back with its history at the next run', async () => {
    // Only some issue types keep history (an Outcome does); this one sits under an open deliverable.
    const outcome = edit(OUTCOME!, { parent: fixtureIssue('DEMO-3') });
    const opened = edit(open(outcome), { fields: { updated: '2026-11-20T18:00:00.000+0000' } });
    const histories = [{ issueId: outcome.id, changeHistories: [move('91101', '2026-11-10T10:00:00.000+0000', ACCT.ada, 'To do', 'In progress')] }];
    expect((await run(withIssues([...base(), outcome], histories))).status).toBe('succeeded');
    expect(await traces([outcome.key, outcome.id, MARK])).toEqual({});
    expect((await run(withIssues([...base(), opened], histories), 'incremental', { now: '2026-11-21T00:00:00Z' })).status).toBe('succeeded');
    expect((await rawIssue(outcome.id))?.key).toBe(outcome.key);
    expect((await db.execute(sql`select 1 from core.outcome where jira_id = ${Number(outcome.id)} and deleted_at is null`)).rows).toHaveLength(1);
    const h = await db.execute(sql`select 1 from raw.jira_changelog where issue_id = ${Number(outcome.id)} and history_id = '91101'`);
    expect(h.rows).toHaveLength(1);
  });

  it('R12 a Jira that answers 400 to the filter: the run fails, says why, and sends no search without it', async () => {
    const fake = withIssues([...base(), ...FAMILY]);
    fake.state.rejectLevel = true;
    const result = await run(fake);
    expect(result.status).toBe('failed');
    expect(result.errors.map((e) => e.message)).toContain(LEVEL_REFUSED);
    expect(fake.state.requests.length).toBeGreaterThan(0);
    expect(fake.state.requests.every((r) => /\blevel is (not )?EMPTY\b/.test(r.jql))).toBe(true);
    expect((await db.execute(sql`select 1 from raw.jira_issue`)).rows).toEqual([]);
    const [record] = await db.select({ status: t.syncRun.status }).from(t.syncRun);
    expect(record?.status).toBe('failed');
  });

  it('R13 a site with no security field: the run fails with a clear message and makes no search', async () => {
    const fake = withIssues(base());
    fake.state.fields = fake.state.fields.filter((f) => f.id !== 'security');
    const result = await run(fake);
    expect(result.status).toBe('failed');
    expect(result.errors.map((e) => e.message).join(' ')).toContain('does not report security levels');
    expect(fake.state.requests).toEqual([]);
  });

  it('R15 a restricted issue whose key changed before leaves neither key', async () => {
    // History is kept for an Outcome, so its Key change is stored; this one sits under an open deliverable.
    const outcome = edit(OUTCOME!, { parent: fixtureIssue('DEMO-3') });
    const before = edit(outcome, { key: 'DEMO-9899' });
    const renamed = edit(open(outcome), { fields: { updated: '2026-11-20T18:00:00.000+0000' } });
    const histories = [
      {
        issueId: outcome.id,
        changeHistories: [
          {
            id: '91501',
            author: { accountId: ACCT.ada, accountType: 'atlassian', displayName: 'Ada', active: true },
            created: '2026-11-10T10:00:00.000+0000',
            items: [{ field: 'Key', fieldtype: 'jira', from: null, fromString: 'DEMO-9899', to: null, toString: outcome.key }],
          } as JiraChangelogHistory,
        ],
      },
    ];
    expect((await run(withIssues([...base(), open(before)]))).status).toBe('succeeded');
    expect((await run(withIssues([...base(), renamed], histories), 'incremental')).status).toBe('succeeded');
    expect(Object.keys(await traces(['DEMO-9899']))).not.toEqual([]);
    // A past finding that names only the old key: only the older keys `prepare` reads from history cover it.
    const old = { code: 'DQ5', issueKeys: ['DEMO-9899'], message: 'DEMO-9899 (DQ5).' };
    await db.execute(sql`update sync.sync_run set findings = findings || ${JSON.stringify([old])}::jsonb`);
    // Now restricted, with the new key only: the old key goes too.
    expect((await run(withIssues([...base(), outcome]), 'incremental')).status).toBe('succeeded');
    expect(await traces(['DEMO-9899', outcome.key, outcome.id, MARK])).toEqual({});
  });

  it('R18 R31 with purgeDeleted, an issue gone at reconcile is purged; unarchived, it comes back rebuilt with no trace of the purge', async () => {
    const config = { ...JIRA_CONFIG, purgeDeleted: true };
    const story = open(STORY!);
    const parentless = edit(story, { parent: fixtureIssue('DEMO-10') });
    expect((await run(withIssues([...base(), parentless]), 'backfill', { config })).status).toBe('succeeded');
    expect(await rawIssue(story.id)).toBeDefined();
    const gone = await run(withIssues(base()), 'reconcile', { config });
    expect(gone.status).toBe('succeeded');
    expect(await rawIssue(story.id)).toBeUndefined();
    expect(await traces([story.key, story.id, MARK])).toEqual({});
    // R31: unarchived.
    const back = await run(withIssues([...base(), parentless]), 'reconcile', { config });
    expect(back.status).toBe('succeeded');
    expect((await rawIssue(story.id))?.key).toBe(story.key);
    expect(await deletedTraces(story.id)).toBe(0);
    const w = await db.execute<{ deleted_at: string | null }>(sql`select deleted_at from core.work_item where jira_id = ${Number(story.id)}`);
    expect(w.rows).toEqual([{ deleted_at: null }]);
  });

  it('R19 a link from A to a restricted issue in another project, synced in separate runs: A drops the link and the key', async () => {
    const other = restrict(edit(fixtureIssue('DEMO-23'), { id: '98801', key: 'OPS-5', parent: null, noLinks: true, fields: { summary: MARK + ' ops' } }));
    const a = fixtureIssue('DEMO-22');
    a.fields.issuelinks = [outwardLink('Delivers', '59911', { id: other.id, key: other.key })];
    const issues = [...base().map((i) => (i.id === a.id ? a : i)), other];
    const all = ['DEMO', 'OPS'];
    expect((await run(withIssues(issues), 'backfill', { projectKeys: ['DEMO'], allProjectKeys: all })).status).toBe('succeeded');
    expect((await run(withIssues(issues), 'backfill', { projectKeys: ['OPS'], allProjectKeys: all })).status).toBe('succeeded');
    expect(await traces(['OPS-5', '98801', MARK])).toEqual({});
  });

  it('R20 a stored link to, and a stored child of, an issue that then gains a level are both cleaned', async () => {
    const a = fixtureIssue('DEMO-22');
    a.fields.issuelinks = [outwardLink('Delivers', '59921', { id: STORY!.id, key: STORY!.key })];
    const child = edit(fixtureIssue('DEMO-21'), { id: '98820', key: 'DEMO-9820', parent: STORY });
    const issues = [...base().map((i) => (i.id === a.id ? a : i)), child];
    const opened = [open(THEME!), open(INITIATIVE!), open(DELIVERABLE!), open(EPIC!), open(STORY!)];
    expect((await run(withIssues([...issues, ...opened]))).status).toBe('succeeded');
    expect((await db.execute(sql`select 1 from raw.jira_issue_link where link_id = '59921'`)).rows).toHaveLength(1);
    expect((await rawIssue(child.id))!.fields.parent?.key).toBe(STORY!.key);
    const restricted = opened.map((i) => (i.id === STORY!.id ? STORY! : i));
    expect((await run(withIssues([...issues, ...restricted]), 'incremental')).status).toBe('succeeded');
    expect((await db.execute(sql`select 1 from raw.jira_issue_link where link_id = '59921'`)).rows).toEqual([]);
    expect((await rawIssue(child.id))!.fields.parent).toBeUndefined();
    expect(await traces([STORY!.key, STORY!.id, STORY!.fields.summary as string])).toEqual({});
  });

  it('R21 R29 payloads stored before 13.1 are reduced once under reduce-v1; then a run with nothing to purge scans no payload', async () => {
    expect((await run(withIssues(base()))).status).toBe('succeeded');
    // A database from before 13.1: no marker.
    await db.execute(sql`truncate sync.scrub_marker`);
    const seen: string[] = [];
    const real = pg.Client.prototype.query;
    const tap = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (this: pg.Client, ...args: unknown[]) {
      const q = args[0] as string | { text?: string };
      seen.push(typeof q === 'string' ? q : (q?.text ?? ''));
      return (real as (...a: unknown[]) => unknown).apply(this, args);
    } as never);
    try {
      expect((await run(withIssues(base()), 'incremental')).status).toBe('succeeded');
      const scans = () => seen.filter((q) => /select jira_id id, payload, payload_hash hash from raw\.jira_issue/.test(q));
      expect(scans().length).toBeGreaterThan(0);
      expect(await db.select().from(t.scrubMarker)).toMatchObject([{ name: 'reduce-v1' }]);
      seen.length = 0;
      expect((await run(withIssues(base()), 'incremental')).status).toBe('succeeded');
      // R29: no payload is read for a purge, no LIKE scan runs, and the withheld hashes are refreshed.
      expect(scans()).toEqual([]);
      expect(seen.filter((q) => /like any/.test(q))).toEqual([]);
      expect(seen.some((q) => /insert into sync\.withheld_ref/.test(q))).toBe(true);
    } finally {
      tap.mockRestore();
    }
  });

  it('R22 an open work item whose Outcome ID names a restricted outcome, as a string, an object and an array: null in raw, no error names it', async () => {
    const values = [OUTCOME!.key, { id: OUTCOME!.id, key: OUTCOME!.key }, [OUTCOME!.key]];
    const stories = values.map((v, n) => edit(fixtureIssue('DEMO-2' + (5 + n)), { fields: { outcomeId: v } }));
    const ids = new Set(stories.map((s) => s.id));
    const result = await run(withIssues([...base().filter((i) => !ids.has(i.id)), ...stories, ...FAMILY]));
    expect(result.status).toBe('succeeded');
    const field = JIRA_CONFIG && (await db.select().from(t.fieldMap)).find((f) => f.logicalName === 'outcomeId')!.fieldId;
    for (const s of stories) expect((await rawIssue(s.id))!.fields[field]).toBeNull();
    expect(named(result, OUTCOME!.key)).toEqual([]);
    expect(await traces()).toEqual({});
  });

  describe('held slots', () => {
    const products = PDLC_STAGES.flatMap((s) => s.workProducts.map((w) => ({ stage: s.id, ...w })));
    const testResults = products.find((p) => p.label === 'Test results')!;
    /** Two reviews of DEMO-3's current stage for the Tech Lead: an older round approved by X, and a newer one (returned by Fay, or pending). */
    function rounds(x: string, newer: 'Returned' | 'Pending') {
      const older = edit(fixtureIssue('DEMO-67'), { id: '98901', key: 'DEMO-9901', status: 'Approved', fields: { created: '2026-11-02T09:00:00.000+0000', updated: '2026-11-03T09:00:00.000+0000' } });
      const newest = edit(fixtureIssue('DEMO-67'), { id: '98902', key: 'DEMO-9902', status: newer, fields: { created: '2026-11-05T09:00:00.000+0000', updated: '2026-11-06T09:00:00.000+0000' } });
      const histories = [
        { issueId: older.id, changeHistories: [move('92001', '2026-11-03T09:00:00.000+0000', x, 'Pending', 'Approved')] },
        ...(newer === 'Returned' ? [{ issueId: newest.id, changeHistories: [move('92002', '2026-11-06T09:00:00.000+0000', ACCT.fay, 'Pending', 'Returned', 'Test evidence missing')] }] : []),
      ];
      const issues = base().filter((i) => i.key !== 'DEMO-67');
      return { older, newest, histories, issues };
    }
    const review = async () =>
      (await db.execute<{ state: string; reviewer_id: string | null }>(sql`select state, reviewer_id from core.pdlc_review where run_id = 'jira-20003' and stage_id = ${BTV} and role_id = 'tech-lead'`)).rows[0];
    const decisions = async () =>
      (await db.execute<{ decision: string; reviewer_id: string }>(sql`select decision, reviewer_id from core.pdlc_review_decision where run_id = 'jira-20003' and stage_id = ${BTV} and role_id = 'tech-lead' order by position`)).rows;
    const holds = () => db.select().from(t.heldSlot);
    const gateHolder = async () =>
      (await db.execute<{ person_id: string }>(sql`select person_id from core.deliverable_core_seat where deliverable_id = 'jira-20003' and role_id = ${GATE_ROLE}`)).rows[0]!.person_id;

    it('R17 a refused review then restricted, with an approved round by X visible: held returned, nameless, and shown as held', async () => {
      const x = ACCT.eli;
      const { older, newest, histories, issues } = rounds(x, 'Returned');
      expect((await run(withIssues([...issues, older, newest], histories))).status).toBe('succeeded');
      expect(await review()).toMatchObject({ state: 'returned', reviewer_id: 'person-fay' });
      const xId = (await db.execute<{ id: string; name: string }>(sql`select id, name from core.person where account_id = ${x}`)).rows[0]!;
      const seat = (await db.execute<{ person_id: string }>(sql`select person_id from core.deliverable_core_seat where deliverable_id = 'jira-20003' and role_id = 'tech-lead'`)).rows[0];
      expect(seat?.person_id).not.toBe(xId.id);
      const result = await run(withIssues([...issues, older, restrict(newest)], histories), 'incremental');
      expect(result.status).toBe('succeeded');
      expect(await review()).toEqual({ state: 'returned', reviewer_id: null });
      expect((await decisions()).filter((d) => d.decision === 'approved')).toEqual([]);
      expect(await holds()).toMatchObject([{ pdlcRunId: 'jira-20003', stageId: BTV, slotKind: 'review', slot: 'tech-lead', ceiling: 'returned' }]);
      expect(JSON.stringify(await holds())).not.toMatch(/DEMO-9902|98902/);
      expect(await traces(['DEMO-9902', '98902', 'Test evidence missing'])).toEqual({});
      const data = await new DbSource(db).load();
      const slot = data.pdlcRuns.find((r) => r.deliverableId === 'jira-20003')!.stages[BTV as keyof (typeof data.pdlcRuns)[number]['stages']].reviews.find((r) => r.roleId === 'tech-lead')!;
      expect(slot).toMatchObject({ state: 'returned', reviewerId: null, decisions: [], held: true });
      // The engine takes a returned review with no reviewer and does not count it as approved.
      const results = computeAll(data, DEMO_CLOCK);
      expect(results.deliverables['jira-20003']).toBeDefined();
      const view = describeWorkflow(data, results, 'jira-20003')!;
      const stage = view.stages.find((s) => s.definition.id === BTV)!;
      expect(stage.reviews.find((r) => r.roleId === 'tech-lead')!.state).toBe('returned');
      expect(stage.reviews.every((r) => r.state === 'approved')).toBe(false);
      const store = createDemoStore({ sourceId: 'db', label: 'Jira', data, loadable: [] });
      const html = renderToStaticMarkup(
        <DemoStoreProvider store={store}>
          <PageMetaProvider>
            <WorkflowScreen id="jira-20003" />
          </PageMetaProvider>
        </DemoStoreProvider>,
      );
      expect(html).toContain(HELD_WORDS);
      const panel = html.slice(html.indexOf('data-testid="review-tech-lead"'));
      expect(panel.slice(0, panel.indexOf('data-testid="review-', 30))).not.toContain(xId.name);
      expect(html).not.toContain('Approved by ' + xId.name);
      void HELD_RETURNED_WORDS;
    });

    it('R25 a pending review with an older approved round by X, the pending one restricted: stays pending, nameless', async () => {
      const { older, newest, histories, issues } = rounds(ACCT.eli, 'Pending');
      expect((await run(withIssues([...issues, older, newest], histories))).status).toBe('succeeded');
      expect((await review())!.state).toBe('pending');
      expect((await run(withIssues([...issues, older, restrict(newest)], histories), 'incremental')).status).toBe('succeeded');
      expect(await review()).toEqual({ state: 'pending', reviewer_id: null });
      expect((await decisions()).filter((d) => d.decision === 'approved')).toEqual([]);
      expect(await holds()).toMatchObject([{ slot: 'tech-lead', ceiling: 'pending' }]);
    });

    it('R32 the hold survives a change of Deliverable ID and a reconcile', async () => {
      const { older, newest, histories, issues } = rounds(ACCT.eli, 'Returned');
      expect((await run(withIssues([...issues, older, newest], histories))).status).toBe('succeeded');
      expect((await run(withIssues([...issues, older, restrict(newest)], histories), 'incremental')).status).toBe('succeeded');
      const renamed = issues.map((i) => (i.key === 'DEMO-3' ? edit(i, { fields: { deliverableId: 'TD-1009', updated: '2026-11-20T18:00:00.000+0000' } }) : i));
      // The change arrives with an incremental run; the reconcile then rebuilds from what raw holds.
      expect((await run(withIssues([...renamed, older, restrict(newest)], histories), 'incremental')).status).toBe('succeeded');
      expect((await run(withIssues([...renamed, older, restrict(newest)], histories), 'reconcile')).status).toBe('succeeded');
      expect((await db.execute(sql`select ref from core.deliverable where id = 'jira-20003'`)).rows).toEqual([{ ref: 'TD-1009' }]);
      expect(await holds()).toHaveLength(1);
      expect(await review()).toEqual({ state: 'returned', reviewer_id: null });
    });

    it('R23 a work product slot claimed twice, one claim then restricted: not complete, and nameless when lowered', async () => {
      const kept = productIssue('Test results', 'Complete', 'DEMO-501');
      const second = edit(productIssue('Test results', 'Drafted', 'DEMO-9502'), { fields: { summary: MARK + ' second claim' } });
      expect((await run(withIssues([...base(), kept, second]))).status).toBe('succeeded');
      const slot = async () =>
        (await db.execute<{ state: string; owner_id: string | null; document_link: string | null }>(
          sql`select state, owner_id, document_link from core.pdlc_work_product where run_id = 'jira-20003' and stage_id = ${testResults.stage} and id = ${testResults.id}`,
        )).rows[0];
      expect((await slot())!.state).toBe('missing');
      expect((await run(withIssues([...base(), kept, restrict(second)]), 'incremental')).status).toBe('succeeded');
      expect(await slot()).toEqual({ state: 'missing', owner_id: null, document_link: null });
      expect(await holds()).toMatchObject([{ slotKind: 'work-product', slot: testResults.id, ceiling: 'missing' }]);
      expect(await traces([MARK, 'DEMO-9502', second.id])).toEqual({});
    });

    it('R24 sync:held releases with the gate-role seat holder and a reason, and refuses anyone else, no reason and a short one', async () => {
      const { older, newest, histories, issues } = rounds(ACCT.eli, 'Returned');
      expect((await run(withIssues([...issues, older, newest], histories))).status).toBe('succeeded');
      const restricted = [...issues, older, restrict(newest)];
      expect((await run(withIssues(restricted, histories), 'incremental')).status).toBe('succeeded');
      const gate = await gateHolder();
      const release = { deliverableRef: 'TD-1001', stageId: BTV, slot: 'tech-lead', at: RUN_AT };
      await expect(releaseHold(db, { ...release, by: 'person-gus', reason: 'Checked with InfoSec today' })).rejects.toBeInstanceOf(HoldRefused);
      await expect(releaseHold(db, { ...release, by: gate, reason: '' })).rejects.toBeInstanceOf(HoldRefused);
      await expect(releaseHold(db, { ...release, by: gate, reason: 'short' })).rejects.toBeInstanceOf(HoldRefused);
      expect(await db.select().from(t.heldRelease)).toEqual([]);
      const cli = (...args: string[]) =>
        spawnSync(process.execPath, [fileURLToPath(new URL('../../../scripts/sync-held.mjs', import.meta.url)), ...args], {
          cwd: fileURLToPath(new URL('../../../', import.meta.url)),
          env: { ...process.env, DATABASE_URL: scratch.url, SYNC_PRODUCT_OWNER: '' },
          encoding: 'utf8',
        });
      const refused = cli('--release', 'TD-1001', BTV, 'tech-lead', '--by', 'person-ben', '--reason', 'Checked with InfoSec today');
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain('Refused.');
      const listed = cli();
      expect(listed.stdout).toContain('TD-1001');
      const done = cli('--release', 'TD-1001', BTV, 'tech-lead', '--by', gate, '--reason', 'Checked with InfoSec today');
      expect(done.stderr).toBe('');
      expect(done.status).toBe(0);
      expect(await db.select().from(t.heldRelease)).toMatchObject([{ releasedBy: gate, basis: 'gate-seat', reason: 'Checked with InfoSec today', ceiling: 'returned' }]);
      expect(await holds()).toEqual([]);
      // The next run shows what Jira shows: the visible round, approved by its reviewer.
      expect((await run(withIssues(restricted, histories), 'incremental')).status).toBe('succeeded');
      expect((await review())!.state).toBe('approved');
    });

    it('R24 the product owner may release too, and nobody else', async () => {
      const { older, newest, histories, issues } = rounds(ACCT.eli, 'Returned');
      expect((await run(withIssues([...issues, older, newest], histories))).status).toBe('succeeded');
      expect((await run(withIssues([...issues, older, restrict(newest)], histories), 'incremental')).status).toBe('succeeded');
      const release = { deliverableRef: 'TD-1001', stageId: BTV, slot: 'tech-lead', at: RUN_AT, reason: 'Agreed with the owner' };
      await expect(releaseHold(db, { ...release, by: 'person-cleo', productOwner: 'person-dev' })).rejects.toBeInstanceOf(HoldRefused);
      // The seat holder must be a live person: one who has left is refused.
      const gate = await gateHolder();
      await db.execute(sql`update core.person set deleted_at = now() where id = ${gate}`);
      await expect(releaseHold(db, { ...release, by: gate })).rejects.toBeInstanceOf(HoldRefused);
      await db.execute(sql`update core.person set deleted_at = null where id = ${gate}`);
      expect(await releaseHold(db, { ...release, by: 'person-dev', productOwner: 'person-dev' })).toBe('product-owner');
      expect(await db.select().from(t.heldRelease)).toMatchObject([{ releasedBy: 'person-dev', basis: 'product-owner' }]);
    });

    it('M1 R17 with the restricting run failing after the purge: core and the panel name no one above the ceiling', async () => {
      const x = ACCT.eli;
      const { older, newest, histories, issues } = rounds(x, 'Returned');
      expect((await run(withIssues([...issues, older, newest], histories))).status).toBe('succeeded');
      const failing = withIssues([...issues, older, restrict(newest)], histories);
      failing.state.hooks.before = (kind) => {
        if (kind === 'changelog') throw new Error('network gone');
      };
      expect((await run(failing, 'incremental')).status).toBe('failed');
      expect(await holds()).toMatchObject([{ slot: 'tech-lead', ceiling: 'returned' }]);
      expect(await review()).toEqual({ state: 'returned', reviewer_id: null });
      const xId = (await db.execute<{ id: string; name: string }>(sql`select id, name from core.person where account_id = ${x}`)).rows[0]!;
      expect((await decisions()).filter((d) => d.decision === 'approved' || d.reviewer_id === xId.id)).toEqual([]);
      const data = await new DbSource(db).load();
      const store = createDemoStore({ sourceId: 'db', label: 'Jira', data, loadable: [] });
      const html = renderToStaticMarkup(
        <DemoStoreProvider store={store}>
          <PageMetaProvider>
            <WorkflowScreen id="jira-20003" />
          </PageMetaProvider>
        </DemoStoreProvider>,
      );
      expect(html).toContain(HELD_WORDS);
      for (const words of ['Approved by ' + xId.name, 'Returned by ' + xId.name, 'Returned by Fay']) expect(html).not.toContain(words);
      const panel = html.slice(html.indexOf('data-testid="review-tech-lead"'));
      expect(panel.slice(0, panel.indexOf('data-testid="review-', 30))).not.toContain(xId.name);
    });

    it('S5 a refused review gone at reconcile holds its slot: with purgeDeleted on, and with it off (where it is marked deleted)', async () => {
      for (const purgeDeleted of [true, false]) {
        await emptySyncTables(scratch.handle);
        await db.execute(sql`truncate sync.held_slot`);
        const config = { ...JIRA_CONFIG, purgeDeleted };
        const { older, newest, histories, issues } = rounds(ACCT.eli, 'Returned');
        expect((await run(withIssues([...issues, older, newest], histories), 'backfill', { config })).status).toBe('succeeded');
        // The sync account no longer sees the refusal: to Jira's answer it is gone.
        const gone = await run(withIssues([...issues, older], histories), 'reconcile', { config });
        expect(gone.status, String(purgeDeleted)).toBe('succeeded');
        expect(await holds(), String(purgeDeleted)).toMatchObject([{ slot: 'tech-lead', ceiling: 'returned' }]);
        expect(await review(), String(purgeDeleted)).toEqual({ state: 'returned', reviewer_id: null });
        expect((await decisions()).filter((d) => d.decision === 'approved'), String(purgeDeleted)).toEqual([]);
      }
    });
  });

  it('R03b a level added after the restricted query: the arrival check alone drops it, from the search and from the reconcile id list', async () => {
    const late = edit(open(STORY!), { parent: fixtureIssue('DEMO-10') });
    const lateHook = (fake: Fake, issue: JiraIssue) => (kind: string) => {
      // After the restricted query and before the next search (the main one, or the reconcile's id list).
      if (kind === 'search' && fake.state.requests.length === 1) (issue.fields as { security?: unknown }).security = LEVEL;
    };
    const search = withIssues([...base(), late]);
    search.state.ignoreLevel = true;
    search.state.hooks.before = lateHook(search, late);
    expect((await run(search)).status).toBe('succeeded');
    expect(await traces([late.key, late.id, MARK])).toEqual({});
    const late2 = edit(open(SUBTASK!), { parent: fixtureIssue('DEMO-20') });
    const ids = withIssues([...base(), late2]);
    ids.state.ignoreLevel = true;
    ids.state.hooks.before = lateHook(ids, late2);
    const reconcile = await run(ids, 'reconcile');
    // A restricted id kept in the list would be fetched, dropped on arrival and fail the run with "Scope changed".
    expect(reconcile.status).toBe('succeeded');
    expect(await traces([late2.key, late2.id, MARK])).toEqual({});
  });

  it('R04 R20 with the main run failing after the purge: steps 4 and 5 and the Epic key clean what was stored', async () => {
    const a = fixtureIssue('DEMO-22');
    a.fields.issuelinks = [outwardLink('Delivers', '59931', { id: STORY!.id, key: STORY!.key })];
    const child = edit(fixtureIssue('DEMO-21'), { id: '98820', key: 'DEMO-9820', parent: STORY });
    const epic = edit(fixtureIssue('DEMO-11'), { id: '98830', key: 'DEMO-9830', noLinks: true, fields: { summary: MARK + ' epic of TD-1001' } });
    const product = edit(productIssue('Test results', 'Drafted', 'DEMO-9840'), { fields: { summary: MARK + ' product' } });
    const issues = [...base().map((i) => (i.id === a.id ? a : i)), child];
    const opened = [open(THEME!), open(INITIATIVE!), open(DELIVERABLE!), open(EPIC!), open(STORY!), epic, product];
    expect((await run(withIssues([...issues, ...opened]))).status).toBe('succeeded');
    const gone = [STORY!.key, STORY!.id, epic.key, epic.id, product.key, product.id];
    // Each was stored somewhere: the link, the child's parent, deliverable_epic, the work product's issue_key.
    expect(Object.keys(await traces(gone))).toEqual(expect.arrayContaining(['core.deliverable_epic', 'core.pdlc_work_product', 'raw.jira_issue', 'raw.jira_issue_link']));
    const failing = withIssues([...issues, ...opened.map((i) => ([STORY!.id, epic.id, product.id].includes(i.id) ? restrict(i) : i))]);
    failing.state.hooks.before = (kind) => {
      if (kind === 'changelog') throw new Error('network gone');
    };
    expect((await run(failing, 'incremental')).status).toBe('failed');
    expect(await traces([...gone, epic.fields.summary as string, product.fields.summary as string])).toEqual({});
    expect((await rawIssue(child.id))!.fields.parent).toBeUndefined();
  });

  it('R28 the portfolio assignments apply no PTS row whose target is withheld, even to an open deliverable with that ref', async () => {
    const feed = new CsvFolderFeed(fileURLToPath(new URL('../portfolio/fixtures/pts-20261126-1730', import.meta.url)));
    expect((await importExtract(db, feed, { now: '2026-12-01T00:00:00Z' })).status).toBe('succeeded');
    const [ir] = (await db.execute<{ id: string; extract_id: string }>(sql`select ir.id, s.extract_id from core.investment_request ir, core.reported_status s limit 1`)).rows;
    await db.execute(sql`insert into core.investment_request_link (ir_id, target_type, target_ref, source) values (${ir!.id}, 'deliverable', ${REF}, 'portfolio-csv')`);
    await db.execute(sql`insert into core.reported_status (target_type, target_ref, period_end, rag, commentary, reported_by_email, reported_at, extract_id) values
      ('deliverable', ${REF}, '2026-11-30', 'red', 'Hidden commentary', 'pm@example.com', '2026-11-25T10:00:00Z', ${ir!.extract_id})`);
    expect((await run(withIssues([...base(), ...FAMILY]))).status).toBe('succeeded');
    // From Jira no open deliverable can carry the ref: reduceIssue clears it (6.2 item 4). So the guard is tested at
    // applyPortfolioAssignments itself, with an open deliverable given the ref in core.
    await db.execute(sql`update core.deliverable set ref = ${REF}, investment_request_id = null, reported_rag = null where id = 'jira-20008'`);
    await applyPortfolioAssignments(db);
    const rows = (await db.execute<{ investment_request_id: string | null; reported_rag: string | null }>(sql`select investment_request_id, reported_rag from core.deliverable where ref = ${REF} and deleted_at is null`)).rows;
    expect(rows).toEqual([{ investment_request_id: null, reported_rag: null }]);
  });

  it('R27 every core table with a jira_id column is in the purge list', async () => {
    const tables = await coreTablesWithJiraId(db);
    expect(tables.length).toBeGreaterThan(5);
    expect(tables.filter((name) => !(PURGED_BY_JIRA_ID as readonly string[]).includes(name))).toEqual([]);
  });

  it('R28 PTS rows naming a restricted deliverable or Initiative are kept, withheld by hash, and show again when the level goes', async () => {
    const feed = new CsvFolderFeed(fileURLToPath(new URL('../portfolio/fixtures/pts-20261126-1730', import.meta.url)));
    expect((await importExtract(db, feed, { now: '2026-12-01T00:00:00Z' })).status).toBe('succeeded');
    const [ir] = (await db.execute<{ id: string; extract_id: string }>(sql`select ir.id, s.extract_id from core.investment_request ir, core.reported_status s limit 1`)).rows;
    await db.execute(sql`insert into core.investment_request_link (ir_id, target_type, target_ref, source) values
      (${ir!.id}, 'deliverable', ${REF}, 'portfolio-csv'), (${ir!.id}, 'initiative', ${INITIATIVE!.key}, 'portfolio-csv')`);
    await db.execute(sql`insert into core.reported_status (target_type, target_ref, period_end, rag, commentary, reported_by_email, reported_at, extract_id) values
      ('deliverable', ${REF}, '2026-11-30', 'red', 'Hidden commentary', 'pm@example.com', '2026-11-25T10:00:00Z', ${ir!.extract_id}),
      ('initiative', ${INITIATIVE!.key}, '2026-11-30', 'red', 'Hidden commentary', 'pm@example.com', '2026-11-25T10:00:00Z', ${ir!.extract_id})`);
    const sha = (s: string) => sql`encode(sha256(convert_to(${s}, 'UTF8')), 'hex')`;
    const result = await run(withIssues([...base(), ...FAMILY]));
    expect(result.status).toBe('succeeded');
    expect((await db.execute(sql`select 1 from core.investment_request_link where target_ref in (${REF}, ${INITIATIVE!.key})`)).rows).toHaveLength(2);
    expect((await db.execute(sql`select 1 from core.reported_status where target_ref in (${REF}, ${INITIATIVE!.key})`)).rows).toHaveLength(2);
    expect((await db.execute(sql`select 1 from sync.withheld_ref where ref_hash in (${sha('ref:' + REF)}, ${sha('key:' + INITIATIVE!.key)})`)).rows).toHaveLength(2);
    expect(await traces()).toEqual({});
    const data = await new DbSource(db).load();
    const seen = JSON.stringify(data) + JSON.stringify(computeAll(data, DEMO_CLOCK));
    for (const word of [REF, INITIATIVE!.key, 'Hidden commentary']) expect(seen).not.toContain(word);
    // The level goes: the deliverable and the Initiative come back, with the portfolio rows applied.
    const opened = await run(withIssues([...base(), ...FAMILY.map(open)]), 'incremental');
    expect(opened.status).toBe('succeeded');
    expect((await db.execute(sql`select 1 from sync.withheld_ref`)).rows).toEqual([]);
    const shown = (await db.execute<{ investment_request_id: string | null; reported_rag: string | null }>(sql`select investment_request_id, reported_rag from core.deliverable where ref = ${REF} and deleted_at is null`)).rows;
    expect(shown).toEqual([{ investment_request_id: ir!.id, reported_rag: 'red' }]);
    const node = (await db.execute<{ investment_request_id: string | null }>(sql`select n.investment_request_id from core.pm_node n where n.jira_id = ${Number(INITIATIVE!.id)}`)).rows;
    expect(node).toEqual([{ investment_request_id: ir!.id }]);
  });

  it('R33 held_release refuses an update, a delete and a truncate; a hold is not deleted without a release', async () => {
    await db.insert(t.heldRelease).values({
      pdlcRunId: 'jira-20003',
      stageId: BTV,
      slotKind: 'review',
      slot: 'tech-lead',
      ceiling: 'returned',
      heldAt: RUN_AT,
      releasedBy: 'person-ada',
      basis: 'gate-seat',
      reason: 'A reason of some length',
      releasedAt: RUN_AT,
    });
    const refused = { cause: { code: '42501', message: expect.stringContaining('append-only') } };
    await expect(db.execute(sql`update sync.held_release set reason = 'Another reason here'`)).rejects.toMatchObject(refused);
    await expect(db.execute(sql`delete from sync.held_release`)).rejects.toMatchObject(refused);
    await expect(db.execute(sql`truncate sync.held_release`)).rejects.toMatchObject(refused);
    expect(await db.select().from(t.heldRelease)).toHaveLength(1);
    // A hold of a deliverable whose PDLC run is there goes only with a matching release.
    expect((await run(withIssues(base()))).status).toBe('succeeded');
    await db.insert(t.heldSlot).values({ pdlcRunId: 'jira-20003', stageId: BTV, slotKind: 'review', slot: 'ux-lead', ceiling: 'pending', heldAt: RUN_AT });
    await expect(db.execute(sql`delete from sync.held_slot where slot = 'ux-lead'`)).rejects.toMatchObject({ cause: { code: '42501' } });
    expect(await db.select().from(t.heldSlot)).toHaveLength(1);
  });
});
