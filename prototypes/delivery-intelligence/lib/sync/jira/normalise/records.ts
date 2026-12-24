import { PDLC_STAGES } from '@/lib/config/pdlc';
import { CUSTOM_FIELDS } from '@/lib/jira/template';
import type { JiraIssue } from '../types';
import type { EvidenceKind, SourceSystemId } from '@/lib/types';
import { blank, day, entity, idOf, iso, text, validInstant, type Context } from './context';
import type { work } from './work';

function criterion(c: Context, i: JiraIssue, outcomeId: string) {
  const base = { ...entity(i), outcomeId, text: c.title(i), mandatory: checked(c.raw(i, 'mandatory')) };
  const state = c.status(i, 'criterion');
  const transition = c.decision(i);
  if (state === 'accepted') {
    const value = c.raw(i, 'acceptedBy');
    const acceptedById = c.person(value ?? transition?.author);
    if (value && !acceptedById) c.error(i, 'agent-cannot-accept', 'acceptedBy');
    else if (!acceptedById || !transition) c.error(i, 'missing-required', 'acceptedBy');
    else return { ...base, state, acceptedById, acceptedAt: iso(transition.created) } as const;
  } else if (state === 'rejected') {
    const rejectionReason = c.get(i, 'rejectionReason');
    const rejectedById = c.person(transition?.author);
    if (transition && !rejectedById) c.error(i, 'agent-cannot-accept', 'rejectedBy');
    else if (!rejectionReason || !rejectedById) c.error(i, 'missing-required', 'rejectionReason');
    else return { ...base, state, rejectionReason, rejectedById } as const;
  }
  return { ...base, state: 'open' } as const;
}

function checked(v: unknown) {
  return Array.isArray(v) ? v.length > 0 : v === true;
}
const evidenceKinds = CUSTOM_FIELDS.find((f) => f.key === 'evidenceKind')!.options as readonly EvidenceKind[];
const sources = CUSTOM_FIELDS.find((f) => f.key === 'sourceSystem')!.options as readonly SourceSystemId[];
const keys = (issues: JiraIssue[]) => issues.map((v) => v.key).join(', ');

/** An option the record should have. A value that is not in the list is reported by `option`; an empty one here. */
function expected<const T extends string>(c: Context, i: JiraIssue, k: string, allowed: readonly T[]): T | null {
  if (blank(c.raw(i, k))) c.error(i, 'missing-required', k);
  return c.option(i, k, allowed);
}

/** Links the record could not use. Nothing that a person linked disappears without a word. */
function reportLinks(c: Context, i: JiraIssue, name: string, unused: JiraIssue[], about?: string) {
  const outside = c.outside(i, name);
  if (outside.length)
    c.error(i, 'out-of-scope', name, outside.join(', '), about ?? 'has ' + name + ' links outside the projects the sync reads: ' + outside.join(', '));
  if (unused.length) c.error(i, 'unused-link', name, keys(unused), 'has ' + name + ' links that are not used: ' + keys(unused));
}

