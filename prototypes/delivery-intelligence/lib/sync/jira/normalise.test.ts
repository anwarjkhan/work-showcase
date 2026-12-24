/**
 * Normaliser cases N01 to N42 (sections A to D of delivery/phase-2/normaliser-cases.md), one test each.
 * The rest are in normalise.pdlc.test.ts (E), normalise.records.test.ts (F), normalise.volume.test.ts
 * (G and the general conventions) and normalise.conventions.test.ts (C1 to C14).
 *
 * Each test cuts the fixture book down to the issues its case needs, so the case stands alone, and
 * asserts what the case file says: the rows, and exactly the errors and findings it lists.
 */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from './normalise';
import { errorTriples, expectRow, expectSentence, findingPairs, oneError, oneFinding, rowWhere, values } from './normalise/test-assert';
import { ACCT, FIELD_MAP_B, edit, fixtureHistories, fixtureIssue, inwardLink, outwardLink, inputFor } from './normalise/test-input';

/** The Theme and Initiative above most of the book. */
const TOP = ['DEMO-1', 'DEMO-2'];

describe('A. Field values', () => {
  it('N01 trims the Deliverable ID: " TD-1001 " becomes the ref TD-1001, with no error', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3']));
    const row = rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable');
    expectRow(row, { id: 'jira-20003', jiraId: 20003, ref: 'TD-1001', title: 'Ledger export service' }, 'deliverable TD-1001');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N02 refuses a lower-case Deliverable ID: no deliverable, error invalid-pattern, counted under skipped.deliverable', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-6']));
    expect(errorTriples(out)).toEqual(['invalid-pattern|DEMO-6|deliverableId']);
    const err = oneError(out, 'invalid-pattern', 'DEMO-6', 'deliverableId');
    expect(err.value).toBe('td-1004');
    expectSentence(err.message, 'DEMO-6');
    expect(out.rows.deliverable).toEqual([]);
    expect(out.counts['skipped.deliverable']).toBe(1);
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-6', 'work item'), { type: 'tech-deliverable', deliverableId: 'td-1004' }, 'work item DEMO-6');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N03 a Tech Deliverable with no Deliverable ID: no deliverable, error missing-required, work item still written with deliverable_id null', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-7']));
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-7|deliverableId']);
    expect(oneError(out, 'missing-required', 'DEMO-7', 'deliverableId').value).toBeNull();
    expectSentence(oneError(out, 'missing-required', 'DEMO-7', 'deliverableId').message, 'DEMO-7');
    expect(out.rows.deliverable).toEqual([]);
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-7', 'work item'), { type: 'tech-deliverable', deliverableId: null }, 'work item DEMO-7');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N04 a Risk Tier option the site renamed (Tier 4): risk_tier null and error unknown-option naming the value', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-27']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-27', 'work item'), { riskTier: null }, 'work item DEMO-27');
    expect(errorTriples(out)).toEqual(['unknown-option|DEMO-27|riskTier']);
    const err = oneError(out, 'unknown-option', 'DEMO-27', 'riskTier');
    expect(err.value).toContain('Tier 4');
    expectSentence(err.message, 'DEMO-27', 'Tier 4');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N05 reads a select sent as { value, id } and one sent as null, with no error for the empty one', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-20', 'DEMO-28']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'work item'), { riskTier: 'T3' }, 'work item DEMO-20');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-28', 'work item'), { riskTier: null }, 'work item DEMO-28');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N06 a Pod option with no pod in the directory: pod_id and hub_id null, error unknown-pod', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-26']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-26', 'work item'), { podId: null, hubId: null }, 'work item DEMO-26');
    expect(errorTriples(out)).toEqual(['unknown-pod|DEMO-26|pod']);
    const err = oneError(out, 'unknown-pod', 'DEMO-26', 'pod');
    expect(err.value).toContain('Pod Zeta');
    expectSentence(err.message, 'DEMO-26');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N07 reads points from the field the map resolved: Story point estimate on site A (which has both), Story Points on site B', () => {
    // DEMO-20 carries both fields: Story point estimate 3 and Story Points 5.
    const issues = [...TOP, 'DEMO-10', 'DEMO-20'];
    const a = normaliseJira(inputFor(issues));
    expectRow(rowWhere(a.rows.workItem, 'key', 'DEMO-20', 'site A work item'), { points: 3 }, 'site A DEMO-20');
    expect(errorTriples(a)).toEqual([]);
    const b = normaliseJira(inputFor(issues, { fieldMap: FIELD_MAP_B }));
    expectRow(rowWhere(b.rows.workItem, 'key', 'DEMO-20', 'site B work item'), { points: 5 }, 'site B DEMO-20');
    expect(errorTriples(b)).toEqual([]);
  });

  it('N08 keeps points 0 and 2.5, and turns -1 into null with error out-of-range', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-22', 'DEMO-23', 'DEMO-24']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-23', 'work item'), { points: 0 }, 'work item DEMO-23');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-22', 'work item'), { points: 2.5 }, 'work item DEMO-22');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-24', 'work item'), { points: null }, 'work item DEMO-24');
    expect(errorTriples(out)).toEqual(['out-of-range|DEMO-24|points']);
    const err = oneError(out, 'out-of-range', 'DEMO-24', 'points');
    expect(err.value).toBe('-1');
    expectSentence(err.message, 'DEMO-24');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N09 an Agent ID that fails the pattern (Code-Bot) is treated as absent: one invalid-pattern error, and the registered app account still resolves', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-29']));
    // Treated as absent, so the assignee's own account decides (as in N31): the registered app account.
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-29', 'work item'), { assigneeType: 'agent', assigneeId: 'agent-code-assist-01', reviewerId: 'person-ben' }, 'work item DEMO-29');
    expect(errorTriples(out)).toEqual(['invalid-pattern|DEMO-29|agentId']);
    const err = oneError(out, 'invalid-pattern', 'DEMO-29', 'agentId');
    expect(err.value).toBe('Code-Bot');
    expectSentence(err.message, 'DEMO-29');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N10 a due date that is not a real day (2026-02-30): due null, error invalid-date', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-25']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-25', 'work item'), { due: null }, 'work item DEMO-25');
    expect(errorTriples(out)).toEqual(['invalid-date|DEMO-25|dueDate']);
    const err = oneError(out, 'invalid-date', 'DEMO-25', 'dueDate');
    expect(err.value).toBe('2026-02-30');
    expectSentence(err.message, 'DEMO-25');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N11 stores a date-time in UTC: Observed At +0100 becomes 2026-11-03T09:00:00.000Z', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-82']));
    const row = rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence');
    expect(row.observedAt).toBe('2026-11-03T09:00:00.000Z');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N12 stores a 300-character summary with an emoji and a line break unchanged, trimming only the outer whitespace', () => {
    const original = fixtureIssue('DEMO-55').fields.summary;
    // The fixture ends with one space, which is the only thing that may go.
    expect(original.length).toBe(300);
    expect(original.endsWith(' ')).toBe(true);
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-55']));
    const row = rowWhere(out.rows.workItem, 'key', 'DEMO-55', 'work item');
    expect(row.summary.length).toBe(299);
    expect(row.summary).toBe(original.slice(0, 299));
    expect(row.summary).toContain('team 🚀\nCover retries');

    const padded = edit(fixtureIssue('DEMO-23'), { key: 'DEMO-56', id: '20056', noLinks: true, fields: { summary: '\n  Plan the window 😀\nsecond line  \t' } });
    const out2 = normaliseJira(inputFor([...TOP, 'DEMO-10', padded]));
    expectRow(rowWhere(out2.rows.workItem, 'key', 'DEMO-56', 'work item'), { summary: 'Plan the window 😀\nsecond line' }, 'padded summary');
    expect(errorTriples(out)).toEqual([]);
    expect(errorTriples(out2)).toEqual([]);
  });

  it("N13 drops repeated labels and keeps the order: ['b', 'a', 'a'] becomes ['b', 'a']", () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-20']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'work item'), { labels: ['b', 'a'] }, 'work item DEMO-20');
    expect(errorTriples(out)).toEqual([]);
  });

  it('N14 turns an ADF paragraph field into plain text: paragraphs joined by a blank line, list items as "- " lines, no markup', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3']));
    const row = rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable');
    const text = row.reportedCommentary as string;
    expect(text).toMatch(/^Vendor test window slipped\.\n\nRecovery plan agreed with the vendor\.\n\n- Re-run the export test on 14 December\n- Confirm the new window with the reporting team$/);
    expect(text).not.toMatch(/paragraph|bulletList|listItem|[{}<>*#]/);
    expect(errorTriples(out)).toEqual([]);
  });
});

