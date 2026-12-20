import { CORE_ROLES, GATE_ROLE, PDLC_STAGES } from '@/lib/config/pdlc';
import { CORE_ROLE_FIELD_NAMES } from '@/lib/jira/template';
import type { JiraIssue, JiraChangelogHistory } from '../types';
import type { CoreRows } from './types';
import { byTime, day, idOf, iso, type Context } from './context';

const stages = PDLC_STAGES.map((s) => s.id);
const indexOf = (meaning?: string) => stages.findIndex((id) => id === meaning);
function reason(c: Context, i: JiraIssue, h: JiraChangelogHistory) {
  const value = c.change(h, 'returnReason')?.toString?.trim();
  if (value) return value;
  c.error(i, 'missing-required', 'returnReason', null);
  return '(no reason recorded in Jira)';
}

/** Replay only mapped moves. A detour through an unknown status cannot advance a gate. */
export function lifecycle(c: Context, i: JiraIssue) {
  const runId = idOf(i);
  const history = c.history(i);
  const moves = history.flatMap((h) => {
    const change = c.change(h, 'status');
    if (!change) return [];
    return [
      { h, from: change.from && c.status(i, 'pdlc', change.from, change.fromString), to: c.status(i, 'pdlc', change.to, change.toString) },
    ];
  });
  const current = c.status(i, 'pdlc');
  let stage = indexOf(moves[0]?.from ?? undefined);
  if (stage < 0) stage = indexOf(moves.find((m) => indexOf(m.to) >= 0)?.to ?? current);
  if (stage < 0 && current === 'closed') stage = stages.length - 1;
  if (stage < 0) {
    c.error(i, 'missing-required', 'pdlcStage');
    return null;
  }
  const states: CoreRows['pdlcStageState'] = stages.map((stageId) => ({
    runId,
    stageId,
    status: 'not-started',
    enteredAt: null,
    exitedAt: null,
    agentRunIds: [],
  }));
  const startedAt = iso(i.fields.created);
  let updatedAt = startedAt;
  function enter(n: number, at: string) {
    Object.assign(states[n]!, { status: 'in-progress', enteredAt: at, exitedAt: null });
  }
  enter(stage, startedAt);
  let position = 0;
  for (const { h, to } of moves) {
    if (!to) continue;
    const at = iso(h.created);
    updatedAt = at;
    const next = indexOf(to);
    if (next < 0 || next === stage) continue;
    const forward = next > stage;
    if (Math.abs(next - stage) > 1) c.finding('DQ2', [i.key], 'skipped a stage between ' + stages[stage] + ' and ' + to);
    const agent = c.agents.get(h.author.accountId);
    const actorPersonId = c.person(h.author);
    c.rows.pdlcMove.push({
      id: 'jira-move-' + h.id,
      runId,
      position: position++,
      from: stages[stage]!,
      to: stages[next]!,
      at,
      direction: forward ? 'forward' : 'back',
      reason: forward ? null : reason(c, i, h),
      actorKind: agent ? 'agent' : actorPersonId ? 'human' : 'system',
      actorPersonId,
      actorAgentId: agent?.agentId ?? null,
      actorIdentityId: agent?.id ?? null,
    });
    Object.assign(states[stage]!, { status: forward ? 'approved' : 'returned', exitedAt: at });
    stage = next;
    enter(stage, at);
  }
  const currentStage = stages[stage]!;
  c.rows.pdlcRun.push({
    id: runId,
    deliverableId: runId,
    source: 'jira',
    position: c.rows.pdlcRun.length,
    currentStage,
    startedAt,
    updatedAt,
  });
  c.rows.pdlcStageState.push(...states);
  const last = (field: string) => history.findLast((h) => c.change(h, field));
  const holders = new Map<string, string>();
  for (const roleId of CORE_ROLES) {
    const key = 'core.' + roleId;
    const personId = c.person(c.raw(i, key));
    if (!personId) continue;
    holders.set(roleId, personId);
    c.rows.deliverableCoreSeat.push({ deliverableId: runId, roleId, personId, joinedAt: day(last(key)?.created ?? startedAt) });
  }
  for (const s of PDLC_STAGES)
    s.reviews.forEach((roleId, position) =>
      c.rows.pdlcReview.push({ runId, stageId: s.id, roleId, position, state: 'not-requested', reviewerId: holders.get(roleId) ?? null }),
    );
  const governanceMode = c.option(i, 'governanceMode', ['standard', 'light']);
  const modeChange = governanceMode && last('governanceMode');
  const advice = c.option(i, 'governanceModeAdvice', ['standard', 'light']);
  const adviceChange = last('governanceModeAdvice');
  const advicePersonId = advice && governanceMode ? c.person(adviceChange?.author) : null;
  if (advice && !advicePersonId) c.error(i, 'missing-required', 'governanceModeAdvice');
  return {
    pdlcStage: currentStage,
    governanceMode,
    governanceSetById: c.person(modeChange?.author),
    governanceSetOn: modeChange ? day(modeChange.created) : null,
    advicePersonId,
    adviceOn: advicePersonId ? day(adviceChange!.created) : null,
    adviceMode: advicePersonId ? advice : null,
  };
}

