/**
 * Ties `ROW_DROPPING` (rules.ts, rule 4, review 15.1 M3) to what the sync leaves out. The sync's normaliser runs over
 * the fixture book and over issues planted to raise each listed error. For every error, and for every table the
 * issue's type gives a row of, the row is there exactly when no error of the issue is on the list for that table.
 * Each entry of the list is seen to leave a row out at least once. (A test may import the normaliser; the check may not.)
 */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from '@/lib/sync/jira/normalise';
import { allFixtureIssues, bookInput, edit, fixtureIssue, option, outwardLink, productIssue } from '@/lib/sync/jira/normalise/test-input';
import type { JiraIssue } from '@/lib/sync/jira/types';
import { typeIdOf } from './book';
import { CORE_TABLES, dropsRow, ROW_DROPPING, type CoreTable } from './rules';

/** Issues that raise the listed errors the book does not raise. */
function planted(): JiraIssue[] {
  const dep = (n: string, provides: [string, string], needs: [string, string]) => {
    const i = edit(fixtureIssue('DEMO-100'), { id: '97' + n, key: 'DEMO-97' + n, noLinks: true });
    i.fields.issuelinks = [outwardLink('Provides', '96' + n, { id: provides[1], key: provides[0] }), outwardLink('Needs', '95' + n, { id: needs[1], key: needs[0] })];
    return i;
  };
  const evidence = (n: string, fields: Record<string, unknown>) => edit(fixtureIssue('DEMO-82'), { id: '97' + n, key: 'DEMO-97' + n, fields });
  const unwritten = { id: '20005', key: 'DEMO-5' };
  const orphanOutcome = edit(fixtureIssue('DEMO-41'), { id: '9710', key: 'DEMO-9710', parent: fixtureIssue('DEMO-5') });
  return [
    dep('01', ['DEMO-3', '20003'], ['DEMO-3', '20003']), // self-dependency
    dep('02', [unwritten.key, unwritten.id], ['DEMO-3', '20003']), // unresolved-deliverable
    evidence('03', { evidenceKind: null }), // missing-required evidenceKind
    evidence('04', { evidenceResult: option('bogus') }), // unknown-option evidenceResult
    evidence('05', { sourceSystem: null }), // missing-required sourceSystem
    evidence('06', { sourceRef: null }), // missing-required sourceRef
    evidence('07', { evidenceKind: option('bogus') }), // unknown-option evidenceKind
    evidence('08', { evidenceResult: null }), // missing-required evidenceResult
    evidence('09', { sourceSystem: option('bogus') }), // unknown-option sourceSystem
    edit(fixtureIssue('DEMO-8'), { id: '9711', key: 'DEMO-9711', status: 'In progress', fields: { deliverableId: 'TD-9711' } }), // missing-required pdlcStage
    productIssue('Not a work product', 'Drafted', 'DEMO-9712'), // unknown-option workProductType
    edit(productIssue('Test results', 'Drafted', 'DEMO-9719'), { fields: { workProductType: null } }), // missing-required workProductType
    productIssue('Test results', 'Complete', 'DEMO-9713'),
    productIssue('Test results', 'Complete', 'DEMO-9714'), // duplicate-ref workProductType, twice
    edit(productIssue('Test results', 'Complete', 'DEMO-9715'), { parent: fixtureIssue('DEMO-5') }), // unresolved-deliverable
    orphanOutcome, // unresolved-deliverable
    edit(fixtureIssue('DEMO-48'), { id: '9716', key: 'DEMO-9716', parent: orphanOutcome }), // a criterion under it
    edit(fixtureIssue('DEMO-90'), { id: '9717', key: 'DEMO-9717', parent: fixtureIssue('DEMO-5') }),
    edit(fixtureIssue('DEMO-110'), { id: '9718', key: 'DEMO-9718', parent: fixtureIssue('DEMO-5'), noLinks: true }),
  ];
}