describe('B. Hierarchy and joins', () => {
  it('N20 two Epics carrying one Deliverable ID give two deliverable_epic rows, ordered by Epic key, at position 0 and 1', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-10', 'DEMO-11']));
    expect(out.rows.deliverableEpic).toEqual([
      { deliverableId: 'jira-20003', position: 0, epicKey: 'DEMO-10' },
      { deliverableId: 'jira-20003', position: 1, epicKey: 'DEMO-11' },
    ]);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N21 a second Tech Deliverable with the same ID: only the first by jira_id is a deliverable, the second gets duplicate-ref, and DQ1 names both', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-5', 'DEMO-3', 'DEMO-10', 'DEMO-11']));
    expect(out.rows.deliverable.map((d) => ({ id: d.id, ref: d.ref }))).toEqual([{ id: 'jira-20003', ref: 'TD-1001' }]);
    expect(errorTriples(out)).toEqual(['duplicate-ref|DEMO-5|deliverableId']);
    const err = oneError(out, 'duplicate-ref', 'DEMO-5', 'deliverableId');
    expect(err.value).toBe('TD-1001');
    expectSentence(err.message, 'DEMO-5');
    const dq1 = oneFinding(out, 'DQ1');
    expect(dq1.issueKeys).toEqual(['DEMO-3', 'DEMO-5']);
    expectSentence(dq1.message, 'DEMO-3', 'DEMO-5');
    expect(findingPairs(out)).toHaveLength(1);
  });

  it('N22 an Epic with a Deliverable ID that no Tech Deliverable has: no deliverable_epic row, the ID kept on the work item, and no error', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-13']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-13', 'work item'), { type: 'epic', deliverableId: 'TD-9999' }, 'work item DEMO-13');
    expect(out.rows.deliverableEpic).toEqual([]);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N23 a sub-task under a story under an Epic: epic_key and parent_key set, deliverable_id left as the field had it, the deliverable resolved through the Epic', () => {
    // Evidence 'DEMO-89' has no parent and one Evidences link, to the sub-task: its deliverable can only come through the chain.
    const evidence = edit(fixtureIssue('DEMO-82'), { key: 'DEMO-89', id: '20089', parent: null, noLinks: true });
    evidence.fields.issuelinks = [outwardLink('Evidences', '59001', { id: '20021', key: 'DEMO-21' })];
    const subtask = fixtureIssue('DEMO-21');
    subtask.fields.issuelinks = [inwardLink('Evidences', '59001', { id: '20089', key: 'DEMO-89' })];
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-10', 'DEMO-20', subtask, evidence]));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-21', 'sub-task'), { type: 'sub-task', epicKey: 'DEMO-10', parentKey: 'DEMO-20', deliverableId: null }, 'sub-task DEMO-21');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'story'), { epicKey: 'DEMO-10', parentKey: 'DEMO-10', deliverableId: null }, 'story DEMO-20');
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20089', 'evidence'), { deliverableId: 'jira-20003', workItemKey: 'DEMO-21' }, 'evidence on the sub-task');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N24 a story under an Epic that is not in scope: epic_key is that Epic, the deliverable stays unresolved, and no finding', () => {
    const out = normaliseJira(inputFor(['DEMO-51']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-51', 'work item'), { epicKey: 'OTHER-5', deliverableId: null }, 'work item DEMO-51');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N25 a story with no parent: epic_key null and finding DQ5', () => {
    const out = normaliseJira(inputFor(['DEMO-52']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-52', 'work item'), { epicKey: null }, 'work item DEMO-52');
    expect(findingPairs(out)).toEqual(['DQ5:DEMO-52']);
    expectSentence(oneFinding(out, 'DQ5').message, 'DEMO-52');
    expect(errorTriples(out)).toEqual([]);
  });

  it('N26 two issues that are each other\'s parent: both written, epic_key null, one DQ4 naming both, no DQ5, and it finishes (1 second limit)', () => {
    const out = normaliseJira(inputFor(['DEMO-53', 'DEMO-54']));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-53', 'work item'), { parentKey: 'DEMO-54', epicKey: null }, 'work item DEMO-53');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-54', 'work item'), { parentKey: 'DEMO-53', epicKey: null }, 'work item DEMO-54');
    expect(findingPairs(out)).toEqual(['DQ4:DEMO-53,DEMO-54']);
    expectSentence(oneFinding(out, 'DQ4').message, 'DEMO-53', 'DEMO-54');
    expect(errorTriples(out)).toEqual([]);
  }, 1000);

  it('N27 an Epic under an Initiative under a Theme: pm_node rows for both, the Theme as level programme, and deliverable.pm_node_id the Initiative', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-10']));
    expect(out.rows.pmNode).toHaveLength(2);
    expectRow(rowWhere(out.rows.pmNode, 'ref', 'DEMO-2', 'initiative node'), { id: 'jira-20002', level: 'initiative', parentId: 'jira-20001', jiraId: 20002 }, 'node DEMO-2');
    expectRow(rowWhere(out.rows.pmNode, 'ref', 'DEMO-1', 'theme node'), { id: 'jira-20001', level: 'programme', parentId: null, jiraId: 20001 }, 'node DEMO-1');
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { pmNodeId: 'jira-20002' }, 'deliverable TD-1001');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N28 a Tech Deliverable with no parent Initiative: pm_node_id null, no error', () => {
    // DEMO-4 is Closed in the book; a status that is a stage keeps this case to its own point.
    const standalone = edit(fixtureIssue('DEMO-4'), { status: 'Design & Specifications', noLinks: true, fields: { resolutiondate: null } });
    const out = normaliseJira(inputFor([standalone]));
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1002', 'deliverable'), { pmNodeId: null }, 'deliverable TD-1002');
    expect(out.rows.pmNode).toEqual([]);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });
});