export function reviewHistory(c: Context) {
  const runs = new Set(c.rows.pdlcRun.map((r) => r.id));
  const bySlot = new Map(c.rows.pdlcReview.map((r) => [[r.runId, r.stageId, r.roleId].join('/'), r]));
  const events: { h: JiraChangelogHistory; issue: JiraIssue; review: CoreRows['pdlcReview'][number] }[] = [];
  const issues = c.issues
    .filter((i) => c.type(i) === 'pdlc-review')
    .sort((a, b) => Date.parse(a.fields.created) - Date.parse(b.fields.created));
  for (const i of issues) {
    const parent = c.parent(i);
    if (!parent || !runs.has(idOf(parent))) {
      c.unresolved(i, 'pdlcReview');
      continue;
    }
    const stage = PDLC_STAGES.find((s) => s.name === c.get(i, 'pdlcStage'));
    const role = CORE_ROLES.find((r) => CORE_ROLE_FIELD_NAMES[r] === c.get(i, 'reviewRole'));
    const review = bySlot.get([idOf(parent), stage?.id, role].join('/'));
    if (!review) {
      c.error(i, 'unknown-option', stage ? 'reviewRole' : 'pdlcStage');
      c.skip('pdlcReview');
      continue;
    }
    const state = c.status(i, 'review');
    review.state = state === 'approved' || state === 'returned' ? state : 'pending';
    for (const h of c.history(i)) if (c.change(h, 'status')) events.push({ h, issue: i, review });
  }
  const decided = new Set<string>();
  const positions = new Map<string, number>();
  for (const { h, issue, review } of events.sort((a, b) => byTime(a.h, b.h))) {
    const { runId, stageId, roleId } = review;
    const prefix = runId + '/' + stageId + '/';
    const key = prefix + roleId;
    const change = c.change(h, 'status')!;
    const decision = c.status(issue, 'review', change.to, change.toString);
    if (decision === 'pending') decided.delete(key);
    if (decision !== 'approved' && decision !== 'returned') continue;
    const reviewerId = c.person(h.author);
    if (!reviewerId) {
      c.error(issue, 'missing-required', 'reviewer');
      continue;
    }
    const required = PDLC_STAGES.find((s) => s.id === stageId)!.reviews;
    if (roleId === GATE_ROLE && required.some((r) => r !== GATE_ROLE && !decided.has(prefix + r)))
      c.finding('DQ7', [issue.key], 'has a gate decision before the required reviews');
    const position = positions.get(key) ?? 0;
    c.rows.pdlcReviewDecision.push({
      id: 'jira-decision-' + h.id,
      runId,
      stageId,
      roleId,
      decision,
      reviewerId,
      position,
      decidedAt: iso(h.created),
      reason: decision === 'returned' ? reason(c, issue, h) : null,
    });
    positions.set(key, position + 1);
    decided.add(key);
  }
}
