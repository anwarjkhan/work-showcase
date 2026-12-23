import { CORE_ROLES, GATE_ROLE, PDLC_STAGES } from '@/lib/config/pdlc';
import { CORE_ROLE_FIELD_NAMES } from '@/lib/jira/template';
import type { JiraIssue, JiraChangelogHistory } from '../types';
import type { CoreRows } from './types';
import { lowerHeldReviews } from './held';
import { blank, day, byTime, idOf, iso, words, type Context } from './context';

const stages = PDLC_STAGES.map((s) => s.id);
const indexOf = (meaning?: string) => stages.findIndex((id) => id === meaning);
function reason(c: Context, i: JiraIssue, h: JiraChangelogHistory) {
  const value = words(c.change(h, 'returnReason'))?.trim();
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
      {
        h,
        from: change.from && c.status(i, 'pdlc', change.from, words(change, 'fromString')),
        to: c.status(i, 'pdlc', change.to ?? null, words(change)),
        toId: change.to,
      },
    ];
  });
  const current = c.status(i, 'pdlc');
  const startedAt = iso(i.fields.created);
  let stage = indexOf(moves[0]?.from ?? undefined);
  // The run starts at creation. When the first status is in no workflow, the first stage starts with the change to it.
  let enteredAt: string | null = startedAt;
  if (stage < 0 && moves.length) {
    const first = moves.find((m) => indexOf(m.to) >= 0);
    stage = indexOf(first?.to);
    enteredAt = first ? iso(first.h.created) : null;
  }
  if (stage < 0) stage = current === 'closed' ? stages.length - 1 : indexOf(current);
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
  const last = moves.at(-1);
  if (last && current && last.to !== current)
    c.finding(
      'DQ9',
      [i.key],
      'has a history that ends at ' + (words(c.change(last.h, 'status')) ?? last.toId) + ' but its status is ' + i.fields.status.name + '. The history decides the stage',
    );
  let updatedAt = startedAt;
  function enter(n: number, at: string | null) {
    Object.assign(states[n]!, { status: 'in-progress', enteredAt: at, exitedAt: null });
  }
  enter(stage, enteredAt);
  let position = 0;
  for (const { h, to } of moves) {
    if (!to) continue;
    const at = iso(h.created);
    updatedAt = at;
    const next = indexOf(to);
    if (next < 0 || next === stage) continue;
    const forward = next > stage;
    if (Math.abs(next - stage) > 1) c.finding('DQ2', [i.key], 'skipped a stage between ' + stages[stage] + ' and ' + to);
    const agent = c.agents.get(h.author?.accountId ?? '');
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
  const latest = (field: string) => history.findLast((h) => c.change(h, field));
  const holders = new Map<string, string>();
  for (const roleId of CORE_ROLES) {
    const key = 'core.' + roleId;
    const personId = c.personIn(i, key);
    if (!personId) continue;
    holders.set(roleId, personId);
    c.rows.deliverableCoreSeat.push({ deliverableId: runId, roleId, personId, joinedAt: day(latest(key)?.created ?? startedAt) });
  }
  for (const s of PDLC_STAGES)
    s.reviews.forEach((roleId, position) =>
      c.rows.pdlcReview.push({ runId, stageId: s.id, roleId, position, state: 'not-requested', reviewerId: holders.get(roleId) ?? null }),
    );
  const governanceMode = c.option(i, 'governanceMode', ['standard', 'light']);
  const modeChange = governanceMode && latest('governanceMode');
  const advice = c.option(i, 'governanceModeAdvice', ['standard', 'light']);
  const adviceChange = latest('governanceModeAdvice');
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
  type Event = { issue: JiraIssue; review: CoreRows['pdlcReview'][number]; h?: JiraChangelogHistory };
  const events: Event[] = [];
  const issues = c.issues
    .filter((i) => c.type(i) === 'pdlc-review')
    .sort((a, b) => Date.parse(a.fields.created) - Date.parse(b.fields.created));
  const currentStage = new Map(c.rows.pdlcRun.map((r) => [r.id, r.currentStage]));
  /** When a person last changed each issue behind a slot (or when it was created), and whether that return stands. */
  const settled = new Map<Event['review'], { issue: JiraIssue; at: number; returned: boolean }[]>();
  /** An unreadable review may be a new round. An approval it may replace no longer counts, and the app shows it as pending. */
  function doubt(i: JiraIssue, runId: string, stageId: string | undefined, roleId: string | undefined) {
    const open = c.rows.pdlcReview.filter(
      (r) => r.runId === runId && r.state === 'approved' && r.stageId === (stageId ?? currentStage.get(runId)) && (!roleId || r.roleId === roleId),
    );
    if (!open.length || c.status(i, 'review') === 'approved') return;
    for (const r of open) r.state = 'pending';
    c.finding('DQ11', [i.key], 'is a review whose stage and role cannot both be read, so the approvals it may replace are shown as pending');
  }
  function read(i: JiraIssue) {
    const parent = c.parent(i);
    if (!parent || !runs.has(idOf(parent))) {
      c.unresolved(i, 'pdlcReview');
      return;
    }
    const stage = PDLC_STAGES.find((s) => s.name === c.get(i, 'pdlcStage'));
    const role = CORE_ROLES.find((r) => CORE_ROLE_FIELD_NAMES[r] === c.get(i, 'reviewRole'));
    const review = bySlot.get([idOf(parent), stage?.id, role].join('/'));
    if (!review) {
      const empty = (['pdlcStage', 'reviewRole'] as const).filter((k) => blank(c.raw(i, k)));
      for (const k of empty) c.error(i, 'missing-required', k);
      if (!empty.length) c.error(i, 'unknown-option', stage ? 'reviewRole' : 'pdlcStage');
      c.skip('pdlcReview');
      doubt(i, idOf(parent), stage?.id, role);
      return;
    }
    const state = c.status(i, 'review');
    const decision = state === 'approved' || state === 'returned' ? state : 'pending';
    // A decision is a person's. Automation, an agent or a gap in the history does not decide a gate.
    const decider = decision !== 'pending' && c.person(c.decision(i)?.author);
    const changes = c.history(i).filter((h) => c.change(h, 'status'));
    const byPerson = changes.findLast((h) => c.person(h.author));
    const last = byPerson && c.change(byPerson, 'status')!;
    const refused = !!last && c.status(i, 'review', last.to ?? null, words(last)) === 'returned';
    if (refused && !decider)
      c.error(i, 'missing-required', 'reviewer', null, 'was returned by a person and then changed by an account that is not one, so the return stands');
    else if (decision !== 'pending' && !decider)
      c.error(i, 'missing-required', 'reviewer', null, 'is ' + i.fields.status.name + ' but its history names no person who decided it, so the review stays pending');
    review.state = decider ? decision : refused ? 'returned' : 'pending';
    settled.set(review, [
      ...(settled.get(review) ?? []),
      { issue: i, at: Date.parse(byPerson?.created ?? i.fields.created), returned: review.state === 'returned' },
    ]);
    c.used.add(i.id);
    events.push({ issue: i, review }, ...changes.map((h) => ({ h, issue: i, review })));
  }
  for (const i of issues) c.attempt(i, () => read(i));
  // A Review issue that cannot be read at all may be a new round too.
  for (const i of c.dropped.values())
    if (!c.index.has(i.id) && c.type(i) === 'pdlc-review') {
      const parent = c.parent(i);
      if (!parent || !runs.has(idOf(parent))) continue;
      const stage = PDLC_STAGES.find((s) => s.name === c.get(i, 'pdlcStage'));
      const role = CORE_ROLES.find((r) => CORE_ROLE_FIELD_NAMES[r] === c.get(i, 'reviewRole'));
      c.attempt(i, () => doubt(i, idOf(parent), stage?.id, role));
    }
  // The issue created last decides the state, unless the last thing a person did on any of them was to return an older one.
  for (const [review, list] of settled) {
    const newest = list.at(-1)!;
    const last = list.reduce((a, e) => (e.at >= a.at ? e : a));
    const refusal = last.returned ? last : undefined;
    if (!refusal || review.state === 'returned') continue;
    review.state = 'returned';
    c.finding('DQ11', [refusal.issue.key, newest.issue.key], 'are reviews of one stage and role, and the last thing a person did was to return the older one, so the review is returned');
  }
  const decided = new Set<string>();
  const positions = new Map<string, number>();
  const timeOf = (e: Event) => Date.parse(e.h?.created ?? e.issue.fields.created);
  const order = (a: Event, b: Event) => timeOf(a) - timeOf(b) || (a.h && b.h ? byTime(a.h, b.h) : Number(!!a.h) - Number(!!b.h));
  function replay({ h, issue, review }: Event) {
    const { runId, stageId, roleId } = review;
    const prefix = runId + '/' + stageId + '/';
    const key = prefix + roleId;
    // Another round begins when its review issue is opened, or when a review goes back to pending.
    decided.delete(key);
    if (!h) return;
    const change = c.change(h, 'status')!;
    const decision = c.status(issue, 'review', change.to ?? null, words(change));
    if (decision !== 'approved' && decision !== 'returned') return;
    const reviewerId = c.person(h.author);
    if (!reviewerId) {
      c.error(issue, 'missing-required', 'reviewer', null, 'was ' + words(change) + ' by an account that is not a person, so that decision does not count');
      return;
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
  for (const e of events.sort(order)) c.attempt(e.issue, () => replay(e));
  // A slot held after a purge shows no better than it did before it (packet 13, 6.4).
  lowerHeldReviews(c.rows, c.input.heldSlots);
}
