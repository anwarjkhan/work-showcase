/**
 * A test for each line of the normaliser that the review (delivery/phase-2/review-2.3-normaliser.md, "Tests")
 * could break without a test noticing. The others it names are in the N, C, M and S files.
 */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from './normalise';
import { errorTriples, expectRow, findingPairs, rowWhere, values } from './normalise/test-assert';
import { ACCT, changelogsOf, edit, fixtureHistories, fixtureIssue, inputFor, inwardLink, linked, move, option, statusOf, withLinks } from './normalise/test-input';
import type { JiraIssue } from './types';

const TOP = ['DEMO-1', 'DEMO-2'];
const TD = [...TOP, 'DEMO-3'];
const DESIGN = 'Design & Specifications';

describe('context.ts', () => {
  const owner = (value: unknown, over: Parameters<typeof inputFor>[1] = {}) => {
    const epic = fixtureIssue('DEMO-10');
    epic.fields.assignee = value as JiraIssue['fields']['assignee'];
    const out = normaliseJira(inputFor([...TOP, epic], over));
    return { owner: rowWhere(out.rows.workItem, 'key', 'DEMO-10', 'epic').ownerId, people: out.rows.person.length };
  };
  it('an account is a bot when the issue says so, when the user list says so, or when the agent register has it', () => {
    const nobody = { owner: null, people: 0 };
    // Each case holds for one reason only.
    expect(owner({ accountId: 'acc-1', accountType: 'app' }), 'the issue').toEqual(nobody);
    expect(owner({ accountId: ACCT.automation }), 'the user list').toEqual(nobody);
    expect(owner({ accountId: ACCT.codeAssist, accountType: 'atlassian' }, { users: [] }), 'the register').toEqual(nobody);
    expect(owner({ accountId: '' }), 'no account').toEqual(nobody);
    expect(owner({ accountId: 'acc-1', accountType: 'atlassian' })).toEqual({ owner: 'acct-acc-1', people: 1 });
  });
  it('an issue with a bad date is not used as a parent either', () => {
    const initiative = edit(fixtureIssue('DEMO-2'), { fields: { updated: null } });
    const out = normaliseJira(inputFor(['DEMO-1', initiative, 'DEMO-8']));
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1005', 'deliverable'), { pmNodeId: null }, 'deliverable');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-2|updated']);
    const epic = edit(fixtureIssue('DEMO-10'), { fields: { created: 'x' } });
    const evidence = normaliseJira(inputFor([...TD, epic, 'DEMO-20', edit(fixtureIssue('DEMO-82'), { parent: null })]));
    expect(evidence.rows.evidence, 'the link to the story leads to no deliverable').toEqual([]);
    expect(errorTriples(evidence)).toEqual(['invalid-date|DEMO-10|created', 'unresolved-deliverable|DEMO-82|deliverableId']);
  });
  it('a history entry with a bad date is left out and reported', () => {
    const bad = { ...fixtureHistories('70202')[0]!, created: 'yesterday' };
    const out = normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-8'), { status: DESIGN })], { changelogs: changelogsOf({ '20008': [...fixtureHistories('70201'), bad] }) }));
    expect(values(out.rows.pdlcMove, 'id')).toEqual(['jira-move-70201']);
    expect(errorTriples(out)).toEqual(['invalid-date|DEMO-8|changelog.created']);
    expect(out.errors[0]?.value).toBe('yesterday');
  });
});

