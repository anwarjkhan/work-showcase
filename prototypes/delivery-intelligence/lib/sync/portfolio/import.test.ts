import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { eq, isNull, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { beforeAll, beforeEach, afterAll, it, describe, expect } from 'vitest';
import { createDb, type Database, type DbHandle } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { applyPortfolioAssignments } from '@/lib/db/upsert';
import { bookInput } from '../jira/normalise/test-input';
import { directory } from '../jira/fixtures';
import { normaliseJira } from '../jira/normalise';
import { CsvFolderFeed } from './csv-folder-feed';
import { importExtract } from './import';
import { validate, type ImportError } from './validate';

const first = 'pts-20261126-1730',
  second = 'pts-20261127-0900';
const fixture = (name: string) => new CsvFolderFeed(fileURLToPath(new URL('./fixtures/' + name, import.meta.url)));
const now = '2026-12-01T00:00:00.000Z';

describe('CSV folder', () => {
  it('passes through source lines and raw cells without doing row validation', async () => {
    const read = await fixture('pts-bad-rows').read();
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const file = read.extract.files.investment_requests;
    expect(file.rows).toHaveLength(7);
    expect(file.rowNumbers).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(file.rows[0]?.objective).toBeNull();
  });
  it('distinguishes an unreadable folder, invalid checksum and malformed CSV', async () => {
    expect(await fixture('unknown-folder').read()).toMatchObject({ ok: false, code: 'transport' });
    expect(await fixture('pts-bad-manifest').read()).toMatchObject({ ok: false, code: 'manifest' });
    expect(await fixture('pts-bad-structure').read()).toMatchObject({
      ok: false,
      code: 'structure',
      message: expect.stringContaining('investment_requests.csv, line 1: missing required header: owner_email'),
    });
  });
  it('rejects cycles, missing parents, their descendants and duplicate keys without recursion', async () => {
    const read = await fixture(second).read();
    if (!read.ok) throw Error(read.message);
    const nodes = read.extract.files.portfolio_nodes!;
    const a = nodes.rows[0]!;
    nodes.rows = [
      { ...a, parent_ref: 'NODE-2' },
      nodes.rows[1]!,
      { ...a, node_ref: 'NODE-3', parent_ref: 'NODE-1' },
      { ...a, node_ref: 'NODE-4', parent_ref: 'absent' },
    ];
    nodes.rowNumbers = [2, 3, 4, 5];
    const ir = read.extract.files.investment_requests;
    ir.rows.push(ir.rows[0]!);
    ir.rowNumbers.push(11);
    const errors: ImportError[] = [];
    const valid = validate(read.extract, new Map(), errors, []);
    expect(valid.nodes).toEqual([]);
    expect(errors.filter((e) => e.code === 'invalid-parent')).toHaveLength(4);
    expect(errors.filter((e) => e.code === 'duplicate-key')).toHaveLength(2);
  });
});

const url = process.env.DATABASE_URL;
describe.skipIf(!url)('Portfolio import on isolated Postgres', () => {
  let handle: DbHandle;
  let db: Database;
  const scratch = 'di_import_' + randomUUID().replaceAll('-', '');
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
      sql`truncate core.hub,core.portfolio,core.deliverable,core.pm_node,core.work_item,core.reported_status,raw.portfolio_import,sync.sync_run cascade`,
    );
  });
  const load = (name: string, confirmDeletions?: string) => importExtract(db, fixture(name), { now, confirmDeletions });
  const live = () => db.select().from(t.investmentRequest).where(isNull(t.investmentRequest.deletedAt));
  const insertTarget = () =>
    db.insert(t.deliverable).values({
      id: 'jira-20003',
      jiraId: 20003,
      ref: 'TD-1001',
      title: 'Demo',
      pdlcStage: 'delivery-launch',
      source: 'jira',
      position: 0,
    });
  it('applies the newest period, later corrections and exactly 10% deletions, then pauses above 10%', async () => {
    await insertTarget();
    const result = await load(first);
    expect(result).toMatchObject({
      status: 'succeeded',
      counts: { investment_requests: 10, investment_request_links: 3, reported_status: 3 },
    });
    expect(result.errors.some((e) => e.code === 'unknown-email')).toBe(true);
    expect((await db.select().from(t.deliverable))[0]).toMatchObject({
      investmentRequestId: 'pts-IR-1042',
      reportedRag: 'amber',
      reportedAt: '2026-11-25',
      reportedForecastEnd: '2027-04-14',
    });
    expect((await load(second)).status).toBe('succeeded');
    expect(await live()).toHaveLength(9);
    expect((await db.select().from(t.deliverable))[0]).toMatchObject({ reportedRag: 'red', reportedForecastEnd: '2027-05-12' });
    expect(await db.select().from(t.reportedStatus)).toHaveLength(3);
    const nodes = await db.select().from(t.pmNode).orderBy(t.pmNode.position);
    expect(nodes[1]?.parentId).toBe(nodes[0]?.id);
    const paused = await load('pts-mass-delete', 'wrong-id');
    expect(paused.status).toBe('paused');
    expect(paused.findings[0]?.refs?.sort()).toEqual(['IR-1106', 'IR-1107']);
    expect(await live()).toHaveLength(9);
    expect((await load('pts-mass-delete', 'pts-mass-delete')).status).toBe('succeeded');
    expect(await live()).toHaveLength(7);
    expect(await db.select().from(t.pmNode).where(isNull(t.pmNode.deletedAt))).toHaveLength(2);
  });
  it('rejects duplicate, older, malformed and corrupt loads without changing the last good data', async () => {
    await load(first);
    const before = await live();
    for (const [name, code] of [
      [first, 'duplicate'],
      ['pts-older', 'order'],
      ['pts-bad-structure', 'structure'],
      ['pts-bad-manifest', 'manifest'],
    ] as const) {
      expect(await load(name)).toMatchObject({ status: 'rejected', errors: [{ code }] });
      expect(await live()).toEqual(before);
    }
    expect(await db.select().from(t.syncRun).where(eq(t.syncRun.status, 'rejected'))).toHaveLength(4);
    expect(await db.select().from(t.portfolioImport)).toHaveLength(16);
  });
  it('retains every raw row with exactly eight rejected rows and one conflict finding', async () => {
    const run = await load('pts-bad-rows');
    expect(run.status).toBe('succeeded');
    expect(run.findings.map((f) => f.code)).toEqual(['DQ8']);
    const rows = await db.select().from(t.portfolioImport).where(eq(t.portfolioImport.syncRunId, run.runId));
    expect(rows).toHaveLength(14);
    expect(rows.filter((r) => r.error)).toHaveLength(8);
    expect(await live()).toHaveLength(4);
    expect(await db.select().from(t.investmentRequestLink)).toHaveLength(1);
    expect(await db.select().from(t.reportedStatus)).toHaveLength(1);
  });
  it('keeps late links, resolves an initiative by Jira ID, then clears removed assignments without erasing status history', async () => {
    await load(first);
    await insertTarget();
    await db
      .insert(t.pmNode)
      .values({ id: 'jira-2', ref: 'other-ref', jiraId: 2, level: 'initiative', title: 'Demo', position: 0, source: 'jira' });
    await db.insert(t.workItem).values({
      key: 'DEMO-2',
      jiraId: 2,
      type: 'initiative',
      summary: 'Demo',
      position: 0,
      source: 'jira',
      status: 'Open',
      statusCategory: 'to-do',
      created: now,
      updated: now,
      labels: [],
      assigneeType: 'human',
    });
    await applyPortfolioAssignments(db);
    expect((await db.select().from(t.pmNode))[0]?.investmentRequestId).toBe('pts-IR-1042');
    expect((await db.select().from(t.deliverable))[0]?.investmentRequestId).toBe('pts-IR-1042');
    const read = await fixture(second).read();
    if (!read.ok) throw Error(read.message);
    read.extract.files.investment_request_links = { rows: [], rowNumbers: [] };
    read.extract.files.reported_status = { rows: [], rowNumbers: [] };
    read.extract.notes = ['reported_status.csv has an unknown column Other.'];
    const changed = await importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now, confirmDeletions: second });
    expect(changed.status).toBe('succeeded');
    expect(changed.findings.some((f) => f.code === 'unknown-column')).toBe(true);
    expect((await db.select().from(t.deliverable))[0]).toMatchObject({ investmentRequestId: null, reportedRag: 'amber' });
    expect(await db.select().from(t.reportedStatus)).toHaveLength(3);
  });
  it('accepts the whole normalised Jira book under the real constraints, then applies PTS fields', async () => {
    const source = 'jira' as const;
    await db.insert(t.hub).values(
      directory.hubs.map(({ id, name }, position) => ({
        id,
        name,
        position,
        source,
        city: name,
        country: 'Sample',
        continent: 'europe' as const,
        latitude: 0,
        longitude: 0,
        timeZone: 'UTC',
      })),
    );
    await db.insert(t.person).values(
      directory.people.map(({ id, name, hubId, accountId }, position) => ({
        id,
        name,
        hubId,
        accountId,
        position,
        source,
        initials: 'XX',
        roles: [],
        title: '',
        email: position === 0 ? 'j.smith@example.com' : null,
      })),
    );
    await db.insert(t.pod).values(
      directory.pods.map(({ podId, hubId, jiraOption }, position) => ({
        id: podId,
        name: jiraOption,
        hubId,
        jiraOption,
        position,
        source,
        focus: '',
        leadId: directory.people[0]!.id,
      })),
    );
    await db.insert(t.agentIdentity).values(directory.agentIdentities.map((a, position) => ({ ...a, position, source })));
    const { rows } = normaliseJira(bookInput());
    await db.insert(t.person).values(rows.person);
    await db.insert(t.sprint).values(rows.sprint);
    await db.insert(t.pmNode).values(rows.pmNode);
    await db.insert(t.deliverable).values(rows.deliverable);
    await db.insert(t.workItem).values(rows.workItem);
    await db.insert(t.deliverableEpic).values(rows.deliverableEpic);
    await db.insert(t.deliverableCoreSeat).values(rows.deliverableCoreSeat);
    await db.insert(t.deliverableHub).values(rows.deliverableHub);
    await db.insert(t.outcome).values(rows.outcome);
    await db.insert(t.acceptanceCriterion).values(rows.acceptanceCriterion);
    await db.insert(t.evidence).values(rows.evidence);
    await db.insert(t.raidItem).values(rows.raidItem);
    await db.insert(t.dependency).values(rows.dependency);
    await db.insert(t.milestone).values(rows.milestone);
    await db.insert(t.milestoneOutcome).values(rows.milestoneOutcome);
    await db.insert(t.milestoneWorkItem).values(rows.milestoneWorkItem);
    await db.insert(t.pdlcRun).values(rows.pdlcRun);
    await db.insert(t.pdlcStageState).values(rows.pdlcStageState);
    await db.insert(t.pdlcStageEvidence).values(rows.pdlcStageEvidence);
    await db.insert(t.pdlcReview).values(rows.pdlcReview);
    await db.insert(t.pdlcReviewDecision).values(rows.pdlcReviewDecision);
    await db.insert(t.pdlcMove).values(rows.pdlcMove);
    expect((await load(first)).status).toBe('succeeded');
    const [request] = await db.select().from(t.investmentRequest).where(eq(t.investmentRequest.ref, 'IR-1042'));
    expect(request?.ownerId).toBe(directory.people[0]!.id);
    const [target] = await db.select().from(t.deliverable).where(eq(t.deliverable.ref, 'TD-1001'));
    expect(target).toMatchObject({ investmentRequestId: request!.id, reportedRag: 'amber', reportedForecastEnd: '2027-04-14' });
  }, 30000);
  it('rolls back the entire load when a core write fails', async () => {
    await db.execute(sql`alter table core.reported_status add constraint test_failure check (rag <> 'amber')`);
    try {
      await expect(load(first)).rejects.toThrow();
      expect(await live()).toEqual([]);
      expect(await db.select().from(t.investmentRequestLink)).toEqual([]);
      expect(await db.select().from(t.portfolioImport)).toEqual([]);
      expect(await db.select().from(t.syncRun)).toEqual([]);
    } finally {
      await db.execute(sql`alter table core.reported_status drop constraint test_failure`);
    }
  });
  it('serialises competing loads of the same extract', async () => {
    const results = await Promise.all([load(first), load(first)]);
    expect(results.map((r) => r.status).sort()).toEqual(['rejected', 'succeeded']);
    expect(await live()).toHaveLength(10);
  });
});