describe('C. Assignees, agents and people', () => {
  const inEpic11 = (key: string | ReturnType<typeof fixtureIssue>) => inputFor([...TOP, 'DEMO-11', key]);

  it('N30 Assignee Type agent with an Agent ID that matches an identity: agent, and the identity\'s id', () => {
    const out = normaliseJira(inEpic11('DEMO-30'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-30', 'work item'), { assigneeType: 'agent', assigneeId: 'agent-code-assist-01', reviewerId: 'person-ben' }, 'work item DEMO-30');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N31 Assignee Type empty and an app account that is in the agent register: agent, and that identity', () => {
    const out = normaliseJira(inEpic11('DEMO-31'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-31', 'work item'), { assigneeType: 'agent', assigneeId: 'agent-code-assist-01' }, 'work item DEMO-31');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N32 Assignee Type empty and an atlassian account: human, and the person', () => {
    const out = normaliseJira(inEpic11('DEMO-32'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-32', 'work item'), { assigneeType: 'human', assigneeId: 'person-eli' }, 'work item DEMO-32');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N33 Assignee Type human on an app account: the field wins (human), with error assignee-type-conflict', () => {
    const out = normaliseJira(inEpic11('DEMO-33'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-33', 'work item'), { assigneeType: 'human' }, 'work item DEMO-33');
    expect(errorTriples(out)).toHaveLength(1);
    const err = oneError(out, 'assignee-type-conflict', 'DEMO-33', 'assigneeType');
    expect(err.value, 'what the field says').toBe('human');
    expect(rowWhere(out.rows.workItem, 'key', 'DEMO-33', 'work item').assigneeId, 'the bot is not the assignee').toBeNull();
    expect(out.rows.person, 'an app account never becomes a person').toEqual([]);
    expectSentence(err.message, 'DEMO-33');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N34 Assignee Type agent, no Agent ID and an app account that is not registered: agent, assignee_id null, error unknown-agent', () => {
    const out = normaliseJira(inEpic11('DEMO-34'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-34', 'work item'), { assigneeType: 'agent', assigneeId: null }, 'work item DEMO-34');
    expect(errorTriples(out)).toHaveLength(1);
    const err = oneError(out, 'unknown-agent', 'DEMO-34', 'agentId');
    expect(out.rows.person, 'an app account never becomes a person').toEqual([]);
    expectSentence(err.message, 'DEMO-34');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N35 an agent-assigned story with no Human Reviewer: reviewer_id null and finding DQ6', () => {
    const out = normaliseJira(inEpic11('DEMO-35'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-35', 'work item'), { assigneeType: 'agent', assigneeId: 'agent-code-assist-01', reviewerId: null }, 'work item DEMO-35');
    expect(findingPairs(out)).toEqual(['DQ6:DEMO-35']);
    expectSentence(oneFinding(out, 'DQ6').message, 'DEMO-35');
    expect(errorTriples(out)).toEqual([]);
  });

  it('N36 an unassigned story: human, assignee_id null, no error', () => {
    const out = normaliseJira(inEpic11('DEMO-36'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-36', 'work item'), { assigneeType: 'human', assigneeId: null }, 'work item DEMO-36');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N37 an app account in Accepted By: accepted_by_id null and error agent-cannot-accept, the criterion written as open', () => {
    // Outcome DEMO-42 has no Weight, which is N73's own case: give the copy one so this stands alone.
    const outcome = edit(fixtureIssue('DEMO-42'), { fields: { weight: 2 } });
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3', outcome, 'DEMO-47'], { changelogs: new Map([['20047', fixtureHistories('73040')]]) }));
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20047', 'criterion'), { state: 'open', acceptedById: null, acceptedAt: null }, 'criterion DEMO-47');
    expect(errorTriples(out)).toEqual(['agent-cannot-accept|DEMO-47|acceptedBy']);
    expectSentence(oneError(out, 'agent-cannot-accept', 'DEMO-47', 'acceptedBy').message, 'DEMO-47');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N38 an account /user/bulk does not return (a deleted user): a person row named Former user with a stable id, no error', () => {
    const out = normaliseJira(inEpic11('DEMO-38'));
    const person = rowWhere(out.rows.person, 'accountId', ACCT.former, 'person row');
    expectRow(person, { id: `acct-${ACCT.former}`, name: 'Former user', roles: [], title: '', podId: null, hubId: null, email: null, initials: 'FU', source: 'jira' }, 'person Former user');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-38', 'work item'), { assigneeType: 'human', assigneeId: `acct-${ACCT.former}` }, 'work item DEMO-38');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N39 a person already in the directory whose Jira display name differs: no person row, and the story points at the directory person', () => {
    const out = normaliseJira(inEpic11('DEMO-39'));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-39', 'work item'), { assigneeType: 'human', assigneeId: 'person-ada' }, 'work item DEMO-39');
    expect(values(out.rows.person, 'accountId')).not.toContain(ACCT.ada);
    expect(values(out.rows.person, 'name')).not.toContain('Ada E. (Contractor)');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });
});

describe('D. Key changes and deletes', () => {
  it('N40 a re-keyed issue is one work item under its new key, every reference says the new key, and keyChanges lists it', () => {
    // Run 2: Epic 20010 (was DEMO-10) is XYZ-1 and story 20020 (was DEMO-20) is XYZ-3. Their children, milestone and evidence still carry the old keys inside their references.
    const epic = edit(fixtureIssue('DEMO-10'), { key: 'XYZ-1' });
    const story = edit(fixtureIssue('DEMO-20'), { key: 'XYZ-3' });
    const input = inputFor([...TOP, 'DEMO-3', epic, story, 'DEMO-21', 'DEMO-22', 'DEMO-40', 'DEMO-81', 'DEMO-82', 'DEMO-110'], {
      previousKeys: new Map([
        [20010, 'DEMO-10'],
        [20020, 'DEMO-20'],
      ]),
    });
    const out = normaliseJira(input);
    const keys = values(out.rows.workItem, 'key');
    expect(keys).toContain('XYZ-3');
    expect(keys).not.toContain('DEMO-20');
    expect(keys).not.toContain('DEMO-10');
    expectRow(rowWhere(out.rows.workItem, 'key', 'XYZ-3', 'story'), { jiraId: 20020, parentKey: 'XYZ-1', epicKey: 'XYZ-1' }, 'story XYZ-3');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-21', 'sub-task'), { parentKey: 'XYZ-3', epicKey: 'XYZ-1' }, 'sub-task DEMO-21');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-22', 'sibling story'), { parentKey: 'XYZ-1', epicKey: 'XYZ-1' }, 'story DEMO-22');
    expect(out.rows.deliverableEpic).toEqual([{ deliverableId: 'jira-20003', position: 0, epicKey: 'XYZ-1' }]);
    // Ordered by key: DEMO-22 sorts before XYZ-3.
    expect(out.rows.milestoneWorkItem).toEqual([
      { milestoneId: 'jira-20110', position: 0, workItemKey: 'DEMO-22' },
      { milestoneId: 'jira-20110', position: 1, workItemKey: 'XYZ-3' },
    ]);
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20081', 'evidence'), { workItemKey: 'XYZ-3' }, 'evidence DEMO-81');
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { workItemKey: 'XYZ-3' }, 'evidence DEMO-82');
    expect(out.keyChanges).toEqual([
      { jiraId: 20010, from: 'DEMO-10', to: 'XYZ-1' },
      { jiraId: 20020, from: 'DEMO-20', to: 'XYZ-3' },
    ]);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  describe('N40 an Outcome ID typed before the Outcome got its present key', () => {
    /** The history Jira keeps when an issue gets another key. */
    const rekeyed = (id: string, from: string, to: string, created = '2026-05-01T09:00:00.000+0000') => ({
      id, created, author: fixtureHistories('70001')[0]!.author,
      items: [{ field: 'Key', fieldtype: 'jira', from: null, fromString: from, to: null, toString: to }],
    });
    const book = () => [...TOP, 'DEMO-3', 'DEMO-10', edit(fixtureIssue('DEMO-40'), { key: 'XYZ-5' }), 'DEMO-20', 'DEMO-22'];

    it('N40 S12 finds it in the run that sees the change, and in every later run', () => {
      const first = normaliseJira(inputFor(book(), { previousKeys: new Map([[20040, 'DEMO-40']]) }));
      // In a later run the database already holds the new key: only the history still knows the old one.
      const later = normaliseJira(inputFor(book(), { previousKeys: new Map([[20040, 'XYZ-5']]), changelogs: new Map([['20040', [rekeyed('74001', 'DEMO-40', 'XYZ-5')]]]) }));
      for (const out of [first, later]) {
        expect(out.rows.workItem.filter((w) => w.type === 'story').map((w) => w.outcomeId)).toEqual(['XYZ-5', 'XYZ-5']);
        expect(errorTriples(out)).toEqual([]);
      }
      expect(later.keyChanges).toEqual([]);
    });

    it('N40 S12 the issue that has the key now comes before one that had it, and the last one that had it before an earlier one', () => {
      const other = edit(fixtureIssue('DEMO-41'), { key: 'DEMO-40' });
      const changelogs = new Map([['20040', [rekeyed('74001', 'DEMO-40', 'XYZ-5'), rekeyed('74002', 'OLD-1', 'DEMO-40', '2026-03-01T09:00:00.000+0000')]], ['20041', [rekeyed('74003', 'OLD-1', 'DEMO-40', '2026-06-01T09:00:00.000+0000')]]]);
      const typed = edit(fixtureIssue('DEMO-22'), { fields: { outcomeId: 'OLD-1' } });
      const out = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-10', edit(fixtureIssue('DEMO-40'), { key: 'XYZ-5' }), other, 'DEMO-20', typed], { changelogs }));
      expect(out.rows.workItem.filter((w) => w.type === 'story').map((w) => w.outcomeId)).toEqual(['DEMO-40', 'DEMO-40']);
    });

    it('N40 S12 a reference to nothing, or to an issue that is not an Outcome, is kept as typed and reported', () => {
      const nowhere = edit(fixtureIssue('DEMO-20'), { fields: { outcomeId: 'GONE-1' } });
      const story = edit(fixtureIssue('DEMO-22'), { fields: { outcomeId: 'DEMO-10' } });
      const out = normaliseJira(inputFor([...TOP, 'DEMO-3', 'DEMO-10', 'DEMO-40', nowhere, story]));
      expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'story'), { outcomeId: 'GONE-1' }, 'story DEMO-20');
      expect(errorTriples(out)).toEqual(['unresolved-reference|DEMO-20|outcomeId', 'unresolved-reference|DEMO-22|outcomeId']);
      expect(oneError(out, 'unresolved-reference', 'DEMO-20').value).toBe('GONE-1');
    });
  });

  it('N41 a reconcile run carries inScopeJiraIds, and a backfill or incremental run does not', () => {
    const issues = [...TOP, 'DEMO-3'];
    const inScope = [20001, 20002, 20003, 29999];
    const reconcile = normaliseJira(inputFor(issues, { mode: 'reconcile', inScopeJiraIds: inScope }));
    // The normaliser still normalises what it was given; it only echoes the list for the writer.
    expect(reconcile.rows.workItem.map((w) => w.key)).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3']);
    expect(reconcile.inScopeJiraIds).toEqual(inScope);
    for (const mode of ['backfill', 'incremental'] as const) {
      const out = normaliseJira(inputFor(issues, { mode }));
      expect(out.rows.workItem, `${mode} still normalises the issues`).toHaveLength(3);
      expect(out.inScopeJiraIds, `${mode} has no in-scope list`).toBeUndefined();
    }
  });

  it('N42 the same issue twice in one input: one row, from the copy with the later updated, whatever the order', () => {
    const newer = fixtureIssue('DEMO-36', 'newer');
    const older = fixtureIssue('DEMO-36', 'older');
    expect(newer.fields.summary).toBe('Unassigned story');
    expect(older.fields.summary).toBe('Unassigned story (older copy)');
    for (const order of [[newer, older], [older, newer]]) {
      const out = normaliseJira(inputFor([...TOP, 'DEMO-11', ...structuredClone(order)]));
      const rows = out.rows.workItem.filter((w) => w.key === 'DEMO-36');
      expect(rows).toHaveLength(1);
      expectRow(rows[0], { summary: 'Unassigned story', updated: '2026-11-10T08:00:00.000Z' }, 'work item DEMO-36');
      expect(errorTriples(out)).toEqual([]);
      expect(findingPairs(out)).toEqual([]);
    }
  });
});

