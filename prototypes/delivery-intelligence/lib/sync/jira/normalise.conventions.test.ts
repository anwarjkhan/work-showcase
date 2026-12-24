/**
 * The conventions C1 to C22 of the case file (C1 to C14 settled on 19 December 2026, C15 to
 * C22 added after the database review), one test each. Each builds the small input its
 * convention needs and asserts what the convention says; where it says nothing about errors
 * or findings, there must be none.
 */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from './normalise';
import type { NormaliserOutput } from './normalise/types';
import { at, compareKeys, errorTriples, errorsFor, expectRow, findingPairs, oneFinding, rowWhere, values } from './normalise/test-assert';
import {
  ACCT as A,
  FIELD_MAP_A,
  SPRINTS,
  adf,
  allFixtureIssues,
  bookInput,
  changelogsOf,
  edit,
  fixtureHistories,
  fixtureIssue,
  inputFor,
  move,
  option,
  parentRefOf,
  sprintValue,
} from './normalise/test-input';

const TOP = ['DEMO-1', 'DEMO-2'];
const TD = [...TOP, 'DEMO-3'];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const key = (n: number) => `DEMO-${n}`;
/** DEMO-4 (TD-1002) without its Closed status, for tests that need a second deliverable. */
const secondTd = () => edit(fixtureIssue('DEMO-4'), { status: 'Design & Specifications', fields: { resolutiondate: null } });
const codeAndIssue = (out: NormaliserOutput) => out.errors.map((e) => `${e.code}|${e.issueKey}`).sort();

