/**
 * The acceptance check on Postgres (packet 15, section 5, cases A01 to A28). The fixture book is loaded with the real
 * sync and the real importer into a scratch database, with a fake Jira. Each fault is planted directly in the database
 * or the fake Jira, one at a time, and taken out again. Nothing here calls a network.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { productIssue, edit, fixtureIssue } from '@/lib/sync/jira/normalise/test-input';
import { CLOUD_ID } from '@/lib/sync/jira/test-fake';
import type { JiraIssue } from '@/lib/sync/jira/types';
import { openScratch, type Scratch } from '@/lib/sync/test-db';
import { PTS_OWNER_COLUMN } from '@/lib/config/portfolio-feed';
import { JiraError } from '@/lib/sync/jira/errors';
import { DEFERRED_REASONS, exitCode, RULES } from './rules';
import { AcceptanceStop, type AcceptanceOutput } from './types';
import { importExtract } from '@/lib/sync/portfolio/import';
import { CsvFolderFeed } from '@/lib/sync/portfolio/csv-folder-feed';
import { assigneeCaseIssues, bookIssues, check, copyExtract, emptyBook, evidenceCaseIssues, holdSlot, loadBook, PTS_FIXTURE, type Fake } from './test-book';

const url = process.env.DATABASE_URL;
const jiraTime = (d: Date) => d.toISOString().replace('Z', '+0000');
const different = (o: AcceptanceOutput) => o.counts.filter((c) => c.state === 'different');
const STATUS_COUNT = 'PTS status rows, this extract and those before: core.reported_status';
const secure = (i: JiraIssue) => {
  (i.fields as { security?: unknown }).security = { id: '10100', name: 'Restricted' };
  return i;
};
const fieldRows = (o: AcceptanceOutput) => o.fields.map((f) => `${f.record} ${f.key} ${f.field}`);

describe.skipIf(!url)('acceptance check on isolated Postgres', () => {
  let scratch: Scratch;
  let fake: Fake;
  const db = () => scratch.handle.db;

  /** A fresh book: emptied, loaded, and the book's held slot. */
  async function fresh(issues: JiraIssue[] = bookIssues(), extract = PTS_FIXTURE, hold = true) {
    await emptyBook(scratch);
    fake = await loadBook(scratch, issues, extract);
    if (hold) await holdSlot(db());
    return fake;
  }

  /** Changes columns of one row, and gives back what puts them back. */
  async function plant(table: string, where: SQL, set: Record<string, unknown>) {
    const T = sql.raw(table);
    const before = await db().execute<{ j: unknown }>(sql`select to_jsonb(x) as j from ${T} x where ${where}`);
    expect(before.rows, `${table} has one row to plant on`).toHaveLength(1);
    const j = JSON.stringify(before.rows[0]!.j);
    await db().execute(sql`update ${T} set ${sql.join(Object.entries(set).map(([c, v]) => sql`${sql.identifier(c)} = ${v}`), sql`, `)} where ${where}`);
    return async () => {
      const back = sql.join(
        Object.keys(set).map((c) => sql`${sql.identifier(c)} = (jsonb_populate_record(null::${T}, ${j}::jsonb)).${sql.identifier(c)}`),
        sql`, `,
      );
      await db().execute(sql`update ${T} set ${back} where ${where}`);
    };
  }

  /** A copy of one row with `patch` over it, and what deletes it. */
  async function extraRow(table: string, from: SQL, patch: Record<string, unknown>, key: SQL) {
    const T = sql.raw(table);
    await db().execute(sql`insert into ${T} select (jsonb_populate_record(null::${T}, to_jsonb(x) || ${JSON.stringify(patch)}::jsonb)).* from ${T} x where ${from}`);
    return async () => {
      await db().execute(sql`delete from ${T} where ${key}`);
    };
  }

  beforeAll(async () => {
    scratch = await openScratch('di_accept_');
    await fresh();
  }, 120000);
  afterAll(async () => {
    await scratch?.close();
  }, 30000);

  describe('the book with no planted fault', () => {
    it('A28 the fixture book gives pass with exceptions, exit code 2, and every exception is one the fixtures put there', async () => {
      const out = await check(scratch, fake);
      expect(different(out)).toEqual([]);
      expect(out.fields).toEqual([]);
      expect(out.notChecked).toEqual([]);
      expect(out.changedSince).toEqual([]);
      // Left out on purpose: the duplicate, bad and missing Deliverable IDs (N21, N02, N03), the evidence with no
      // deliverable (N68) and the dependency with no Needs link (N71).
      expect(out.leftOut.map((l) => l.key)).toEqual(['DEMO-101', 'DEMO-5', 'DEMO-6', 'DEMO-7', 'DEMO-83']);
      // Deferred: the three deliverable owners (owner-pts) and the book's held review slot.
      expect(out.deferred.map((d) => d.reason).sort()).toEqual(['held-slot', 'owner-pts', 'owner-pts', 'owner-pts']);
      expect(out.result).toBe('pass with exceptions');
      expect(exitCode(out.result)).toBe(2);
      expect(out.totals.different).toBe(0);
      expect(out.totals.fieldsCompared).toBeGreaterThan(400);
      expect(out.forReview).toHaveLength(20);
      expect(out.forReview.slice(0, 3).map((r) => r.record)).toEqual(['deliverable', 'deliverable', 'deliverable']);
      expect(out.syncRunIds).toHaveLength(1);
      expect(out.extractId).toBe('pts-20261127-0900');
    }, 60000);

    it('A28 the same book with one not checked field is a failure, exit code 1', async () => {
      const kept = fake.state.fields;
      fake.state.fields = kept.filter((f) => f.name !== 'Severity');
      try {
        const out = await check(scratch, fake);
        expect(out.notChecked.map((n) => n.what)).toEqual(['raid severity']);
        expect(out.result).toBe('fail');
        expect(exitCode(out.result)).toBe(1);
      } finally {
        fake.state.fields = kept;
      }
    }, 60000);
  });

  describe('planted in the database', () => {
    /** One row of each table in 3.1, and the count row and key that must name it. */
    const deletions: Array<[string, string, SQL, Record<string, unknown>, string, string]> = [
      ['pm_node', 'core.pm_node', sql`jira_id = 20001`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Theme issues: core.pm_node', 'DEMO-1'],
      ['work_item', 'core.work_item', sql`jira_id = 20023`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Story issues: core.work_item', 'DEMO-23'],
      ['deliverable', 'core.deliverable', sql`jira_id = 20008`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Tech Deliverable issues: core.deliverable', 'DEMO-8'],
      ['pdlc_run', 'core.pdlc_run', sql`id = 'jira-20008'`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Tech Deliverable issues: core.pdlc_run', 'DEMO-8'],
      ['raid_item', 'core.raid_item', sql`jira_id = 20092`, { deleted_at: '2026-12-01T00:00:00Z' }, 'RAID issues: core.raid_item', 'DEMO-92'],
      ['outcome', 'core.outcome', sql`jira_id = 20041`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Outcome issues: core.outcome', 'DEMO-41'],
      ['acceptance_criterion', 'core.acceptance_criterion', sql`jira_id = 20048`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Acceptance Criterion issues: core.acceptance_criterion', 'DEMO-48'],
      ['dependency', 'core.dependency', sql`jira_id = 20100`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Dependency issues: core.dependency', 'DEMO-100'],
      ['milestone', 'core.milestone', sql`jira_id = 20111`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Milestone issues: core.milestone', 'DEMO-111'],
      ['evidence', 'core.evidence', sql`jira_id = 20082`, { deleted_at: '2026-12-01T00:00:00Z' }, 'Evidence issues: core.evidence', 'DEMO-82'],
      ['pdlc_work_product', 'core.pdlc_work_product', sql`run_id = 'jira-20003' and id = 'problem-statement'`, { issue_key: null, owner_id: null, state: 'missing' }, 'Work Product issues that fill a slot: core.pdlc_work_product with an issue key', 'DEMO-502'],
      [
        'pdlc_review',
        'core.pdlc_review',
        sql`run_id = 'jira-20003' and stage_id = 'design-specifications' and role_id = 'tech-lead'`,
        { state: 'not-requested' },
        'PDLC Review slots: core.pdlc_review not not-requested',
        'DEMO-3 Design & Specifications Tech Lead',
      ],
    ];
    it.each(deletions)('A01 one %s row deleted is a difference naming it', async (_name, table, where, set, what, key) => {
      const undo = await plant(table, where, set);
      try {
        const out = await check(scratch, fake);
        const row = out.counts.find((c) => c.what === what)!;
        expect(row.state).toBe('different');
        expect(row.missing).toContain(key);
        expect(out.result).toBe('fail');
      } finally {
        await undo();
      }
    }, 60000);

    const extras: Array<[string, string, SQL, Record<string, unknown>, SQL, string, string]> = [
      ['pm_node', 'core.pm_node', sql`jira_id = 20001`, { id: 'jira-99001', jira_id: 99001 }, sql`id = 'jira-99001'`, 'Theme issues: core.pm_node', 'Jira id 99001'],
      ['work_item', 'core.work_item', sql`jira_id = 20023`, { key: 'DEMO-9902', jira_id: 99002 }, sql`jira_id = 99002`, 'Story issues: core.work_item', 'Jira id 99002'],
      ['deliverable', 'core.deliverable', sql`jira_id = 20008`, { id: 'jira-99003', jira_id: 99003, ref: 'TD-99003' }, sql`jira_id = 99003`, 'Tech Deliverable issues: core.deliverable', 'Jira id 99003'],
      ['raid_item', 'core.raid_item', sql`jira_id = 20092`, { id: 'jira-99005', key: 'DEMO-9905', jira_id: 99005 }, sql`jira_id = 99005`, 'RAID issues: core.raid_item', 'Jira id 99005'],
      ['outcome', 'core.outcome', sql`jira_id = 20041`, { id: 'jira-99006', ref: 'DEMO-9906', jira_id: 99006 }, sql`jira_id = 99006`, 'Outcome issues: core.outcome', 'Jira id 99006'],
      ['acceptance_criterion', 'core.acceptance_criterion', sql`jira_id = 20048`, { id: 'jira-99007', jira_id: 99007 }, sql`jira_id = 99007`, 'Acceptance Criterion issues: core.acceptance_criterion', 'Jira id 99007'],
      ['dependency', 'core.dependency', sql`jira_id = 20100`, { id: 'jira-99008', jira_id: 99008 }, sql`jira_id = 99008`, 'Dependency issues: core.dependency', 'Jira id 99008'],
      ['milestone', 'core.milestone', sql`jira_id = 20111`, { id: 'jira-99009', jira_id: 99009 }, sql`jira_id = 99009`, 'Milestone issues: core.milestone', 'Jira id 99009'],
      ['evidence', 'core.evidence', sql`jira_id = 20082`, { id: 'jira-99010', jira_id: 99010 }, sql`jira_id = 99010`, 'Evidence issues: core.evidence', 'Jira id 99010'],
    ];
    it.each(extras)('A02 one extra %s row is a difference naming it', async (_name, table, from, patch, key, what, label) => {
      const undo = await extraRow(table, from, patch, key);
      try {
        const out = await check(scratch, fake);
        const row = out.counts.find((c) => c.what === what)!;
        expect(row.state).toBe('different');
        expect(row.extra).toContain(label);
      } finally {
        await undo();
      }
    }, 60000);

    it('A02 one extra pdlc_run row, work product with an issue key and review slot are differences naming them', async () => {
      const undoDeliverable = await extraRow('core.deliverable', sql`jira_id = 20008`, { id: 'jira-99003', jira_id: 99003, ref: 'TD-99003' }, sql`jira_id = 99003`);
      const undoRun = await extraRow('core.pdlc_run', sql`id = 'jira-20008'`, { id: 'jira-99003', deliverable_id: 'jira-99003' }, sql`id = 'jira-99003'`);
      const undoProduct = await plant('core.pdlc_work_product', sql`run_id = 'jira-20003' and id = 'solution-design'`, { issue_key: 'DEMO-9911' });
      const undoReview = await plant('core.pdlc_review', sql`run_id = 'jira-20003' and stage_id = 'delivery-launch' and role_id = 'tech-lead'`, { state: 'pending' });
      try {
        const out = await check(scratch, fake);
        expect(out.counts.find((c) => c.what === 'Tech Deliverable issues: core.pdlc_run')!.extra).toEqual(['Jira id 99003']);
        expect(out.counts.find((c) => c.what.startsWith('Work Product'))!.extra).toEqual(['DEMO-9911']);
        expect(out.counts.find((c) => c.what.startsWith('PDLC Review slots'))!.extra).toEqual(['DEMO-3 Delivery & Launch Tech Lead']);
      } finally {
        await undoReview();
        await undoProduct();
        await undoRun();
        await undoDeliverable();
      }
    }, 60000);

    it('A03 one missing and one extra story give both, although the totals are equal', async () => {
      const undoMissing = await plant('core.work_item', sql`jira_id = 20028`, { deleted_at: '2026-12-01T00:00:00Z' });
      const undoExtra = await extraRow('core.work_item', sql`jira_id = 20023`, { key: 'DEMO-9912', jira_id: 99012 }, sql`jira_id = 99012`);
      try {
        const out = await check(scratch, fake);
        const row = out.counts.find((c) => c.what === 'Story issues: core.work_item')!;
        expect(row.source).toBe(row.database);
        expect(row).toMatchObject({ state: 'different', missing: ['DEMO-28'], extra: ['Jira id 99012'] });
      } finally {
        await undoExtra();
        await undoMissing();
      }
    }, 60000);

    /** For each rule of the table, where its database value lives in the book, and a value that differs. */
    const PLANTS: Record<string, { table: string; where: SQL; set: Record<string, unknown>; key: string }> = {
      'deliverable.ref': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { ref: 'TD-424242' }, key: 'DEMO-3' },
      'deliverable.title': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { title: 'Another title' }, key: 'DEMO-3' },
      'deliverable.parentNode': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { pm_node_id: 'jira-20001' }, key: 'DEMO-3' },
      'deliverable.riskTier': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { risk_tier: 'T1' }, key: 'DEMO-3' },
      'deliverable.pod': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { pod_id: 'pod-beta' }, key: 'DEMO-3' },
      'deliverable.stage': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { pdlc_stage: 'ideation-requirements' }, key: 'DEMO-3' },
      'deliverable.plannedStart': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { planned_start: '2020-01-01' }, key: 'DEMO-3' },
      'deliverable.plannedEnd': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { planned_end: '2020-01-01' }, key: 'DEMO-3' },
      'deliverable.governanceMode': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { governance_mode: 'standard' }, key: 'DEMO-3' },
      'deliverable.coreFourSeats': { table: 'core.deliverable_core_seat', where: sql`deliverable_id = 'jira-20003' and role_id = 'tech-lead'`, set: { person_id: 'person-ada' }, key: 'DEMO-3' },
      'deliverable.request': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { investment_request_id: 'pts-IR-1101' }, key: 'DEMO-3' },
      'deliverable.reportedRag': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { reported_rag: 'green' }, key: 'DEMO-3' },
      'deliverable.reportedOn': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { reported_at: '2020-01-01' }, key: 'DEMO-3' },
      'deliverable.reportedCommentary': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { reported_commentary: 'Another text' }, key: 'DEMO-3' },
      'deliverable.forecastEnd': { table: 'core.deliverable', where: sql`jira_id = 20003`, set: { reported_forecast_end: '2020-01-01' }, key: 'DEMO-3' },
      'outcome.ref': { table: 'core.outcome', where: sql`jira_id = 20040`, set: { ref: 'DEMO-999' }, key: 'DEMO-40' },
      'outcome.title': { table: 'core.outcome', where: sql`jira_id = 20040`, set: { title: 'Another title' }, key: 'DEMO-40' },
      'outcome.deliverable': { table: 'core.outcome', where: sql`jira_id = 20040`, set: { deliverable_id: 'jira-20004' }, key: 'DEMO-40' },
      'outcome.weight': { table: 'core.outcome', where: sql`jira_id = 20040`, set: { weight: 1 }, key: 'DEMO-40' },
      'outcome.dueDate': { table: 'core.outcome', where: sql`jira_id = 20040`, set: { due_date: '2020-01-01' }, key: 'DEMO-40' },
      'outcome.acceptanceOwner': { table: 'core.outcome', where: sql`jira_id = 20040`, set: { acceptance_owner_id: 'person-ben' }, key: 'DEMO-40' },
      'workItem.type': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { type: 'task' }, key: 'DEMO-22' },
      'workItem.summary': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { summary: 'Another summary' }, key: 'DEMO-22' },
      'workItem.status': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { status: 'Done' }, key: 'DEMO-22' },
      'workItem.deliverable': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { deliverable_id: 'TD-1' }, key: 'DEMO-22' },
      'workItem.parent': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { parent_key: 'DEMO-11' }, key: 'DEMO-22' },
      'workItem.assignee': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { assignee_id: 'person-ada' }, key: 'DEMO-22' },
      'workItem.pod': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { pod_id: 'pod-beta' }, key: 'DEMO-22' },
      'workItem.points': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { points: 9 }, key: 'DEMO-22' },
      'workItem.dueDate': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { due: '2020-01-01' }, key: 'DEMO-22' },
      'workItem.labels': { table: 'core.work_item', where: sql`jira_id = 20022`, set: { labels: '{z}' }, key: 'DEMO-22' },
      'evidence.kind': { table: 'core.evidence', where: sql`jira_id = 20082`, set: { kind: 'design-review' }, key: 'DEMO-82' },
      'evidence.deliverable': { table: 'core.evidence', where: sql`jira_id = 20082`, set: { deliverable_id: 'jira-20004' }, key: 'DEMO-82' },
      'evidence.outcome': { table: 'core.evidence', where: sql`jira_id = 20082`, set: { outcome_id: 'jira-20040' }, key: 'DEMO-82' },
      'evidence.workItem': { table: 'core.evidence', where: sql`jira_id = 20082`, set: { work_item_key: 'DEMO-22' }, key: 'DEMO-82' },
      'evidence.result': { table: 'core.evidence', where: sql`jira_id = 20082`, set: { result: 'fail' }, key: 'DEMO-82' },
      'evidence.observedAt': { table: 'core.evidence', where: sql`jira_id = 20082`, set: { observed_at: '2020-01-01T00:00:00Z' }, key: 'DEMO-82' },
      'raid.kind': { table: 'core.raid_item', where: sql`jira_id = 20091`, set: { kind: 'issue' }, key: 'DEMO-91' },
      'raid.title': { table: 'core.raid_item', where: sql`jira_id = 20091`, set: { title: 'Another title' }, key: 'DEMO-91' },
      'raid.deliverable': { table: 'core.raid_item', where: sql`jira_id = 20091`, set: { deliverable_id: 'jira-20004' }, key: 'DEMO-91' },
      'raid.owner': { table: 'core.raid_item', where: sql`jira_id = 20091`, set: { owner_id: 'person-ada' }, key: 'DEMO-91' },
      'raid.severity': { table: 'core.raid_item', where: sql`jira_id = 20091`, set: { severity: 'low' }, key: 'DEMO-91' },
      'raid.status': { table: 'core.raid_item', where: sql`jira_id = 20091`, set: { status: 'closed' }, key: 'DEMO-91' },
      'raid.mitigationDue': { table: 'core.raid_item', where: sql`jira_id = 20091`, set: { mitigation_due: '2020-01-01' }, key: 'DEMO-91' },
      'milestone.title': { table: 'core.milestone', where: sql`jira_id = 20110`, set: { title: 'Another title' }, key: 'DEMO-110' },
      'milestone.deliverable': { table: 'core.milestone', where: sql`jira_id = 20110`, set: { deliverable_id: 'jira-20004' }, key: 'DEMO-110' },
      'milestone.date': { table: 'core.milestone', where: sql`jira_id = 20110`, set: { date: '2020-01-01' }, key: 'DEMO-110' },
      'milestone.status': { table: 'core.milestone', where: sql`jira_id = 20110`, set: { status: 'met' }, key: 'DEMO-110' },
      'workProduct.slot': { table: 'core.pdlc_work_product', where: sql`issue_key = 'DEMO-501'`, set: { id: 'validation-report' }, key: 'DEMO-501' },
      'workProduct.stage': { table: 'core.pdlc_work_product', where: sql`issue_key = 'DEMO-501'`, set: { stage_id: 'delivery-launch', position: 99 }, key: 'DEMO-501' },
      'workProduct.state': { table: 'core.pdlc_work_product', where: sql`issue_key = 'DEMO-501'`, set: { state: 'missing' }, key: 'DEMO-501' },
      'workProduct.owner': { table: 'core.pdlc_work_product', where: sql`issue_key = 'DEMO-501'`, set: { owner_id: 'person-ben' }, key: 'DEMO-501' },
      'workProduct.documentLink': { table: 'core.pdlc_work_product', where: sql`issue_key = 'DEMO-501'`, set: { document_link: 'https://docs.example.com/another' }, key: 'DEMO-501' },
      'ptsRequest.title': { table: 'core.investment_request', where: sql`ref = 'IR-1077'`, set: { title: 'Another title' }, key: 'IR-1077' },
      'ptsRequest.owner': { table: 'core.investment_request', where: sql`ref = 'IR-1077'`, set: { owner_id: 'person-ada' }, key: 'IR-1077' },
      'ptsRequest.activityRisk': { table: 'core.investment_request', where: sql`ref = 'IR-1077'`, set: { activity_risk: 'high' }, key: 'IR-1077' },
      'ptsRequest.status': { table: 'core.investment_request', where: sql`ref = 'IR-1077'`, set: { status: 'closed' }, key: 'IR-1077' },
      'ptsRequest.approvedOn': { table: 'core.investment_request', where: sql`ref = 'IR-1077'`, set: { approved_on: '2020-01-01' }, key: 'IR-1077' },
      'reportedStatus.rag': { table: 'core.reported_status', where: sql`target_ref = 'TD-1001' and period_end = '2026-11-30'`, set: { rag: 'amber' }, key: 'deliverable|TD-1001|2026-11-30' },
      'reportedStatus.commentary': { table: 'core.reported_status', where: sql`target_ref = 'TD-1001' and period_end = '2026-11-30'`, set: { commentary: 'Another text' }, key: 'deliverable|TD-1001|2026-11-30' },
      'reportedStatus.forecastEnd': { table: 'core.reported_status', where: sql`target_ref = 'TD-1001' and period_end = '2026-11-30'`, set: { forecast_end: '2020-01-01' }, key: 'deliverable|TD-1001|2026-11-30' },
    };

    it('A04 every field of the rules table, changed one at a time, gives exactly that field of that record', async () => {
      const compared = RULES.filter((r) => !r.deferred);
      // A rule without a plant would be a field this test does not check.
      expect(compared.map((r) => `${r.record}.${r.field}`).sort()).toEqual(Object.keys(PLANTS).sort());
      for (const rule of compared) {
        const id = `${rule.record}.${rule.field}`;
        const p = PLANTS[id]!;
        const undo = await plant(p.table, p.where, p.set);
        try {
          const out = await check(scratch, fake);
          expect(fieldRows(out), id).toEqual([`${rule.record} ${p.key} ${rule.field}`]);
          expect(out.result, id).toBe('fail');
        } finally {
          await undo();
        }
      }
      // And the book is as it was.
      expect((await check(scratch, fake)).fields).toEqual([]);
    }, 300000);

    it('A05 an outcome with no weight in Jira, stored as 0, is different', async () => {
      const undo = await plant('core.outcome', sql`jira_id = 20042`, { weight: 0 });
      try {
        const out = await check(scratch, fake);
        expect(out.fields).toEqual([{ record: 'outcome', key: 'DEMO-42', field: 'weight', source: null, database: 0, state: 'different' }]);
      } finally {
        await undo();
      }
    }, 60000);

    it('A06 a deliverable with no pod in Jira, stored with one, is different', async () => {
      const undo = await plant('core.deliverable', sql`jira_id = 20008`, { pod_id: 'pod-alpha' });
      try {
        const out = await check(scratch, fake);
        expect(out.fields).toEqual([{ record: 'deliverable', key: 'DEMO-8', field: 'pod', source: null, database: 'pod-alpha', state: 'different' }]);
      } finally {
        await undo();
      }
    }, 60000);

    it('A07 two Work Products with their owners swapped are two differences', async () => {
      const undoA = await plant('core.pdlc_work_product', sql`issue_key = 'DEMO-501'`, { owner_id: 'person-ben' });
      let undoB = async () => {};
      try {
        undoB = await plant('core.pdlc_work_product', sql`issue_key = 'DEMO-502'`, { owner_id: 'person-ada' });
        const out = await check(scratch, fake);
        expect(fieldRows(out).sort()).toEqual(['workProduct DEMO-501 owner', 'workProduct DEMO-502 owner']);
      } finally {
        await undoB();
        await undoA();
      }
    }, 60000);

    it('A08 a raw row and its core row wrong in the same way are still a difference, because Jira is read again', async () => {
      const undoRaw = await plant('raw.jira_issue', sql`jira_id = 20022`, { payload: sql`jsonb_set(payload, '{fields,summary}', '"Wrong in both"')` });
      const undoCore = await plant('core.work_item', sql`jira_id = 20022`, { summary: 'Wrong in both' });
      try {
        const out = await check(scratch, fake);
        expect(out.fields).toEqual([{ record: 'workItem', key: 'DEMO-22', field: 'summary', source: fixtureIssue('DEMO-22').fields.summary, database: 'Wrong in both', state: 'different' }]);
      } finally {
        await undoCore();
        await undoRaw();
      }
    }, 60000);

    it('A12 an error for the issue only in an older run, or only in another project\'s run, does not explain it', async () => {
      const undo = await plant('core.deliverable', sql`jira_id = 20008`, { deleted_at: '2026-12-01T00:00:00Z' });
      const error = JSON.stringify([{ code: 'invalid-pattern', field: 'deliverableId', issueKey: 'DEMO-8', message: 'planted' }]);
      try {
        const [latest] = (await db().execute<{ started: string }>(sql`select started_at::text as started from sync.sync_run where source = 'jira'`)).rows;
        // An older succeeded run of the same project names it.
        await db().execute(sql`insert into sync.sync_run (system, source, mode, status, started_at, finished_at, project_keys, errors)
          values ('work-tracker', 'jira', 'backfill', 'succeeded', ${latest!.started}::timestamptz - interval '2 hours', ${latest!.started}::timestamptz - interval '1 hour', '{DEMO}', ${error}::jsonb)`);
        // A later run of another project names it.
        await db().execute(sql`insert into sync.sync_run (system, source, mode, status, started_at, finished_at, project_keys, errors)
          values ('work-tracker', 'jira', 'backfill', 'succeeded', ${latest!.started}::timestamptz + interval '1 second', ${latest!.started}::timestamptz + interval '2 seconds', '{OTHER}', ${error}::jsonb)`);
        const out = await check(scratch, fake);
        expect(out.counts.find((c) => c.what === 'Tech Deliverable issues: core.deliverable')!.missing).toEqual(['DEMO-8']);
        expect(out.leftOut.map((l) => l.key)).not.toContain('DEMO-8');
        // The control: the latest run that covered the project names it, and it is left out on purpose.
        await db().execute(sql`update sync.sync_run set errors = errors || ${error}::jsonb where source = 'jira' and project_keys = '{DEMO}' and started_at = ${latest!.started}::timestamptz`);
        const explained = await check(scratch, fake);
        expect(explained.leftOut.map((l) => l.key)).toContain('DEMO-8');
        expect(explained.counts.find((c) => c.what === 'Tech Deliverable issues: core.deliverable')!.missing).toEqual([]);
      } finally {
        await db().execute(sql`delete from sync.sync_run where errors @> ${error}::jsonb and (project_keys = '{OTHER}' or started_at < (select max(started_at) from sync.sync_run where source = 'jira' and project_keys = '{DEMO}'))`);
        await db().execute(sql`update sync.sync_run set errors = (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(errors) e where e->>'message' <> 'planted') where source = 'jira'`);
        await undo();
      }
    }, 60000);

    it('A02 a row for an issue the sync rightly leaves out is a difference, and the issue stays left out on purpose', async () => {
      // DEMO-5 claims the Deliverable ID that DEMO-3 holds (N21): it gives no deliverable row (review 15.1, M2).
      const undoDeliverable = await extraRow('core.deliverable', sql`jira_id = 20008`, { id: 'jira-20005', jira_id: 20005, ref: 'TD-77777' }, sql`jira_id = 20005`);
      try {
        const out = await check(scratch, fake);
        expect(out.counts.find((c) => c.what === 'Tech Deliverable issues: core.deliverable')).toMatchObject({ state: 'different', missing: [], extra: ['DEMO-5'] });
        expect(out.leftOut.map((l) => l.key)).toContain('DEMO-5');
        expect(out.result).toBe('fail');
      } finally {
        await undoDeliverable();
      }
      // DEMO-101 has no Needs link (N71): it gives no dependency row.
      const undoDependency = await extraRow('core.dependency', sql`jira_id = 20100`, { id: 'jira-20101', jira_id: 20101 }, sql`jira_id = 20101`);
      try {
        const out = await check(scratch, fake);
        expect(out.counts.find((c) => c.what === 'Dependency issues: core.dependency')).toMatchObject({ state: 'different', missing: [], extra: ['DEMO-101'] });
        expect(out.leftOut.map((l) => l.key)).toContain('DEMO-101');
        expect(out.result).toBe('fail');
      } finally {
        await undoDependency();
      }
      // With no error naming DEMO-5 in the run, the book alone says it gives no row: the row is still extra.
      const [saved] = (await db().execute<{ errors: unknown }>(sql`select errors from sync.sync_run where source = 'jira' order by started_at desc limit 1`)).rows;
      const undoQuiet = await extraRow('core.deliverable', sql`jira_id = 20008`, { id: 'jira-20005', jira_id: 20005, ref: 'TD-77777' }, sql`jira_id = 20005`);
      try {
        await db().execute(sql`update sync.sync_run set errors = (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(errors) e where e->>'issueKey' <> 'DEMO-5') where source = 'jira'`);
        const out = await check(scratch, fake);
        expect(out.counts.find((c) => c.what === 'Tech Deliverable issues: core.deliverable')).toMatchObject({ state: 'different', missing: [], extra: ['DEMO-5'] });
        expect(out.leftOut.map((l) => l.key)).not.toContain('DEMO-5');
        expect(out.result).toBe('fail');
      } finally {
        await db().execute(sql`update sync.sync_run set errors = ${JSON.stringify(saved!.errors)}::jsonb where source = 'jira'`);
        await undoQuiet();
      }
    }, 60000);

    it('A12 an error that does not leave the row out does not explain a missing row', async () => {
      // DEMO-3 has errors in the run (missing-required on governanceModeAdvice and returnReason), none of which leaves
      // its work item out (review 15.1, M3).
      const undo = await plant('core.work_item', sql`jira_id = 20003`, { deleted_at: '2026-12-01T00:00:00Z' });
      try {
        const out = await check(scratch, fake);
        expect(out.counts.find((c) => c.what === 'Tech Deliverable issues: core.work_item')).toMatchObject({ state: 'different', missing: ['DEMO-3'] });
        expect(out.leftOut.map((l) => l.key)).not.toContain('DEMO-3');
        expect(out.result).toBe('fail');
      } finally {
        await undo();
      }
    }, 60000);

    it('A24 sync.field_map that maps a field to another id than the check is a different row for the field map', async () => {
      const undo = await plant('sync.field_map', sql`site = ${CLOUD_ID} and logical_name = 'weight'`, { field_id: 'customfield_99999' });
      try {
        const out = await check(scratch, fake);
        expect(out.fields).toEqual([{ record: 'field map', key: 'weight', field: 'field id', source: 'customfield_10119', database: 'customfield_99999', state: 'different' }]);
        expect(out.result).toBe('fail');
      } finally {
        await undo();
      }
    }, 60000);

    it('A25 a refused review slot and a lowered work product slot, held, are each deferred with held-slot', async () => {
      await holdSlot(db(), 'review', 'build-test-validate', 'tech-lead', 'returned');
      await holdSlot(db(), 'work-product', 'build-test-validate', 'test-results', 'drafted');
      // The slot as the sync shows it after the purge: lowered, and naming no one.
      const undo = await plant('core.pdlc_work_product', sql`issue_key = 'DEMO-501'`, { state: 'drafted', owner_id: null, document_link: null });
      try {
        const out = await check(scratch, fake);
        const held = out.deferred.filter((d) => d.reason === 'held-slot');
        expect(held.map((d) => d.what)).toEqual([
          'Review slot of DEMO-3: Build, Test & Validate, Tech Lead',
          'Work product slot of DEMO-3: Build, Test & Validate, Test results',
          'Review slot of DEMO-3: Design & Specifications, UX Design Lead',
        ]);
        for (const d of held) {
          expect(d).toMatchObject(DEFERRED_REASONS['held-slot']);
          expect(d.what).not.toMatch(/restrict|purge|security/i);
        }
        expect(out.fields).toEqual([]);
        expect(out.counts.find((c) => c.what.startsWith('Work Product'))).toMatchObject({ source: 1, database: 1, state: 'match' });
        expect(out.result).toBe('pass with exceptions');
      } finally {
        await undo();
        // A hold goes only with a recorded release; truncate the holds and put the book's back.
        await db().execute(sql`truncate sync.held_slot`);
        await holdSlot(db());
      }
    }, 60000);
  });

  describe('planted in the fake Jira', () => {
    const editIssue = (key: string, change: (i: JiraIssue) => void) => {
      const issue = fake.state.issues!.find((i) => i.key === key)!;
      const before = structuredClone(issue);
      change(issue);
      return () => Object.assign(issue, before);
    };

    it('A09 an issue edited after the run started is changed since the sync, not different', async () => {
      const undo = editIssue('DEMO-22', (i) => Object.assign(i.fields, { summary: 'Edited in Jira', updated: jiraTime(new Date()) }));
      try {
        const out = await check(scratch, fake);
        expect(out.changedSince).toEqual([{ key: 'DEMO-22', because: 'It changed in Jira after the sync started.' }]);
        expect(out.fields).toEqual([]);
        expect(different(out)).toEqual([]);
        expect(out.result).toBe('pass with exceptions');
      } finally {
        undo();
      }
    }, 60000);

    it('A09 an Epic edited after the run started makes its untouched stories changed since the sync too', async () => {
      const undo = editIssue('DEMO-11', (i) => Object.assign(i.fields, { updated: jiraTime(new Date()) }));
      try {
        const out = await check(scratch, fake);
        expect(out.changedSince.find((c) => c.key === 'DEMO-11')!.because).toBe('It changed in Jira after the sync started.');
        expect(out.changedSince.find((c) => c.key === 'DEMO-30')!.because).toBe('DEMO-11, which it depends on, changed in Jira after the sync started.');
        expect(out.fields).toEqual([]);
        expect(different(out)).toEqual([]);
        // Eleven of the sample's Jira records depend on the Epic: more than 10%, so the run is to be made again (A10).
        expect(out.result).toBe('run the sync and try again');
      } finally {
        undo();
      }
    }, 60000);

    it('A10 more than 10% of the sample edited since is run the sync and try again, and up to 10% is not', async () => {
      const baseline = await check(scratch, fake);
      // The 9 PTS requests and 3 status rows are records too, but not Jira ones: the share is of Jira records.
      const jiraRecords = baseline.totals.records - 12;
      const stories = ['DEMO-22', 'DEMO-23', 'DEMO-24', 'DEMO-25', 'DEMO-26', 'DEMO-27', 'DEMO-28', 'DEMO-32', 'DEMO-36', 'DEMO-37'];
      const over = Math.floor(jiraRecords / 10) + 1;
      const atMost = Math.floor(jiraRecords / 10);
      expect(over / jiraRecords).toBeGreaterThan(0.1);
      const later = jiraTime(new Date());
      let undo = stories.slice(0, over).map((k) => editIssue(k, (i) => Object.assign(i.fields, { updated: later })));
      try {
        const out = await check(scratch, fake);
        expect(out.changedSince).toHaveLength(over);
        expect(out.result).toBe('run the sync and try again');
        expect(exitCode(out.result)).toBe(1);
      } finally {
        for (const u of undo) u();
      }
      undo = stories.slice(0, atMost).map((k) => editIssue(k, (i) => Object.assign(i.fields, { updated: later })));
      try {
        const out = await check(scratch, fake);
        expect(out.changedSince).toHaveLength(atMost);
        expect(atMost / jiraRecords).toBeLessThanOrEqual(0.1);
        expect(out.result).toBe('pass with exceptions');
      } finally {
        for (const u of undo) u();
      }
    }, 60000);

    it('A11 a project whose last success started 24 hours ago is refused, and one minute less runs', async () => {
      const [run] = (await db().execute<{ started: string }>(sql`select to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as started from sync.sync_run where source = 'jira'`)).rows;
      const start = Date.parse(run!.started);
      await expect(check(scratch, fake, { now: () => new Date(start + 24 * 3600_000) })).rejects.toThrow('Run the sync for DEMO and try again.');
      const out = await check(scratch, fake, { now: () => new Date(start + 24 * 3600_000 - 60_000) });
      expect(out.result).toBe('pass with exceptions');
    }, 60000);

    it('A14 Jira returning no issues at all is not a pass', async () => {
      const kept = fake.state.issues;
      fake.state.issues = [];
      try {
        const out = await check(scratch, fake);
        expect(out.notChecked).toContainEqual({ what: 'Jira issues', reason: 'Jira returned no issues for the projects checked.' });
        expect(out.result).toBe('fail');
      } finally {
        fake.state.issues = kept;
      }
    }, 60000);

    it('A15 a required custom field the site lacks is not checked (a failure); a read-when-present built-in field it lacks is not applicable (it can pass)', async () => {
      const kept = fake.state.fields;
      try {
        fake.state.fields = kept.filter((f) => f.name !== 'Weight');
        const required = await check(scratch, fake);
        expect(required.notChecked).toEqual([{ what: 'outcome weight', reason: 'The Jira site has no single field named Weight.' }]);
        expect(required.result).toBe('fail');
        fake.state.fields = kept.filter((f) => f.name !== 'Start date');
        const builtIn = await check(scratch, fake);
        expect(builtIn.notChecked).toEqual([]);
        expect(builtIn.notApplicable).toEqual([{ what: 'deliverable plannedStart', reason: 'The built-in field Start date is read when present, and this site does not have it.' }]);
        expect(builtIn.result).toBe('pass with exceptions');
      } finally {
        fake.state.fields = kept;
      }
    }, 60000);

    it('A16 the same seed gives the same sample, another seed another, and no seed a 32-character hex seed', async () => {
      const keys = (o: AcceptanceOutput) => o.forReview.map((r) => r.record + ' ' + r.key);
      const a = await check(scratch, fake, { seed: 'one' });
      const b = await check(scratch, fake, { seed: 'one' });
      const c = await check(scratch, fake, { seed: 'two' });
      expect(keys(a)).toEqual(keys(b));
      expect(keys(c)).not.toEqual(keys(a));
      const d = await check(scratch, fake, { seed: undefined, sampleSize: 5 });
      expect(d.seed).toMatch(/^[0-9a-f]{32}$/);
      // A smaller sample with two seeds picks other stories.
      const s1 = await check(scratch, fake, { seed: 'one', sampleSize: 3 });
      const s2 = await check(scratch, fake, { seed: 'two', sampleSize: 3 });
      expect(s1.totals.records).toBe(s2.totals.records);
      expect(keys(s1)).not.toEqual(keys(s2));
    }, 60000);

    it('A23 a deliverable owner is deferred with owner-pts, whatever the Jira assignee and the stored owner are', async () => {
      const undoDb = await plant('core.deliverable', sql`jira_id = 20003`, { owner_id: 'person-ben' });
      try {
        const out = await check(scratch, fake);
        expect(out.deferred).toContainEqual({ what: 'Owner of deliverable DEMO-3', reason: 'owner-pts', ...DEFERRED_REASONS['owner-pts'] });
        expect(out.fields.filter((f) => f.field === 'owner')).toEqual([]);
        expect(out.result).toBe('pass with exceptions');
      } finally {
        await undoDb();
      }
    }, 60000);

    it('A26 work products count only slots with an issue key, and reviews count slots, not issues', async () => {
      // A second round of one review slot: one more issue, the same slots.
      const round = edit(fixtureIssue('DEMO-60'), { id: '20069', key: 'DEMO-69', status: 'Approved' });
      fake.state.issues!.push(round);
      try {
        const out = await check(scratch, fake);
        const reviews = out.counts.find((c) => c.what.startsWith('PDLC Review slots'))!;
        expect(reviews).toMatchObject({ source: 7, database: 7, state: 'match' });
        const issues = out.counts.find((c) => c.what === 'PDLC Review issues in status Approved: raw.jira_issue')!;
        expect(issues.source).toBe(6);
        const products = out.counts.find((c) => c.what.startsWith('Work Product'))!;
        const rows = (await db().execute<{ n: number }>(sql`select count(*)::int n from core.pdlc_work_product`)).rows[0]!.n;
        expect(rows).toBe(42);
        expect(products).toMatchObject({ source: 2, database: 2, state: 'match' });
      } finally {
        fake.state.issues!.pop();
      }
    }, 60000);

    it('A19 an issue restricted since the sync leaves no key: Jira no longer returns it, and it is named by its Jira id only', async () => {
      const issue = fake.state.issues!.find((i) => i.key === 'DEMO-23')!;
      secure(issue);
      try {
        const out = await check(scratch, fake);
        expect(JSON.stringify(out)).not.toContain('DEMO-23');
        expect(out.changedSince).toEqual([{ key: 'Jira id 20023', because: 'Jira no longer returns it, and the last sync read it.' }]);
        expect(out.result).toBe('pass with exceptions');
      } finally {
        delete (issue.fields as { security?: unknown }).security;
      }
      // With a raw row older than the run, the row is extra, still by its Jira id only.
      const undo = await plant('raw.jira_issue', sql`jira_id = 20023`, { fetched_at: '2020-01-01T00:00:00Z' });
      secure(issue);
      try {
        const out = await check(scratch, fake);
        expect(JSON.stringify(out)).not.toContain('DEMO-23');
        expect(out.counts.find((c) => c.what === 'Story issues: core.work_item')).toMatchObject({ state: 'different', extra: ['Jira id 20023'] });
      } finally {
        delete (issue.fields as { security?: unknown }).security;
        await undo();
      }
    }, 60000);

    it('A27 without JIRA_POINTS_PER_HOUR it refuses, and sends no request', async () => {
      const client = fake.another();
      const before = (await db().execute<{ n: number }>(sql`select count(*)::int n from sync.budget_use`)).rows[0]!.n;
      await expect(check(scratch, fake, { client, env: {} })).rejects.toThrow(JiraError);
      await expect(check(scratch, fake, { client, env: {} })).rejects.toThrow('JIRA_POINTS_PER_HOUR is missing');
      expect(client.requestCount).toBe(0);
      expect((await db().execute<{ n: number }>(sql`select count(*)::int n from sync.budget_use`)).rows[0]!.n).toBe(before);
    }, 60000);
  });

  describe('the run itself', () => {
    /** Every row of every raw, core and sync table, as one digest per table, and the budget rows apart. */
    async function snapshot() {
      const tables = (
        await db().execute<{ name: string }>(sql`select table_schema || '.' || table_name as name from information_schema.tables
          where table_type = 'BASE TABLE' and table_schema in ('raw', 'core', 'sync') and table_name <> 'budget_use' order by 1`)
      ).rows.map((r) => r.name);
      const out: Record<string, string> = {};
      for (const name of tables) {
        const [schema, table] = name.split('.');
        const row = (await db().execute<{ d: string }>(sql`select count(*)::text || ':' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as d from ${sql.identifier(schema!)}.${sql.identifier(table!)} x`)).rows[0]!;
        out[name] = row.d;
      }
      const budget = (await db().execute<{ id: string }>(sql`select id::text as id from sync.budget_use`)).rows.map((r) => r.id);
      return { out, budget };
    }
    async function newBudgetRows(before: string[]) {
      return (
        await db().execute<{ id: string; mode: string; run_id: string | null; points_used: number | null; released_at: string | null }>(
          sql`select id::text, mode, run_id, points_used, released_at::text from sync.budget_use`,
        )
      ).rows.filter((r) => !before.includes(r.id));
    }
    const kinds: string[] = [];

    it('A22 a run that succeeds changes no row in any table but its own new, closed accept reservations, and sends only allowed requests', async () => {
      const before = await snapshot();
      kinds.length = 0;
      fake.state.hooks = { before: (kind) => void kinds.push(kind) };
      try {
        const out = await check(scratch, fake);
        expect(out.result).toBe('pass with exceptions');
      } finally {
        fake.state.hooks = {};
      }
      const after = await snapshot();
      expect(after.out).toEqual(before.out);
      const rows = await newBudgetRows(before.budget);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.mode).toBe('accept');
        expect(r.run_id).toBeNull();
        expect(r.points_used).not.toBeNull();
        expect(r.released_at).not.toBeNull();
      }
      expect(new Set(kinds)).toEqual(new Set(['field', 'search', 'changelog']));
    }, 60000);

    it('A22 a run that fails half way changes no row either, and closes its reservations', async () => {
      const before = await snapshot();
      let searches = 0;
      fake.state.hooks = {
        before: (kind) => {
          if (kind === 'search' && ++searches > 5) throw new Error('cut');
        },
      };
      try {
        await expect(check(scratch, fake)).rejects.toThrow();
      } finally {
        fake.state.hooks = {};
      }
      const after = await snapshot();
      expect(after.out).toEqual(before.out);
      const rows = await newBudgetRows(before.budget);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(r).toMatchObject({ mode: 'accept', run_id: null });
      for (const r of rows) {
        expect(r.points_used).not.toBeNull();
        expect(r.released_at).not.toBeNull();
      }
    }, 60000);

    it('A22 the database is read in a read-only transaction', async () => {
      const seen: string[] = [];
      const codes: string[] = [];
      const pool = scratch.handle.pool;
      const connect = pool.connect.bind(pool);
      const spy = Object.assign(Object.create(Object.getPrototypeOf(pool)), pool, {
        connect: async () => {
          const client = await connect();
          const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
          (client as { query: unknown }).query = async (text: unknown, ...rest: unknown[]) => {
            if (typeof text === 'string') seen.push(text);
            const result = await query(text, ...rest);
            if (typeof text === 'string' && text.startsWith('begin')) {
              // A write inside the read connection's transaction must be refused by Postgres itself (SQLSTATE 25006).
              await query('savepoint probe');
              await query('update sync.field_map set site = site where false').catch((e: { code?: string }) => codes.push(e.code ?? ''));
              await query('rollback to savepoint probe');
            }
            return result;
          };
          return client;
        },
      });
      await check(scratch, fake, { pool: spy });
      expect(seen[0]).toBe('begin isolation level repeatable read read only');
      expect(codes).toEqual(['25006']);
    }, 60000);
  });

  describe('the extract', () => {
    it('A17 a different extract from the one loaded, and one with a changed byte, both stop', async () => {
      const other = copyExtract(PTS_FIXTURE, 'pts-20261128-0900');
      await expect(check(scratch, fake, { extractFolder: other })).rejects.toThrow(AcceptanceStop);
      await expect(check(scratch, fake, { extractFolder: other })).rejects.toThrow('not the one the database loaded last');
      const changed = copyExtract(PTS_FIXTURE, 'pts-20261127-0900', (files) => {
        files['investment_requests.csv'] = files['investment_requests.csv']!.replace('FRTB SA', 'FRTB SB');
      }, true);
      await expect(check(scratch, fake, { extractFolder: changed })).rejects.toThrow('does not match the checksum');
    }, 60000);
  });

  describe('fresh books', () => {
    afterAll(async () => {
      await fresh();
    }, 120000);

    it('A13 a rejected PTS row is left out on purpose, and the same ref missing with no rejection is a difference', async () => {
      const extract = copyExtract(PTS_FIXTURE, 'pts-20261127-0901', (files) => {
        files['investment_requests.csv'] += 'IR-1199,Rejected request,,j.smith@example.com,extreme,formal,approved,2026-09-15,2026-11-24T09:12:00Z,\n';
      });
      await fresh(bookIssues(), extract);
      const out = await check(scratch, fake, { extractFolder: extract });
      expect(out.leftOut).toContainEqual({ key: 'IR-1199', reason: 'the import rejected its row' });
      expect(out.counts.find((c) => c.what === 'PTS requests: core.investment_request')).toMatchObject({ state: 'match', missing: [] });
      expect(out.result).toBe('pass with exceptions');
      await db().execute(sql`update raw.portfolio_import set error = null where row->>'ir_ref' = 'IR-1199'`);
      const after = await check(scratch, fake, { extractFolder: extract });
      expect(after.counts.find((c) => c.what === 'PTS requests: core.investment_request')).toMatchObject({ state: 'different', missing: ['IR-1199'] });
      expect(after.leftOut.map((l) => l.key)).not.toContain('IR-1199');
    }, 120000);

    it('A18 a CSV cell with a comma, a quote and a line break is compared correctly', async () => {
      const extract = copyExtract(PTS_FIXTURE, 'pts-20261127-0902', (files) => {
        files['investment_requests.csv'] = files['investment_requests.csv']!.replace('Lineage for CCR exposures', '"Lineage, for ""CCR"" exposures"');
        files['reported_status.csv'] = files['reported_status.csv']!.replace(
          'Vendor window slipped again; escalated to the programme board',
          '"Vendor window slipped, again; ""escalated""\nto the programme board"',
        );
      });
      await fresh(bookIssues(), extract);
      const out = await check(scratch, fake, { extractFolder: extract });
      expect(out.fields).toEqual([]);
      expect(different(out)).toEqual([]);
      const status = (await db().execute<{ commentary: string }>(sql`select commentary from core.reported_status where target_ref = 'TD-1001' and period_end = '2026-11-30'`)).rows[0]!;
      expect(status.commentary).toBe('Vendor window slipped, again; "escalated"\nto the programme board');
      expect(out.forReview.find((r) => r.key === 'DEMO-3')!.values.find((v) => v.field === 'reportedCommentary')!.value).toBe(status.commentary);
      // A changed comma inside the quotes would be a difference.
      await db().execute(sql`update core.investment_request set title = 'Lineage for "CCR" exposures' where ref = 'IR-1077'`);
      expect(fieldRows(await check(scratch, fake, { extractFolder: extract }))).toEqual(['ptsRequest IR-1077 title']);
    }, 120000);

    it('A19 a restricted issue, also returned by a Jira that ignores the filter, and PTS rows naming its ref leave no trace and no count includes them', async () => {
      const MARK = 'ZQXMARK';
      const REF = 'TD-987654321';
      const restricted = edit(fixtureIssue('DEMO-4'), { id: '98701', key: 'DEMO-9871', noLinks: true, parent: null, fields: { summary: `${MARK} restricted`, deliverableId: REF } });
      (restricted.fields as { security?: unknown }).security = { id: '10100', name: 'Restricted' };
      const story = edit(fixtureIssue('DEMO-23'), { id: '98702', key: 'DEMO-9872', parent: restricted, fields: { summary: `${MARK} story` } });
      (story.fields as { security?: unknown }).security = { id: '10100', name: 'Restricted' };
      const extract = copyExtract(PTS_FIXTURE, 'pts-20261127-0903', (files) => {
        files['investment_request_links.csv'] += `IR-1101,deliverable,${REF}\n`;
        files['reported_status.csv'] += `deliverable,${REF},2026-11-30,green,,2027-01-31,j.smith@example.com,2026-11-27T08:15:00Z\n`;
      });
      await fresh([...bookIssues(), restricted, story], extract);
      // The PTS tables keep the rows, and withheld_ref holds the ref's hash (packet 13, 6.3 step 8).
      expect((await db().execute<{ n: number }>(sql`select count(*)::int n from core.investment_request_link where target_ref = ${REF}`)).rows[0]!.n).toBe(1);
      expect((await db().execute<{ n: number }>(sql`select count(*)::int n from core.reported_status where target_ref = ${REF}`)).rows[0]!.n).toBe(1);
      fake.state.ignoreLevel = true;
      try {
        const out = await check(scratch, fake, { extractFolder: extract });
        const json = JSON.stringify(out);
        for (const needle of [MARK, REF, 'DEMO-9871', 'DEMO-9872', '98701', '98702']) expect(json).not.toContain(needle);
        expect(out.counts.find((c) => c.what === 'PTS links: core.investment_request_link')).toMatchObject({ source: 3, database: 3, state: 'match' });
        expect(out.counts.find((c) => c.what === STATUS_COUNT)).toMatchObject({ source: 3, database: 3, state: 'match' });
        expect(out.counts.find((c) => c.what === 'Tech Deliverable issues: core.deliverable')).toMatchObject({ source: 6, database: 3 });
        expect(out.counts.find((c) => c.what === 'Story issues: core.work_item')).toMatchObject({ source: 24, database: 24 });
        expect(out.result).toBe('pass with exceptions');
        // The fake did send it: the check dropped it on arrival.
        expect(fake.state.requests.length).toBeGreaterThan(0);
      } finally {
        fake.state.ignoreLevel = false;
      }
    }, 120000);

    it('A19 an open issue under a restricted parent, an Epic with a restricted Deliverable ID, and PTS rows naming a restricted Initiative leave no trace', async () => {
      // Review 15.1, M1 and S7: the sync clears what names a restricted issue; so does the check, before comparing.
      const rEpic = secure(edit(fixtureIssue('DEMO-11'), { id: '98801', key: 'DEMO-9881', noLinks: true, fields: { summary: 'ZQX epic', deliverableId: 'TD-555551' } }));
      const child = edit(fixtureIssue('DEMO-23'), { id: '98802', key: 'DEMO-9882', parent: rEpic, noLinks: true, fields: { summary: 'open child' } });
      const rTd = secure(edit(fixtureIssue('DEMO-4'), { id: '98803', key: 'DEMO-9883', noLinks: true, parent: null, fields: { summary: 'ZQX td', deliverableId: 'TD-987654' } }));
      const openEpic = edit(fixtureIssue('DEMO-11'), { id: '98804', key: 'DEMO-9884', noLinks: true, fields: { summary: 'open epic', deliverableId: 'TD-987654' } });
      const rInitiative = secure(edit(fixtureIssue('DEMO-2'), { id: '98805', key: 'DEMO-9885', noLinks: true, fields: { summary: 'ZQX initiative' } }));
      const extract = copyExtract(PTS_FIXTURE, 'pts-20261127-0905', (files) => {
        files['investment_request_links.csv'] += 'IR-1101,initiative,DEMO-9885\n';
        files['reported_status.csv'] += 'initiative,DEMO-9885,2026-11-30,amber,,,j.smith@example.com,2026-11-27T08:15:00Z\n';
        files['portfolio_nodes.csv'] += 'DEMO-9885,project,ZQX node,NODE-1,j.smith@example.com,2026-01-12,2027-04-14\n';
      });
      await fresh([...bookIssues(), rEpic, child, rTd, openEpic, rInitiative], extract);
      const stored = await db().execute<{ key: string; parent_key: string | null; deliverable_id: string | null }>(
        sql`select key, parent_key, deliverable_id from core.work_item where jira_id in (98802, 98804) order by key`,
      );
      expect(stored.rows).toEqual([
        { key: 'DEMO-9882', parent_key: null, deliverable_id: null },
        { key: 'DEMO-9884', parent_key: 'DEMO-2', deliverable_id: null },
      ]);
      for (const ignoreLevel of [false, true]) {
        fake.state.ignoreLevel = ignoreLevel;
        try {
          const out = await check(scratch, fake, { extractFolder: extract, all: true });
          const json = JSON.stringify(out);
          for (const needle of ['DEMO-9881', 'DEMO-9883', 'DEMO-9885', 'TD-987654', 'TD-555551', 'ZQX', '98801', '98803', '98805']) expect(json, needle).not.toContain(needle);
          expect(out.fields).toEqual([]);
          expect(different(out)).toEqual([]);
          expect(out.counts.find((c) => c.what === 'PTS links: core.investment_request_link')).toMatchObject({ source: 3, database: 3 });
          expect(out.counts.find((c) => c.what === STATUS_COUNT)).toMatchObject({ source: 3, database: 3 });
          expect(out.counts.find((c) => c.what === 'PTS portfolio nodes: core.pm_node')).toMatchObject({ source: 2, database: 2 });
          expect(out.result).toBe('pass with exceptions');
        } finally {
          fake.state.ignoreLevel = false;
        }
      }
    }, 180000);

    it('A13 a later extract that leaves out a status row keeps the last reported value, from the stored history (answer S2)', async () => {
      await fresh();
      // The app keeps TD-1001's status of 30 November from the first extract (applyPortfolioAssignments reads the
      // stored history), so the check does too.
      const second = copyExtract(PTS_FIXTURE, 'pts-20261204-0900', (files) => {
        files['reported_status.csv'] = files['reported_status.csv']!.split('\n').filter((l) => !l.includes('TD-1001')).join('\n');
      });
      const imported = await importExtract(db(), new CsvFolderFeed(second), { now: () => new Date(Date.now() - 20_000) });
      expect(imported.status).toBe('succeeded');
      const out = await check(scratch, fake, { extractFolder: second });
      expect(out.fields).toEqual([]);
      expect(different(out)).toEqual([]);
      expect(out.counts.find((c) => c.what === STATUS_COUNT)).toMatchObject({ source: 3, database: 3, state: 'match' });
      expect(out.result).toBe('pass with exceptions');
      // The history decides: a stored value unlike it is a difference.
      await db().execute(sql`update core.deliverable set reported_rag = 'green' where jira_id = 20003`);
      expect(fieldRows(await check(scratch, fake, { extractFolder: second }))).toEqual(['deliverable DEMO-3 reportedRag']);
    }, 120000);

    it('A04 evidence joins follow C25 and C26: both link directions, any work item type, links into another deliverable dropped', async () => {
      await fresh([...bookIssues(), ...evidenceCaseIssues()]);
      const rows = await db().execute<{ key: string; deliverable_id: string | null; work_item_key: string | null; outcome_id: string | null }>(
        sql`select 'DEMO-' || (jira_id - 98900 + 9900) as key, deliverable_id, work_item_key, outcome_id from core.evidence where jira_id between 98901 and 98903 order by jira_id`,
      );
      // What the sync stored, as the cases say.
      expect(rows.rows).toEqual([
        { key: 'DEMO-9901', deliverable_id: 'jira-20003', work_item_key: 'DEMO-30', outcome_id: null },
        { key: 'DEMO-9902', deliverable_id: 'jira-20004', work_item_key: 'DEMO-4', outcome_id: null },
        { key: 'DEMO-9903', deliverable_id: 'jira-20004', work_item_key: 'DEMO-12', outcome_id: null },
      ]);
      const out = await check(scratch, fake, { all: true });
      expect(out.fields).toEqual([]);
      expect(different(out)).toEqual([]);
      // And the check sees a stored join unlike the cases.
      await db().execute(sql`update core.evidence set outcome_id = 'jira-20040' where jira_id = 98903`);
      expect(fieldRows(await check(scratch, fake, { all: true }))).toEqual(['evidence DEMO-9903 outcome']);
    }, 120000);

    it('A04 the assignee follows N88 and N89, as the sync does', async () => {
      await fresh([...bookIssues(), ...assigneeCaseIssues()]);
      const rows = await db().execute<{ key: string; assignee: string }>(
        sql`select key, assignee_type || ':' || coalesce(assignee_id, 'none') as assignee from core.work_item where jira_id in (98988, 98989) order by key`,
      );
      expect(rows.rows).toEqual([
        { key: 'DEMO-9888', assignee: 'human:none' },
        { key: 'DEMO-9889', assignee: 'agent:none' },
      ]);
      const out = await check(scratch, fake, { all: true });
      expect(out.fields).toEqual([]);
      expect(different(out)).toEqual([]);
      await db().execute(sql`update core.work_item set assignee_type = 'agent', assignee_id = 'agent-code-assist-01' where jira_id in (98988, 98989)`);
      expect(fieldRows(await check(scratch, fake, { all: true })).sort()).toEqual(['workItem DEMO-9888 assignee', 'workItem DEMO-9889 assignee']);
    }, 120000);

    it('A28 a book with nothing deferred and nothing left out passes, exit code 0', async () => {
      const gone = new Set(['DEMO-5', 'DEMO-6', 'DEMO-7', 'DEMO-83', 'DEMO-101']);
      const issues = bookIssues().filter((i) => !gone.has(i.key));
      // The PTS carries the deliverable owner (PTS_OWNER_COLUMN), so the owner is compared like any other PTS field.
      const extract = copyExtract(PTS_FIXTURE, 'pts-20261127-0904', (files) => {
        const lines = files['investment_request_links.csv']!.trimEnd().split('\n');
        const owners: Record<string, string> = { 'TD-1001': 'ada.example@example.com', 'TD-1002': 'ben.sample@example.com', 'TD-1005': 'ada.example@example.com', 'DEMO-2': '' };
        files['investment_request_links.csv'] =
          [lines[0] + ',' + PTS_OWNER_COLUMN, ...lines.slice(1).map((l) => l + ',' + (owners[l.split(',')[2]!] ?? '')), 'IR-1101,deliverable,TD-1005,ada.example@example.com'].join('\n') + '\n';
      });
      await fresh(issues, extract, false);
      const out = await check(scratch, fake, { extractFolder: extract });
      expect(out.deferred).toEqual([]);
      expect(out.leftOut).toEqual([]);
      expect(out.fields).toEqual([]);
      expect(different(out)).toEqual([]);
      expect(out.result).toBe('pass');
      expect(exitCode(out.result)).toBe(0);
      // With the column, a wrong owner is a difference like any other PTS field.
      await db().execute(sql`update core.deliverable set owner_id = 'person-ben' where jira_id = 20003`);
      expect(fieldRows(await check(scratch, fake, { extractFolder: extract }))).toEqual(['deliverable DEMO-3 owner']);
    }, 120000);
  });

  it('the work product helper makes the issues the book needs', () => {
    expect(productIssue('Test results', 'Complete', 'DEMO-501').fields.issuetype.name).toBe('Work Product');
    expect(readFileSync(path.join(PTS_FIXTURE, 'manifest.csv'), 'utf8')).toContain('pts-20261127-0900');
  });
});