const TABLES_OF: Record<string, CoreTable[]> = {
  theme: ['core.pm_node', 'core.work_item'],
  initiative: ['core.pm_node', 'core.work_item'],
  'tech-deliverable': ['core.deliverable', 'core.pdlc_run', 'core.work_item'],
  raid: ['core.raid_item', 'core.work_item'],
  outcome: ['core.outcome'],
  'acceptance-criterion': ['core.acceptance_criterion'],
  dependency: ['core.dependency'],
  milestone: ['core.milestone'],
  evidence: ['core.evidence'],
  'work-product': ['core.pdlc_work_product'],
};
const STORY_LEVEL = ['epic', 'story', 'new-feature', 'task', 'bug', 'improvement', 'spike', 'production-issue', 'sub-task'];

describe('ROW_DROPPING against the sync', () => {
  it('lists exactly the errors that leave a row out, for every table, on the book and on planted issues', () => {
    const issues = [...allFixtureIssues(), ...planted()];
    const out = normaliseJira(bookInput({ issues }));
    const rows = out.rows;
    const present: Record<CoreTable, (i: JiraIssue) => boolean> = {
      'core.pm_node': (i) => rows.pmNode.some((r) => r.jiraId === Number(i.id)),
      'core.work_item': (i) => rows.workItem.some((r) => r.jiraId === Number(i.id)),
      'core.deliverable': (i) => rows.deliverable.some((r) => r.jiraId === Number(i.id)),
      'core.pdlc_run': (i) => rows.pdlcRun.some((r) => r.id === 'jira-' + i.id),
      'core.outcome': (i) => rows.outcome.some((r) => r.jiraId === Number(i.id)),
      'core.raid_item': (i) => rows.raidItem.some((r) => r.jiraId === Number(i.id)),
      'core.milestone': (i) => rows.milestone.some((r) => r.jiraId === Number(i.id)),
      'core.acceptance_criterion': (i) => rows.acceptanceCriterion.some((r) => r.jiraId === Number(i.id)),
      'core.dependency': (i) => rows.dependency.some((r) => r.jiraId === Number(i.id)),
      'core.evidence': (i) => rows.evidence.some((r) => r.jiraId === Number(i.id)),
      'core.pdlc_work_product': (i) => rows.pdlcWorkProduct.some((r) => r.issueKey === i.key),
    };
    const byKey = new Map<string, JiraIssue>();
    for (const i of issues) if (!byKey.has(i.key)) byKey.set(i.key, i);
    const seen = new Set<string>();
    const wrong: string[] = [];
    for (const key of new Set(out.errors.map((e) => e.issueKey))) {
      const issue = byKey.get(key)!;
      const type = typeIdOf(issue.fields.issuetype.name) ?? '';
      const tables = TABLES_OF[type] ?? (STORY_LEVEL.includes(type) ? ['core.work_item' as const] : []);
      const errors = out.errors.filter((e) => e.issueKey === key);
      for (const table of tables) {
        const dropping = errors.filter((e) => dropsRow(table, e));
        for (const e of dropping) seen.add(`${table} ${e.code} ${e.field}`);
        if (present[table](issue) === dropping.length > 0)
          wrong.push(`${key} ${table}: row ${present[table](issue) ? 'there' : 'missing'}, errors ${errors.map((e) => e.code + ' on ' + e.field).join(', ')}`);
      }
    }
    expect(wrong).toEqual([]);
    // Every entry leaves a row out at least once (the unreadable issue aside: a fault in the reader, not in the data).
    const listed = CORE_TABLES.flatMap((t) => ROW_DROPPING[t].filter((d) => d.code !== 'unreadable').map((d) => ({ t, d })));
    const unseen = listed.filter(({ t, d }) => ![...seen].some((s) => s.startsWith(`${t} ${d.code} `) && (d.field === undefined || s === `${t} ${d.code} ${d.field}`)));
    expect(unseen.map(({ t, d }) => `${t} ${d.code} ${d.field ?? ''}`)).toEqual([]);
  });
});