export function records(c: Context, w: ReturnType<typeof work>) {
  const { rows } = c;
  const outcomes = new Map<string, (typeof rows.outcome)[number]>();

  function outcome(i: JiraIssue) {
    const deliverableId = w.resolve(i);
    if (!deliverableId) {
      c.unresolved(i, 'outcome');
      return;
    }
    const given = c.raw(i, 'weight');
    // Without a weight there is no weighted acceptance. A 0 here would hide that (N73).
    const weight = typeof given === 'number' && Number.isFinite(given) && given >= 0 ? given : null;
    if (weight === null) c.error(i, given == null ? 'missing-required' : 'out-of-range', 'weight');
    const row = {
      ...entity(i),
      deliverableId,
      ref: i.key,
      title: c.title(i),
      description: text(i.fields.description) ?? '',
      weight,
      reportedStatus: expected(c, i, 'outcomeStatus', ['on-track', 'at-risk', 'off-track', 'complete']),
      acceptanceOwnerId: c.person(i.fields.assignee),
      dueDate: c.date(i, 'dueDate'),
    };
    rows.outcome.push(row);
    outcomes.set(i.id, row);
  }

  function raidItem(i: JiraIssue) {
    const deliverableId = w.resolve(i);
    if (!deliverableId) {
      c.unresolved(i, 'raidItem');
      return;
    }
    const status = c.status(i, 'risk');
    rows.raidItem.push({
      ...entity(i),
      title: c.title(i),
      deliverableId,
      key: i.key,
      description: text(i.fields.description) ?? '',
      ownerId: c.person(i.fields.assignee),
      severity: c.option(i, 'severity', ['low', 'medium', 'high', 'critical']),
      // Without a kind it may be a risk, so it is shown as one.
      kind: expected(c, i, 'raidKind', ['risk', 'assumption', 'issue', 'dependency']) ?? 'risk',
      status: status === 'closed' || status === 'mitigating' ? status : 'open',
      created: iso(i.fields.created),
      updated: iso(i.fields.updated),
      mitigationDue: c.date(i, 'dueDate'),
    });
  }

  function milestone(i: JiraIssue) {
    const deliverableId = w.resolve(i);
    if (!deliverableId) {
      c.unresolved(i, 'milestone');
      return;
    }
    if (blank(i.fields.duedate)) c.error(i, 'missing-required', 'dueDate', null);
    const status = c.status(i, 'milestone');
    const milestoneId = idOf(i);
    rows.milestone.push({
      ...entity(i),
      title: c.title(i),
      deliverableId,
      date: c.date(i, 'dueDate'),
      regulatory: checked(c.raw(i, 'regulatory')),
      status: status === 'met' || status === 'missed' ? status : 'planned',
    });
    let itemPos = 0,
      outcomePos = 0;
    const targets = c.links(i, 'Delivers');
    for (const target of targets) {
      if (outcomes.has(target.id)) rows.milestoneOutcome.push({ milestoneId, outcomeId: idOf(target), position: outcomePos++ });
      if (w.workById.has(target.id)) rows.milestoneWorkItem.push({ milestoneId, workItemKey: target.key, position: itemPos++ });
    }
    reportLinks(
      c,
      i,
      'Delivers',
      // An Outcome that was left out has its own error (C21).
      targets.filter((t) => c.type(t) !== 'outcome' && !w.workById.has(t.id)),
      targets.length ? undefined : 'delivers only work outside the projects the sync reads: ' + c.outside(i, 'Delivers').join(', '),
    );
  }

  function dependency(i: JiraIssue) {
    const links = Array.isArray(i.fields.issuelinks) ? i.fields.issuelinks : [];
    const absent = ['Provides', 'Needs'].filter((name) => !links.some((l) => l?.type?.name === name));
    if (absent.length) {
      for (const name of absent) c.error(i, 'missing-link', name);
      c.skip('dependency');
      return;
    }
    /** One deliverable at each end: the first by key. */
    const end = (name: string) => {
      const targets = c.links(i, name);
      const used = targets.find((t) => c.type(t) === 'tech-deliverable');
      reportLinks(
        c,
        i,
        name,
        targets.filter((t) => t !== used),
      );
      return used;
    };
    const from = end('Provides');
    const to = end('Needs');
    const fromDeliverableId = from && w.byId.get(from.id);
    const toDeliverableId = to && w.byId.get(to.id);
    if (!fromDeliverableId || !toDeliverableId) {
      c.unresolved(i, 'dependency');
      return;
    }
    if (from === to) {
      c.error(i, 'self-dependency', 'Needs', from.key, 'says that ' + from.key + ' depends on itself, so it was left out');
      c.skip('dependency');
      return;
    }
    const needBy = c.date(i, 'needBy'),
      committed = c.date(i, 'committed');
    const mapped = c.status(i, 'dependency');
    const status =
      mapped === 'blocked' || mapped === 'delivered'
        ? mapped
        : needBy && day(c.input.runAt) > needBy
          ? 'late'
          : needBy && committed && committed > needBy
            ? 'at-risk'
            : 'on-track';
    const resolved = c.resolution(i);
    if (resolved && status !== 'delivered')
      c.error(i, 'unexpected-value', 'resolutiondate', i.fields.resolutiondate, 'has a resolution date but is not delivered. The date is not used');
    rows.dependency.push({
      ...entity(i),
      title: c.title(i),
      fromDeliverableId,
      toDeliverableId,
      fromHubId: w.hubs.get(fromDeliverableId) ?? null,
      toHubId: w.hubs.get(toDeliverableId) ?? null,
      needBy,
      committed,
      critical: checked(c.raw(i, 'critical')),
      status,
      origin: 'reported',
      deliveredOn: status === 'delivered' && resolved ? resolved.slice(0, 10) : null,
    });
  }

  const evidencePositions = new Map<string, number>();
  /** The deliverable of a linked or parent record: of an Outcome that was written, or through the Epic or the parent. */
  const deliverableOf = (t: JiraIssue) => outcomes.get(t.id)?.deliverableId ?? w.resolve(t);
  function evidence(i: JiraIssue) {
    const links = c.links(i, 'Evidences');
    const items = links.filter((t) => w.workById.has(t.id));
    const results = links.filter((t) => outcomes.has(t.id));
    const parent = c.parent(i);
    // The parent decides. With a parent that was not written, a link must not move the evidence elsewhere (C7).
    const deliverableId = i.fields.parent ? parent && deliverableOf(parent) : [...items, ...results].map(deliverableOf).find(Boolean);
    if (!deliverableId) {
      c.unresolved(i, 'evidence');
      return;
    }
    const ref = w.refs.get(deliverableId);
    const elsewhere = [...items, ...results].filter((t) => {
      const own = deliverableOf(t);
      return own ? own !== deliverableId : (w.refOf(t) ?? ref) !== ref;
    });
    const item = items.find((t) => !elsewhere.includes(t));
    const outcome = results.find((t) => !elsewhere.includes(t));
    if (elsewhere.length)
      c.error(i, 'conflicting-link', 'Evidences', keys(elsewhere), 'has Evidences links into another deliverable, which are not used: ' + keys(elsewhere));
    reportLinks(
      c,
      i,
      'Evidences',
      links.filter((t) => t !== item && t !== outcome && !elsewhere.includes(t) && !(c.type(t) === 'outcome' && !outcomes.has(t.id))),
    );
    const kind = expected(c, i, 'evidenceKind', evidenceKinds);
    let result = expected(c, i, 'evidenceResult', ['pass', 'conditional', 'fail', 'pending']);
    const sourceSystem = expected(c, i, 'sourceSystem', sources);
    const sourceRef = c.get(i, 'sourceRef');
    if (!sourceRef) c.error(i, 'missing-required', 'sourceRef');
    const given = c.raw(i, 'observedAt');
    const observed = c.get(i, 'observedAt');
    if (!validInstant(observed)) c.error(i, blank(given) ? 'missing-required' : 'invalid-date', 'observedAt');
    const stage = c.get(i, 'pdlcStage');
    const stageId = PDLC_STAGES.find((s) => s.name === stage)?.id ?? null;
    if (!stageId && !blank(c.raw(i, 'pdlcStage'))) c.error(i, 'unknown-option', 'pdlcStage');
    if (!kind || !result || !sourceSystem || !sourceRef) {
      c.skip('evidence');
      return;
    }
    const conditions = result === 'conditional' ? c.get(i, 'evidenceConditions') : null;
    if (result === 'conditional' && !conditions) {
      result = 'pending';
      c.error(i, 'missing-required', 'evidenceConditions');
    }
    rows.evidence.push({
      ...entity(i),
      title: c.title(i),
      kind,
      result,
      sourceSystem,
      sourceRef,
      observedAt: validInstant(observed) ? iso(observed) : null,
      recordedById: c.person(i.fields.reporter),
      provenance: 'reported',
      conditions,
      stageId,
      deliverableId,
      workItemKey: item?.key ?? null,
      outcomeId: outcome ? idOf(outcome) : null,
    });
    if (stageId) {
      const key = deliverableId + '/' + stageId;
      const position = evidencePositions.get(key) ?? 0;
      rows.pdlcStageEvidence.push({ runId: deliverableId, stageId, position, evidenceId: idOf(i) });
      evidencePositions.set(key, position + 1);
    }
  }

  function acceptanceCriterion(i: JiraIssue) {
    const outcome = outcomes.get(i.fields.parent?.id ?? '');
    if (!outcome) c.unresolved(i, 'acceptanceCriterion');
    else rows.acceptanceCriterion.push(criterion(c, i, outcome.id));
  }

  for (const i of c.issues) if (c.type(i) === 'outcome') c.attempt(i, () => outcome(i));
  const readers: Record<string, (i: JiraIssue) => void> = { 'acceptance-criterion': acceptanceCriterion, raid: raidItem, milestone, dependency, evidence };
  for (const i of c.issues) {
    const read = readers[c.type(i) ?? ''];
    if (read) c.attempt(i, () => read(i));
  }
}
