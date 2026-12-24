import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { beforeAll, beforeEach, afterAll, it, describe, expect } from 'vitest';
import { createDb, type Database, type DbHandle } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { DbSource } from '@/lib/db/source';
import { computeAll } from '@/lib/engine';
import { DEMO_CLOCK } from '@/lib/config/clock';

import { JIRA_CONFIG } from '@/lib/config/jira';
import { CsvFolderFeed } from '../portfolio/csv-folder-feed';
import { importExtract } from '../portfolio/import';
import { createJiraClient } from './client';
import * as fx from './fixtures';
import { JiraError } from './errors';
import { ACCT, allFixtureIssues, edit, fixtureIssue, option, productIssue, RUN_AT } from './normalise/test-input';
import { sandboxDirectory, sandboxIssues, expectedBook, byCode } from './sandbox-book';
import type { JiraChangelogHistory, JiraIssue, JiraSprint } from './types';
import { takeWriterLock, tryProjectLock, writerLockWaiters } from '../locks';
import { dryRunJira, runJiraSync } from './run';
import { createRunMeter } from './budget';

const cloudId = '00000000-0000-0000-0000-000000000001';
const options = { pointsPerHour: 100_000_000, cloudId, config: JIRA_CONFIG, projectKeys: ['DEMO'], boardIds: [42], directory: sandboxDirectory, now: RUN_AT };
/** What a Jira search returns for the security filter: only restricted issues, only open ones, or (ignoring it) all. */
function levelFilter(jql: string, ignore: boolean) {
  const restricted = (i: JiraIssue) => (i.fields as { security?: unknown }).security != null;
  if (/level is not EMPTY/.test(jql)) return restricted;
  if (/level is EMPTY/.test(jql) && !ignore) return (i: JiraIssue) => !restricted(i);
  return () => true;
}
function fake() {
  const requests: { jql: string; fields: string[] }[] = [];
  const state = {
    requests,
    issues: undefined as JiraIssue[] | undefined,
    brokenPage: false,
    limited: false,
    /** A Jira that ignores the security filter (R03), and one that refuses `level` (R12). */
    ignoreLevel: false,
    rejectLevel: false,
    fields: structuredClone(fx.fields),
    users: structuredClone(fx.users.response),
    statuses: structuredClone(fx.statuses),
    sprints: structuredClone(fx.sprints),
    histories: [] as { issueId: string; changeHistories: JiraChangelogHistory[] }[],
    /** What each board returns, when they differ. */
    boards: undefined as Record<string, JiraSprint[]> | undefined,
  };
  const client = createJiraClient({
    meter: createRunMeter(),
    cloudId,
    auth: { kind: 'api-token', authorization: async () => 'Basic fake', invalidate: () => false },
    sleep: async () => {},
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (state.limited) return new Response(null, { status: 429 });
      if (path.endsWith('/field')) return Response.json(state.fields);
      if (path.endsWith('/status')) return Response.json(state.statuses);
      if (path.endsWith('/search/jql')) {
        requests.push(body);
        if (state.rejectLevel && /\blevel\b/.test(String(body.jql))) return Response.json({ errorMessages: ['Field level does not exist.'] }, { status: 400 });
        const filter = levelFilter(String(body.jql), state.ignoreLevel);
        // A backfill step asks for one project at a time, so for those queries the fake answers by project, as Jira does.
        const one = /^\(project = "([A-Z0-9]+)".* AND id > /.exec(String(body.jql))?.[1];
        const other = (i: JiraIssue) => ['DEMO', 'XYZ', 'NEWP', 'EMPTY'].includes(i.fields.project.key) && i.fields.project.key !== one;
        const level = (i: JiraIssue) => filter(i) && (!one || !other(i));
        if (state.issues) return Response.json({ issues: state.issues.filter(level), isLast: true });
        const page = body.nextPageToken ? (state.brokenPage ? {} : fx.searchPage2) : fx.searchPage1;
        return Response.json('issues' in page ? { ...page, issues: (page.issues as JiraIssue[]).filter(level) } : page);
      }
      if (path.endsWith('/changelog/bulkfetch')) {
        const page = fx.changelogs.pages[body.nextPageToken ? 1 : 0]!;
        const logs = body.nextPageToken ? page.issueChangeLogs : [...page.issueChangeLogs, ...state.histories];
        return Response.json({ ...page, issueChangeLogs: logs.filter((row) => body.issueIdsOrKeys.includes(row.issueId)) });
      }
      if (path.endsWith('/sprint'))
        return Response.json(state.boards ? { ...state.sprints, values: state.boards[path.split('/').at(-2)!] ?? [] } : state.sprints);
      if (path.endsWith('/user/bulk')) return Response.json(state.users);
      throw Error('Unexpected endpoint');
    },
  });
  return { state, client };
}

it('fetches the entire book without Postgres, with explicit fields and all fixture findings', async () => {
  const { client, state } = fake();
  const result = await dryRunJira({ ...options, client });
  expect(result.status).toBe('succeeded');
  expect({ counts: result.counts, errors: byCode(result.errors), findings: byCode(result.findings) }).toEqual(expectedBook());
  // The restricted query comes first, then the search for issues with no security level (packet 13, 6.2).
  expect(state.requests[0]?.jql).toBe('project in ("DEMO") AND level is not EMPTY');
  const main = state.requests.filter((r) => !r.jql.includes('level is not EMPTY'));
  expect(main[0]?.jql).toBe('(project in ("DEMO")) AND level is EMPTY ORDER BY updated ASC');
  expect(main[0]?.fields).toContain('customfield_10100');
  expect(main[0]?.fields).toContain('security');
  expect(main[0]?.fields).not.toContain('*all');
});
it('reports every required field problem before making a search', async () => {
  const { client, state } = fake();
  state.fields = state.fields.filter((f) => !['Pod', 'Human Reviewer', 'Start date'].includes(f.name));
  state.fields.push({ ...state.fields.find((f) => f.name === 'Deliverable ID')!, id: 'ambiguous' });
  const result = await dryRunJira({ ...options, client });
  expect(result.status).toBe('failed');
  expect(byCode(result.errors)).toEqual({ 'field-ambiguous': 1, 'field-missing': 2 });
  expect(byCode(result.findings)).toEqual({ 'field-absent': 1 });
  expect(state.requests).toHaveLength(0);
});

