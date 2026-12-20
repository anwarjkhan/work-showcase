import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { eq, isNull, sql } from 'drizzle-orm';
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
import { edit, fixtureIssue, option, productIssue, RUN_AT } from './normalise/test-input';
import { sandboxDirectory, sandboxIssues, expectedBook, byCode } from './sandbox-book';
import type { JiraIssue } from './types';
import { dryRunJira, runJiraSync } from './run';

const cloudId = '00000000-0000-0000-0000-000000000001';
const options = { cloudId, config: JIRA_CONFIG, projectKeys: ['DEMO'], boardIds: [42], directory: sandboxDirectory, now: RUN_AT };
function fake() {
  const requests: { jql: string; fields: string[] }[] = [];
  const state = {
    requests,
    issues: undefined as JiraIssue[] | undefined,
    brokenPage: false,
    limited: false,
    fields: structuredClone(fx.fields),
    users: structuredClone(fx.users.response),
  };
  const client = createJiraClient({
    cloudId,
    auth: { kind: 'api-token', authorization: async () => 'Basic fake', invalidate: () => false },
    sleep: async () => {},
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (state.limited) return new Response(null, { status: 429 });
      if (path.endsWith('/field')) return Response.json(state.fields);
      if (path.endsWith('/status')) return Response.json(fx.statuses);
      if (path.endsWith('/search/jql')) {
        requests.push(body);
        if (state.issues) return Response.json({ issues: state.issues, isLast: true });
        return Response.json(body.nextPageToken ? (state.brokenPage ? {} : fx.searchPage2) : fx.searchPage1);
      }
      if (path.endsWith('/changelog/bulkfetch')) {
        const page = fx.changelogs.pages[body.nextPageToken ? 1 : 0]!;
        return Response.json({ ...page, issueChangeLogs: page.issueChangeLogs.filter((row) => body.issueIdsOrKeys.includes(row.issueId)) });
      }
      if (path.endsWith('/sprint')) return Response.json(fx.sprints);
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
  expect(state.requests[0]?.jql).toBe('project in (DEMO) ORDER BY updated ASC');
  expect(state.requests[0]?.fields).toContain('customfield_10100');
  expect(state.requests[0]?.fields).not.toContain('*all');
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
      sql`truncate core.hub,core.portfolio,core.deliverable,core.pm_node,core.work_item,core.reported_status,core.sprint,raw.portfolio_import,raw.jira_issue,raw.jira_user,raw.jira_sprint,raw.jira_changelog,raw.jira_issue_link,sync.sync_cursor,sync.sync_run cascade`,
    );
  });

  const run = (
    client: ReturnType<typeof fake>['client'],
    mode: 'backfill' | 'incremental' | 'reconcile' = 'backfill',
    confirmDeletions?: string,
  ) => runJiraSync({ ...options, db, client, mode, confirmDeletions });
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
    const second = await runJiraSync({ ...options, db, client, mode: 'backfill', now: '2026-11-21T00:00:00Z' });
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
    const result = await runJiraSync({ ...options, projectKeys: ['DEMO', 'XYZ'], db, client, mode: 'incremental' });
    expect(result.counts['raw.changed']).toBe(1);
    expect(await live()).toHaveLength(40);
    expect((await live()).find((v) => v.jiraId === 20020)?.key).toBe('XYZ-3');
    expect(await db.select().from(t.milestoneWorkItem)).toContainEqual(expect.objectContaining({ workItemKey: 'XYZ-3' }));
    expect(await db.select().from(t.evidence)).toContainEqual(expect.objectContaining({ workItemKey: 'XYZ-3' }));
    state.issues = [];
    await run(client, 'incremental');
    const since = new Date(Date.parse(before!.lastUpdated) - 300000).toISOString().slice(0, 16).replace('T', ' ');
    expect(state.requests.at(-1)?.jql).toContain('updated >= "' + since + '"');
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
    await run(client, 'reconcile');
    expect((await active()).find((d) => d.ref === 'TD-1001')?.jiraId).toBe(20005);
    expect((await db.select().from(t.pdlcStageState)).some((s) => s.runId === 'jira-20003')).toBe(false);
    expect(await db.select().from(t.outcome).where(isNull(t.outcome.deletedAt))).toHaveLength(0);
    state.issues = undefined;
    await run(client);
    expect((await active()).find((d) => d.ref === 'TD-1001')?.jiraId).toBe(20003);
    state.issues = [
      edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: 'TD-1002' } }),
      edit(fixtureIssue('DEMO-4'), { fields: { deliverableId: 'TD-1001' } }),
      edit(fixtureIssue('DEMO-110'), { fields: { duedate: null } }),
    ];
    await run(client, 'incremental');
    expect((await active()).find((d) => d.ref === 'TD-1001')?.jiraId).toBe(20004);
    expect((await active()).find((d) => d.ref === 'TD-9090')?.source).toBe('synthetic');
    expect(await db.select().from(t.milestoneWorkItem)).toHaveLength(0);
    expect(await db.select().from(t.deliverableEpic)).toContainEqual(
      expect.objectContaining({ epicKey: 'DEMO-10', deliverableId: 'jira-20004' }),
    );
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
    expect(await raw()).toHaveLength(0);
    expect(await db.select().from(t.syncCursor)).toHaveLength(0);
  });
  it('refuses a different site or disappearing history and retains the last successful data', async () => {
    const { client } = fake();
    const completed = await run(client);
    expect(completed.counts['jira.requests']).toBe(client.requestCount);
    const other = await runJiraSync({ ...options, db, client, mode: 'backfill', cloudId: '00000000-0000-0000-0000-000000000002' });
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
    const scoped = (mode: 'reconcile' | 'backfill') => runJiraSync({ ...options, db, client, mode, directory: undefined });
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
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(727201)`);
      await expect(run(client)).rejects.toThrow('Another Jira sync');
      expect(await db.select().from(t.syncRun)).toHaveLength(0);
    });
    await db.insert(t.syncRun).values({ status: 'running', system: 'work-tracker', mode: 'backfill', source: 'jira' });
    client.users = async () => {
      throw new TypeError('private payload');
    };
    await expect(run(client)).rejects.toThrow('private payload');
    const runs = await db.select().from(t.syncRun);
    expect(runs.map((r) => r.status)).toEqual(['failed', 'failed']);
    expect(JSON.stringify(runs)).not.toContain('private payload');
    expect(JSON.stringify(runs)).toContain('unexpected error');
    expect(await raw()).toHaveLength(0);
  });
});