describe('Conventions the cases leave open', () => {
  it('C1 only issues whose type is in WorkItemType become work_item rows (not Outcome, Criterion, Review, Evidence, Dependency or Milestone)', () => {
    const out = normaliseJira(bookInput());
    const expected = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, ...range(20, 39), 51, 52, 53, 54, 55, 90, 91, 92].map(key);
    expect(values(out.rows.workItem, 'key').map(String).sort(compareKeys)).toEqual(expected);
    const type = (k: string) => rowWhere(out.rows.workItem, 'key', k, k).type;
    expect(['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-10', 'DEMO-20', 'DEMO-21', 'DEMO-90'].map(type)).toEqual(['theme', 'initiative', 'tech-deliverable', 'epic', 'story', 'sub-task', 'raid']);
    const feature = edit(fixtureIssue('DEMO-23'), { key: 'DEMO-97', id: '20097' });
    feature.fields.issuetype = { ...feature.fields.issuetype, id: '10399', name: 'New Feature' };
    const one = normaliseJira(inputFor([...TOP, 'DEMO-10', feature]));
    expectRow(rowWhere(one.rows.workItem, 'key', 'DEMO-97', 'New Feature'), { type: 'new-feature' }, 'DEMO-97');
  });

  it('C2 pm_node.ref and outcome.ref are issue keys; work_item.deliverable_id is the trimmed Deliverable ID and outcome_id the Outcome ID key; every other reference is a row id', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-20', 'DEMO-40']));
    expect(values(out.rows.pmNode, 'ref').sort()).toEqual(['DEMO-1', 'DEMO-2']);
    expectRow(rowWhere(out.rows.pmNode, 'ref', 'DEMO-2', 'node'), { id: 'jira-20002', parentId: 'jira-20001' }, 'node DEMO-2');
    expectRow(rowWhere(out.rows.outcome, 'ref', 'DEMO-40', 'outcome'), { id: 'jira-20040', deliverableId: 'jira-20003' }, 'outcome DEMO-40');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-3', 'work item'), { deliverableId: 'TD-1001' }, 'work item DEMO-3');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-10', 'work item'), { deliverableId: 'TD-1001' }, 'work item DEMO-10');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'work item'), { outcomeId: 'DEMO-40' }, 'work item DEMO-20');
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { id: 'jira-20003', pmNodeId: 'jira-20002' }, 'deliverable TD-1001');
    expect(out.rows.deliverableEpic.map((e) => e.deliverableId)).toEqual(['jira-20003']);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it("C3 the owner of a node, deliverable, Epic, RAID item and an Outcome's acceptance owner is the assignee when a person, otherwise null, with no error", () => {
    const asApp = (issue: string, id: string, k: string) => edit(fixtureIssue(issue), { key: k, id, assignee: A.codeAssist, noLinks: true });
    const issues = [
      fixtureIssue('DEMO-1'),
      edit(fixtureIssue('DEMO-2'), { assignee: A.dev }),
      'DEMO-3',
      edit(fixtureIssue('DEMO-4'), { status: 'Design & Specifications', assignee: A.helper, fields: { resolutiondate: null }, noLinks: true }),
      edit(fixtureIssue('DEMO-8'), { assignee: A.gus }),
      edit(fixtureIssue('DEMO-10'), { assignee: A.eli }),
      asApp('DEMO-11', '20011', 'DEMO-11'),
      'DEMO-12',
      'DEMO-91',
      asApp('DEMO-91', '20093', 'DEMO-93'),
      'DEMO-40',
      asApp('DEMO-40', '20049', 'DEMO-49'),
    ];
    const out = normaliseJira(inputFor(issues));
    expectRow(rowWhere(out.rows.pmNode, 'ref', 'DEMO-2', 'node'), { ownerId: 'person-dev' }, 'node DEMO-2');
    expectRow(rowWhere(out.rows.pmNode, 'ref', 'DEMO-1', 'node'), { ownerId: null }, 'node DEMO-1');
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { ownerId: 'person-ada' }, 'deliverable TD-1001');
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1002', 'deliverable'), { ownerId: null }, 'deliverable TD-1002');
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1005', 'deliverable'), { ownerId: `acct-${A.gus}` }, 'deliverable TD-1005');
    expect(values(out.rows.person, 'id'), 'the owner has a person row').toContain(`acct-${A.gus}`);
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-10', 'epic'), { ownerId: 'person-eli' }, 'epic DEMO-10');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-11', 'epic'), { ownerId: null }, 'epic DEMO-11');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-12', 'epic'), { ownerId: null }, 'epic DEMO-12');
    expectRow(rowWhere(out.rows.raidItem, 'key', 'DEMO-91', 'raid'), { ownerId: 'person-cleo' }, 'raid DEMO-91');
    expectRow(rowWhere(out.rows.raidItem, 'key', 'DEMO-93', 'raid'), { ownerId: null }, 'raid DEMO-93');
    expectRow(rowWhere(out.rows.outcome, 'ref', 'DEMO-40', 'outcome'), { acceptanceOwnerId: 'person-ada' }, 'outcome DEMO-40');
    expectRow(rowWhere(out.rows.outcome, 'ref', 'DEMO-49', 'outcome'), { acceptanceOwnerId: null }, 'outcome DEMO-49');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it("C4 a deliverable's pod is its first Epic by key with a known pod; its hubs are those Epics' pod hubs in key order, no repeats; with no known pod, pod null and no hub (M5)", () => {
    const epic = (n: number, deliverableId: string, pod: string | null) =>
      edit(fixtureIssue('DEMO-10'), { key: key(n), id: String(20000 + n), noLinks: true, fields: { deliverableId, pod: pod === null ? null : option(pod) } });
    const copyOfTd8 = edit(fixtureIssue('DEMO-8'), { key: 'DEMO-18', id: '20018', fields: { deliverableId: 'TD-1018' } });
    const issues = [
      ...TOP,
      'DEMO-3',
      // TD-1001: DEMO-9 (Alpha) comes before DEMO-10 (Beta) by number, not as text.
      epic(9, 'TD-1001', 'Pod Alpha'),
      epic(10, 'TD-1001', 'Pod Beta'),
      epic(11, 'TD-1001', 'Pod Beta'),
      // TD-1005: the first Epic has no pod, so the first known pod is DEMO-15's.
      'DEMO-8',
      epic(14, 'TD-1005', null),
      epic(15, 'TD-1005', 'Pod Beta'),
      epic(16, 'TD-1005', 'Pod Alpha'),
      // TD-1002: its only Epic has no pod. TD-1018: no Epic at all.
      secondTd(),
      epic(17, 'TD-1002', null),
      copyOfTd8,
    ];
    const out = normaliseJira(inputFor(issues));
    const hubsOf = (id: string) =>
      out.rows.deliverableHub
        .filter((h) => h.deliverableId === id)
        .sort((a, b) => a.position - b.position)
        .map((h) => [h.position, h.hubId]);
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { podId: 'pod-alpha' }, 'TD-1001');
    expect(hubsOf('jira-20003')).toEqual([[0, 'hub-london'], [1, 'hub-pune']]);
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1005', 'deliverable'), { podId: 'pod-beta' }, 'TD-1005');
    expect(hubsOf('jira-20008')).toEqual([[0, 'hub-pune'], [1, 'hub-london']]);
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1002', 'deliverable'), { podId: null }, 'TD-1002');
    expect(hubsOf('jira-20004')).toEqual([]);
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1018', 'deliverable'), { podId: null }, 'TD-1018');
    expect(hubsOf('jira-20018')).toEqual([]);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('C5 a parent or linked issue is found by its Jira id, never by the key inside the reference', () => {
    const task = fixtureIssue('DEMO-22');
    task.fields.parent = { ...parentRefOf(fixtureIssue('DEMO-10')), key: 'WRONG-1' };
    const milestone = fixtureIssue('DEMO-110');
    const staleKeys: Record<string, string> = { '20020': 'OLD-9', '20022': 'OLD-10' };
    for (const link of milestone.fields.issuelinks) {
      const other = link.inwardIssue ?? link.outwardIssue;
      if (other && staleKeys[other.id]) other.key = staleKeys[other.id]!;
    }
    const evidence = fixtureIssue('DEMO-81');
    for (const link of evidence.fields.issuelinks) {
      if (link.outwardIssue?.id === '20020') link.outwardIssue.key = 'ZZZ-1';
    }
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-20', task, 'DEMO-40', milestone, evidence]));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-22', 'work item'), { parentKey: 'DEMO-10', epicKey: 'DEMO-10' }, 'work item DEMO-22');
    expect(out.rows.milestoneWorkItem.map((m) => m.workItemKey)).toEqual(['DEMO-20', 'DEMO-22']);
    expect(out.rows.milestoneOutcome.map((m) => m.outcomeId)).toEqual(['jira-20040']);
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20081', 'evidence'), { workItemKey: 'DEMO-20', outcomeId: 'jira-20040' }, 'evidence DEMO-81');
    expect(errorTriples(out)).toEqual([]);
  });

  it.each(['evidenceKind', 'evidenceResult', 'sourceSystem', 'sourceRef'])('C6 a value the table cannot do without (Evidence with no %s): row not written, error missing-required, counted under skipped', (field) => {
    const evidence = edit(fixtureIssue('DEMO-82'), { fields: { [field]: null } });
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-20', evidence]));
    expect(errorTriples(out)).toEqual([`missing-required|DEMO-82|${field}`]);
    expect(out.rows.evidence).toEqual([]);
    expect(out.counts['skipped.evidence']).toBe(1);
    // The rest of the input is still written.
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { id: 'jira-20003' }, 'TD-1001');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'work item'), { type: 'story' }, 'DEMO-20');
    expect(findingPairs(out)).toEqual([]);
  });

  it('C7 children of a deliverable that was not written (bad, missing or duplicate ID) are not written: error unresolved-deliverable on each, counted under skipped', () => {
    const bad = edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: 'td-1001' } });
    const out = normaliseJira(inputFor([...TOP, bad, secondTd(), 'DEMO-40', 'DEMO-43', 'DEMO-81', 'DEMO-91', 'DEMO-100', 'DEMO-110']));
    expect(codeAndIssue(out)).toEqual(
      ['invalid-pattern|DEMO-3', ...['DEMO-40', 'DEMO-43', 'DEMO-81', 'DEMO-91', 'DEMO-100', 'DEMO-110'].map((k) => `unresolved-deliverable|${k}`)].sort(),
    );
    expect(new Set(out.errors.map((e) => e.field))).toEqual(new Set(['deliverableId']));
    for (const table of ['outcome', 'acceptanceCriterion', 'evidence', 'raidItem', 'dependency', 'milestone'] as const) {
      expect(out.rows[table], table).toEqual([]);
    }
    for (const name of ['outcome', 'acceptanceCriterion', 'evidence', 'raidItem', 'dependency', 'milestone']) {
      expect(out.counts[`skipped.${name}`], `skipped.${name}`).toBe(1);
    }

    // Missing ID (DEMO-7) and duplicate ID (DEMO-5, after DEMO-3): a RAID item under each is left out too.
    const raidUnder = (parent: string, k: string, id: string) => edit(fixtureIssue('DEMO-91'), { key: k, id, parent: fixtureIssue(parent), noLinks: true });
    const missing = normaliseJira(inputFor([...TOP, 'DEMO-7', raidUnder('DEMO-7', 'DEMO-95', '20095')]));
    expect(errorsFor(missing, 'DEMO-95').map((e) => e.code)).toEqual(['unresolved-deliverable']);
    expect(missing.rows.raidItem).toEqual([]);
    expect(missing.counts['skipped.raidItem']).toBe(1);
    const duplicate = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-5', raidUnder('DEMO-5', 'DEMO-94', '20094')]));
    expect(errorsFor(duplicate, 'DEMO-94').map((e) => e.code)).toEqual(['unresolved-deliverable']);
    expect(duplicate.rows.raidItem).toEqual([]);
    expect(duplicate.counts['skipped.raidItem']).toBe(1);
  });

  it('C8 sprints: id jira-sprint-<id>, index from 1 within the start year by start date then id, none without dates, and an issue takes its active sprint, else the highest id', () => {
    const sprint = (id: number, state: 'closed' | 'future', start: string, end: string) => ({ id, name: `Sprint ${id}`, state, startDate: start, endDate: end, originBoardId: 42 });
    const sprints = [
      // 12 sorts after 6 as a number, before 2 as text (C13).
      sprint(12, 'future', '2027-01-04T08:00:00.000Z', '2027-01-18T16:00:00.000Z'),
      sprint(6, 'closed', '2026-11-23T08:00:00.000Z', '2026-12-07T16:00:00.000Z'),
      sprint(5, 'closed', '2026-11-23T08:00:00.000Z', '2026-12-02T16:00:00.000Z'),
      ...[...SPRINTS].reverse(),
    ];
    const story = (n: number, list: Array<Record<string, unknown>>) => edit(fixtureIssue('DEMO-23'), { key: key(n), id: String(20000 + n), fields: { sprint: list } });
    const issues = [
      ...TOP,
      'DEMO-10',
      story(71, [sprintValue(1, 'closed'), sprintValue(2, 'active'), sprintValue(6, 'closed')]),
      story(72, [sprintValue(1, 'closed'), sprintValue(6, 'closed'), sprintValue(5, 'closed')]),
      story(73, [sprintValue(3, 'future')]),
      story(74, [sprintValue(1, 'closed')]),
    ];
    const out = normaliseJira(inputFor(issues, { sprints }));
    expect(out.rows.sprint.map((s) => [s.id, s.index, s.start, s.end, s.name])).toEqual([
      ['jira-sprint-1', 1, '2026-10-05', '2026-10-19', 'Sprint 24'],
      ['jira-sprint-2', 2, '2026-11-02', '2026-11-16', 'Sprint 25'],
      ['jira-sprint-5', 3, '2026-11-23', '2026-12-02', 'Sprint 5'],
      ['jira-sprint-6', 4, '2026-11-23', '2026-12-07', 'Sprint 6'],
      ['jira-sprint-12', 1, '2027-01-04', '2027-01-18', 'Sprint 12'],
    ]);
    const sprintOf = (n: number) => rowWhere(out.rows.workItem, 'key', key(n), key(n)).sprintId;
    expect(sprintOf(71), 'the active sprint beats a higher id').toBe('jira-sprint-2');
    expect(sprintOf(72), 'with none active, the highest id').toBe('jira-sprint-6');
    expect(sprintOf(73), 'a sprint with no dates is not written, so the item has none').toBeNull();
    expect(sprintOf(74)).toBe('jira-sprint-1');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('C9 the run id is the deliverable row id, moves and decisions are jira-move-/jira-decision-<history id>, and the run starts at creation in the stage its first change moved from (or its present stage)', () => {
    const out = normaliseJira(
      inputFor([...TD, 'DEMO-8', 'DEMO-60'], {
        changelogs: changelogsOf({ '20008': fixtureHistories('70201', '70202'), '20060': fixtureHistories('71001', '71002', '71003') }),
      }),
    );
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20008', 'run'), { deliverableId: 'jira-20008', startedAt: at('2026-02-04T09:00:00.000Z') }, 'run of DEMO-8');
    const first = out.rows.pdlcStageState.filter((s) => s.runId === 'jira-20008' && s.stageId === 'ideation-requirements');
    expectRow(first[0], { enteredAt: at('2026-02-04T09:00:00.000Z') }, 'Ideation of DEMO-8');
    expect(values(out.rows.pdlcMove.filter((m) => m.runId === 'jira-20008'), 'id')).toEqual(['jira-move-70201', 'jira-move-70202']);
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20003', 'run'), { deliverableId: 'jira-20003', currentStage: 'build-test-validate', startedAt: at('2026-01-05T09:00:00.000Z') }, 'run of DEMO-3');
    const build = out.rows.pdlcStageState.filter((s) => s.runId === 'jira-20003' && s.stageId === 'build-test-validate');
    expectRow(build[0], { status: 'in-progress', enteredAt: at('2026-01-05T09:00:00.000Z') }, 'Build of DEMO-3');
    expect(values(out.rows.pdlcReviewDecision, 'id').sort()).toEqual(['jira-decision-71001', 'jira-decision-71003']);
    expect(errorTriples(out)).toEqual([]);
  });

  it('C10 each stage has one pdlc_review row per role it requires, in order; not-requested without a review issue; the reviewer is the seat holder or null', () => {
    const noTechLead = edit(fixtureIssue('DEMO-8'), { key: 'DEMO-18', id: '20018', fields: { deliverableId: 'TD-1018', 'core.tech-lead': null } });
    const out = normaliseJira(inputFor([...TOP, 'DEMO-8', noTechLead]));
    const layout: Array<[string, string[]]> = [
      ['ideation-requirements', ['risk-lead', 'ux-lead', 'product-manager']],
      ['design-specifications', ['tech-lead', 'ux-lead', 'product-manager']],
      ['risk-control-compliance', ['risk-lead', 'product-manager']],
      ['build-test-validate', ['tech-lead', 'product-manager']],
      ['delivery-launch', ['tech-lead', 'product-manager']],
    ];
    const reviewer: Record<string, string | null> = { 'product-manager': 'person-ada', 'tech-lead': 'person-ben', 'risk-lead': 'person-cleo', 'ux-lead': 'person-dev' };
    const cases: Array<[string, Record<string, string | null>]> = [
      ['jira-20008', reviewer],
      ['jira-20018', { ...reviewer, 'tech-lead': null }],
    ];
    for (const [run, holders] of cases) {
      const rows = out.rows.pdlcReview.filter((r) => r.runId === run);
      const stageOrder = layout.map(([s]) => s);
      const got = [...rows].sort((a, b) => stageOrder.indexOf(a.stageId) - stageOrder.indexOf(b.stageId) || a.position - b.position);
      const want = layout.flatMap(([stage, roles]) => roles.map((role, position) => ({ runId: run, stageId: stage, roleId: role, position, state: 'not-requested', reviewerId: holders[role] })));
      expect(got.map((r) => ({ runId: r.runId, stageId: r.stageId, roleId: r.roleId, position: r.position, state: r.state, reviewerId: r.reviewerId ?? null })), `reviews of ${run}`).toEqual(want);
    }
    expect(errorTriples(out)).toEqual([]);
  });

  it("C11 evidence with a PDLC Stage is listed on that stage of its deliverable's run, ordered by Jira id; evidence with no stage is not listed", () => {
    const withConditions = edit(fixtureIssue('DEMO-80'), { fields: { evidenceConditions: adf('Sign-off to follow.') } });
    const noStage = edit(fixtureIssue('DEMO-82'), { key: 'DEMO-84', id: '20084', noLinks: true, fields: { pdlcStage: null } });
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-20', 'DEMO-40', noStage, 'DEMO-82', 'DEMO-81', withConditions]));
    const order = ['ideation-requirements', 'build-test-validate'];
    const listed = out.rows.pdlcStageEvidence
      .filter((e) => e.runId === 'jira-20003')
      .sort((a, b) => order.indexOf(a.stageId) - order.indexOf(b.stageId) || a.position - b.position)
      .map((e) => [e.stageId, e.position, e.evidenceId]);
    expect(listed).toEqual([
      ['ideation-requirements', 0, 'jira-20080'],
      ['ideation-requirements', 1, 'jira-20081'],
      ['build-test-validate', 0, 'jira-20082'],
    ]);
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20084', 'evidence'), { stageId: null }, 'evidence DEMO-84');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it("C12 a move by a registered agent has actor kind agent, with that identity's agentId and id", () => {
    const histories = [fixtureHistories('70201')[0]!, move('79301', '2026-02-25T09:00:00.000+0000', A.codeAssist, 'Design & Specifications', 'Risk, Control & Compliance Reviews')];
    const out = normaliseJira(inputFor([...TOP, 'DEMO-8'], { changelogs: changelogsOf({ '20008': histories }) }));
    const moves = out.rows.pdlcMove.filter((m) => m.runId === 'jira-20008');
    expect(moves).toHaveLength(2);
    expectRow(moves[0], { id: 'jira-move-70201', actorKind: 'human', actorPersonId: 'person-ada' }, 'human move');
    expectRow(moves[1], { id: 'jira-move-79301', actorKind: 'agent', actorAgentId: 'requirements-structuring', actorIdentityId: 'agent-code-assist-01', actorPersonId: null }, 'agent move');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it("C13 an entity row's position is its index in its sorted array: by Jira id, people and sprints by id, work items by key (DEMO-9 before DEMO-10)", () => {
    const nine = edit(fixtureIssue('DEMO-23'), { key: 'DEMO-9', id: '29999' });
    const abc = edit(fixtureIssue('DEMO-23'), { key: 'ABC-100', id: '29998' });
    const out = normaliseJira(bookInput({ issues: [...allFixtureIssues(), nine, abc] }));
    const workItemKeys = ['ABC-100', ...[...range(1, 13), ...range(20, 39), 51, 52, 53, 54, 55, 90, 91, 92].map(key)];
    expect(values(out.rows.workItem, 'key')).toEqual(workItemKeys);
    expect(values(out.rows.workItem, 'position')).toEqual(workItemKeys.map((_, i) => i));
    const byJiraId: Array<[keyof NormaliserOutput['rows'], string[]]> = [
      ['pmNode', ['jira-20001', 'jira-20002']],
      ['deliverable', ['jira-20003', 'jira-20004', 'jira-20008']],
      ['outcome', ['jira-20040', 'jira-20041', 'jira-20042']],
      ['acceptanceCriterion', range(43, 48).map((n) => `jira-200${n}`)],
      ['evidence', ['jira-20080', 'jira-20081', 'jira-20082']],
      ['raidItem', ['jira-20090', 'jira-20091', 'jira-20092']],
      ['dependency', ['jira-20100']],
      ['milestone', ['jira-20110', 'jira-20111']],
      ['pdlcRun', ['jira-20003', 'jira-20004', 'jira-20008']],
      ['sprint', ['jira-sprint-1', 'jira-sprint-2']],
    ];
    for (const [table, ids] of byJiraId) {
      const rows = out.rows[table] as unknown as Array<Record<string, unknown>>;
      expect(values(rows, 'id'), `${table} order`).toEqual(ids);
      expect(values(rows, 'position'), `${table} positions`).toEqual(ids.map((_, i) => i));
    }
    const people = out.rows.person.map((p) => p.id);
    expect(people.length, 'people were added').toBeGreaterThan(0);
    expect(people, 'people sorted by id').toEqual([...people].sort());
    expect(values(out.rows.person, 'position')).toEqual(people.map((_, i) => i));
  });

  it('C14 DQ3 applies only to the workflows in the status map; other issues keep the status name and category as Jira sends them', () => {
    const story = edit(fixtureIssue('DEMO-23'), { key: 'DEMO-76', id: '20076' });
    story.fields.status = { id: '19001', name: 'Awaiting QA', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } };
    const epic = edit(fixtureIssue('DEMO-10'), { key: 'DEMO-77', id: '20077', fields: { deliverableId: 'TD-9999' } });
    epic.fields.status = { id: '19002', name: 'Finished', statusCategory: { id: 3, key: 'done', name: 'Done' } };
    const raid = edit(fixtureIssue('DEMO-91'), { key: 'DEMO-96', id: '20096' });
    raid.fields.status = { id: '19003', name: 'On hold', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } };
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', story, epic, 'DEMO-3', raid]));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-76', 'story'), { status: 'Awaiting QA', statusCategory: 'in-progress' }, 'story DEMO-76');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-77', 'epic'), { status: 'Finished', statusCategory: 'done' }, 'epic DEMO-77');
    expect(errorsFor(out, 'DEMO-76')).toEqual([]);
    expect(errorsFor(out, 'DEMO-77')).toEqual([]);
    expect(findingPairs(out)).toEqual(['DQ3:DEMO-96']);
    const message = oneFinding(out, 'DQ3').message;
    expect(message).toContain('19003');
    expect(message).toContain('On hold');
    expect(message).toContain('DEMO-96');
    expectRow(rowWhere(out.rows.raidItem, 'jiraId', 20096, 'RAID item'), { status: 'open' }, 'RAID item DEMO-96');
  });

  it('C14 a milestone or dependency with an unmapped status is still written, as its workflow\'s first status, with DQ3', () => {
    const unmapped = (k: string) => {
      const issue = fixtureIssue(k);
      issue.fields.status = { id: '19004', name: 'Paused', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } };
      return issue;
    };
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-4', 'DEMO-10', 'DEMO-12', unmapped('DEMO-110'), unmapped('DEMO-100')]));
    expectRow(rowWhere(out.rows.milestone, 'id', `jira-${fixtureIssue('DEMO-110').id}`, 'milestone'), { status: 'planned' }, 'milestone');
    // by-date: Committed is after Need By in the fixture, so the dates say at-risk (N70).
    expectRow(rowWhere(out.rows.dependency, 'id', `jira-${fixtureIssue('DEMO-100').id}`, 'dependency'), { status: 'at-risk' }, 'dependency');
    expect(findingPairs(out)).toEqual(['DQ3:DEMO-100', 'DQ3:DEMO-110']);
  });

  it('C14 a criterion or a review with an unmapped status is open or pending, with DQ3', () => {
    const unmapped = (k: string) => {
      const issue = fixtureIssue(k);
      issue.fields.status = { id: '19004', name: 'Paused', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } };
      return issue;
    };
    const out = normaliseJira(inputFor([...TD, 'DEMO-40', unmapped('DEMO-43'), unmapped('DEMO-60')]));
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20043', 'criterion'), { state: 'open' }, 'criterion');
    const review = out.rows.pdlcReview.filter((r) => r.stageId === 'design-specifications' && r.roleId === 'tech-lead');
    expect(review.map((r) => r.state)).toEqual(['pending']);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual(['DQ3:DEMO-43', 'DQ3:DEMO-60']);
  });

  it('C15 a RAID item with no Severity has severity null, and a Dependency with no Need By has need_by null and status on-track under by-date, with no error', () => {
    const raid = edit(fixtureIssue('DEMO-91'), { fields: { severity: null } });
    const dependency = edit(fixtureIssue('DEMO-100'), { fields: { needBy: null } });
    const out = normaliseJira(inputFor([...TD, secondTd(), raid, dependency]));
    // DEMO-100 is In progress, a by-date status.
    expectRow(rowWhere(out.rows.raidItem, 'id', 'jira-20091', 'raid item'), { severity: null, key: 'DEMO-91' }, 'raid DEMO-91');
    expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { needBy: null, status: 'on-track', fromDeliverableId: 'jira-20003', toDeliverableId: 'jira-20004' }, 'dependency DEMO-100');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  describe('C16 governance advice needs a person and a mode', () => {
    it('C16 advice set but no changelog entry naming who gave it: the three advice columns are null, error missing-required on governanceModeAdvice', () => {
      // DEMO-3 as the fixtures stand: Advice standard, and no history for that field.
      const out = normaliseJira(inputFor(TD, {}, true));
      expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { advicePersonId: null, adviceMode: null, adviceOn: null, governanceMode: 'light' }, 'deliverable TD-1001');
      expect(errorTriples(out)).toEqual(['missing-required|DEMO-3|governanceModeAdvice']);
      expect(out.errors[0]?.message).toContain('DEMO-3');
      expect(findingPairs(out)).toEqual([]);
    });

    it('C16 advice set while Governance Mode is empty: the advice columns are null, with the same error', () => {
      const noMode = edit(fixtureIssue('DEMO-3'), { fields: { governanceMode: null } });
      const out = normaliseJira(inputFor([...TOP, noMode], {}, true));
      expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { governanceMode: null, advicePersonId: null, adviceMode: null, adviceOn: null }, 'deliverable TD-1001');
      expect(errorTriples(out)).toEqual(['missing-required|DEMO-3|governanceModeAdvice']);
    });

    it('C16 advice from a named person is still left out while Governance Mode is empty', () => {
      const entry = structuredClone(fixtureHistories('70008')[0]!);
      entry.items = [{ field: 'Governance Mode Advice', fieldId: FIELD_MAP_A.governanceModeAdvice, fieldtype: 'custom', from: null, fromString: null, to: '10505', toString: 'standard' }];
      const noMode = edit(fixtureIssue('DEMO-3'), { fields: { governanceMode: null } });
      const out = normaliseJira(inputFor([...TOP, noMode], { changelogs: changelogsOf({ '20003': [entry] }) }, true));
      expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { governanceMode: null, advicePersonId: null, adviceMode: null, adviceOn: null }, 'deliverable TD-1001');
      expect(errorTriples(out)).toEqual(['missing-required|DEMO-3|governanceModeAdvice']);
    });

    it('C16 advice with a changelog entry naming the person: kept, with that person, mode and date, and no error', () => {
      const entry = structuredClone(fixtureHistories('70008')[0]!);
      entry.id = '79401';
      entry.created = '2026-03-04T09:00:00.000+0000';
      entry.author = { accountId: A.cleo, accountType: 'atlassian', displayName: 'Cleo Test', active: true };
      entry.items = [{ field: 'Governance Mode Advice', fieldId: FIELD_MAP_A.governanceModeAdvice, fieldtype: 'custom', from: null, fromString: null, to: '10505', toString: 'standard' }];
      const out = normaliseJira(inputFor(TD, { changelogs: changelogsOf({ '20003': [entry] }) }, true));
      expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { governanceMode: 'light', advicePersonId: 'person-cleo', adviceMode: 'standard', adviceOn: '2026-03-04' }, 'deliverable TD-1001');
      expect(errorTriples(out)).toEqual([]);
    });
  });

  it('C17 a criterion accepted with no changelog entry, or rejected with no reason or by an app account, is written as open with the matching error', () => {
    const noReason = edit(fixtureIssue('DEMO-44'), { key: 'DEMO-98', id: '20098', fields: { rejectionReason: null } });
    const byApp = edit(fixtureIssue('DEMO-44'), { key: 'DEMO-99', id: '20099' });
    const noReasonHistory = structuredClone(fixtureHistories('73010')[0]!);
    noReasonHistory.id = '79601';
    noReasonHistory.items = noReasonHistory.items.filter((i) => i.field === 'status');
    const byAppHistory = structuredClone(fixtureHistories('73010')[0]!);
    byAppHistory.id = '79602';
    byAppHistory.author = { accountId: A.automation, accountType: 'app', displayName: 'Automation for Jira', active: true };
    const out = normaliseJira(
      inputFor([...TD, 'DEMO-40', 'DEMO-43', noReason, byApp], { changelogs: changelogsOf({ '20098': [noReasonHistory], '20099': [byAppHistory] }) }),
    );
    // DEMO-43 is Accepted, but no history records the move.
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20043', 'criterion'), { state: 'open', acceptedById: null, acceptedAt: null }, 'criterion DEMO-43');
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20098', 'criterion'), { state: 'open', rejectedById: null, rejectionReason: null }, 'criterion DEMO-98');
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20099', 'criterion'), { state: 'open', rejectedById: null, rejectionReason: null }, 'criterion DEMO-99');
    expect(errorTriples(out).filter((t) => t.startsWith('missing-required|DEMO-43'))).toEqual(['missing-required|DEMO-43|acceptedBy']);
    expect(errorTriples(out).filter((t) => t.includes('|DEMO-98|'))).toEqual(['missing-required|DEMO-98|rejectionReason']);
    expect(codeAndIssue(out).filter((t) => t.endsWith('DEMO-99'))).toEqual(['agent-cannot-accept|DEMO-99']);
    expect(out.errors).toHaveLength(3);
    expect(findingPairs(out)).toEqual([]);
  });

  it('C18 a review returned with no reason takes the N52 constant as its reason, with error missing-required on returnReason', () => {
    const returned = structuredClone(fixtureHistories('71001')[0]!);
    returned.items = returned.items.filter((i) => i.field === 'status');
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-60'), { status: 'Returned' })], { changelogs: changelogsOf({ '20060': [returned] }) }));
    const decisions = out.rows.pdlcReviewDecision.filter((d) => d.runId === 'jira-20003');
    expect(decisions).toHaveLength(1);
    expectRow(decisions[0], { id: 'jira-decision-71001', decision: 'returned', reason: '(no reason recorded in Jira)' }, 'decision 71001');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-60|returnReason']);
    expect(findingPairs(out)).toEqual([]);
  });

  it('C19 evidence conditions are kept only when the result is conditional: left-over text on a pass is dropped with no error', () => {
    const pass = edit(fixtureIssue('DEMO-82'), { fields: { evidenceConditions: adf('Left over from an earlier draft.') } });
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-20', pass, 'DEMO-81']));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { result: 'pass', conditions: null }, 'evidence DEMO-82');
    expect(rowWhere(out.rows.evidence, 'id', 'jira-20081', 'evidence').conditions, 'a conditional pass keeps its conditions').toContain('Data owner signs off the field list');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  describe('C20 reviews that do not fit', () => {
    it('C20 a PDLC Review for a role its stage does not require is not written: unknown-option on reviewRole, counted under skipped.pdlcReview', () => {
      // Risk, Control & Compliance requires the Risk Lead and the Product Manager, not the UX Design Lead.
      const wrong = edit(fixtureIssue('DEMO-65'), { fields: { pdlcStage: option('Risk, Control & Compliance Reviews') } });
      const out = normaliseJira(inputFor([...TD, wrong]));
      expect(errorTriples(out)).toEqual(['unknown-option|DEMO-65|reviewRole']);
      expect(out.counts['skipped.pdlcReview']).toBe(1);
      const uxRisk = out.rows.pdlcReview.filter((r) => r.runId === 'jira-20003' && r.stageId === 'risk-control-compliance' && r.roleId === 'ux-lead');
      expect(uxRisk).toEqual([]);
      // The stage's own two reviews are there, so the empty result above means the review was refused, not missing output.
      expect(out.rows.pdlcReview.filter((r) => r.runId === 'jira-20003' && r.stageId === 'risk-control-compliance')).toHaveLength(2);
      expect(findingPairs(out)).toEqual([]);
    });

    it('C20 several Review issues for one stage and role become one review: all decisions in time order, the state from the newest issue', () => {
      const approvedAgain = (status: string) => {
        // The newest by creation date, although its id is the lowest.
        const again = edit(fixtureIssue('DEMO-60'), { key: 'DEMO-99', id: '20059', status });
        again.fields.created = '2026-03-01T09:00:00.000+0000';
        return again;
      };
      const reopened = [move('79501', '2026-03-05T11:00:00.000+0000', A.fay, 'Pending', 'Approved')];
      for (const [status, histories, state, decisionIds] of [
        ['Approved', reopened, 'approved', ['jira-decision-71001', 'jira-decision-71003', 'jira-decision-79501']],
        ['Pending', [], 'pending', ['jira-decision-71001', 'jira-decision-71003']],
      ] as const) {
        const out = normaliseJira(
          inputFor([...TD, 'DEMO-60', approvedAgain(status)], { changelogs: changelogsOf({ '20060': fixtureHistories('71001', '71002', '71003'), '20059': [...histories] }) }),
        );
        const review = out.rows.pdlcReview.filter((r) => r.runId === 'jira-20003' && r.stageId === 'design-specifications' && r.roleId === 'tech-lead');
        expect(review, 'one review for the stage and role').toHaveLength(1);
        expectRow(review[0], { state }, `review (newest issue ${status})`);
        const decisions = out.rows.pdlcReviewDecision.filter((d) => d.runId === 'jira-20003' && d.stageId === 'design-specifications' && d.roleId === 'tech-lead').sort((a, b) => a.position - b.position);
        expect(decisions.map((d) => d.id)).toEqual([...decisionIds]);
        expect(decisions.map((d) => d.position)).toEqual(decisionIds.map((_, i) => i));
        expect(errorTriples(out)).toEqual([]);
      }
    });
  });

  it('C21 a link to a row that was not written (an Outcome left out by C7) is left out of milestone_outcome with no further error', () => {
    // DEMO-3 has a bad ID, so its Outcome DEMO-40 is left out. The milestone sits under DEMO-4 and still links to that Outcome.
    const bad = edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: 'td-1001' } });
    const milestone = edit(fixtureIssue('DEMO-110'), { parent: secondTd() });
    const out = normaliseJira(inputFor([...TOP, bad, secondTd(), 'DEMO-40', milestone]));
    expectRow(rowWhere(out.rows.milestone, 'id', 'jira-20110', 'milestone'), { deliverableId: 'jira-20004' }, 'milestone DEMO-110');
    expect(out.rows.milestoneOutcome).toEqual([]);
    expect(codeAndIssue(out)).toEqual(['invalid-pattern|DEMO-3', 'unresolved-deliverable|DEMO-40']);
  });

  it('C22 a Closed Tech Deliverable with no history takes the last stage; one with an unmapped status and no mapped history has no stage, so it is left out with DQ3', () => {
    const closed = normaliseJira(inputFor([...TOP, 'DEMO-4']));
    expectRow(rowWhere(closed.rows.deliverable, 'ref', 'TD-1002', 'deliverable'), { pdlcStage: 'delivery-launch' }, 'TD-1002');
    expectRow(rowWhere(closed.rows.pdlcRun, 'id', 'jira-20004', 'run'), { currentStage: 'delivery-launch' }, 'run of DEMO-4');
    expect(errorTriples(closed)).toEqual([]);
    expect(findingPairs(closed)).toEqual([]);

    const parked = edit(fixtureIssue('DEMO-8'), { status: 'Parked' });
    const out = normaliseJira(inputFor([...TOP, parked]));
    expect(out.rows.deliverable).toEqual([]);
    expect(out.rows.pdlcRun).toEqual([]);
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-8', 'work item'), { type: 'tech-deliverable' }, 'work item DEMO-8');
    expect(codeAndIssue(out)).toEqual(['missing-required|DEMO-8']);
    expect(out.counts['skipped.deliverable']).toBe(1);
    expect(findingPairs(out)).toEqual(['DQ3:DEMO-8']);
    const message = oneFinding(out, 'DQ3').message;
    expect(message).toContain('10035');
    expect(message).toContain('Parked');
  });
});
