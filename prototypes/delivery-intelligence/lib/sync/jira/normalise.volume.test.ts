/**
 * Normaliser cases N80 to N82 (section G, determinism and volume), and the general
 * conventions every case relies on (ids, source, provenance, column ownership, errors,
 * findings, counts), tested on the whole book as G1 to G9. G7 and G8 hold the output to the
 * schema: its NOT NULL columns, checks, unique keys and foreign keys.
 */
import { describe, expect, it } from 'vitest';
import { directory as directoryFixture } from './fixtures';
import { normaliseJira } from './normalise';
import type { NormaliserOutput } from './normalise/types';
import { compareKeys, errorTriples, expectRow, expectSentence, findingPairs, rowWhere, values } from './normalise/test-assert';
import { ACCT, bookInput, edit, fixtureIssue, inputFor, productIssue } from './normalise/test-input';

type Row = Record<string, unknown>;
const tables = (out: NormaliserOutput) => out.rows as unknown as Record<string, Row[]>;

/** A small seeded shuffle, so the orders tried are the same on every run. */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = [...list];
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe('G. Volume and determinism', () => {
  it('N80 the whole sample set normalised twice gives deep-equal outputs', () => {
    const first = normaliseJira(bookInput());
    const second = normaliseJira(bookInput());
    // C1 lists exactly 40 work items after the repeated issue is collapsed.
    expect(first.rows.workItem).toHaveLength(40);
    expect(first.rows.deliverable.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });

  it('N81 the same set with the issues (and each issue\'s histories) shuffled gives the same output as N80', () => {
    const baseline = normaliseJira(bookInput());
    expect(baseline.rows.workItem).toHaveLength(40);
    for (const seed of [1, 2, 3, 4, 5]) {
      const input = bookInput();
      const changelogs = new Map([...input.changelogs].map(([id, list]) => [id, shuffled(list, seed + 100)]));
      const out = normaliseJira({ ...input, issues: shuffled(input.issues, seed), changelogs });
      expect(out, `shuffle ${seed}`).toEqual(baseline);
    }
    const reversed = bookInput();
    expect(normaliseJira({ ...reversed, issues: [...reversed.issues].reverse() })).toEqual(baseline);
  });

  it('N82 10,000 generated stories under 50 Epics finish in under 2 seconds (the fastest of three runs)', () => {
    const epicTemplate = fixtureIssue('DEMO-10');
    const storyTemplate = fixtureIssue('DEMO-23');
    const epics = Array.from({ length: 50 }, (_, i) => edit(epicTemplate, { key: `LOAD-${i + 1}`, id: String(90001 + i) }));
    const people = [ACCT.ada, ACCT.ben, ACCT.eli, ACCT.fay];
    const stories = Array.from({ length: 10_000 }, (_, n) =>
      edit(storyTemplate, { key: `LOAD-${1000 + n}`, id: String(100_000 + n), parent: epics[n % 50]!, assignee: people[n % 4]!, noLinks: true }),
    );
    const input = inputFor(['DEMO-1', 'DEMO-2', 'DEMO-3', ...epics, ...stories]);

    let fastest = Infinity;
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      const out = normaliseJira(input);
      fastest = Math.min(fastest, performance.now() - started);
      // The work is really done: Theme, Initiative, Tech Deliverable, 50 Epics and 10,000 stories.
      expect(out.rows.workItem).toHaveLength(10_053);
      expect(out.rows.deliverableEpic).toHaveLength(50);
      expect(out.errors).toEqual([]);
      expect(out.findings).toEqual([]);
      expect(out.recordCount).toBe(10_053);
    }
    expect(fastest).toBeLessThan(2000);
  }, 60_000);
});