describe('links and keys', () => {
  it('an issue whose links are missing is read without them', () => {
    const input = inputFor([...TD, 'DEMO-82']);
    for (const i of input.issues) if (i.key === 'DEMO-82') Object.assign(i.fields, { issuelinks: null, parent: { id: '20003', key: 'DEMO-3' } });
    const out = normaliseJira(input);
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { deliverableId: 'jira-20003', workItemKey: null }, 'evidence');
    expect(errorTriples(out)).toEqual([]);
  });
  it('a dependency end is the first deliverable, also when another type comes before it', () => {
    const dependency = fixtureIssue('DEMO-100');
    dependency.fields.issuelinks.push(inwardLink('Provides', '59401', fixtureIssue('DEMO-2')));
    const td4 = edit(fixtureIssue('DEMO-4'), { status: DESIGN, fields: { resolutiondate: null } });
    const out = normaliseJira(withLinks([...TD, td4, dependency]));
    expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { fromDeliverableId: 'jira-20003', toDeliverableId: 'jira-20004' }, 'dependency');
    expect(errorTriples(out)).toEqual(['unused-link|DEMO-100|Provides']);
  });
  it('a link to an Outcome that was left out is reported at the Outcome only (C21)', () => {
    const outcome = edit(fixtureIssue('DEMO-40'), { parent: null });
    const evidence = edit(linked(fixtureIssue('DEMO-82'), 'Evidences', outcome), { parent: fixtureIssue('DEMO-3') });
    const out = normaliseJira(withLinks([...TD, outcome, evidence]));
    expect(out.rows.outcome).toEqual([]);
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { outcomeId: null }, 'evidence');
    expect(errorTriples(out)).toEqual(['unresolved-deliverable|DEMO-40|deliverableId']);
  });
  it('a typed key that now belongs to a story is not read as the old key of an Outcome', () => {
    const author = fixtureHistories('70001')[0]!.author;
    const item = { field: 'Key', fieldtype: 'jira', from: null, fromString: 'DEMO-10', to: null, toString: 'DEMO-40' };
    const changelogs = new Map([['20040', [{ id: '74009', created: '2026-03-01T09:00:00.000+0000', author, items: [item] }]]]);
    const typed = edit(fixtureIssue('DEMO-20'), { fields: { outcomeId: 'DEMO-10' } });
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-40', typed], { changelogs }));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'story'), { outcomeId: 'DEMO-10' }, 'story');
    expect(errorTriples(out)).toEqual(['unresolved-reference|DEMO-20|outcomeId']);
  });
});

describe('records.ts', () => {
  it('evidence with an unknown PDLC Stage is kept without a stage, and reported', () => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-82'), { fields: { pdlcStage: option('Discovery') } })]));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { stageId: null }, 'evidence');
    expect(errorTriples(out)).toEqual(['unknown-option|DEMO-82|pdlcStage']);
  });
  it('evidence with no parent finds its deliverable through an outcome alone', () => {
    const evidence = linked(edit(fixtureIssue('DEMO-82'), { parent: null }), 'Evidences', fixtureIssue('DEMO-40'));
    const out = normaliseJira(inputFor([...TD, 'DEMO-40', evidence]));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { deliverableId: 'jira-20003', outcomeId: 'jira-20040', workItemKey: null }, 'evidence');
    expect(errorTriples(out)).toEqual([]);
  });
  it.each([
    ['Met', 'met'],
    ['Missed', 'missed'],
    ['Planned', 'planned'],
  ])('a milestone that is %s', (status, expected) => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-110'), { status })]));
    expect(rowWhere(out.rows.milestone, 'id', 'jira-20110', 'milestone').status).toBe(expected);
  });
  it('evidence is recorded by its reporter when that is a person', () => {
    const evidence = fixtureIssue('DEMO-82');
    evidence.fields.reporter = { accountId: ACCT.ben, accountType: 'atlassian', displayName: 'Ben', active: true };
    const out = normaliseJira(inputFor([...TD, evidence, 'DEMO-81']));
    expect(out.rows.evidence.map((e) => e.recordedById), 'DEMO-81 was made by automation').toEqual([null, 'person-ben']);
  });
  it.each([
    ['Identified', 'open'],
    ['Assessed', 'open'],
    ['Mitigating', 'mitigating'],
    ['Closed', 'closed'],
  ])('a RAID item that is %s, with its mitigation date', (status, expected) => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-91'), { status })]));
    expectRow(rowWhere(out.rows.raidItem, 'key', 'DEMO-91', 'RAID item'), { status: expected, mitigationDue: '2026-12-20' }, 'RAID item');
  });
  it('a criterion that is Accepted although its last recorded change reopened it is open (C17)', () => {
    const histories = [...fixtureHistories('73001'), move('97001', '2026-04-09T09:00:00.000+0000', ACCT.ada, 'Accepted', 'Open')];
    const out = normaliseJira(inputFor([...TD, 'DEMO-40', 'DEMO-43'], { changelogs: changelogsOf({ '20043': histories }) }));
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20043', 'criterion'), { state: 'open' }, 'criterion');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-43|acceptedBy']);
  });
});

it('work.ts: an item whose parent is outside the scope and not an Epic is not called an orphan', () => {
  const parent = { id: '990002', key: 'OTHER-2', fields: { summary: 'Far', status: statusOf('In progress'), issuetype: fixtureIssue('DEMO-20').fields.issuetype } };
  const out = normaliseJira(inputFor([edit(fixtureIssue('DEMO-21'), { parent })]));
  expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-21', 'sub-task'), { epicKey: null, parentKey: 'OTHER-2' }, 'sub-task');
  expect(findingPairs(out)).toEqual([]);
});