const url = process.env.DATABASE_URL;
describe.skipIf(!url)('Jira sync on isolated Postgres', () => {
  let handle: DbHandle;
  let db: Database;
  const scratch = 'di_sync_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Client({ connectionString: url });
  beforeAll(async () => {
    await admin.connect();
    await admin.query('create database ' + scratch);
    const address = new URL(url!);
    address.pathname = '/' + scratch;
    handle = createDb(address.toString());
    db = handle.db;
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../db/migrations', import.meta.url)) });
  }, 60000);
  afterAll(async () => {
    await handle?.close();
    try {
      await admin.query('drop database if exists ' + scratch);
    } finally {
      await admin.end();
    }
  }, 30000);
  beforeEach(async () => {
    await db.execute(
      sql`truncate core.hub,core.portfolio,core.deliverable,core.pm_node,core.work_item,core.reported_status,core.sprint,raw.portfolio_import,raw.jira_issue,raw.jira_user,raw.jira_sprint,raw.jira_changelog,raw.jira_issue_link,sync.sync_cursor,sync.sync_run,sync.budget_use,sync.backfill_position cascade`,
    );
  });

  const run = (
    client: ReturnType<typeof fake>['client'],
    mode: 'backfill' | 'incremental' | 'reconcile' = 'backfill',
    confirmDeletions?: string,
  ) => runJiraSync({ ...options, pool: handle.pool, client, mode, confirmDeletions });
  /**
   * A run that must pause, because a table would be left with no live records, confirmed with exactly its own list.
   * It fails when the first run does not pause or lists nothing; the paused run is returned as `paused`.
   */
  const through = async (client: ReturnType<typeof fake>['client'], mode: 'backfill' | 'incremental' | 'reconcile') => {
    const first = await run(client, mode);
    expect(first.status).toBe('paused');
    expect(first.findings.some((f) => ['retirements', 'deletions', 'key-reused'].includes(f.code))).toBe(true);
    return Object.assign(await run(client, mode, first.runId), { paused: first });
  };
  const live = () => db.select().from(t.workItem).where(isNull(t.workItem.deletedAt));
  const active = () => db.select().from(t.deliverable).where(isNull(t.deliverable.deletedAt));
  const raw = () => db.select().from(t.jiraIssue).where(isNull(t.jiraIssue.deletedAt));
  it('loads a blank database and replays without duplicates or raw changes', async () => {
    const { client } = fake();
    const first = await run(client);
    expect(first.status).toBe('succeeded');
    expect(first.counts).toMatchObject({ ...expectedBook().counts, 'raw.changed': 65 });
    expect(byCode(first.errors)).toEqual(expectedBook().errors);
    expect(byCode(first.findings)).toEqual(expectedBook().findings);
    expect(await raw()).toHaveLength(65);
    const snapshot = await new DbSource(db).load();
    expect(snapshot.meta.sourceKind).toBe('jira');
    expect(snapshot.deliverables.every(d => d.reportedRag === null)).toBe(true);
    const computed = computeAll(snapshot, DEMO_CLOCK);
    expect(computed.portfolio.reportedRag.unknown).toBe(3);
    expect(computed.portfolio.disagreementDeliverableIds).toEqual([]);
    expect(Object.keys(computed.deliverables)).toHaveLength(3);
    expect(await live()).toHaveLength(40);
    expect(await active()).toHaveLength(3);
    expect(await db.select().from(t.fieldMap)).not.toHaveLength(0);
    expect(await db.select().from(t.statusMap)).not.toHaveLength(0);
    expect(await db.select().from(t.pod)).toHaveLength(2);
    expect(await db.select().from(t.portfolio)).not.toHaveLength(0);
    const second = await runJiraSync({ ...options, pool: handle.pool, client, mode: 'backfill', now: '2026-11-21T00:00:00Z' });
    expect(second.counts['raw.changed']).toBe(0);
    expect(await live()).toHaveLength(40);
    expect(await db.select().from(t.pdlcMove)).toHaveLength(14);
    expect(new Date((await live())[0]!.syncedAt).getUTCDate()).toBe(21);
  });
  it('loads stage products, preserves the failing readiness result and replays a reopened document', async () => {
    const { client, state } = fake();
    const products = ['Built increment', 'Test results', 'Validation report'].map((label, i) => productIssue(label, 'Complete', 'DEMO-' + (501 + i)));
    state.issues = [...fx.searchPage1.issues, ...fx.searchPage2.issues, ...products].map(issue =>
      issue.id === '20082' ? edit(issue, {fields: {evidenceResult: option('fail')}}) : issue,
    );
    expect((await run(client)).status).toBe('succeeded');
    const read = async () => {
      const data = await new DbSource(db).load();
      const td = data.deliverables.find(d => d.ref === 'TD-1001')!;
      const stage = data.pdlcRuns.find(r => r.deliverableId === td.id)!.stages[td.pdlcStage];
      return { products: stage.workProducts, measures: computeAll(data, DEMO_CLOCK).deliverables[td.id]! };
    };
    const first = await read();
    expect(first.products.map(p => p.state)).toEqual(['complete', 'complete', 'complete']);
    expect(first.products[1]?.jira).toMatchObject({key: 'DEMO-502', ownerId: expect.any(String), documentLink: 'https://docs.example.com/DEMO-502'});
    expect(first.measures.readiness).toMatchObject({state: 'not-ready', failing: expect.arrayContaining(['test-result'])});
    state.issues = [edit(products[1]!, {status:'Drafted',fields:{updated:'2026-12-30T15:00:00.000Z'}})];
    expect((await run(client, 'incremental')).status).toBe('succeeded');
    const reopened = await read();
    expect(reopened.products.map(p => p.state)).toEqual(['complete','drafted','complete']);
    expect(reopened.measures).toEqual(first.measures);
    expect(await live()).toHaveLength(40);
  });

  it('keeps document completion distinct from the evidence needed for ready and unknown', async () => {
    const { state, client } = fake();
    const parent = edit(fixtureIssue('DEMO-3'), {fields: {riskTier: option('T1'), governanceModeAdvice: null}});
    const evidence = ['requirements-sign-off', 'test-result', 'business-acceptance', 'release-checklist'].map((kind, i) =>
      edit(fixtureIssue('DEMO-82'), {
        id: String(31000 + i), key: 'DEMO-' + (600 + i), noLinks: true,
        fields: {evidenceKind: option(kind), evidenceResult: option('pass'), sourceRef: 'sample-' + kind, observedAt: RUN_AT},
      }),
    );
    const read = async () => {
      const data = await new DbSource(db).load();
      return computeAll(data, DEMO_CLOCK).deliverables['jira-20003']!.readiness;
    };
    state.issues = [parent, productIssue('Release checklist'), ...evidence.slice(0, 3)];
    expect((await run(client)).status).toBe('succeeded');
    expect(await read()).toMatchObject({state:'unknown', missing:['release-checklist']});
    state.issues = [evidence[3]!];
    expect((await run(client, 'incremental')).status).toBe('succeeded');
    expect(await read()).toMatchObject({state:'ready', missing:[], failing:[]});
  });

  it('N40 changes one issue, advances the cursor and rebuilds every reference using the entire raw book', async () => {
    const { client, state } = fake();
    await run(client);
    const [before] = await db.select().from(t.syncCursor);
    state.issues = [edit(fixtureIssue('DEMO-20'), { key: 'XYZ-3', fields: { updated: '2026-12-30T15:00:00.000Z' } })];
    const result = await runJiraSync({ ...options, projectKeys: ['DEMO', 'XYZ'], pool: handle.pool, client, mode: 'incremental' });
    expect(result.counts['raw.changed']).toBe(1);
    expect(await live()).toHaveLength(40);
    expect((await live()).find((v) => v.jiraId === 20020)?.key).toBe('XYZ-3');
    expect(await db.select().from(t.milestoneWorkItem)).toContainEqual(expect.objectContaining({ workItemKey: 'XYZ-3' }));
    expect(await db.select().from(t.evidence)).toContainEqual(expect.objectContaining({ workItemKey: 'XYZ-3' }));
    state.issues = [];
    await run(client, 'incremental');
    const minutes = (Date.parse(RUN_AT) - Date.parse(before!.lastUpdated)) / 60000 + 5;
    expect(state.requests.at(-1)?.jql).toContain('updated >= "-' + minutes + 'm"');
    expect((await live()).some((i) => i.key === 'XYZ-3')).toBe(true);
  });
  it('preserves PTS assignments through another Jira load and handles email collisions', async () => {
    const { client, state } = fake();
    await run(client);
    const feed = new CsvFolderFeed(fileURLToPath(new URL('../portfolio/fixtures/pts-20261126-1730', import.meta.url)));
    expect((await importExtract(db, feed, { now: '2026-12-01T00:00:00Z' })).status).toBe('succeeded');
    const target = async () => (await active()).find((d) => d.ref === 'TD-1001')!;
    const { investmentRequestId, reportedCommentary, reportedRag, reportedAt, reportedForecastEnd } = await target();
    expect(investmentRequestId).toBeTruthy();
    expect(reportedRag).toBeTruthy();
    state.users.values[1]!.emailAddress = 'ADA.EXAMPLE@example.com';
    const result = await run(client);
    expect(result.findings.some((f) => f.code === 'email-shared')).toBe(true);
    for (const person of await db.select().from(t.person))
      if (['person-ada', 'person-ben'].includes(person.id)) expect(person.email).toBeNull();
    expect(await target()).toMatchObject({ investmentRequestId, reportedCommentary, reportedRag, reportedAt, reportedForecastEnd });
  });
  it('refuses empty scope, pauses 6 of 20, refuses new losses on confirmation, and accepts the reviewed six', async () => {
    const { client, state } = fake();
    const original = sandboxIssues.filter((i) => i.fields.issuetype.name === 'Story').slice(0, 20);
    state.issues = original;
    await run(client);
    state.issues = [];
    expect((await run(client, 'reconcile')).status).toBe('failed');
    state.issues = original.slice(6);
    const paused = await run(client, 'reconcile');
    expect(paused.status).toBe('paused');
    expect(paused.findings[0]?.issueKeys).toHaveLength(6);
    state.issues = original.slice(7);
    expect((await run(client, 'reconcile', paused.runId)).status).toBe('paused');
    expect(await live()).toHaveLength(20);
    expect(await raw()).toHaveLength(20);
    state.issues = original.slice(6);
    expect((await run(client, 'reconcile', paused.runId)).status).toBe('succeeded');
    expect(await live()).toHaveLength(14);
    state.issues = [];
    await run(client, 'incremental');
    expect(await live()).toHaveLength(14);
    state.issues = original;
    await run(client);
    expect(await live()).toHaveLength(20);
    state.issues = original.slice(5);
    expect((await run(client, 'reconcile')).status).toBe('succeeded');
    expect(await live()).toHaveLength(15);
  });
  it('retires missing issue children, permits ref reuse, handles swaps and clears stale milestones', async () => {
    const { client, state } = fake();
    await db
      .insert(t.deliverable)
      .values({ id: 'synthetic', source: 'synthetic', ref: 'TD-9090', title: 'Keep', pdlcStage: 'delivery-launch', position: 0 });
    await run(client);
    state.issues = sandboxIssues.filter((i) => i.key !== 'DEMO-3');
    await through(client, 'reconcile');
    expect((await active()).find((d) => d.ref === 'TD-1001')?.jiraId).toBe(20005);
    expect((await db.select().from(t.pdlcStageState)).some((s) => s.runId === 'jira-20003')).toBe(false);
    expect(await db.select().from(t.outcome).where(isNull(t.outcome.deletedAt))).toHaveLength(0);
    state.issues = undefined;
    await run(client);
    expect((await active()).find((d) => d.ref === 'TD-1001')?.jiraId).toBe(20003);
    state.issues = [
      edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: 'TD-1002' } }),
      edit(fixtureIssue('DEMO-4'), { fields: { deliverableId: 'TD-1001' } }),
      edit(fixtureIssue('DEMO-110'), { noLinks: true, fields: { duedate: null } }),
    ];
    await run(client, 'incremental');
    expect((await active()).find((d) => d.ref === 'TD-1001')?.jiraId).toBe(20004);
    expect((await active()).find((d) => d.ref === 'TD-9090')?.source).toBe('synthetic');
    expect(await db.select().from(t.milestoneWorkItem)).toHaveLength(0);
    expect((await db.select().from(t.milestone).where(isNull(t.milestone.deletedAt))).find((m) => m.jiraId === 20110)?.date).toBeNull();
    expect(await db.select().from(t.deliverableEpic)).toContainEqual(
      expect.objectContaining({ epicKey: 'DEMO-10', deliverableId: 'jira-20004' }),
    );
  });
  it('S12 follows an Outcome ID that was typed before the Outcome changed key, in the next run and in every later one', async () => {
    const { client, state } = fake();
    await run(client);
    state.issues = [edit(fixtureIssue('DEMO-40'), { key: 'XYZ-5', fields: { updated: '2026-12-30T15:00:00.000Z' } })];
    state.histories = [
      {
        issueId: '20040',
        changeHistories: [
          { ...fx.changelogs.pages[0]!.issueChangeLogs[0]!.changeHistories[0]!, id: '98001', created: '2026-12-30T15:00:00.000+0000', items: [{ field: 'Key', fieldtype: 'jira', from: null, fromString: 'DEMO-40', to: null, toString: 'XYZ-5' }] },
        ],
      },
    ];
    for (const now of ['2026-12-30T16:00:00.000Z', '2026-12-30T17:00:00.000Z', '2026-12-30T18:00:00.000Z']) {
      const result = await runJiraSync({ ...options, projectKeys: ['DEMO', 'XYZ'], pool: handle.pool, client, mode: 'incremental', now });
      expect(result.errors.filter((e) => e.code === 'unresolved-reference')).toEqual([]);
      expect((await live()).filter((v) => v.outcomeId).map((v) => v.outcomeId)).toEqual(['XYZ-5', 'XYZ-5']);
      state.issues = [];
    }
  });
  it('finishes when Jira returns odd history entries, accounts, sprints and links, and reports the history', async () => {
    const { client, state } = fake();
    const entry = fx.changelogs.pages[0]!.issueChangeLogs[0]!.changeHistories[0]!;
    const odd = [null, { ...entry, id: 'x' }, { ...entry, id: '98002', created: 'soon' }] as unknown as JiraChangelogHistory[];
    state.histories = [{ issueId: '20040', changeHistories: odd }];
    const [first, second] = state.users.values;
    state.users.values = [{ accountId: first!.accountId }, second] as unknown as typeof state.users.values;
    state.sprints.values[0] = { ...state.sprints.values[0]!, name: null, startDate: 'soon', endDate: 'later' } as unknown as JiraSprint;
    const stateless = { ...state.sprints.values[0]!, id: 9990, state: undefined } as unknown as JiraSprint;
    state.sprints.values.push(stateless);
    const badLinks = fixtureIssue('DEMO-20');
    badLinks.fields.issuelinks = [null, { id: 'x', type: { name: 'Evidences' }, outwardIssue: { id: 'y', key: 'DEMO-9' } }] as unknown as typeof badLinks.fields.issuelinks;
    const notAList = fixtureIssue('DEMO-21');
    notAList.fields.issuelinks = {} as unknown as typeof notAList.fields.issuelinks;
    state.issues = [...allFixtureIssues().filter((i) => !['DEMO-20', 'DEMO-21'].includes(i.key)), badLinks, notAList];

    const result = await run(client);
    expect(result.status, JSON.stringify(result.errors.slice(0, 3))).toBe('succeeded');
    // Two unreadable entries on one issue are one line.
    const about = (result.errors as { code: string; issueKey?: string; field?: string }[]).filter((e) => e.issueKey === 'DEMO-40' && e.field?.startsWith('changelog')).map((e) => e.code + '|' + e.field);
    expect(about.sort()).toEqual(['invalid-date|changelog.created', 'unreadable|changelog']);
    expect(await db.select().from(t.jiraUser).where(eq(t.jiraUser.accountId, first!.accountId))).toMatchObject([{ displayName: '', accountType: 'app', active: false }]);
    expect((await db.select().from(t.jiraSprint)).find((s) => s.sprintId === state.sprints.values[0]!.id)).toMatchObject({ name: `Sprint ${state.sprints.values[0]!.id}`, start: null, end: null });
    expect((await db.select().from(t.jiraChangelog)).some((h) => h.historyId === 98002)).toBe(false);
    expect((await db.select().from(t.jiraSprint)).some((s) => s.sprintId === 9990)).toBe(false);
    // The next run has nothing new to read and must not trip over anything that was kept.
    expect((await run(client, 'incremental')).status).toBe('succeeded');
  });
  it('stores the values Jira leaves empty as empty, and counts Jira issues, not rows', async () => {
    const { client, state } = fake();
    const odd = 'a\u0000b \ud83d';
    state.issues = [
      ...['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-11', 'DEMO-42', 'DEMO-43', 'DEMO-40'].map((k) => fixtureIssue(k)),
      edit(fixtureIssue('DEMO-4'), { status: 'Design & Specifications', fields: { resolutiondate: null } }),
      fixtureIssue('DEMO-100'),
      edit(fixtureIssue('DEMO-110'), { fields: { duedate: null, summary: odd } }),
      edit(fixtureIssue('DEMO-82'), { fields: { observedAt: null } }),
      fixtureIssue('DEMO-37'),
    ];
    // A type name in another case still gets its history: without it, DEMO-43 would not be accepted.
    const criterion = state.issues.find((i) => i.key === 'DEMO-43')!;
    criterion.fields.issuetype = { ...criterion.fields.issuetype, name: 'ACCEPTANCE CRITERION' };
    const result = await run(client);
    expect(result.status, JSON.stringify(result.errors)).toBe('succeeded');
    expect((await db.select().from(t.outcome)).find((o) => o.jiraId === 20042)?.weight).toBeNull();
    expect((await db.select().from(t.dependency))[0]).toMatchObject({ fromHubId: 'hub-london', toHubId: null });
    expect((await db.select().from(t.milestone))[0]).toMatchObject({ date: null, title: 'a\ufffdb \ufffd' });
    expect((await db.select().from(t.evidence))[0]?.observedAt).toBeNull();
    expect((await db.select().from(t.person)).find((p) => p.name === 'Gus Newcomer')?.hubId).toBeNull();
    expect((await db.select().from(t.deliverableHub)).map((h) => h.deliverableId)).toEqual(['jira-20003']);
    expect((await db.select().from(t.acceptanceCriterion))[0]?.state).toBe('accepted');
    const [record] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, result.runId));
    expect(record?.recordCount).toBe(12);
    expect(result.recordCount).toBe(12);
  });
  it('leaves a conflicting synthetic book intact and explains how to separate it from imports', async () => {
    await db
      .insert(t.deliverable)
      .values({ id: 'demo', source: 'synthetic', ref: 'TD-1001', title: 'Keep', pdlcStage: 'delivery-launch', position: 0 });
    const { client } = fake();
    const result = await run(client);
    expect(result.status).toBe('failed');
    expect(result.errors.at(-1)?.message).toContain('separate migrated database');
    expect(await active()).toEqual([expect.objectContaining({ id: 'demo', source: 'synthetic', title: 'Keep' })]);
    // A backfill's issue steps commit; only the core step, which failed, writes what screens read.
    expect(await raw()).toHaveLength(65);
    expect(await live()).toHaveLength(0);
    expect(await db.select().from(t.syncCursor)).toHaveLength(0);
  });
  it('refuses a different site or disappearing history and retains the last successful data', async () => {
    const { client } = fake();
    const completed = await run(client);
    expect(completed.counts['jira.requests']).toBe(client.requestCount);
    const other = await runJiraSync({ ...options, pool: handle.pool, client, mode: 'backfill', cloudId: '00000000-0000-0000-0000-000000000002' });
    expect(other.status).toBe('failed');
    expect(other.counts['jira.requests']).toBe(0);
    client.changelogs = async () => new Map();
    expect((await run(client)).status).toBe('failed');
    expect(await db.select().from(t.pdlcMove)).toHaveLength(14);
  });
  it('restores a reconciled issue by id, using the normal default hub without a sample directory', async () => {
    const { client, state } = fake();
    const records = [fixtureIssue('DEMO-20'), fixtureIssue('DEMO-22')];
    state.issues = records;
    const scoped = (mode: 'reconcile' | 'backfill') => runJiraSync({ ...options, pool: handle.pool, client, mode, directory: undefined });
    expect((await scoped('backfill')).status).toBe('succeeded');
    expect((await db.select().from(t.hub)).map((h) => h.id)).toEqual(['hub-ldn']);
    state.issues = records.slice(1);
    await scoped('reconcile');
    expect(await live()).toHaveLength(1);
    state.issues = records;
    expect((await scoped('reconcile')).status).toBe('succeeded');
    expect(await live()).toHaveLength(2);
  });
  it('rolls back malformed pages and exhausted retries without moving the cursor or losing the audit', async () => {
    const { client, state } = fake();
    await run(client);
    const cursors = await db.select().from(t.syncCursor);
    state.brokenPage = true;
    expect((await run(client)).status).toBe('failed');
    state.limited = true;
    const start = client.requestCount;
    expect((await run(client)).errors[0]?.code).toBe('JiraRateLimitError');
    expect(client.requestCount - start).toBe(5);
    expect(await live()).toHaveLength(40);
    expect(await db.select().from(t.syncCursor)).toEqual(cursors);
    expect(await db.select().from(t.syncRun).where(eq(t.syncRun.status, 'failed'))).toHaveLength(2);
  });
  it('excludes overlap, recovers interrupted runs and sanitises unexpected errors before rethrowing', async () => {
    const { client } = fake();
    const holder = await handle.pool.connect();
    try {
      expect(await tryProjectLock(drizzle(holder), 'DEMO')).toBe(true);
      expect(await run(client)).toMatchObject({ status: 'refused', reason: 'locked', project: 'DEMO' });
      expect(await db.select().from(t.syncRun)).toHaveLength(0);
    } finally {
      holder.release(true);
    }
    await db.insert(t.syncRun).values({ status: 'running', system: 'work-tracker', mode: 'backfill', source: 'jira', projectKeys: ['DEMO'] });
    client.users = async () => {
      throw new TypeError('private payload');
    };
    await expect(run(client)).rejects.toThrow('private payload');
    const runs = await db.select().from(t.syncRun);
    expect(runs.map((r) => r.status)).toEqual(['failed', 'failed']);
    expect(JSON.stringify(runs)).not.toContain('private payload');
    expect(JSON.stringify(runs)).toContain('unexpected error');
    // The issue steps of the backfill committed; nothing was written for screens.
    expect(await raw()).toHaveLength(65);
    expect(await live()).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // Review 2.3: the fixes, and the lines that no test covered
  // -------------------------------------------------------------------------

  /** Every row of core, raw and the sync tables other than the run record. */
  async function dump() {
    const tables = await db.execute<{ s: string; n: string }>(
      sql`select table_schema s, table_name n from information_schema.tables
        where table_schema in ('core','raw') or (table_schema='sync' and table_name not in ('sync_run', 'budget_use', 'backfill_position')) order by 1,2`,
    );
    const out: Record<string, unknown> = {};
    for (const { s, n } of tables.rows) {
      const found = await db.execute(sql.raw(`select coalesce(jsonb_agg(x order by x::text),'[]') as rows from "${s}"."${n}" x`));
      out[s + '.' + n] = found.rows[0]!.rows;
    }
    return out;
  }
  const withoutRaw = (all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).filter(([name]) => !name.startsWith('raw.')));
  const runWith = (client: ReturnType<typeof fake>['client'], over: Partial<Parameters<typeof runJiraSync>[0]>) =>
    runJiraSync({ ...options, pool: handle.pool, client, mode: 'backfill', ...over });
  const later = '2026-11-19T08:00:00.000Z';
  const latest = '2026-11-19T09:00:00.000Z';
  const story = (n: number, project = 'DEMO') =>
    edit(fixtureIssue('DEMO-20'), { id: String(40000 + n), key: project + '-' + (2000 + n), parent: null, noLinks: true });
  const stories = (count: number) => Array.from({ length: count }, (_, i) => story(i));
  const retype = (issue: JiraIssue, name: string) => {
    const copy = edit(issue, { fields: { updated: later } });
    copy.fields.issuetype = { ...copy.fields.issuetype, name };
    return copy;
  };
  const deliverableIssue = (id: number, key: string, ref: string) =>
    edit(fixtureIssue('DEMO-4'), { id: String(id), key, parent: null, noLinks: true, fields: { deliverableId: ref } });
  const epicIssue = (id: number, key: string, ref: string) =>
    edit(fixtureIssue('DEMO-10'), { id: String(id), key, parent: null, noLinks: true, fields: { deliverableId: ref, updated: later } });
  const cursorOf = async (project: string) => {
    const [row] = await db.select().from(t.syncCursor).where(eq(t.syncCursor.projectKey, project));
    return row && new Date(row.lastUpdated).toISOString();
  };
  const setCursor = (projectKey: string, lastUpdated: string) =>
    db.insert(t.syncCursor).values({ projectKey, lastUpdated }).onConflictDoUpdate({ target: t.syncCursor.projectKey, set: { lastUpdated } });
  const importFirst = () =>
    importExtract(db, new CsvFolderFeed(fileURLToPath(new URL('../portfolio/fixtures/pts-20261126-1730', import.meta.url))), {
      now: '2026-12-01T00:00:00Z',
    });

  describe('M1: live records are not hidden in silence', () => {
    it('fails when a required status is not on the site, names it, and changes nothing', async () => {
      const { client, state } = fake();
      await run(client);
      const before = await dump();
      state.statuses = [];
      const empty = await run(client);
      expect(empty.status).toBe('failed');
      expect(empty.errors.every((e) => e.code === 'status-missing')).toBe(true);
      expect(empty.errors.map((e) => e.message).join()).toContain('Build, Test & Validate');
      state.statuses = structuredClone(fx.statuses).filter((s) => !['Planned', 'In test'].includes(s.name));
      const short = await run(client, 'incremental');
      expect(short.status).toBe('failed');
      expect(short.errors.map((e) => e.message)).toEqual([expect.stringContaining('In test'), expect.stringContaining('Planned')]);
      expect(await dump()).toEqual(before);
    });
    it('matches status names in any case', async () => {
      const { client, state } = fake();
      state.statuses = state.statuses.map((s) => ({ ...s, name: s.name.toUpperCase() }));
      const result = await run(client);
      expect(result.status).toBe('succeeded');
      expect(result.counts).toMatchObject(expectedBook().counts);
    });
    it.each(['incremental', 'backfill'] as const)('pauses a renamed issue type in %s mode and writes only the run record', async (mode) => {
      const { client, state } = fake();
      const all = stories(20);
      const renamed = (from: number, to: number) => all.slice(from, to).map((i) => retype(i, 'User Story'));
      state.issues = all;
      await run(client);
      const before = await dump();
      state.issues = renamed(0, 6);
      const paused = await run(client, mode);
      expect(paused.status).toBe('paused');
      expect(paused.findings.filter((f) => f.code === 'retirements')).toEqual([
        expect.objectContaining({
          table: 'workItem',
          issueIds: [40000, 40001, 40002, 40003, 40004, 40005],
          issueKeys: all.slice(0, 6).map((i) => i.key),
        }),
      ]);
      // A backfill's issue steps commit raw; only its core step is rolled back.
      const kept = async () => (mode === 'backfill' ? withoutRaw(await dump()) : await dump());
      expect(await kept()).toEqual(mode === 'backfill' ? withoutRaw(before) : before);
      const [record] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, paused.runId));
      expect(record).toMatchObject({ status: 'paused', mode, recordCount: 0 });
      expect((record!.findings as { code: string }[]).some((f) => f.code === 'retirements')).toBe(true);

      if (mode === 'backfill') {
        // Confirmed, the core step is done again from the saved rows: Jira is not read for issues (packet 12, 4.3).
        state.requests.length = 0;
        const confirmed = await run(client, mode, paused.runId);
        expect(confirmed.status).toBe('succeeded');
        expect(state.requests.every((r) => r.jql.includes('level is not EMPTY'))).toBe(true);
        expect((await live()).map((w) => w.jiraId).sort()).toEqual(all.slice(6).map((i) => Number(i.id)));
        return;
      }
      // One more than the list, then as many as the list but not the same ones.
      for (const issues of [renamed(0, 7), renamed(1, 7), renamed(6, 8)]) {
        state.issues = issues;
        expect((await run(client, mode, paused.runId)).status).toBe('paused');
        expect(await dump()).toEqual(before);
      }
      state.issues = renamed(0, 6);
      const done = await run(client, mode, paused.runId);
      expect(done.status).toBe('succeeded');
      expect((await live()).map((w) => w.jiraId).sort()).toEqual(all.slice(6).map((i) => Number(i.id)));
      expect(await raw()).toHaveLength(20);
    });
    it('pauses in reconcile mode too', async () => {
      const { client, state } = fake();
      const all = stories(20);
      state.issues = all;
      await run(client);
      // Raw already holds the new type name, as after a run of an older version.
      for (const issue of all.slice(0, 6))
        await db
          .update(t.jiraIssue)
          .set({ payload: retype(issue, 'User Story') })
          .where(eq(t.jiraIssue.jiraId, Number(issue.id)));
      const before = await dump();
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      expect(await dump()).toEqual(before);
      expect((await run(client, 'reconcile', paused.runId)).status).toBe('succeeded');
      expect(await live()).toHaveLength(14);
    });
    it('lets five through, and six that are exactly 10%, and pauses above both', async () => {
      const { client, state } = fake();
      const all = stories(60);
      const rename = async (from: number, to: number) => {
        state.issues = all.slice(from, to).map((i) => retype(i, 'User Story'));
        return (await run(client, 'incremental')).status;
      };
      state.issues = all;
      await run(client);
      expect(await rename(0, 6)).toBe('succeeded');
      expect(await live()).toHaveLength(54);
      expect(await rename(6, 12)).toBe('paused');
      expect(await rename(6, 11)).toBe('succeeded');
      expect(await live()).toHaveLength(49);
      expect(await rename(11, 16)).toBe('succeeded'); // five is 10.2%, but not more than five
    });
    it('lets an ordinary edit through: an Epic that changes type, and one that loses its Deliverable ID', async () => {
      const { client, state } = fake();
      await run(client);
      state.issues = [
        retype(fixtureIssue('DEMO-12'), 'Outcome'),
        edit(fixtureIssue('DEMO-11'), { fields: { deliverableId: null, updated: later } }),
      ];
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect((await live()).some((w) => w.key === 'DEMO-12')).toBe(false);
      expect((await db.select().from(t.deliverableEpic)).map((e) => e.epicKey)).toEqual(['DEMO-10']);
      expect(result.findings.filter((f) => f.code === 'deliverable-retired')).toEqual([]);
    });
    it('names each deliverable retired below the threshold', async () => {
      const { client, state } = fake();
      await run(client);
      state.issues = [edit(fixtureIssue('DEMO-4'), { fields: { deliverableId: null, updated: later } })];
      const result = await through(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect(result.findings.filter((f) => f.code === 'deliverable-retired')).toEqual([
        expect.objectContaining({ issueKeys: ['DEMO-4'], issueIds: [20004], message: expect.stringContaining('TD-1002') }),
      ]);
      expect((await active()).map((d) => d.ref).sort()).toEqual(['TD-1001', 'TD-1005']);
    });
    it('does not report records that went because their deliverable was deleted in Jira', async () => {
      const { client, state } = fake();
      await run(client);
      state.issues = sandboxIssues.filter((i) => i.key !== 'DEMO-3');
      const result = await through(client, 'reconcile');
      expect(result.status).toBe('succeeded');
      expect(await db.select().from(t.acceptanceCriterion).where(isNull(t.acceptanceCriterion.deletedAt))).toEqual([]);
      expect(result.findings.filter((f) => f.code === 'retirements' || f.code === 'deliverable-retired')).toEqual([]);
    });
    it('accepts only the id of a paused run in the same mode', async () => {
      const { client, state } = fake();
      state.issues = stories(20);
      const good = await run(client);
      const reconciled = await run(client, 'reconcile');
      expect(reconciled.status).toBe('succeeded');
      state.issues = stories(20).slice(6);
      for (const id of [good.runId, reconciled.runId, randomUUID(), 'not-an-id']) {
        const refused = await run(client, 'reconcile', id);
        expect(refused.status).toBe('failed');
        expect(refused.errors[0]?.message).toContain('paused');
      }
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      expect((await run(client, 'incremental', paused.runId)).status).toBe('failed');
      expect(await live()).toHaveLength(20);
    });
  });

  describe('M2: reported values belong to the present Deliverable ID', () => {
    it('clears a status when the new ID has no history, and gives it to the new holder of the old ID', async () => {
      const { client, state } = fake();
      await run(client);
      await importFirst();
      const history = await db.select().from(t.reportedStatus);
      const byId = async (id: string) => (await active()).find((d) => d.id === id)!;
      expect(await byId('jira-20003')).toMatchObject({ ref: 'TD-1001', reportedRag: 'amber', reportedAt: '2026-11-25' });
      state.issues = [
        edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: 'TD-9001', ragCommentary: null, forecastEnd: null, updated: later } }),
      ];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect(await byId('jira-20003')).toMatchObject({
        ref: 'TD-9001',
        reportedRag: null,
        reportedAt: null,
        reportedCommentary: '',
        reportedForecastEnd: null,
      });
      expect(await byId('jira-20005')).toMatchObject({ ref: 'TD-1001', reportedRag: 'amber', reportedForecastEnd: '2027-04-14' });
      expect(await db.select().from(t.reportedStatus)).toEqual(history);
      // Back to the first ID: the stored history applies again.
      state.issues = [edit(fixtureIssue('DEMO-3'), { fields: { updated: latest } })];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect(await byId('jira-20003')).toMatchObject({ ref: 'TD-1001', reportedRag: 'amber', reportedAt: '2026-11-25' });
    });
    it('clears a status when no investment request is linked to the deliverable', async () => {
      const { client, state } = fake();
      state.issues = [deliverableIssue(50003, 'DEMO-503', 'TD-7001')];
      await run(client);
      await db.insert(t.reportedStatus).values({
        targetType: 'deliverable',
        targetRef: 'TD-7001',
        periodEnd: '2026-11-30',
        rag: 'green',
        reportedByEmail: 'a@example.com',
        reportedAt: '2026-11-24T10:00:00Z',
        extractId: 'x',
      });
      await run(client);
      expect((await active())[0]).toMatchObject({ investmentRequestId: null, reportedRag: 'green', reportedAt: '2026-11-24' });
      state.issues = [edit(deliverableIssue(50003, 'DEMO-503', 'TD-7002'), { fields: { updated: later } })];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect((await active())[0]).toMatchObject({ ref: 'TD-7002', reportedRag: null, reportedAt: null });
    });
    it('keeps a forecast and commentary that came from Jira when the PTS has no history for the ref', async () => {
      const { client, state } = fake();
      state.issues = [edit(fixtureIssue('DEMO-4'), { noLinks: true, fields: { forecastEnd: '2027-05-05', ragCommentary: 'From Jira' } })];
      await run(client);
      const expected = { ref: 'TD-1002', reportedRag: null, reportedCommentary: 'From Jira', reportedForecastEnd: '2027-05-05' };
      await importFirst();
      expect((await active())[0]).toMatchObject(expected);
      await run(client);
      expect((await active())[0]).toMatchObject(expected);
    });
    it('does the same for a node whose key changed, and leaves synthetic records alone', async () => {
      const { client, state } = fake();
      await db.insert(t.pmNode).values({
        id: 'demo',
        source: 'synthetic',
        ref: 'DEMO-N',
        title: 'Keep',
        level: 'project',
        position: 0,
        reportedRag: 'red',
        reportedAt: '2026-01-01',
      });
      await run(client);
      await db.insert(t.reportedStatus).values({
        targetType: 'initiative',
        targetRef: 'DEMO-2',
        periodEnd: '2026-11-30',
        rag: 'green',
        reportedByEmail: 'a@example.com',
        reportedAt: '2026-11-24T10:00:00Z',
        extractId: 'x',
      });
      await run(client);
      const node = async (id: string) => (await db.select().from(t.pmNode).where(eq(t.pmNode.id, id)))[0];
      expect(await node('jira-20002')).toMatchObject({ reportedRag: 'green', reportedAt: '2026-11-24' });
      state.issues = [edit(fixtureIssue('DEMO-2'), { key: 'DEMO-902', fields: { updated: later } })];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect(await node('jira-20002')).toMatchObject({ ref: 'DEMO-902', reportedRag: null, reportedAt: null });
      expect(await node('demo')).toMatchObject({ reportedRag: 'red', reportedAt: '2026-01-01' });
    });
  });

  describe('M3, S6, S7 and S8: the search and the cursor', () => {
    it('searches each project back to its own cursor, in minutes, with quoted keys', async () => {
      const { client, state } = fake();
      state.issues = [];
      await setCursor('DEMO', '2026-11-20T10:29:30.000Z'); // 90.5 minutes before the run
      await setCursor('XYZ', '2026-11-19T12:00:00.000Z'); // a day before
      const result = await runWith(client, { mode: 'incremental', projectKeys: ['DEMO', 'XYZ'] });
      expect(result.status).toBe('succeeded');
      expect(state.requests.at(-1)?.jql).toBe(
        '((project = "DEMO" AND updated >= "-96m") OR (project = "XYZ" AND updated >= "-1445m")) AND level is EMPTY ORDER BY updated ASC',
      );
    });
    it('reads only the overlap when the cursor is later than the run, and never a zero or negative number', async () => {
      const { client, state } = fake();
      state.issues = [];
      await setCursor('DEMO', '2026-11-21T00:00:00.000Z');
      await run(client, 'incremental');
      expect(state.requests.at(-1)?.jql).toContain('updated >= "-5m"');
      await setCursor('DEMO', RUN_AT);
      await runWith(client, { mode: 'incremental', config: { ...JIRA_CONFIG, overlapMinutes: 0 } });
      expect(state.requests.at(-1)?.jql).toContain('updated >= "-1m"');
    });
    it('reads all of a project that has no cursor, and only of that one', async () => {
      const { client, state } = fake();
      state.issues = [];
      await run(client, 'incremental');
      expect(state.requests.at(-1)?.jql).toBe('(project in ("DEMO")) AND level is EMPTY ORDER BY updated ASC');
      await setCursor('DEMO', RUN_AT);
      await runWith(client, { mode: 'incremental', projectKeys: ['DEMO', 'NEWP'] });
      expect(state.requests.at(-1)?.jql).toBe('((project = "DEMO" AND updated >= "-5m") OR (project = "NEWP")) AND level is EMPTY ORDER BY updated ASC');
    });
    it('quotes the keys in reconcile, also when it fetches an issue that was added', async () => {
      const { client, state } = fake();
      state.issues = [story(1)];
      await run(client);
      state.issues = [story(1), story(2)];
      await run(client, 'reconcile');
      expect(state.requests.at(-2)?.jql).toBe('(project in ("DEMO")) AND level is EMPTY');
      expect(state.requests.at(-1)?.jql).toBe('(project in ("DEMO") AND id in (40002)) AND level is EMPTY');
    });
    it('fails and keeps the cursor when Jira answers too late for the relative date to reach back to it', async () => {
      const { client, state } = fake();
      state.issues = [];
      const cursor = '2026-11-20T11:00:00.000Z';
      await setCursor('DEMO', cursor);
      const search = client.searchAll.bind(client);
      const answerAfter = (minutes: number) => {
        let elapsed = 0;
        client.searchAll = (...args) => {
          elapsed = minutes;
          return search(...args);
        };
        return runWith(client, { mode: 'incremental', now: () => Date.parse(RUN_AT) + elapsed * 60000 });
      };
      const late = await answerAfter(6);
      expect(late.status).toBe('failed');
      expect(late.errors[0]?.message).toContain('too late');
      expect(await cursorOf('DEMO')).toBe(cursor);
      expect((await answerAfter(4)).status).toBe('succeeded');
    });
    it('keeps the newest update as the cursor, never goes back, and never passes the start of the run', async () => {
      const { client, state } = fake();
      const updated = (n: number, at: string) => edit(story(n), { fields: { updated: at } });
      state.issues = [updated(1, '2026-11-18T00:00:00.000Z'), updated(2, '2026-11-17T00:00:00.000Z')];
      // An incremental with no cursor reads the project in full. A backfill sets the cursor to its catch-up's start.
      await run(client, 'incremental');
      expect(await cursorOf('DEMO')).toBe('2026-11-18T00:00:00.000Z');
      state.issues = [updated(3, '2026-11-10T00:00:00.000Z')];
      await run(client, 'incremental');
      expect(await cursorOf('DEMO')).toBe('2026-11-18T00:00:00.000Z');
      state.issues = [updated(4, '2026-12-30T00:00:00.000Z')];
      await run(client, 'incremental');
      expect(await cursorOf('DEMO')).toBe(RUN_AT);
      await setCursor('DEMO', '2027-01-01T00:00:00.000Z');
      await run(client, 'incremental');
      expect(await cursorOf('DEMO')).toBe(RUN_AT);
    });
    it('gives a project with no issues a cursor at the start of the run, and leaves an existing one', async () => {
      const { client, state } = fake();
      state.issues = [];
      await setCursor('DEMO', later);
      await runWith(client, { mode: 'incremental', projectKeys: ['DEMO', 'EMPTY'] });
      expect(await cursorOf('EMPTY')).toBe(RUN_AT);
      expect(await cursorOf('DEMO')).toBe(later);
    });
  });

  describe('S5: keys that change hands', () => {
    /** The same book as Jira gives it after the project was deleted and recreated. */
    const recreated = () => JSON.parse(JSON.stringify(sandboxIssues).replace(/"id":"20(\d{3})"/g, '"id":"70$1"')) as JiraIssue[];
    it.each(['backfill', 'incremental'] as const)('loads a recreated project cleanly in %s mode', async (mode) => {
      const { client, state } = fake();
      await run(client);
      state.issues = recreated();
      const result = await run(client, mode);
      expect(result.status).toBe('succeeded');
      expect(result.findings.find((f) => f.code === 'key-reused')?.issueKeys).toHaveLength(65);
      expect(await raw()).toHaveLength(65);
      const items = await live();
      expect(items).toHaveLength(40);
      expect(items.every((w) => w.jiraId! > 70000 && !w.key.includes('#'))).toBe(true);
      const raid = await db.select().from(t.raidItem).where(isNull(t.raidItem.deletedAt));
      expect(raid.map((r) => r.key).sort()).toEqual(['DEMO-90', 'DEMO-91', 'DEMO-92']);
      const outcomes = await db.select().from(t.outcome).where(isNull(t.outcome.deletedAt));
      expect(outcomes.map((o) => o.ref).sort()).toEqual(['DEMO-40', 'DEMO-41', 'DEMO-42']);
    });
    it('pauses a recreated project in reconcile mode, then loads it when confirmed', async () => {
      const { client, state } = fake();
      await run(client);
      state.issues = recreated();
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      expect((await run(client, 'reconcile', paused.runId)).status).toBe('succeeded');
      expect((await live()).every((w) => w.jiraId! > 70000)).toBe(true);
    });
    it('lets two issues swap keys, for work items, RAID items and outcomes', async () => {
      const { client, state } = fake();
      await run(client);
      const swap = (a: string, b: string) => [
        edit(fixtureIssue(a), { key: b, fields: { updated: later } }),
        edit(fixtureIssue(b), { key: a, fields: { updated: later } }),
      ];
      state.issues = [...swap('DEMO-20', 'DEMO-22'), ...swap('DEMO-90', 'DEMO-91'), ...swap('DEMO-40', 'DEMO-41')];
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      const items = await live();
      expect(items.find((w) => w.key === 'DEMO-20')?.jiraId).toBe(20022);
      expect(items.find((w) => w.key === 'DEMO-22')?.jiraId).toBe(20020);
      expect(items.find((w) => w.jiraId === 20021)?.parentKey).toBe('DEMO-22');
      expect((await db.select().from(t.raidItem)).find((r) => r.key === 'DEMO-90')?.jiraId).toBe(20091);
      expect((await db.select().from(t.outcome)).find((o) => o.ref === 'DEMO-40')?.jiraId).toBe(20041);
      expect(result.findings.some((f) => f.code === 'key-reused')).toBe(false);
    });
    it('refuses two issues with one key in the same answer, and keeps the last good data', async () => {
      const { client, state } = fake();
      state.issues = [story(1)];
      await run(client);
      const before = await dump();
      state.issues = [story(1), edit(story(2), { key: story(1).key })];
      const result = await run(client, 'incremental');
      expect(result.errors[0]?.message).toContain('DEMO-2001');
      expect(await dump()).toEqual(before);
    });
    it('renames and swaps keys that records outside the refreshed project refer to', async () => {
      const { client, state } = fake();
      const child = (n: number, parent: JiraIssue) => edit(story(n, 'XYZ'), { parent });
      const a = epicIssue(50001, 'DEMO-501', 'TD-7001');
      const b = epicIssue(50002, 'DEMO-502', 'TD-7002');
      state.issues = [a, b, deliverableIssue(50003, 'XYZ-3', 'TD-7001'), deliverableIssue(50004, 'XYZ-4', 'TD-7002'), child(5, a), child(6, b)];
      expect((await runWith(client, { projectKeys: ['DEMO', 'XYZ'] })).status).toBe('succeeded');
      const refs = async () => ({
        epics: Object.fromEntries((await db.select().from(t.deliverableEpic)).map((e) => [e.deliverableId, e.epicKey])),
        parents: Object.fromEntries((await live()).filter((w) => w.key.startsWith('XYZ-200')).map((w) => [w.key, [w.parentKey, w.epicKey]])),
      });
      expect(await refs()).toEqual({
        epics: { 'jira-50003': 'DEMO-501', 'jira-50004': 'DEMO-502' },
        parents: { 'XYZ-2005': ['DEMO-501', 'DEMO-501'], 'XYZ-2006': ['DEMO-502', 'DEMO-502'] },
      });
      // Only DEMO is refreshed, and its Epics carry no Deliverable ID now, so nothing writes the XYZ rows again.
      const swapped = (issue: JiraIssue, key: string) => edit(issue, { key, fields: { deliverableId: null, updated: latest } });
      state.issues = [swapped(a, 'DEMO-502'), swapped(b, 'DEMO-501')];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect(await refs()).toEqual({
        epics: { 'jira-50003': 'DEMO-502', 'jira-50004': 'DEMO-501' },
        parents: { 'XYZ-2005': ['DEMO-502', 'DEMO-502'], 'XYZ-2006': ['DEMO-501', 'DEMO-501'] },
      });
    });
    it('does not rename references to a key when the deleted issue that once had it returns under another', async () => {
      const { client, state } = fake();
      const old = epicIssue(50001, 'DEMO-501', 'TD-7001');
      state.issues = [old, deliverableIssue(50003, 'XYZ-3', 'TD-7001'), edit(story(5, 'XYZ'), { parent: old })];
      expect((await runWith(client, { projectKeys: ['DEMO', 'XYZ'] })).status).toBe('succeeded');
      const without = (id: number, key: string, updated: string) =>
        edit(epicIssue(id, key, 'TD-7001'), { fields: { deliverableId: null, updated } });
      state.issues = [without(50002, 'DEMO-501', later)];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      state.issues = [without(50001, 'DEMO-701', latest)];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect((await live()).find((w) => w.jiraId === 50001)?.key).toBe('DEMO-701');
      expect((await live()).find((w) => w.key === 'XYZ-2005')).toMatchObject({ parentKey: 'DEMO-501', epicKey: 'DEMO-501' });
      expect((await db.select().from(t.deliverableEpic)).map((e) => e.epicKey)).toEqual(['DEMO-501']);
    });
  });

  describe('S11, S13 and S18', () => {
    it('pauses when a project would lose every issue, however small it is', async () => {
      const { client, state } = fake();
      const projectKeys = ['DEMO', 'XYZ'];
      const all = [...stories(8), edit(story(8, 'XYZ'), { id: '40008' })];
      state.issues = all;
      await runWith(client, { projectKeys });
      state.issues = all.slice(0, 8);
      const paused = await runWith(client, { projectKeys, mode: 'reconcile' });
      expect(paused.status).toBe('paused');
      expect(paused.findings).toContainEqual(expect.objectContaining({ code: 'deletions', project: 'XYZ', issueIds: [40008] }));
      expect(await live()).toHaveLength(9);
      expect((await runWith(client, { projectKeys, mode: 'reconcile', confirmDeletions: paused.runId })).status).toBe('succeeded');
      expect(await live()).toHaveLength(8);
    });
    it('keeps the stored users and adds a finding when Jira returns none', async () => {
      const { client, state } = fake();
      await run(client);
      const users = await db.select().from(t.jiraUser).orderBy(t.jiraUser.accountId);
      const people = await db.select().from(t.person).orderBy(t.person.id);
      state.users = { ...state.users, values: [], total: 0 };
      // With core empty, people can only get their names from what raw kept.
      await db.execute(sql`truncate core.hub,core.portfolio,core.deliverable,core.pm_node,core.work_item,core.sprint cascade`);
      const result = await run(client);
      expect(result.status).toBe('succeeded');
      expect(result.findings.filter((f) => f.code === 'users-empty')).toHaveLength(1);
      expect(await db.select().from(t.jiraUser).orderBy(t.jiraUser.accountId)).toEqual(users);
      expect(await db.select().from(t.person).orderBy(t.person.id)).toEqual(people);
    });
    it('keeps the stored sprints and adds a finding when the board returns none, but not when no board was asked for', async () => {
      const { client, state } = fake();
      await run(client);
      const stored = await db.select().from(t.jiraSprint).orderBy(t.jiraSprint.sprintId);
      const inSprint = async () =>
        (await live())
          .filter((w) => w.sprintId)
          .map((w) => w.key + ' ' + w.sprintId)
          .sort();
      const before = await inSprint();
      expect(before.length).toBeGreaterThan(0);
      state.sprints = { ...state.sprints, values: [] };
      const result = await run(client);
      expect(result.findings.filter((f) => f.code === 'sprints-empty')).toHaveLength(1);
      expect(await inSprint()).toEqual(before);
      expect(await db.select().from(t.jiraSprint).orderBy(t.jiraSprint.sprintId)).toEqual(stored);
      const none = await runWith(client, { boardIds: [] });
      expect(none.findings.some((f) => f.code === 'sprints-empty')).toBe(false);
    });
    it('treats an issue without issuelinks as having none', async () => {
      const { client, state } = fake();
      const bare = (key: string) => {
        const issue = fixtureIssue(key);
        delete (issue.fields as { issuelinks?: unknown }).issuelinks;
        return issue;
      };
      state.issues = [fixtureIssue('DEMO-3'), bare('DEMO-83'), bare('DEMO-101'), bare('DEMO-110')];
      const result = await run(client);
      expect(result.status).toBe('succeeded');
      expect(result.errors.filter((e) => e.code === 'missing-link')).toHaveLength(2);
    });
  });

  describe('Second review: the retirement guard (N1, N2)', () => {
    const atEnd = '2026-12-30T08:00:00.000Z';
    const labels = ['Built increment', 'Test results', 'Validation report', 'Release checklist'];
    const products = labels.map((label, i) => productIssue(label, 'Complete', 'DEMO-' + (501 + i)));
    const book = [...fx.searchPage1.issues, ...fx.searchPage2.issues, ...products];
    const renamed = (issues: JiraIssue[]) =>
      issues.map((i) => {
        const copy = retype(i, i.fields.issuetype.name + ' X');
        copy.fields.updated = atEnd;
        return copy;
      });
    const hide = async (issues: JiraIssue[]) => {
      for (const i of issues)
        await db.update(t.jiraIssue).set({ payload: retype(i, 'User Story') }).where(eq(t.jiraIssue.jiraId, Number(i.id)));
    };
    const reviews = sandboxIssues.filter((i) => i.fields.issuetype.name === 'PDLC Review');
    const keysOf = (issues: JiraIssue[]) => issues.map((i) => i.key).sort();
    const decisions = async () => (await db.select().from(t.pdlcReviewDecision)).length;
    const documents = async () => (await db.select().from(t.pdlcWorkProduct)).flatMap((p) => p.issueKey ?? []).sort();
    const listed = (result: Awaited<ReturnType<typeof run>>, code = 'records-retired') =>
      result.findings.filter((f) => f.code === code).map((f) => [f.table, f.issueKeys]);

    it('pauses when the review and work product types are renamed, lists the issues, and accepts exactly those', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      expect([reviews.length, await decisions(), await documents()]).toEqual([8, 6, keysOf(products)]);
      const before = await dump();
      state.issues = renamed([...reviews, ...products]);
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      expect(listed(paused, 'retirements')).toEqual([
        ['pdlcReview', keysOf(reviews)],
        ['pdlcWorkProduct', keysOf(products)],
      ]);
      expect(await dump()).toEqual(before);
      // The same list without one work product is not the list that a person reviewed.
      const found = paused.findings;
      const setFindings = (findings: typeof found) => db.update(t.syncRun).set({ findings }).where(eq(t.syncRun.id, paused.runId));
      await setFindings(
        found.map((f) => (f.table === 'pdlcWorkProduct' ? { ...f, issueIds: f.issueIds!.slice(1), issueKeys: f.issueKeys!.slice(1) } : f)),
      );
      expect((await run(client, 'incremental', paused.runId)).status).toBe('paused');
      await setFindings(found);
      expect((await run(client, 'incremental', paused.runId)).status).toBe('succeeded');
      expect([await decisions(), await documents()]).toEqual([0, []]);
      // What went once is not reported again.
      state.issues = [];
      expect(listed(await run(client, 'incremental'))).toEqual([]);
    });
    it('reports a few lost reviews and work products, decided or not, and nothing on an ordinary run', async () => {
      const { client, state } = fake();
      state.issues = book;
      expect(listed(await run(client))).toEqual([]);
      expect(listed(await run(client))).toEqual([]);
      // DEMO-60 is approved, DEMO-65 is pending.
      state.issues = renamed([...reviews.filter((i) => ['DEMO-60', 'DEMO-65'].includes(i.key)), products[0]!]);
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect(listed(result)).toEqual([
        ['pdlcReview', ['DEMO-60', 'DEMO-65']],
        ['pdlcWorkProduct', ['DEMO-501']],
      ]);
    });
    it('judges by issue: a lost review is reported although another issue now fills its place', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      const old = reviews.find((i) => i.key === 'DEMO-65')!;
      state.issues = [...renamed([old]), edit(old, { id: '29065', key: 'DEMO-965', fields: { updated: atEnd } })];
      expect(listed(await run(client, 'incremental'))).toEqual([['pdlcReview', ['DEMO-65']]]);
      state.issues = [];
      expect(listed(await run(client, 'incremental'))).toEqual([]);
    });
    it('knows a decided review by its decisions, when raw already holds the new type name', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      await hide(reviews);
      state.issues = [];
      // The other three are pending, and then nothing in the database ties the review to its issue.
      // They were all the reviews there were, so a person looks first (decision 20).
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      expect(listed(paused, 'retirements')).toEqual([['pdlcReview', ['DEMO-60', 'DEMO-61', 'DEMO-62', 'DEMO-63', 'DEMO-64']]]);
    });
    it('follows a work product whose key changed, also under a deliverable outside the refresh', async () => {
      const { client, state } = fake();
      const projectKeys = ['DEMO', 'XYZ'];
      const product = products[0]!;
      state.issues = [fixtureIssue('DEMO-3'), edit(product, { key: 'XYZ-1' })];
      await runWith(client, { projectKeys });
      state.issues = [edit(product, { key: 'XYZ-2', fields: { updated: atEnd } })];
      expect(listed(await runWith(client, { projectKeys: ['XYZ'], mode: 'incremental' }))).toEqual([]);
      expect(await documents()).toEqual(['XYZ-2']);
      // A refresh of the deliverable's project alone does not read the document, so it does lose it.
      state.issues = [];
      // It was the only work product, so the run pauses and lists it (decision 20).
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      expect(listed(paused, 'retirements')).toEqual([['pdlcWorkProduct', ['XYZ-2']]]);
    });
    it('does not report reviews and work products that went because their deliverable was deleted in Jira', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = [...sandboxIssues, ...products].filter((i) => i.key !== 'DEMO-3');
      const result = await through(client, 'reconcile');
      expect(result.status).toBe('succeeded');
      expect(await documents()).toEqual([]);
      // What goes with the deleted deliverable is not a retirement of its own, in the pause that was confirmed.
      expect(listed(result.paused, 'retirements')).toEqual([]);
    });
    it('reports every small loss, so that a table cannot empty in silence', async () => {
      const { client, state } = fake();
      const all = stories(20);
      state.issues = all;
      await run(client);
      for (let n = 0; n < 20; n += 5) {
        const batch = all.slice(n, n + 5);
        state.issues = batch.map((i) => retype(i, 'User Story'));
        let result = await run(client, 'incremental');
        // The last five leave the table empty: that pauses, and the exact list lets it through (decision 20).
        if (n === 15) {
          expect(result.status).toBe('paused');
          expect(listed(result, 'retirements')).toEqual([['workItem', batch.map((i) => i.key)]]);
          result = await run(client, 'incremental', result.runId);
          expect(result.status).toBe('succeeded');
          break;
        }
        expect(result.status).toBe('succeeded');
        expect(listed(result)).toEqual([['workItem', batch.map((i) => i.key)]]);
        const [record] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, result.runId));
        expect((record!.findings as { code: string }[]).some((f) => f.code === 'records-retired')).toBe(true);
      }
      expect(await live()).toHaveLength(0);
    });
    it('measures the share against what is left after the deletions of the same run', async () => {
      const { client, state } = fake();
      const all = stories(60);
      state.issues = all;
      await run(client);
      // Five deletions go through. Six of the 60 would not pause, six of the 55 that are left do.
      state.issues = all.slice(0, 55);
      await hide(all.slice(0, 6));
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      expect(paused.findings.find((f) => f.code === 'retirements')?.message).toContain('6 of 55');
      expect(await live()).toHaveLength(60);
    });
    it('refuses retirements that a confirmed list of deletions did not name, and accepts them once listed', async () => {
      const { client, state } = fake();
      const all = stories(60);
      state.issues = all;
      await run(client);
      state.issues = all.slice(0, 50);
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      expect(listed(paused, 'retirements')).toEqual([]);
      await hide(all.slice(0, 3));
      const again = await run(client, 'reconcile', paused.runId);
      expect(again.status).toBe('paused');
      expect(again.findings.map((f) => f.code)).toContain('confirmation-differs');
      expect(listed(again, 'retirements')).toEqual([['workItem', keysOf(all.slice(0, 3))]]);
      const result = await run(client, 'reconcile', again.runId);
      expect(result.status).toBe('succeeded');
      expect(listed(result, 'retirements')).toEqual([['workItem', keysOf(all.slice(0, 3))]]);
      expect(listed(result)).toEqual([]);
      expect(await live()).toHaveLength(47);
    });
    it('compares the keys of a confirmed list as well as the ids', async () => {
      const { client, state } = fake();
      const all = stories(20);
      state.issues = all;
      await run(client);
      const gone = all.slice(0, 6).map((i) => retype(i, 'User Story'));
      state.issues = gone;
      const paused = await run(client, 'incremental');
      state.issues = [edit(gone[0]!, { key: 'DEMO-9999' }), ...gone.slice(1)];
      expect((await run(client, 'incremental', paused.runId)).status).toBe('paused');
      expect(await live()).toHaveLength(20);
    });
    it('looks only at the projects of the run', async () => {
      const { client, state } = fake();
      state.issues = Array.from({ length: 20 }, (_, i) => story(i, i < 10 ? 'DEMO' : 'XYZ'));
      await runWith(client, { projectKeys: ['DEMO', 'XYZ'] });
      state.issues = [];
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect(listed(result)).toEqual([]);
      expect(await live()).toHaveLength(20);
    });
  });

  describe('Second review: sprints and people (N3, N4)', () => {
    it.each([
      ['another board', 9],
      ['the board itself', 43],
    ])('keeps and reports the sprints of a board that comes back empty when others do not (origin: %s)', async (_, originBoardId) => {
      const { client, state } = fake();
      const sprints = state.sprints.values;
      const other = { ...sprints[0]!, id: 990, name: 'Other', originBoardId: 42 };
      state.boards = { 42: [other], 43: sprints.map((s) => ({ ...s, originBoardId })) };
      const boardIds = [42, 43];
      await runWith(client, { boardIds });
      const linked = async () => (await live()).flatMap((w) => (w.sprintId ? [w.key + ' ' + w.sprintId] : [])).sort();
      const before = await linked();
      expect(before).toHaveLength(21);
      state.boards = { 42: [other], 43: [] };
      const result = await runWith(client, { boardIds });
      expect(result.status).toBe('succeeded');
      expect(await linked()).toEqual(before);
      const [finding, ...rest] = result.findings.filter((f) => f.code === 'sprints-empty');
      expect(rest).toEqual([]);
      expect(finding!.message).toContain('board 43');
      for (const s of sprints) expect(finding!.message).toContain(s.name);
      expect(finding!.message).not.toContain('Other');
    });
    it('says nothing about an empty board when the others returned every stored sprint', async () => {
      const { client, state } = fake();
      state.boards = { 42: state.sprints.values };
      for (let n = 0; n < 2; n++) {
        const result = await runWith(client, { boardIds: [42, 43] });
        expect(result.findings.filter((f) => f.code === 'sprints-empty')).toEqual([]);
      }
    });
    const people = async (): Promise<Record<string, string[]>> =>
      Object.fromEntries((await db.select().from(t.person)).map((p) => [p.accountId, [p.name, p.initials]]));
    const noDirectory = { directory: undefined };
    it('replaces "Former user" once Jira returns the names, and follows a later change', async () => {
      const { client, state } = fake();
      const users = state.users;
      state.users = { ...users, values: [], total: 0 };
      await runWith(client, noDirectory);
      expect(new Set(Object.values(await people()).map(([name]) => name))).toEqual(new Set(['Former user']));
      state.users = structuredClone(users);
      await runWith(client, noDirectory);
      const named = await people();
      expect(named[ACCT.ada]).toEqual([users.values.find((u) => u.accountId === ACCT.ada)!.displayName, expect.stringMatching(/^A/)]);
      expect(named[ACCT.former]).toEqual(['Former user', 'FU']);
      state.users.values.find((u) => u.accountId === ACCT.ada)!.displayName = ' Ada van Newname ';
      state.issues = [];
      await runWith(client, { ...noDirectory, mode: 'incremental' });
      expect((await people())[ACCT.ada]).toEqual(['Ada van Newname', 'AN']);
      expect((await people())[ACCT.ben]).toEqual(named[ACCT.ben]);
    });
    it('never gives up a known name for "Former user", an empty name or an email address', async () => {
      const { client, state } = fake();
      await runWith(client, noDirectory);
      const before = await people();
      const ada = state.users.values.find((u) => u.accountId === ACCT.ada)!;
      state.issues = [];
      for (const displayName of ['Former user', ' former User ', '', '  ', 'ada@example.com']) {
        ada.displayName = displayName;
        expect((await runWith(client, { ...noDirectory, mode: 'incremental' })).status).toBe('succeeded');
        expect(await people()).toEqual(before);
      }
    });
    it('leaves people of another source as they are', async () => {
      const { client } = fake();
      await runWith(client, noDirectory);
      await db.update(t.person).set({ source: 'synthetic', name: 'Local Name', initials: 'ZZ' }).where(eq(t.person.accountId, ACCT.ada));
      await runWith(client, noDirectory);
      expect((await people())[ACCT.ada]).toEqual(['Local Name', 'ZZ']);
    });
  });

  describe('Second review: what a run that stopped says', () => {
    it('counts nothing as removed on a paused reconcile', async () => {
      const { client, state } = fake();
      state.issues = stories(20);
      await run(client);
      state.issues = stories(20).slice(7);
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      expect(Object.keys(paused.counts)).toEqual(['jira.requests']);
    });
    it('clears the counts and findings of a failed run', async () => {
      const { client, state } = fake();
      await run(client);
      client.sprints = async () => {
        throw new JiraError('Sprints cannot be read.');
      };
      state.issues = sandboxIssues.slice(0, -1);
      for (const mode of ['reconcile', 'incremental'] as const) {
        const result = await run(client, mode);
        expect(result).toMatchObject({ status: 'failed', findings: [], errors: [{ message: 'Sprints cannot be read.' }] });
        expect(Object.keys(result.counts)).toEqual(['jira.requests']);
        const [record] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, result.runId));
        expect(record).toMatchObject({ recordCount: 0, findings: [], counts: result.counts });
        // The second time round, every issue was replaced by another with its key.
        state.issues = JSON.parse(JSON.stringify(sandboxIssues).replace(/"id":"20(\d{3})"/g, '"id":"70$1"')) as JiraIssue[];
      }
    });
    it('keeps the process alive when an idle connection is lost, and the next run connects again', async () => {
      const { client } = fake();
      await run(client);
      await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()', [scratch]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect((await run(client)).status).toBe('succeeded');
    });
    it('fails, and keeps the process alive, when the database connection is lost while it waits for Jira', async () => {
      const { client } = fake();
      const statuses = client.statuses.bind(client);
      client.statuses = async () => {
        await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()', [scratch]);
        await new Promise((resolve) => setTimeout(resolve, 200));
        return statuses();
      };
      await expect(run(client)).rejects.toThrow();
      client.statuses = statuses;
      expect((await run(client)).status).toBe('succeeded');
    });
    it.each([
      ['work item', 'DEMO-20'],
      ['RAID item', 'DEMO-90'],
      ['outcome', 'DEMO-40'],
    ])('explains a %s key that the synthetic book already has, deleted or not', async (what, key) => {
      const keep = { id: 'demo', title: 'Keep', description: '', position: 0, source: 'synthetic', deletedAt: RUN_AT } as const;
      const at = { created: RUN_AT, updated: RUN_AT };
      await db
        .insert(t.deliverable)
        .values({ id: 'demo', source: 'synthetic', ref: 'TD-9090', title: 'Keep', pdlcStage: 'delivery-launch', position: 0 });
      if (what === 'work item')
        await db.insert(t.workItem).values({
          ...at,
          key,
          type: 'story',
          summary: 'Keep',
          position: 0,
          source: 'synthetic',
          deletedAt: RUN_AT,
          status: 'Open',
          statusCategory: 'to-do',
          labels: [],
          assigneeType: 'human',
        });
      else if (what === 'RAID item') await db.insert(t.raidItem).values({ ...keep, ...at, key, kind: 'risk', deliverableId: 'demo', status: 'open' });
      else await db.insert(t.outcome).values({ ...keep, ref: key, deliverableId: 'demo', weight: 1, reportedStatus: 'on-track' });
      const { client } = fake();
      const result = await run(client);
      expect(result.status).toBe('failed');
      for (const part of [what, key, 'separate migrated database']) expect(result.errors.at(-1)?.message).toContain(part);
    });
  });

  describe('lines that no test covered', () => {
    it('caps the first cursor of a project at the start of the run', async () => {
      const { client, state } = fake();
      state.issues = [edit(story(1), { fields: { updated: '2026-12-30T00:00:00.000Z' } })];
      await run(client);
      expect(await cursorOf('DEMO')).toBe(RUN_AT);
    });
    it('renames keys on Jira rows only', async () => {
      const { client, state } = fake();
      await run(client);
      const [example] = await db.select().from(t.workItem).where(eq(t.workItem.jiraId, 20020));
      await db.insert(t.workItem).values({ ...example!, key: 'KEEP-1', jiraId: null, parentKey: 'DEMO-20', epicKey: 'DEMO-20', source: 'synthetic' });
      state.issues = [edit(fixtureIssue('DEMO-20'), { key: 'DEMO-920', fields: { updated: later } })];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect((await live()).find((w) => w.jiraId === 20021)?.parentKey).toBe('DEMO-920');
      expect((await live()).find((w) => w.key === 'KEEP-1')).toMatchObject({ parentKey: 'DEMO-20', epicKey: 'DEMO-20' });
    });
    it.each([[[]], [['demo']], [['DEMO', 'A" OR x']], [['D']]])('refuses the project keys %j before any request', async (projectKeys) => {
      const { client } = fake();
      const result = await runWith(client, { projectKeys });
      expect(result.status).toBe('failed');
      expect(result.errors[0]?.message).toContain('Invalid project scope');
      expect(client.requestCount).toBe(0);
    });
    it('refuses an issue outside the projects asked for', async () => {
      const { client, state } = fake();
      state.issues = [story(1), story(2, 'OTHER')];
      const result = await run(client);
      expect(result.status).toBe('failed');
      expect(result.errors[0]?.message).toContain('outside the requested scope');
      expect(await raw()).toHaveLength(0);
    });
    it('fails a reconcile when the scope changes between the two searches', async () => {
      const { client, state } = fake();
      state.issues = [story(1)];
      await run(client);
      const before = await dump();
      client.idsInScope = async () => ['40001', '40002'].map((id) => ({ id, restricted: false }));
      const result = await run(client, 'reconcile');
      expect(result.status).toBe('failed');
      expect(result.errors[0]?.message).toContain('Scope changed');
      expect(await dump()).toEqual(before);
    });
    it('waits for the lock the portfolio importer holds', async () => {
      const { client } = fake();
      let pending: ReturnType<typeof run> | undefined;
      let settled = false;
      const waiting = () => writerLockWaiters(db);
      await db.transaction(async (tx) => {
        await takeWriterLock(tx);
        pending = run(client).finally(() => (settled = true));
        await expect.poll(async () => settled || (await waiting()), { timeout: 10000 }).toBe(1);
        expect(settled).toBe(false);
      });
      expect((await pending!).status).toBe('succeeded');
    });
    it('applies PTS values to a deliverable that Jira brings in after the extract', async () => {
      const { client } = fake();
      await importFirst();
      expect((await run(client)).status).toBe('succeeded');
      expect((await active()).find((d) => d.ref === 'TD-1001')).toMatchObject({
        investmentRequestId: 'pts-IR-1042',
        reportedRag: 'amber',
        reportedAt: '2026-11-25',
        reportedForecastEnd: '2027-04-14',
      });
    });
    it('overwrites only jira rows', async () => {
      const { client } = fake();
      await run(client);
      const read = async () => (await db.select().from(t.workItem).where(eq(t.workItem.jiraId, 20020)))[0]!;
      const example = await read();
      await db.execute(sql`delete from core.work_item where jira_id=20020`);
      await db.insert(t.workItem).values({ ...example, key: 'KEEP-1', summary: 'Keep', source: 'synthetic' });
      expect((await run(client)).status).toBe('succeeded');
      expect(await read()).toMatchObject({ key: 'KEEP-1', summary: 'Keep', source: 'synthetic' });
    });
    it('releases an Epic from a deliverable outside the refresh when it moves to one inside it', async () => {
      const { client, state } = fake();
      const epic = epicIssue(50001, 'DEMO-501', 'TD-7001');
      state.issues = [epic, deliverableIssue(50003, 'XYZ-3', 'TD-7001'), deliverableIssue(50004, 'DEMO-504', 'TD-7002')];
      await runWith(client, { projectKeys: ['DEMO', 'XYZ'] });
      expect((await db.select().from(t.deliverableEpic))[0]).toMatchObject({ deliverableId: 'jira-50003' });
      state.issues = [edit(epic, { fields: { deliverableId: 'TD-7002', updated: latest } })];
      expect((await run(client, 'incremental')).status).toBe('succeeded');
      expect(await db.select().from(t.deliverableEpic)).toEqual([{ deliverableId: 'jira-50004', position: 0, epicKey: 'DEMO-501' }]);
    });
  });

  describe('Third review: records that leave with their deliverable, and fields with a new id', () => {
    const atEnd = '2026-12-30T08:00:00.000Z';
    const labels = ['Built increment', 'Test results', 'Validation report', 'Release checklist'];
    const products = labels.map((label, i) => productIssue(label, 'Complete', 'DEMO-' + (501 + i)));
    const book = [...fx.searchPage1.issues, ...fx.searchPage2.issues, ...products];
    const reviews = sandboxIssues.filter((i) => i.fields.issuetype.name === 'PDLC Review');
    const keysOf = (issues: JiraIssue[]) => issues.map((i) => i.key).sort();
    const listed = (result: Awaited<ReturnType<typeof run>>, code = 'records-retired') =>
      result.findings.filter((f) => f.code === code).map((f) => [f.table, f.issueKeys]);
    type Found = Awaited<ReturnType<typeof run>>['findings'][number];
    /** The records named under one record, by table. */
    const under = (finding: Found | undefined, key: string) =>
      Object.fromEntries((finding?.dependents ?? []).filter((d) => d.ofKey === key).map((d) => [d.table, d.issueKeys]));
    /** Everything in the book that cannot exist without TD-1001 (DEMO-3). */
    const withDemo3 = {
      outcome: ['DEMO-40', 'DEMO-41', 'DEMO-42'],
      acceptanceCriterion: ['DEMO-43', 'DEMO-44', 'DEMO-45', 'DEMO-46', 'DEMO-47', 'DEMO-48'],
      // The evidence goes too: the normaliser gives it the deliverable of its outcome (DEMO-40, under DEMO-3),
      // not the deliverable its TD-1001 names, which DEMO-5 also claims and then holds alone. DEMO-101 is never loaded.
      evidence: ['DEMO-80', 'DEMO-81', 'DEMO-82'],
      milestone: ['DEMO-110', 'DEMO-111'],
      raidItem: ['DEMO-90', 'DEMO-91', 'DEMO-92'],
      dependency: ['DEMO-100'],
      pdlcReview: keysOf(reviews),
      pdlcWorkProduct: keysOf(products),
    };
    const setFindings = (runId: string, findings: Found[]) => db.update(t.syncRun).set({ findings }).where(eq(t.syncRun.id, runId));
    const newFieldId = (name: string, id: string) => {
      return (state: ReturnType<typeof fake>['state']) => {
        const field = state.fields.find((f) => f.name === name)!;
        const old = field.id;
        field.id = field.key = id;
        return (issue: JiraIssue) => {
          const copy = structuredClone(issue);
          copy.fields[id] = copy.fields[old];
          delete copy.fields[old];
          copy.fields.updated = atEnd;
          return copy;
        };
      };
    };

    it('pauses and names every shown review, decided or not, when the Review Role field gets a new id', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      newFieldId('Review Role', 'customfield_20124')(state);
      state.issues = [];
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      expect(listed(paused, 'retirements')).toEqual([['pdlcReview', keysOf(reviews)]]);
      expect((await run(client, 'incremental', paused.runId)).status).toBe('succeeded');
      expect(await db.select().from(t.pdlcReviewDecision)).toEqual([]);
    });
    it('names pending reviews too when the PDLC Stage field gets a new id and some issues are not read again', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      const moved = newFieldId('PDLC Stage', 'customfield_20125')(state);
      // DEMO-60 is decided, DEMO-66 and DEMO-67 are pending.
      state.issues = reviews.filter((i) => !['DEMO-60', 'DEMO-66', 'DEMO-67'].includes(i.key)).map(moved);
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect(listed(result)).toEqual([['pdlcReview', ['DEMO-60', 'DEMO-66', 'DEMO-67']]]);
      // The next run reads the stored reviews with the new id.
      state.issues = [];
      expect(listed(await run(client, 'incremental'))).toEqual([]);
    });
    it('lets one deliverable that loses its Deliverable ID through, and names what goes with it under it', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = [edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: null, updated: atEnd } })];
      const result = await through(client, 'incremental');
      expect(result.status).toBe('succeeded');
      // The deliverable has its own finding, so no table repeats it or its records, in the pause that was confirmed.
      expect(listed(result.paused, 'retirements')).toEqual([['deliverable', ['DEMO-3']]]);
      const [finding, ...rest] = result.findings.filter((f) => f.code === 'deliverable-retired');
      expect(rest).toEqual([]);
      expect(finding).toMatchObject({ table: 'deliverable', issueKeys: ['DEMO-3'], message: expect.stringContaining('With it go 30 records') });
      expect(under(finding, 'DEMO-3')).toEqual(withDemo3);
      // Named once: a deliverable that leaves is not also an issue deleted before this run.
      expect(result.findings.filter((f) => f.code === 'records-orphaned')).toEqual([]);
      // The next run has nothing to say, and does not pause.
      state.issues = [];
      const next = await run(client, 'incremental');
      expect(next.status).toBe('succeeded');
      expect(next.findings.filter((f) => ['records-retired', 'deliverable-retired', 'retirements'].includes(f.code))).toEqual([]);
    });
    it('names them in the paused list too, outside the limit, and accepts exactly that list', async () => {
      const { client, state } = fake();
      const all = stories(20);
      state.issues = [...book, ...all];
      await run(client);
      const lose = (count: number) => [
        edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: null, updated: atEnd } }),
        ...all.slice(0, count).map((i) => retype(i, 'User Story')),
      ];
      state.issues = lose(7);
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      expect(listed(paused, 'retirements')).toEqual([
        ['deliverable', ['DEMO-3']],
        ['workItem', keysOf(all.slice(0, 7))],
      ]);
      const listing = paused.findings.find((f) => f.code === 'retirements' && f.table === 'deliverable');
      expect(under(listing, 'DEMO-3')).toEqual(withDemo3);
      // A list without one of the records is not the list a person saw.
      const found = paused.findings;
      await setFindings(
        paused.runId,
        found.map((f) => (f.dependents ? { ...f, dependents: f.dependents.map((d) => ({ ...d, issueIds: d.issueIds.slice(1), issueKeys: d.issueKeys.slice(1) })) } : f)),
      );
      expect((await run(client, 'incremental', paused.runId)).status).toBe('paused');
      await setFindings(paused.runId, found);
      // Fewer than were listed is not the list either.
      state.issues = lose(6);
      expect((await run(client, 'incremental', paused.runId)).status).toBe('paused');
      state.issues = lose(7);
      const confirmed = await run(client, 'incremental', paused.runId);
      expect(confirmed.status).toBe('succeeded');
      // A confirmed run keeps the list as the record of what went, and does not report it again as small losses.
      expect(listed(confirmed, 'retirements')).toEqual(listed(paused, 'retirements'));
      expect(under(confirmed.findings.find((f) => f.code === 'retirements' && f.table === 'deliverable'), 'DEMO-3')).toEqual(withDemo3);
      expect(listed(confirmed)).toEqual([]);
      expect(under(confirmed.findings.find((f) => f.code === 'deliverable-retired'), 'DEMO-3')).toEqual(withDemo3);
    });
    it('names the records that leave with a deliverable deleted in Jira', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = book.filter((i) => i.key !== 'DEMO-3');
      const result = await through(client, 'reconcile');
      expect(result.status).toBe('succeeded');
      const deletion = result.findings.find((f) => f.code === 'deletions');
      expect(deletion).toMatchObject({ project: 'DEMO', issueKeys: ['DEMO-3'], message: expect.stringContaining('With them go 30 records') });
      expect(under(deletion, 'DEMO-3')).toEqual(withDemo3);
      expect(listed(result.paused, 'retirements')).toEqual([]);
    });
    it('names them in a paused deletion, and a confirmation accepts exactly the list', async () => {
      const { client, state } = fake();
      const all = stories(20);
      state.issues = [...book, ...all];
      await run(client);
      const gone = (count: number) => new Set(['DEMO-3', ...all.slice(0, count).map((i) => i.key)]);
      const without = (count: number) => [...book, ...all].filter((i) => !gone(count).has(i.key));
      state.issues = without(12);
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      const listing = paused.findings.find((f) => f.code === 'deletions');
      expect(listing?.issueKeys).toHaveLength(13);
      expect(under(listing, 'DEMO-3')).toEqual(withDemo3);
      const found = paused.findings;
      await setFindings(
        paused.runId,
        found.map((f) => ({ ...f, dependents: f.dependents?.filter((d) => d.table !== 'pdlcReview') })),
      );
      expect((await run(client, 'reconcile', paused.runId)).status).toBe('paused');
      await setFindings(paused.runId, found);
      state.issues = without(11);
      expect((await run(client, 'reconcile', paused.runId)).status).toBe('paused');
      state.issues = without(12);
      const confirmed = await run(client, 'reconcile', paused.runId);
      expect(confirmed.status).toBe('succeeded');
      expect(under(confirmed.findings.find((f) => f.code === 'deletions'), 'DEMO-3')).toEqual(withDemo3);
    });
    it('names the criteria of an outcome that leaves under that outcome, and does not count them', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = [retype(fixtureIssue('DEMO-40'), 'Outcome X')];
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect(listed(result)).toEqual([['outcome', ['DEMO-40']]]);
      expect(under(result.findings.find((f) => f.code === 'records-retired'), 'DEMO-40')).toEqual({
        acceptanceCriterion: ['DEMO-43', 'DEMO-44'],
      });
    });

    it('names the records that leave with an issue whose key another issue took', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = [edit(fixtureIssue('DEMO-3'), { id: '70003', fields: { updated: atEnd } })];
      const result = await through(client, 'incremental');
      expect(result.status).toBe('succeeded');
      const replaced = result.findings.find((f) => f.code === 'key-reused');
      expect(replaced).toMatchObject({ issueKeys: ['DEMO-3'], message: expect.stringContaining('With them go') });
      expect(under(replaced, 'DEMO-3')).toEqual(withDemo3);
    });
    it('lists the records of a replaced key in a pause, and a confirmation accepts exactly them', async () => {
      const { client, state } = fake();
      const all = stories(20);
      state.issues = [...book, ...all];
      await run(client);
      state.issues = [edit(fixtureIssue('DEMO-3'), { id: '70003', fields: { updated: atEnd } }), ...all.slice(0, 7).map((i) => retype(i, 'User Story'))];
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      expect(under(paused.findings.find((f) => f.code === 'key-reused'), 'DEMO-3')).toEqual(withDemo3);
      const found = paused.findings;
      await setFindings(
        paused.runId,
        found.map((f) => (f.code === 'key-reused' ? { ...f, dependents: f.dependents!.slice(1) } : f)),
      );
      expect((await run(client, 'incremental', paused.runId)).status).toBe('paused');
      await setFindings(paused.runId, found);
      const confirmed = await run(client, 'incremental', paused.runId);
      expect(confirmed.status).toBe('succeeded');
      expect(under(confirmed.findings.find((f) => f.code === 'key-reused'), 'DEMO-3')).toEqual(withDemo3);
    });

    it('names the records that leave with an issue deleted before this run, also in a pause, and confirms them exactly', async () => {
      const { client, state } = fake();
      const all = stories(20);
      state.issues = [...book, ...all];
      await run(client);
      // DEMO-3 is deleted, but its records are still shown, as after a reconcile that did not cover them. Made by hand here.
      await db.update(t.jiraIssue).set({ deletedAt: RUN_AT }).where(eq(t.jiraIssue.jiraId, 20003));
      state.issues = all.slice(0, 7).map((i) => retype(i, 'User Story'));
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      const orphaned = paused.findings.find((f) => f.code === 'records-orphaned');
      expect(orphaned).toMatchObject({ issueKeys: ['DEMO-3'], message: expect.stringContaining('deleted in Jira before this run') });
      expect(under(orphaned, 'DEMO-3')).toEqual(withDemo3);
      const found = paused.findings;
      await setFindings(
        paused.runId,
        found.map((f) => (f.code === 'records-orphaned' ? { ...f, dependents: f.dependents!.slice(1) } : f)),
      );
      expect((await run(client, 'incremental', paused.runId)).status).toBe('paused');
      await setFindings(paused.runId, found);
      const result = await run(client, 'incremental', paused.runId);
      expect(result.status).toBe('succeeded');
      expect(under(result.findings.find((f) => f.code === 'records-orphaned'), 'DEMO-3')).toEqual(withDemo3);
      expect(listed(result)).toEqual([]);
      // Once gone, they are not named again.
      state.issues = [];
      expect((await run(client, 'incremental')).findings.filter((f) => f.code === 'records-orphaned')).toEqual([]);
    });

    // The breaks of the second review that no test caught.
    it('judges a review in another project than the run by its own project', async () => {
      const { client, state } = fake();
      const old = reviews.find((i) => i.key === 'DEMO-65')!;
      state.issues = [...book, edit(old, { key: 'XYZ-65' })].filter((i) => i.key !== 'DEMO-65');
      await runWith(client, { projectKeys: ['DEMO', 'XYZ'] });
      // Another issue in DEMO takes the place, and the run reads DEMO alone.
      state.issues = [edit(old, { id: '29065', key: 'DEMO-965', fields: { updated: atEnd } })];
      expect(listed(await run(client, 'incremental'))).toEqual([['pdlcReview', ['XYZ-65']]]);
    });
    it('keeps the run of a decided review where its decision is, whatever raw says of its parent', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      const decided = reviews.find((i) => i.key === 'DEMO-60')!;
      await db
        .update(t.jiraIssue)
        .set({ payload: edit(decided, { parent: { id: '29999', key: 'DEMO-999', fields: decided.fields.parent!.fields } }) })
        .where(eq(t.jiraIssue.jiraId, 20060));
      state.issues = [];
      expect(listed(await run(client, 'incremental'))).toEqual([['pdlcReview', ['DEMO-60']]]);
    });
    it('leaves no review, decision or work product under the run of a retired deliverable', async () => {
      // So a deleted run cannot name a stored record, and leaving it out of the scope changes nothing.
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = [edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: null, updated: atEnd } })];
      await through(client, 'incremental');
      const [deleted] = await db.select().from(t.pdlcRun).where(eq(t.pdlcRun.id, 'jira-20003'));
      expect(deleted?.deletedAt).toBeTruthy();
      for (const table of [t.pdlcReview, t.pdlcReviewDecision, t.pdlcWorkProduct])
        expect(await db.select().from(table).where(eq(table.runId, 'jira-20003'))).toEqual([]);
    });
    it('leaves the work products of a synthetic run alone, in the stored list and in a rename', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      const [product] = await db.select().from(t.pdlcWorkProduct).where(eq(t.pdlcWorkProduct.issueKey, 'DEMO-501'));
      const [stage] = await db
        .select()
        .from(t.pdlcStageState)
        .where(sql`run_id='jira-20003' and stage_id=${product!.stageId}`);
      await db.insert(t.deliverable).values({ id: 'demo', source: 'synthetic', ref: 'TD-9090', title: 'Keep', pdlcStage: 'delivery-launch', position: 0 });
      await db
        .insert(t.pdlcRun)
        .values({ id: 'demo-run', deliverableId: 'demo', currentStage: 'delivery-launch', startedAt: RUN_AT, updatedAt: RUN_AT, source: 'synthetic', position: 0 });
      await db.insert(t.pdlcStageState).values({ ...stage!, runId: 'demo-run' });
      await db.insert(t.pdlcWorkProduct).values({ ...product!, runId: 'demo-run' });
      state.issues = [edit(products[0]!, { key: 'DEMO-951', fields: { updated: atEnd } })];
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect(listed(result)).toEqual([]);
      const keys = async (runId: string) =>
        (await db.select().from(t.pdlcWorkProduct).where(eq(t.pdlcWorkProduct.runId, runId))).flatMap((p) => p.issueKey ?? []).sort();
      expect(await keys('demo-run')).toEqual(['DEMO-501']);
      expect(await keys('jira-20003')).toEqual(['DEMO-502', 'DEMO-503', 'DEMO-504', 'DEMO-951']);
    });
    it('lets Jira use a Deliverable ID again that a deleted synthetic record had', async () => {
      await db
        .insert(t.deliverable)
        .values({ id: 'demo', source: 'synthetic', ref: 'TD-1001', title: 'Keep', pdlcStage: 'delivery-launch', position: 0, deletedAt: RUN_AT });
      const { client } = fake();
      expect((await run(client)).status).toBe('succeeded');
      expect((await active()).find((d) => d.ref === 'TD-1001')?.source).toBe('jira');
    });
    it('refreshes initials when only they differ from the name', async () => {
      const { client, state } = fake();
      await runWith(client, { directory: undefined });
      const [before] = await db.select().from(t.person).where(eq(t.person.accountId, ACCT.ada));
      await db.update(t.person).set({ initials: 'ZZ' }).where(eq(t.person.accountId, ACCT.ada));
      state.issues = [];
      await runWith(client, { directory: undefined, mode: 'incremental' });
      const [after] = await db.select().from(t.person).where(eq(t.person.accountId, ACCT.ada));
      expect([after?.name, after?.initials]).toEqual([before?.name, before?.initials]);
    });
    it('takes initials from the first letters, not from brackets or dots', async () => {
      const { client, state } = fake();
      await runWith(client, { directory: undefined });
      state.users.values.find((u) => u.accountId === ACCT.ada)!.displayName = 'Ada E. (Contractor)';
      state.issues = [];
      await runWith(client, { directory: undefined, mode: 'incremental' });
      const [ada] = await db.select().from(t.person).where(eq(t.person.accountId, ACCT.ada));
      expect([ada?.name, ada?.initials]).toEqual(['Ada E. (Contractor)', 'AC']);
    });
    it.each(['-', '\u200b', 'Deleted user', 'Ada\u202eelpmaxE', 'account-id'])('never gives up a known name for the weak name %j', async (weak) => {
      const { client, state } = fake();
      await runWith(client, { directory: undefined });
      const read = async () => (await db.select().from(t.person).where(eq(t.person.accountId, ACCT.ada)))[0];
      const before = await read();
      state.users.values.find((u) => u.accountId === ACCT.ada)!.displayName = weak === 'account-id' ? ACCT.ada : weak;
      state.issues = [];
      await runWith(client, { directory: undefined, mode: 'incremental' });
      expect(await read()).toEqual(before);
    });
  });
  describe('Decision 20: a run that would leave a table with no live records pauses', () => {
    const atEnd = '2026-12-30T08:00:00.000Z';
    const labels = ['Built increment', 'Test results', 'Validation report', 'Release checklist'];
    const book = [...fx.searchPage1.issues, ...fx.searchPage2.issues, ...labels.map((label, i) => productIssue(label, 'Complete', 'DEMO-' + (501 + i)))];
    const losing = (...keys: string[]) => keys.map((k) => edit(fixtureIssue(k), { fields: { deliverableId: null, updated: atEnd } }));
    const emptyTables = async () => {
      const out: string[] = [];
      for (const [name, table] of Object.entries({ outcome: t.outcome, raidItem: t.raidItem, milestone: t.milestone }))
        if (!(await db.select().from(table).where(isNull(table.deletedAt))).length) out.push(name);
      return out;
    };
    it('pauses when three valid deliverables are retyped, lists everything, and writes nothing', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      const before = await emptyTables();
      expect(before).toEqual([]);
      state.issues = losing('DEMO-3', 'DEMO-4', 'DEMO-8');
      const paused = await run(client, 'incremental');
      expect(paused.status).toBe('paused');
      const found = paused.findings.filter((f) => f.code === 'retirements');
      expect(found.map((f) => f.table)).toEqual(['deliverable']);
      expect(found[0]!.issueKeys).toEqual(['DEMO-3', 'DEMO-4', 'DEMO-8']);
      expect(found[0]!.dependents!.map((d) => d.table)).toContain('outcome');
      expect(await emptyTables()).toEqual([]);
      expect(await active()).toHaveLength(3);
    });
    it('lets a retired deliverable through without a confirmation when every affected table keeps a live record', async () => {
      const { client, state } = fake();
      const extra = deliverableIssue(50001, 'DEMO-701', 'TD-7001');
      state.issues = [...book, extra];
      await run(client);
      expect(await active()).toHaveLength(4);
      state.issues = [edit(extra, { fields: { deliverableId: null, updated: atEnd } })];
      const result = await run(client, 'incremental');
      expect(result.status).toBe('succeeded');
      expect(result.findings.filter((f) => f.code === 'records-retired' || f.code === 'retirements')).toEqual([]);
      expect(result.findings.filter((f) => f.code === 'deliverable-retired').map((f) => f.issueKeys)).toEqual([['DEMO-701']]);
      expect((await active()).map((d) => d.ref)).not.toContain('TD-7001');
    });
    it.each([
      ['RAID items', ['DEMO-90', 'DEMO-91', 'DEMO-92'], t.raidItem],
      ['milestones', ['DEMO-110', 'DEMO-111'], t.milestone],
    ])('pauses a reconcile that deletes every one of the %s in Jira, and a confirmation of exactly that list lets it through', async (_name, keys, table) => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      const left = () => db.select().from(table).where(isNull(table.deletedAt));
      const before = (await left()).length;
      expect(before).toBe(keys.length);
      state.issues = book.filter((i) => !keys.includes(i.key));
      const paused = await run(client, 'reconcile');
      expect(paused.status).toBe('paused');
      expect(paused.findings.find((f) => f.code === 'deletions')?.issueKeys).toEqual(keys);
      expect(await left()).toHaveLength(before);
      // Fewer deletions than listed is not the list a person saw.
      state.issues = book.filter((i) => !keys.slice(1).includes(i.key));
      expect((await run(client, 'reconcile', paused.runId)).status).toBe('paused');
      state.issues = book.filter((i) => !keys.includes(i.key));
      expect((await run(client, 'reconcile', paused.runId)).status).toBe('succeeded');
      expect(await left()).toHaveLength(0);
    });
    it('does not count records that an earlier run deleted as records the table had', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = book.filter((i) => !['DEMO-90', 'DEMO-91', 'DEMO-92'].includes(i.key));
      const first = await run(client, 'reconcile');
      await run(client, 'reconcile', first.runId);
      // The RAID items are gone and stay gone: a later reconcile that deletes something else is not paused for them.
      state.issues = book.filter((i) => !['DEMO-90', 'DEMO-91', 'DEMO-92', 'DEMO-110'].includes(i.key));
      expect((await run(client, 'reconcile')).status).toBe('succeeded');
    });
    it('lets exactly that list through, and pauses again when the confirmation differs', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = losing('DEMO-3', 'DEMO-4', 'DEMO-8');
      const paused = await run(client, 'incremental');
      state.issues = losing('DEMO-3', 'DEMO-4');
      const other = await run(client, 'incremental', paused.runId);
      expect(other.status).toBe('paused');
      expect(other.findings.some((f) => f.code === 'confirmation-differs')).toBe(true);
      expect(await emptyTables()).toEqual([]);
      state.issues = losing('DEMO-3', 'DEMO-4', 'DEMO-8');
      const confirmed = await run(client, 'incremental', paused.runId);
      expect(confirmed.status).toBe('succeeded');
      expect(await emptyTables()).toEqual(['outcome', 'raidItem', 'milestone']);
    });
    it('does not pause for a table that was already empty', async () => {
      const { client, state } = fake();
      state.issues = book;
      await run(client);
      state.issues = losing('DEMO-3', 'DEMO-4', 'DEMO-8');
      const paused = await run(client, 'incremental');
      await run(client, 'incremental', paused.runId);
      // Outcomes, RAID items and milestones are empty now. A run that leaves them so is no reason to pause.
      state.issues = [];
      const quiet = await run(client, 'incremental');
      expect(quiet.status).toBe('succeeded');
    });
  });
});