describe('G. General conventions on the whole book', () => {
  const out = normaliseJira(bookInput());
  const rows = tables(out);

  it('G1 every Jira-sourced entity row has id jira-<jiraId>, jira_id, and source jira; a person added has id acct-<account>', () => {
    expect(rows.deliverable!.length).toBeGreaterThan(0);
    for (const name of ['pmNode', 'deliverable', 'outcome', 'acceptanceCriterion', 'evidence', 'raidItem', 'dependency', 'milestone']) {
      expect(rows[name]!.length, `${name} has rows`).toBeGreaterThan(0);
      for (const r of rows[name]!) {
        expect(typeof r.jiraId, `${name} ${String(r.id)} jira_id`).toBe('number');
        expect(r.id, `${name} id`).toBe(`jira-${String(r.jiraId)}`);
        expect(r.source, `${name} ${String(r.id)} source`).toBe('jira');
      }
    }
    for (const r of rows.workItem!) {
      expect(typeof r.jiraId, `work item ${String(r.key)} jira_id`).toBe('number');
      expect(r.source).toBe('jira');
    }
    const deliverableIds = values(rows.deliverable!, 'id');
    for (const run of rows.pdlcRun!) {
      expect(deliverableIds, 'the run id is its deliverable row id').toContain(run.id);
      expect(run.deliverableId).toBe(run.id);
      expect(run.source).toBe('jira');
    }
    expect(rows.person!.length).toBeGreaterThan(0);
    for (const r of rows.person!) {
      expect(r.id).toBe(`acct-${String(r.accountId)}`);
      expect(r.source).toBe('jira');
    }
    for (const r of rows.sprint!) {
      expect(String(r.id)).toMatch(/^jira-sprint-\d+$/);
      expect(r.source).toBe('jira');
    }
  });

  it('G2 provenance is reported on every evidence row', () => {
    expect(rows.evidence!.length).toBeGreaterThan(0);
    for (const r of rows.evidence!) expect(r.provenance, `evidence ${String(r.id)}`).toBe('reported');
  });

  it('G3 the normaliser never writes investment_request_id, reported_rag or reported_at, and always writes reported_commentary and reported_forecast_end', () => {
    expect(rows.deliverable!.length).toBeGreaterThan(0);
    for (const name of ['deliverable', 'pmNode']) {
      for (const r of rows[name]!) {
        for (const column of ['investmentRequestId', 'reportedRag', 'reportedAt']) {
          expect(Object.hasOwn(r, column), `${name} ${String(r.id)} must not carry ${column}`).toBe(false);
        }
      }
    }
    for (const r of rows.deliverable!) {
      expect(typeof r.reportedCommentary, `deliverable ${String(r.ref)} commentary`).toBe('string');
      expect(Object.hasOwn(r, 'reportedForecastEnd'), `deliverable ${String(r.ref)} has a forecast end (null when none)`).toBe(true);
    }
    expectRow(rowWhere(rows.deliverable!, 'ref', 'TD-1001', 'deliverable'), { reportedForecastEnd: '2027-04-14' }, 'deliverable TD-1001');
    expectRow(rowWhere(rows.deliverable!, 'ref', 'TD-1002', 'deliverable'), { reportedForecastEnd: null, reportedCommentary: '' }, 'deliverable TD-1002');
  });

  it('G4 every error has the five fields, a sentence naming its issue, and a value cut to 200 characters', () => {
    expect(out.errors.length).toBeGreaterThan(5);
    for (const e of out.errors) {
      expect(Object.keys(e).sort(), 'the shape of an error').toEqual(['code', 'field', 'issueKey', 'message', 'value']);
      expectSentence(e.message, e.issueKey);
      expect(e.value === null || (typeof e.value === 'string' && e.value.length <= 200)).toBe(true);
    }
    for (const f of out.findings) {
      expectSentence(f.message, ...f.issueKeys);
      expect([...f.issueKeys].sort(compareKeys), 'finding issue keys are sorted').toEqual(f.issueKeys);
    }
    // A value over 200 characters is cut to its first 200.
    const long = edit(fixtureIssue('DEMO-6'), { fields: { deliverableId: 'x'.repeat(300) } });
    const cut = normaliseJira(inputFor(['DEMO-1', 'DEMO-2', long]));
    expect(cut.errors).toHaveLength(1);
    expect(cut.errors[0]?.value).toBe('x'.repeat(200));
  });

  it('G5 errors are sorted by issue key, then field, then code; findings by code, then issue keys, then message', () => {
    expect(out.errors.length).toBeGreaterThan(5);
    expect(out.findings.length).toBeGreaterThan(2);
    const errorOrder = (a: (typeof out.errors)[number], b: (typeof out.errors)[number]) => compareKeys(a.issueKey, b.issueKey) || a.field.localeCompare(b.field, 'en') || a.code.localeCompare(b.code, 'en');
    expect(out.errors).toEqual([...out.errors].sort(errorOrder));
    const keysOrder = (a: string[], b: string[]) => {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const c = compareKeys(a[i]!, b[i]!);
        if (c !== 0) return c;
      }
      return a.length - b.length;
    };
    const findingOrder = (a: (typeof out.findings)[number], b: (typeof out.findings)[number]) => a.code.localeCompare(b.code, 'en') || keysOrder(a.issueKeys, b.issueKeys) || a.message.localeCompare(b.message, 'en');
    expect(out.findings).toEqual([...out.findings].sort(findingOrder));
  });

  it('G6 counts hold the rows per table under the CoreRows names, and skipped.<name> for rows left out', () => {
    expect(rows.workItem!.length).toBeGreaterThan(0);
    for (const [name, list] of Object.entries(rows)) {
      expect(out.counts[name], `counts.${name}`).toBe(list.length);
    }
    // The book has a Tech Deliverable with a bad ID, one with none, and a duplicate: three deliverables left out.
    expect(out.counts['skipped.deliverable']).toBe(3);
  });

  it('G10 S17 recordCount is the number of Jira issues that gave a record: not people, sprints, stages or other rows made from them', () => {
    const one = normaliseJira(inputFor(['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-60', 'DEMO-40', 'DEMO-43', 'DEMO-38']));
    expect(one.rows.person).toHaveLength(1);
    expect(one.rows.pdlcReview.length).toBeGreaterThan(1);
    expect(one.recordCount).toBe(7);
    const left = normaliseJira(inputFor(['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-83', productIssue()]));
    expect(left.recordCount, 'evidence that was not written does not count, a work product does').toBe(4);
  });

  it('G7 every row satisfies the table\'s NOT NULL columns, check constraints and unique keys', () => {
    expect(rows.deliverable!.length).toBeGreaterThan(0);
    const bad: string[] = [];
    const nul = (v: unknown) => v === undefined || v === null;
    const required: Record<string, string[]> = {
      person: ['id', 'name', 'title', 'roles', 'initials', 'position', 'source'],
      sprint: ['id', 'name', 'index', 'start', 'end', 'position', 'source'],
      pmNode: ['id', 'ref', 'title', 'level', 'position', 'source'],
      deliverable: ['id', 'ref', 'title', 'pdlcStage', 'position', 'source'],
      outcome: ['id', 'ref', 'deliverableId', 'title', 'description', 'position', 'source'],
      acceptanceCriterion: ['id', 'outcomeId', 'text', 'mandatory', 'state', 'position', 'source'],
      workItem: ['key', 'type', 'summary', 'status', 'statusCategory', 'assigneeType', 'created', 'updated', 'labels', 'position', 'source'],
      evidence: ['id', 'kind', 'title', 'deliverableId', 'result', 'sourceSystem', 'sourceRef', 'provenance', 'position', 'source'],
      raidItem: ['id', 'key', 'kind', 'title', 'description', 'deliverableId', 'status', 'created', 'updated', 'position', 'source'],
      dependency: ['id', 'title', 'fromDeliverableId', 'toDeliverableId', 'status', 'critical', 'origin', 'position', 'source'],
      milestone: ['id', 'deliverableId', 'title', 'regulatory', 'status', 'position', 'source'],
      deliverableEpic: ['deliverableId', 'position', 'epicKey'],
      deliverableHub: ['deliverableId', 'position', 'hubId'],
      deliverableCoreSeat: ['deliverableId', 'roleId', 'personId', 'joinedAt'],
      milestoneOutcome: ['milestoneId', 'position', 'outcomeId'],
      milestoneWorkItem: ['milestoneId', 'position', 'workItemKey'],
      pdlcRun: ['id', 'deliverableId', 'currentStage', 'startedAt', 'updatedAt', 'position', 'source'],
      pdlcStageState: ['runId', 'stageId', 'status', 'agentRunIds'],
      pdlcWorkProduct: ['runId', 'stageId', 'position', 'id', 'state'],
      pdlcStageEvidence: ['runId', 'stageId', 'position', 'evidenceId'],
      pdlcReview: ['runId', 'stageId', 'roleId', 'state', 'position'],
      pdlcReviewDecision: ['id', 'runId', 'stageId', 'roleId', 'decision', 'reviewerId', 'decidedAt', 'position'],
      pdlcMove: ['id', 'runId', 'from', 'to', 'direction', 'at', 'actorKind', 'position'],
    };
    for (const [table, columns] of Object.entries(required)) {
      for (const r of rows[table]!) for (const c of columns) if (nul(r[c])) bad.push(`${table} ${String(r.id ?? r.key ?? r.runId ?? r.deliverableId)}: ${c} is null`);
    }
    for (const r of rows.deliverable!) {
      if (!/^TD-[0-9]+$/.test(String(r.ref))) bad.push(`deliverable ${String(r.id)}: ref ${String(r.ref)} fails deliverable_ref_ck`);
      const gov = [r.governanceSetById, r.governanceSetOn, r.advicePersonId, r.adviceMode, r.adviceOn];
      if (nul(r.governanceMode) && gov.some((v) => !nul(v))) bad.push(`deliverable ${String(r.id)}: fails deliverable_governance_ck`);
      const advice = [r.advicePersonId, r.adviceMode, r.adviceOn].map((v) => !nul(v));
      if (advice.some(Boolean) && !advice.every(Boolean)) bad.push(`deliverable ${String(r.id)}: fails deliverable_advice_ck`);
    }
    for (const r of rows.acceptanceCriterion!) {
      if (r.state === 'accepted' && (nul(r.acceptedById) || nul(r.acceptedAt))) bad.push(`criterion ${String(r.id)}: fails acceptance_criterion_state_ck (accepted)`);
      if (r.state === 'rejected' && (nul(r.rejectedById) || nul(r.rejectionReason))) bad.push(`criterion ${String(r.id)}: fails acceptance_criterion_state_ck (rejected)`);
    }
    for (const r of rows.evidence!) {
      if (!nul(r.conditions) !== (r.result === 'conditional')) bad.push(`evidence ${String(r.id)}: fails evidence_conditions_ck`);
    }
    for (const r of rows.pdlcReviewDecision!) {
      if (r.decision === 'returned' && (typeof r.reason !== 'string' || r.reason.trim() === '')) bad.push(`decision ${String(r.id)}: fails pdlc_review_decision_reason_ck`);
    }
    for (const r of rows.pdlcMove!) {
      if (r.direction === 'back' && (typeof r.reason !== 'string' || r.reason.trim() === '')) bad.push(`move ${String(r.id)}: fails pdlc_move_reason_ck`);
      const person = !nul(r.actorPersonId);
      const agent = !nul(r.actorAgentId);
      const identity = !nul(r.actorIdentityId);
      const ok = r.actorKind === 'human' ? person && !agent && !identity : r.actorKind === 'agent' ? !person && agent : r.actorKind === 'system' ? !person && !agent && !identity : false;
      if (!ok) bad.push(`move ${String(r.id)}: fails pdlc_move_actor_ck`);
    }
    // Unique keys: primary keys and the unique constraints of the child tables.
    const unique: Record<string, string[]> = {
      person: ['id'],
      sprint: ['id'],
      pmNode: ['id'],
      deliverable: ['id'],
      outcome: ['id'],
      acceptanceCriterion: ['id'],
      workItem: ['key'],
      evidence: ['id'],
      raidItem: ['id'],
      dependency: ['id'],
      milestone: ['id'],
      pdlcRun: ['id'],
      deliverableEpic: ['epicKey'],
      pdlcMove: ['id'],
      pdlcReviewDecision: ['id'],
    };
    const compositeKeys: Record<string, string[]> = {
      deliverableEpic: ['deliverableId', 'position'],
      deliverableHub: ['deliverableId', 'position'],
      deliverableCoreSeat: ['deliverableId', 'roleId'],
      milestoneOutcome: ['milestoneId', 'position'],
      milestoneWorkItem: ['milestoneId', 'position'],
      pdlcStageState: ['runId', 'stageId'],
      pdlcWorkProduct: ['runId', 'stageId', 'position'],
      pdlcStageEvidence: ['runId', 'stageId', 'position'],
      pdlcReview: ['runId', 'stageId', 'roleId'],
      pdlcMove: ['runId', 'position'],
      pdlcReviewDecision: ['runId', 'stageId', 'roleId', 'position'],
    };
    for (const [table, cols] of [...Object.entries(unique), ...Object.entries(compositeKeys)]) {
      const seen = new Set<string>();
      for (const r of rows[table]!) {
        const k = cols.map((c) => String(r[c])).join('|');
        if (seen.has(k)) bad.push(`${table}: duplicate key ${cols.join(',')} = ${k}`);
        seen.add(k);
      }
    }
    expect(bad).toEqual([]);
  });

  it('G8 every foreign key points at a row that exists (the directory counts for people, pods, hubs and agent identities)', () => {
    expect(rows.deliverable!.length).toBeGreaterThan(0);
    const bad: string[] = [];
    const ids = (name: string, col = 'id') => new Set(rows[name]!.map((r) => String(r[col])));
    const people = new Set([...directoryFixture.people.map((p) => p.id), ...ids('person')]);
    const pods = new Set(directoryFixture.pods.map((p) => p.podId));
    const hubs = new Set(directoryFixture.hubs.map((h) => h.id));
    const identities = new Set(directoryFixture.agentIdentities.map((a) => a.id));
    const stageStates = new Set(rows.pdlcStageState!.map((s) => `${String(s.runId)}|${String(s.stageId)}`));
    const reviews = new Set(rows.pdlcReview!.map((s) => `${String(s.runId)}|${String(s.stageId)}|${String(s.roleId)}`));
    const check = (table: string, column: string, target: Set<string>) => {
      for (const r of rows[table]!) {
        const v = r[column];
        if (v !== null && v !== undefined && !target.has(String(v))) bad.push(`${table}.${column} = ${String(v)} (${String(r.id ?? r.key ?? r.runId)}) has no row`);
      }
    };
    check('person', 'hubId', hubs);
    check('pmNode', 'parentId', ids('pmNode'));
    check('pmNode', 'ownerId', people);
    check('deliverable', 'pmNodeId', ids('pmNode'));
    check('deliverable', 'podId', pods);
    for (const c of ['ownerId', 'governanceSetById', 'advicePersonId']) check('deliverable', c, people);
    check('deliverableEpic', 'deliverableId', ids('deliverable'));
    check('deliverableHub', 'deliverableId', ids('deliverable'));
    check('deliverableHub', 'hubId', hubs);
    check('deliverableCoreSeat', 'deliverableId', ids('deliverable'));
    check('deliverableCoreSeat', 'personId', people);
    check('outcome', 'deliverableId', ids('deliverable'));
    check('outcome', 'acceptanceOwnerId', people);
    check('acceptanceCriterion', 'outcomeId', ids('outcome'));
    for (const c of ['acceptedById', 'rejectedById']) check('acceptanceCriterion', c, people);
    check('workItem', 'podId', pods);
    check('workItem', 'hubId', hubs);
    check('workItem', 'sprintId', ids('sprint'));
    check('evidence', 'deliverableId', ids('deliverable'));
    check('evidence', 'recordedById', people);
    check('raidItem', 'deliverableId', ids('deliverable'));
    check('raidItem', 'ownerId', people);
    for (const c of ['fromDeliverableId', 'toDeliverableId']) check('dependency', c, ids('deliverable'));
    for (const c of ['fromHubId', 'toHubId']) check('dependency', c, hubs);
    check('milestone', 'deliverableId', ids('deliverable'));
    check('milestoneOutcome', 'milestoneId', ids('milestone'));
    check('milestoneOutcome', 'outcomeId', ids('outcome'));
    check('milestoneWorkItem', 'milestoneId', ids('milestone'));
    check('pdlcRun', 'deliverableId', ids('deliverable'));
    check('pdlcStageState', 'runId', ids('pdlcRun'));
    check('pdlcStageEvidence', 'evidenceId', ids('evidence'));
    for (const r of rows.pdlcStageEvidence!) if (!stageStates.has(`${String(r.runId)}|${String(r.stageId)}`)) bad.push(`stage evidence ${String(r.evidenceId)} has no stage state`);
    for (const r of rows.pdlcReview!) {
      if (!stageStates.has(`${String(r.runId)}|${String(r.stageId)}`)) bad.push(`review ${String(r.runId)}|${String(r.stageId)} has no stage state`);
    }
    check('pdlcReview', 'reviewerId', people);
    for (const r of rows.pdlcReviewDecision!) {
      if (!reviews.has(`${String(r.runId)}|${String(r.stageId)}|${String(r.roleId)}`)) bad.push(`decision ${String(r.id)} has no review`);
    }
    check('pdlcReviewDecision', 'reviewerId', people);
    check('pdlcMove', 'runId', ids('pdlcRun'));
    check('pdlcMove', 'actorPersonId', people);
    check('pdlcMove', 'actorIdentityId', identities);
    expect(bad).toEqual([]);
  });

  it('G9 an account /user/bulk knows but the directory does not becomes a person row with the Jira display name, and the work points at it', () => {
    // DEMO-37 is assigned to Gus Newcomer: in users.json, not in the directory.
    const one = normaliseJira(inputFor(['DEMO-1', 'DEMO-2', 'DEMO-11', 'DEMO-37']));
    expectRow(
      rowWhere(one.rows.person, 'accountId', ACCT.gus, 'person row'),
      { id: `acct-${ACCT.gus}`, name: 'Gus Newcomer', roles: [], title: '', podId: null, hubId: null, source: 'jira' },
      'person Gus',
    );
    expectRow(rowWhere(one.rows.workItem, 'key', 'DEMO-37', 'work item'), { assigneeType: 'human', assigneeId: `acct-${ACCT.gus}` }, 'work item DEMO-37');
    expect(errorTriples(one)).toEqual([]);
    expect(findingPairs(one)).toEqual([]);
  });
});

