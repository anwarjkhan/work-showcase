import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { eq, isNull, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import { beforeAll, beforeEach, afterAll, it, describe, expect } from 'vitest';
import { createDb, type Database, type DbHandle } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { applyPortfolioAssignments } from '@/lib/db/upsert';
import { bookInput } from '../jira/normalise/test-input';
import { directory } from '../jira/fixtures';
import { normaliseJira } from '../jira/normalise';
import { CsvFolderFeed } from './csv-folder-feed';
import type { PortfolioExtract, PortfolioRows } from './feed';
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
    // The two nodes of the cycle and the one whose parent is not in the file fail on their own. NODE-3 fails because of NODE-1.
    expect(errors.filter((e) => e.code === 'invalid-parent').map((e) => e.rowNumber)).toEqual([2, 3, 5]);
    expect(errors.filter((e) => e.code === 'parent-rejected')).toEqual([
      expect.objectContaining({ rowNumber: 4, message: 'Left out because row 2 of portfolio_nodes.csv was rejected.' }),
    ]);
    expect(errors.filter((e) => e.code === 'duplicate-key')).toHaveLength(2);
  });
  it('names the row of the nearest rejected ancestor, and the rows of a rejected request', async () => {
    const read = await fixture(second).read();
    if (!read.ok) throw Error(read.message);
    const nodes = read.extract.files.portfolio_nodes!;
    const a = nodes.rows[0]!;
    // LOW comes before its parent, so one walk reaches both.
    nodes.rows = [
      { ...a, node_ref: 'TOP', parent_ref: null, level: 'theme' },
      { ...a, node_ref: 'LOW', parent_ref: 'MID' },
      { ...a, node_ref: 'MID', parent_ref: 'TOP' },
      { ...a, node_ref: 'ORPHAN', parent_ref: 'absent' },
      { ...a, node_ref: 'UNDER-ORPHAN', parent_ref: 'ORPHAN' },
    ];
    nodes.rowNumbers = [2, 3, 4, 5, 6];
    const ir = read.extract.files.investment_requests;
    const bad = ir.rows.findIndex((r) => r.ir_ref === 'IR-1042');
    ir.rows[bad] = { ...ir.rows[bad]!, status: 'unknown' };
    const links = read.extract.files.investment_request_links!;
    links.rows.push({ ir_ref: 'IR-9999', target_type: 'node', target_ref: 'N-1' });
    links.rowNumbers.push(20);
    const errors: ImportError[] = [];
    validate(read.extract, new Map(), errors, []);
    const of = (code: string) => errors.filter((e) => e.code === code).map((e) => [e.file, e.rowNumber, e.message]);
    expect(of('parent-rejected')).toEqual([
      ['portfolio_nodes.csv', 3, 'Left out because row 4 of portfolio_nodes.csv was rejected.'],
      ['portfolio_nodes.csv', 4, 'Left out because row 2 of portfolio_nodes.csv was rejected.'],
      ['portfolio_nodes.csv', 6, 'Left out because row 5 of portfolio_nodes.csv was rejected.'],
    ]);
    expect(of('invalid-parent').map(([, row]) => row)).toEqual([5]);
    const requestRow = ir.rowNumbers[bad];
    expect(of('request-rejected').map(([, , message]) => message)).toEqual(
      links.rows.filter((r) => r.ir_ref === 'IR-1042').map(() => `Left out because row ${requestRow} of investment_requests.csv was rejected.`),
    );
    expect(of('unknown-request').map(([, row]) => row)).toEqual([20]);
  });

  describe('a copy of an extract with one thing wrong', () => {
    const parent = mkdtempSync(join(tmpdir(), 'di-extract-'));
    afterAll(() => rmSync(parent, { recursive: true, force: true }));
    let copies = 0;
    async function read(change: (folder: string) => void, name = first) {
      const folder = join(parent, String(copies++), name);
      cpSync(fileURLToPath(new URL('./fixtures/' + first, import.meta.url)), folder, { recursive: true });
      change(folder);
      return new CsvFolderFeed(folder).read();
    }
    const manifest = (folder: string, from: string, to: string) => {
      const text = readFileSync(join(folder, 'manifest.csv'), 'utf8');
      expect(text).toContain(from);
      writeFileSync(join(folder, 'manifest.csv'), text.replace(from, to));
    };
    it('reads the copy when nothing is wrong', async () => {
      expect((await read(() => {})).ok).toBe(true);
    });
    it('refuses a file over the size limit', async () => {
      const result = await read((folder) => truncateSync(join(folder, 'reported_status.csv'), PORTFOLIO_FEED.maxFileBytes + 1));
      expect(result).toMatchObject({ ok: false, code: 'structure', message: expect.stringContaining('size limit') });
    });
    it('refuses anything but the plain files of an extract', async () => {
      for (const change of [
        (folder: string) => writeFileSync(join(folder, 'notes.txt'), 'x'),
        // The name is allowed, but it is not a file.
        (folder: string) => mkdirSync(join(folder, 'portfolio_nodes.csv')),
        (folder: string) => symlinkSync(parent, join(folder, 'portfolio_nodes.csv'), 'junction'),
      ])
        expect(await read(change)).toMatchObject({ ok: false, code: 'manifest', message: expect.stringContaining('Unexpected') });
    });
    it('refuses a row count that differs from the manifest', async () => {
      const result = await read((folder) => manifest(folder, 'investment_request_links.csv,3,', 'investment_request_links.csv,4,'));
      expect(result).toMatchObject({ ok: false, code: 'manifest', message: 'investment_request_links.csv row count mismatch.' });
    });
    it('refuses a folder whose name is not the extract id', async () => {
      const result = await read(() => {}, 'pts-renamed');
      expect(result).toMatchObject({ ok: false, code: 'manifest', message: expect.stringContaining('extract ID') });
    });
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
    const again = (confirmDeletions?: string) => importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now, confirmDeletions });
    expect((await again()).status).toBe('paused');
    const changed = await again(second);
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
  it('rolls back the entire load when a core write fails, and leaves a failed run record', async () => {
    await db.execute(sql`alter table core.reported_status add constraint test_failure check (rag <> 'amber')`);
    try {
      await expect(load(first)).rejects.toThrow();
      expect(await live()).toEqual([]);
      expect(await db.select().from(t.investmentRequestLink)).toEqual([]);
      expect(await db.select().from(t.portfolioImport)).toEqual([]);
      const [record, ...others] = await db.select().from(t.syncRun);
      expect(others).toEqual([]);
      expect(record).toMatchObject({ status: 'failed', source: 'portfolio-csv', mode: 'import', extractId: first, recordCount: 0, counts: {} });
      expect(record!.errors).toEqual([{ code: expect.any(String), message: 'unexpected error' }]);
    } finally {
      await db.execute(sql`alter table core.reported_status drop constraint test_failure`);
    }
  });
  it('serialises competing loads of the same extract', async () => {
    const results = await Promise.all([load(first), load(first)]);
    // The second import of a feed is refused while the first runs, or rejected as a duplicate when it starts just after.
    expect(results.map((r) => r.status).sort()).toEqual(expect.arrayContaining(['succeeded']));
    expect(['refused', 'rejected']).toContain(results.map((r) => r.status).sort()[0]);
    expect(await live()).toHaveLength(10);
  });

  // -------------------------------------------------------------------------
  // Review 2.3: S4, S9 and S10, and the lines that no test covered
  // -------------------------------------------------------------------------

  type Files = PortfolioExtract['files'];
  let runs = 0;
  /** A fixture extract with changes made in memory, as another transport could send it. Each run starts a second after the last. */
  async function changed(name: string, change: (files: Files) => void) {
    const read = await fixture(name).read();
    if (!read.ok) throw Error(read.message);
    change(read.extract.files);
    return (confirmDeletions?: string) => {
      const at = Date.parse(now) + ++runs * 1000;
      return importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now: () => at, confirmDeletions });
    };
  }
  /** Changes the cells of the rows whose column holds the value. */
  function setCells(file: PortfolioRows | undefined, column: string, value: string, cells: Record<string, string | null>) {
    expect(file!.rows.some((row) => row[column] === value)).toBe(true);
    file!.rows = file!.rows.map((row) => (row[column] === value ? { ...row, ...cells } : row));
  }
  function keep(file: PortfolioRows | undefined, wanted: (row: PortfolioRows['rows'][number]) => boolean) {
    file!.rowNumbers = file!.rowNumbers.filter((_, n) => wanted(file!.rows[n]!));
    file!.rows = file!.rows.filter(wanted);
  }
  function add(file: PortfolioRows | undefined, row: PortfolioRows['rows'][number]) {
    file!.rows = [...file!.rows, row];
    file!.rowNumbers = [...file!.rowNumbers, 90 + file!.rows.length];
  }
  const request = async (ref: string) => (await db.select().from(t.investmentRequest).where(eq(t.investmentRequest.ref, ref)))[0];
  const links = async () =>
    (await db.select().from(t.investmentRequestLink).where(isNull(t.investmentRequestLink.deletedAt)))
      .map((l) => l.irId + ' ' + l.targetRef)
      .sort();
  const allLinks = ['pts-IR-1042 DEMO-2', 'pts-IR-1042 TD-1001', 'pts-IR-1077 TD-1002'];
  const target = async () => (await db.select().from(t.deliverable))[0];

  describe('S4: a rejected row is not a missing row', () => {
    it('keeps the loaded record of a rejected row as it was, and lists the row as rejected', async () => {
      await load(first);
      const before = await Promise.all(['IR-1101', 'IR-1102', 'IR-1103'].map(request));
      const run = await (
        await changed(second, ({ investment_requests: file }) => {
          setCells(file, 'ir_ref', 'IR-1101', { title: null });
          setCells(file, 'ir_ref', 'IR-1102', { title: 'New title', route: 'standalone' });
          // Two rows with one ref: neither can be trusted.
          add(file, { ...file.rows.find((r) => r.ir_ref === 'IR-1103')!, title: 'Second copy' });
        })
      )();
      expect(run.status).toBe('succeeded');
      expect(await live()).toHaveLength(9);
      expect(await Promise.all(['IR-1101', 'IR-1102', 'IR-1103'].map(request))).toEqual(before);
      expect((await request('IR-1108'))?.deletedAt).toBeTruthy();
      expect(run.findings).toContainEqual(
        expect.objectContaining({ code: 'kept-rejected', file: 'investment_requests', refs: ['IR-1101', 'IR-1102', 'IR-1103'] }),
      );
      expect(run.errors.filter((e) => e.file === 'investment_requests.csv' && e.code !== 'unknown-email').map((e) => e.rowNumber)).toEqual([4, 5, 6, 100]);
    });
    it('keeps the links of a request whose own row was rejected', async () => {
      await insertTarget();
      await load(first);
      const run = await (await changed(second, (f) => setCells(f.investment_requests, 'ir_ref', 'IR-1042', { status: 'unknown' })))();
      expect(run.status).toBe('succeeded');
      expect(await links()).toEqual(allLinks);
      expect((await target())?.investmentRequestId).toBe('pts-IR-1042');
    });
    it('rejects a new claim on a target that such a link still holds', async () => {
      await insertTarget();
      await load(first);
      const run = await (
        await changed(second, (f) => {
          setCells(f.investment_requests, 'ir_ref', 'IR-1042', { status: 'unknown' });
          add(f.investment_request_links, { ir_ref: 'IR-1101', target_type: 'deliverable', target_ref: 'TD-1001' });
        })
      )();
      expect(run.status).toBe('succeeded');
      expect(run.errors).toContainEqual(expect.objectContaining({ code: 'target-claimed-twice', rowNumber: 94 }));
      expect(run.findings).toContainEqual(expect.objectContaining({ code: 'DQ8', refs: ['IR-1042', 'IR-1101'] }));
      expect(await links()).toEqual(allLinks);
      const rows = await db.select().from(t.portfolioImport).where(eq(t.portfolioImport.syncRunId, run.runId));
      expect(rows.find((r) => r.rowNumber === 94)?.error).toBeTruthy();
    });
    it.each([
      ['ir_ref', null],
      ['ir_ref', '  '],
    ])('deletes nothing from the requests file when a row has %s %j, and says why', async (column, value) => {
      await load(first);
      const run = await (
        await changed(second, ({ investment_requests: file }) => {
          setCells(file, 'ir_ref', 'IR-1107', { [column]: value });
          keep(file, (row) => !['IR-1103', 'IR-1104', 'IR-1105'].includes(row.ir_ref ?? ''));
        })
      )();
      expect(run.status).toBe('succeeded');
      expect(await live()).toHaveLength(10);
      expect(run.findings).toContainEqual(
        expect.objectContaining({ code: 'deletions-skipped', file: 'investment_requests', message: expect.stringContaining('10') }),
      );
    });
    it.each([
      ['target_ref', 'TD 1001'],
      ['target_type', 'deliverables'],
      ['target_ref', null],
      ['ir_ref', null],
    ])('deletes no link when a link row has %s %j', async (column, value) => {
      await insertTarget();
      await load(first);
      const run = await (
        await changed(second, (f) => {
          keep(f.investment_request_links, (row) => row.target_ref !== 'TD-1002');
          setCells(f.investment_request_links, 'target_ref', 'TD-1001', { [column]: value });
          // TD-1002 is out of the file, but nobody can say that its link is gone, so nobody else can take it.
          add(f.investment_request_links, { ir_ref: 'IR-1101', target_type: 'deliverable', target_ref: 'TD-1002' });
        })
      )();
      expect(run.status).toBe('succeeded');
      expect(await links()).toEqual(allLinks);
      expect((await target())?.investmentRequestId).toBe('pts-IR-1042');
      expect(run.findings.filter((f) => f.code === 'deletions-skipped').map((f) => f.file)).toEqual(['investment_request_links']);
    });
    it('keeps a node whose row was rejected, and every node when a node_ref cannot be read', async () => {
      await load(second);
      const nodes = () => db.select().from(t.pmNode).where(isNull(t.pmNode.deletedAt)).orderBy(t.pmNode.position);
      const before = await nodes();
      expect(before).toHaveLength(2);
      const rejected = await changed('pts-mass-delete', (f) => {
        f.investment_requests = { rows: [], rowNumbers: [] };
      });
      expect((await rejected()).status).toBe('rejected');
      const good = { level: 'project', name: 'Good row', parent_ref: null, owner_email: 'j.smith@example.com', planned_start: null, planned_end: null };
      const next = async (id: string, change: (files: Files) => void) => {
        const read = await fixture(second).read();
        if (!read.ok) throw Error(read.message);
        read.extract.extractId = id;
        change(read.extract.files);
        return importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now });
      };
      // The child goes down with its parent's row, and both stay as they were.
      const run = await next('bad-parent', (f) => {
        setCells(f.portfolio_nodes, 'node_ref', 'NODE-1', { level: 'theme' });
        add(f.portfolio_nodes, { ...good, node_ref: 'NODE-3' });
      });
      expect(run.status).toBe('succeeded');
      expect(run.findings).toContainEqual(expect.objectContaining({ code: 'kept-rejected', file: 'portfolio_nodes', refs: ['NODE-1', 'NODE-2'] }));
      const old = async () => (await nodes()).filter((n) => n.ref !== 'NODE-3');
      expect(await old()).toEqual(before);
      const unread = await next('no-ref', (f) => {
        keep(f.portfolio_nodes, (row) => row.node_ref === 'NODE-1');
        setCells(f.portfolio_nodes, 'node_ref', 'NODE-1', { node_ref: null });
        add(f.portfolio_nodes, { ...good, node_ref: 'NODE-3' });
      });
      expect(unread.status).toBe('succeeded');
      expect(await old()).toEqual(before);
    });
    it('removes the links of a request that did leave the extract, even when their rows are still in the file', async () => {
      await insertTarget();
      await load(first);
      const again = await changed(second, (f) => {
        keep(f.investment_requests, (row) => row.ir_ref !== 'IR-1042');
        add(f.investment_requests, { ...f.investment_requests.rows[0]!, ir_ref: 'IR-1108' });
      });
      expect((await again()).status).toBe('paused');
      expect((await again(second)).status).toBe('succeeded');
      expect(await links()).toEqual(['pts-IR-1077 TD-1002']);
      expect((await target())?.investmentRequestId).toBeNull();
    });
  });

  describe('S9: confirming accepts the listed deletions only', () => {
    it('pauses when no paused run of this extract listed the deletions', async () => {
      await load(first);
      expect((await load('pts-mass-delete', 'pts-mass-delete')).status).toBe('paused');
      expect(await live()).toHaveLength(10);
    });
    it('pauses again for a deletion that was not on the list, in any file and of any size', async () => {
      await load(first);
      const paused = await load('pts-mass-delete');
      expect(paused.status).toBe('paused');
      expect(paused.findings.map((f) => [f.file, f.refs])).toEqual([['investment_requests', ['IR-1106', 'IR-1107', 'IR-1108']]]);
      const more = await changed('pts-mass-delete', (f) => keep(f.investment_requests, (row) => row.ir_ref !== 'IR-1105'));
      const again = await more('pts-mass-delete');
      expect(again.status).toBe('paused');
      expect(again.findings[0]?.refs).toContain('IR-1105');
      expect(await live()).toHaveLength(10);
      // The newest list counts: it names four, and a link that goes as well is new.
      const link = await changed('pts-mass-delete', (f) => {
        keep(f.investment_requests, (row) => row.ir_ref !== 'IR-1105');
        keep(f.investment_request_links, (row) => row.target_ref !== 'TD-1002');
      });
      expect((await link('pts-mass-delete')).status).toBe('paused');
      expect(await links()).toEqual(allLinks);
      expect((await link('pts-mass-delete')).status).toBe('succeeded');
      expect(await live()).toHaveLength(6);
    });
    it('lists the deletions of a file below the threshold too, so that they can be confirmed', async () => {
      await load(first);
      const both = await changed(second, (f) => keep(f.investment_request_links, (row) => row.target_ref !== 'TD-1002'));
      const paused = await both();
      expect(paused.status).toBe('paused');
      expect(paused.findings.map((f) => [f.code, f.file, f.refs?.length])).toEqual([
        ['deletions', 'investment_requests', 1],
        ['deletion-threshold', 'investment_request_links', 1],
      ]);
      expect((await both(second)).status).toBe('succeeded');
      expect(await live()).toHaveLength(9);
    });
  });

  describe('S10: the synthetic book', () => {
    it('refuses an extract that uses a request ref of the synthetic book, deleted or not, and writes nothing', async () => {
      await db.execute(sql`insert into core.portfolio (id,ref,name,description,function_id,position,source) values ('p','P','P','','f',0,'synthetic')`);
      const demo = { id: 'demo', portfolioId: 'p', ref: 'IR-1077', title: 'Keep', objective: '', activityRisk: 'low', route: 'standalone', status: 'proposed', position: 0, source: 'synthetic', deletedAt: now } as const;
      await db.insert(t.investmentRequest).values(demo);
      const run = await load(first);
      expect(run.status).toBe('rejected');
      expect(run.errors[0]).toMatchObject({ code: 'synthetic-conflict', message: expect.stringContaining('IR-1077') });
      expect(await db.select().from(t.investmentRequest)).toHaveLength(1);
      expect(await db.select().from(t.portfolioImport)).toEqual([]);
    });
    it('refuses a node ref of the synthetic book', async () => {
      await db.insert(t.pmNode).values({ id: 'demo', ref: 'NODE-2', level: 'project', title: 'Keep', position: 0, source: 'synthetic' });
      const run = await load(second);
      expect(run.status).toBe('rejected');
      expect(run.errors[0]).toMatchObject({ code: 'synthetic-conflict', message: expect.stringContaining('NODE-2') });
      expect(await live()).toEqual([]);
    });
  });

  describe('Second review: N5, N6 and the lines that no test covered', () => {
    const rows = (run: string) => db.select().from(t.portfolioImport).where(eq(t.portfolioImport.syncRunId, run));
    it('rejects an extract whose request rows all fail, and accepts the corrected extract under the same id', async () => {
      await load(first);
      const before = await live();
      const bad = await (
        await changed(second, ({ investment_requests: file }) => {
          file.rows = file.rows.map((row) => ({ ...row, status: 'Approved' }));
        })
      )();
      expect([bad.status, bad.counts]).toEqual(['rejected', {}]);
      expect(bad.errors[0]).toMatchObject({ code: 'rejected-rows', message: expect.stringContaining('9 of 9 in investment_requests.csv') });
      expect(await live()).toEqual(before);
      const [record] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, bad.runId));
      expect(record).toMatchObject({ status: 'rejected', recordCount: 0 });
      // Each raw row is kept with its reason: nine requests, and three links that name one of them.
      expect((await rows(bad.runId)).filter((r) => r.error)).toHaveLength(12);
      expect((await load(second)).status).toBe('succeeded');
    });
    it('rejects an extract when every row of a small file fails', async () => {
      const run = await (
        await changed(first, ({ reported_status: file }) => {
          file.rows = file.rows.map((row) => ({ ...row, rag: 'Amber' }));
        })
      )();
      expect(run.status).toBe('rejected');
      expect(run.errors[0]?.message).toContain('3 of 3 in reported_status.csv');
      expect(await live()).toEqual([]);
    });
    it('rejects above five rows and 10% of one file, and not at either limit', async () => {
      /** An extract with `count` requests, of which `bad` fail. */
      const attempt = async (count: number, bad: number) => {
        await db.execute(sql`truncate core.hub,core.portfolio,core.deliverable,core.pm_node,raw.portfolio_import,sync.sync_run cascade`);
        const run = await changed(first, ({ investment_requests: file }) => {
          keep(file, (r) => ['IR-1042', 'IR-1077'].includes(r.ir_ref!));
          const row = file.rows[1]!;
          for (let n = 2; n < count; n++) add(file, { ...row, ir_ref: 'IR-' + (5000 + n), title: n - 2 < bad ? null : 'Good' });
        });
        return (await run()).status;
      };
      expect(await attempt(20, 5)).toBe('succeeded');
      expect(await attempt(60, 6)).toBe('succeeded');
      expect(await attempt(59, 6)).toBe('rejected');
    });
    it('counts only the rows that were loaded', async () => {
      const run = await load('pts-bad-rows');
      expect(run.counts).toEqual({
        investment_requests: 4,
        'skipped.investment_requests': 3,
        investment_request_links: 1,
        'skipped.investment_request_links': 3,
        reported_status: 1,
        'skipped.reported_status': 2,
      });
      const [record] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, run.runId));
      expect(record?.recordCount).toBe(6);
    });
    it('counts nothing as loaded for a paused run', async () => {
      await load(first);
      const paused = await load('pts-mass-delete');
      expect([paused.status, paused.counts]).toEqual(['paused', {}]);
    });
    it('confirms only a list that this extract itself paused on', async () => {
      await load(first);
      expect((await load('pts-mass-delete')).status).toBe('paused');
      const read = await fixture('pts-mass-delete').read();
      if (!read.ok) throw Error(read.message);
      read.extract.extractId = 'another-extract';
      const other = await importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now, confirmDeletions: 'another-extract' });
      expect(other.status).toBe('paused');
      expect(await live()).toHaveLength(10);
    });
    it('lets a request whose own ref cannot be read hold its targets', async () => {
      await insertTarget();
      await load(first);
      const run = await (
        await changed(second, (f) => {
          setCells(f.investment_requests, 'ir_ref', 'IR-1042', { ir_ref: null });
          add(f.investment_request_links, { ir_ref: 'IR-1101', target_type: 'deliverable', target_ref: 'TD-1001' });
        })
      )();
      expect(run.status).toBe('succeeded');
      expect(run.errors).toContainEqual(expect.objectContaining({ code: 'target-claimed-twice', rowNumber: 94 }));
      expect(await links()).toEqual(allLinks);
    });
    const jiraNode = (ref: string) =>
      db.insert(t.pmNode).values({ id: 'jira-9', jiraId: 9, ref, level: 'programme', title: 'From Jira', position: 0, source: 'jira' });
    /** The second extract again, under another id, with a change and one more good node. */
    const nextNodes = async (id: string, change: (files: Files) => void, confirmDeletions?: string) => {
      const read = await fixture(second).read();
      if (!read.ok) throw Error(read.message);
      read.extract.extractId = id;
      change(read.extract.files);
      const good = { level: 'project', name: 'Good row', parent_ref: null, owner_email: 'j.smith@example.com', planned_start: null, planned_end: null };
      add(read.extract.files.portfolio_nodes, { ...good, node_ref: 'NODE-3' });
      return importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now, confirmDeletions });
    };
    const node = async (id: string) => (await db.select().from(t.pmNode).where(eq(t.pmNode.id, id)))[0]!;
    it('lets a Jira node replace a PTS one only when every node ref can be read', async () => {
      await load(second);
      await jiraNode('NODE-1');
      const run = await nextNodes('unread', (f) => setCells(f.portfolio_nodes, 'node_ref', 'NODE-2', { node_ref: null }));
      expect(run.status).toBe('succeeded');
      expect((await node('pts-node-NODE-1')).deletedAt).toBeNull();
    });
    it.each([true, false])('moves a rejected child away from a parent that left (a Jira node has the ref: %s)', async (inJira) => {
      await load(second);
      if (inJira) await jiraNode('NODE-1');
      const change = (f: Files) => {
        if (!inJira) keep(f.portfolio_nodes, (row) => row.node_ref !== 'NODE-1');
        setCells(f.portfolio_nodes, 'node_ref', 'NODE-2', { parent_ref: null, name: null });
      };
      expect((await nextNodes('gone', change)).status).toBe('paused');
      expect((await nextNodes('gone', change, 'gone')).status).toBe('succeeded');
      expect((await node('pts-node-NODE-1')).deletedAt).toBeTruthy();
      expect(await node('pts-node-NODE-2')).toMatchObject({ deletedAt: null, title: 'Ledger export', parentId: inJira ? 'jira-9' : null });
    });
    it('says that the import worked when only the JSON report could not be written', async () => {
      const address = new URL(url!);
      address.pathname = '/' + scratch;
      const run = spawnSync(
        process.execPath,
        ['scripts/portfolio-import.mjs', 'lib/sync/portfolio/fixtures/' + first, '--json', join(tmpdir(), randomUUID(), 'report.json')],
        { cwd: fileURLToPath(new URL('../../../', import.meta.url)), encoding: 'utf8', env: { ...process.env, DATABASE_URL: address.toString() } },
      );
      expect(run.stdout).toContain('succeeded');
      expect(run.stderr).toContain('Could not save the JSON report.');
      expect(run.stderr).not.toContain('changed nothing');
      expect(run.status).toBe(1);
      expect(await live()).toHaveLength(10);
    }, 60000);
  });

  it('keeps the row with the later reported_at, whatever the order of the extracts', async () => {
    await insertTarget();
    await load(second);
    const next = async (id: string, cells: Record<string, string>) => {
      const read = await fixture(second).read();
      if (!read.ok) throw Error(read.message);
      read.extract.extractId = id;
      setCells(read.extract.files.reported_status, 'period_end', '2026-11-30', cells);
      expect((await importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now })).status).toBe('succeeded');
      return target();
    };
    expect(await next('older', { rag: 'green', reported_at: '2026-11-27T08:14:59Z' })).toMatchObject({ reportedRag: 'red' });
    expect(await next('same', { rag: 'green', reported_at: '2026-11-27T08:15:00Z' })).toMatchObject({ reportedRag: 'red' });
    expect(await next('newer', { rag: 'green', reported_at: '2026-11-27T08:15:01Z' })).toMatchObject({ reportedRag: 'green' });
  });
  it('lets a Jira node win over a PTS node with the same ref', async () => {
    await db.insert(t.pmNode).values({ id: 'jira-9', jiraId: 9, ref: 'NODE-1', level: 'programme', title: 'From Jira', position: 0, source: 'jira' });
    const run = await load(second);
    expect(run.status).toBe('succeeded');
    expect(run.counts).toMatchObject({ portfolio_nodes: 1, 'skipped.portfolio_nodes': 1 });
    const nodes = await db.select().from(t.pmNode).orderBy(t.pmNode.ref);
    expect(nodes.map((n) => [n.id, n.title, n.parentId])).toEqual([
      ['jira-9', 'From Jira', null],
      ['pts-node-NODE-2', 'Ledger export', 'jira-9'],
    ]);
  });

  describe('Third review: rows that fail only because another row failed', () => {
    /** The second extract under another id, with a change and one more good node. */
    async function renamed(id: string, change: (files: Files) => void) {
      const read = await fixture(second).read();
      if (!read.ok) throw Error(read.message);
      read.extract.extractId = id;
      change(read.extract.files);
      const good = { level: 'project', name: 'Good row', parent_ref: null, owner_email: 'j.smith@example.com', planned_start: null, planned_end: null };
      add(read.extract.files.portfolio_nodes, { ...good, node_ref: 'NODE-3' });
      return (confirmDeletions?: string) => importExtract(db, { kind: 'pts-mcp', read: async () => read }, { now, confirmDeletions });
    }
    it('does not count the children of one bad node as bad, and names the row they depend on', async () => {
      const run = await (
        await changed(second, ({ portfolio_nodes: file }) => {
          const root = file!.rows.find((r) => r.node_ref === 'NODE-1')!;
          const child = file!.rows.find((r) => r.node_ref === 'NODE-2')!;
          for (let n = 0; n < 4; n++) add(file, { ...child, node_ref: 'CHILD-' + n });
          for (let n = 0; n < 30; n++) add(file, { ...root, node_ref: 'TOP-' + n });
          setCells(file, 'node_ref', 'NODE-1', { level: 'theme' });
        })
      )();
      expect(run.status).toBe('succeeded');
      expect(run.counts).toMatchObject({ portfolio_nodes: 30, 'skipped.portfolio_nodes': 6 });
      const children = run.errors.filter((e) => e.code === 'parent-rejected');
      expect(children).toHaveLength(5);
      for (const e of children) expect(e.message).toBe('Left out because row 2 of portfolio_nodes.csv was rejected.');
    });
    it.each([
      ['a request whose row was rejected', 'IR-1042', 'succeeded'],
      ['a request that is not in the file', 'IR-9999', 'rejected'],
    ])('counts six links to %s accordingly, among 46', async (_, irRef, status) => {
      const run = await (
        await changed(first, (f) => {
          setCells(f.investment_requests, 'ir_ref', 'IR-1042', { status: 'unknown' });
          const file = f.investment_request_links;
          for (let n = 0; n < 4; n++) add(file, { ir_ref: 'IR-1042', target_type: 'node', target_ref: 'N-' + n });
          for (let n = 0; n < 39; n++) add(file, { ir_ref: 'IR-1101', target_type: 'node', target_ref: 'M-' + n });
          setCells(file, 'ir_ref', 'IR-1042', { ir_ref: irRef });
          expect(file!.rows).toHaveLength(46);
        })
      )();
      expect(run.status).toBe(status);
      if (status === 'rejected') expect(run.errors[0]?.message).toContain('6 of 46 in investment_request_links.csv');
      else expect(run.errors.filter((e) => e.code === 'request-rejected')).toHaveLength(6);
    });
    it('moves only nodes of the extract away from a parent that left', async () => {
      await load(second);
      await db.insert(t.pmNode).values({ id: 'jira-8', jiraId: 8, ref: 'JIRA-8', level: 'project', title: 'From Jira', position: 0, source: 'jira', parentId: 'pts-node-NODE-1' });
      const change = (f: Files) => {
        keep(f.portfolio_nodes, (row) => row.node_ref !== 'NODE-1');
        setCells(f.portfolio_nodes, 'node_ref', 'NODE-2', { parent_ref: null, name: null });
      };
      const nodes = async () => Object.fromEntries((await db.select().from(t.pmNode)).map((n) => [n.id, n.parentId]));
      const again = await renamed('gone', change);
      expect((await again()).status).toBe('paused');
      expect((await again('gone')).status).toBe('succeeded');
      expect(await nodes()).toMatchObject({ 'jira-8': 'pts-node-NODE-1', 'pts-node-NODE-2': null });
    });
    it('does not move a child to a Jira node with the ref that is deleted', async () => {
      await load(second);
      await db.insert(t.pmNode).values({ id: 'jira-9', jiraId: 9, ref: 'NODE-1', level: 'programme', title: 'From Jira', position: 0, source: 'jira', deletedAt: now });
      const change = (f: Files) => {
        keep(f.portfolio_nodes, (row) => row.node_ref !== 'NODE-1');
        setCells(f.portfolio_nodes, 'node_ref', 'NODE-2', { parent_ref: null, name: null });
      };
      const again = await renamed('gone', change);
      expect((await again()).status).toBe('paused');
      expect((await again('gone')).status).toBe('succeeded');
      expect((await db.select().from(t.pmNode).where(eq(t.pmNode.id, 'pts-node-NODE-2')))[0]?.parentId).toBeNull();
    });
  });
});
