import { PDLC_STAGES } from '@/lib/config/pdlc';
import { CUSTOM_FIELDS } from '@/lib/jira/template';
import type { JiraIssue } from '../types';
import type { EvidenceKind, SourceSystemId } from '@/lib/types';
import { day, entity, idOf, iso, text, validInstant, type Context } from './context';
import type { work } from './work';

function criterion(c: Context, i: JiraIssue, outcomeId: string) {
  const base = { ...entity(i), outcomeId, text: i.fields.summary.trim(), mandatory: checked(c.raw(i, 'mandatory')) };
  const state = c.status(i, 'criterion');
  const transition = c.history(i).findLast((h) => c.change(h, 'status')?.to === i.fields.status.id);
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

export function records(c: Context, w: ReturnType<typeof work>) {
  const { rows } = c;
  const outcomes = new Map<string, (typeof rows.outcome)[number]>();
  for (const i of c.issues) {
    if (c.type(i) !== 'outcome') continue;
    const deliverableId = w.resolve(i);
    if (!deliverableId) {
      c.unresolved(i, 'outcome');
      continue;
    }
    const weight = c.raw(i, 'weight');
    if (weight == null) c.error(i, 'missing-required', 'weight');
    const reportedStatus = c.option(i, 'outcomeStatus', ['on-track', 'at-risk', 'off-track', 'complete']);
    if (!reportedStatus) {
      if (!c.get(i, 'outcomeStatus')) c.error(i, 'missing-required', 'outcomeStatus');
      c.skip('outcome');
      continue;
    }
    const row = {
      ...entity(i),
      deliverableId,
      ref: i.key,
      title: i.fields.summary.trim(),
      description: text(i.fields.description) ?? '',
      weight: typeof weight === 'number' ? weight : 0,
      reportedStatus,
      acceptanceOwnerId: c.person(i.fields.assignee),
      dueDate: c.date(i, 'dueDate'),
    };
    outcomes.set(i.id, row);
    rows.outcome.push(row);
  }
  const evidencePositions = new Map<string, number>();
  for (const i of c.issues) {
    const f = i.fields;
    const title = f.summary.trim();
    switch (c.type(i)) {
      case 'acceptance-criterion': {
        const outcome = outcomes.get(f.parent?.id ?? '');
        if (!outcome) c.unresolved(i, 'acceptanceCriterion');
        else rows.acceptanceCriterion.push(criterion(c, i, outcome.id));
        break;
      }
      case 'raid': {
        const deliverableId = w.resolve(i);
        if (!deliverableId) {
          c.unresolved(i, 'raidItem');
          break;
        }
        const status = c.status(i, 'risk');
        const kind = c.option(i, 'raidKind', ['risk', 'assumption', 'issue', 'dependency']);
        if (!kind) {
          if (!c.get(i, 'raidKind')) c.error(i, 'missing-required', 'raidKind');
          c.skip('raidItem');
          break;
        }
        rows.raidItem.push({
          ...entity(i),
          title,
          deliverableId,
          key: i.key,
          description: text(f.description) ?? '',
          ownerId: c.person(f.assignee),
          severity: c.option(i, 'severity', ['low', 'medium', 'high', 'critical']),
          kind,
          status: status === 'closed' || status === 'mitigating' ? status : 'open',
          created: iso(f.created),
          updated: iso(f.updated),
          mitigationDue: c.date(i, 'dueDate'),
        });
        break;
      }
      case 'milestone': {
        const deliverableId = w.resolve(i);
        if (!deliverableId) {
          c.unresolved(i, 'milestone');
          break;
        }
        const date = c.date(i, 'dueDate');
        if (!date) {
          if (!f.duedate) c.error(i, 'missing-required', 'dueDate');
          c.skip('milestone');
          break;
        }
        const status = c.status(i, 'milestone');
        const milestoneId = idOf(i);
        rows.milestone.push({
          ...entity(i),
          title,
          deliverableId,
          date,
          regulatory: checked(c.raw(i, 'regulatory')),
          status: status === 'met' || status === 'missed' ? status : 'planned',
        });
        let itemPos = 0,
          outcomePos = 0;
        for (const target of c.links(i, 'Delivers')) {
          if (outcomes.has(target.id)) rows.milestoneOutcome.push({ milestoneId, outcomeId: idOf(target), position: outcomePos++ });
          if (w.workById.has(target.id)) rows.milestoneWorkItem.push({ milestoneId, workItemKey: target.key, position: itemPos++ });
        }
        break;
      }
      case 'dependency': {
        const link = (name: string) => (f.issuelinks ?? []).some((l) => l.type.name === name);
        if (!link('Needs') || !link('Provides')) {
          for (const name of ['Provides', 'Needs']) if (!link(name)) c.error(i, 'missing-link', name);
          c.skip('dependency');
          break;
        }
        const fromDeliverableId = w.byId.get(c.links(i, 'Provides')[0]?.id ?? '');
        const toDeliverableId = w.byId.get(c.links(i, 'Needs')[0]?.id ?? '');
        if (!fromDeliverableId || !toDeliverableId) {
          c.unresolved(i, 'dependency');
          break;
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
        rows.dependency.push({
          ...entity(i),
          title,
          fromDeliverableId,
          toDeliverableId,
          fromHubId: w.hubs.get(fromDeliverableId)!,
          toHubId: w.hubs.get(toDeliverableId)!,
          needBy,
          committed,
          critical: checked(c.raw(i, 'critical')),
          status,
          origin: 'reported',
          deliveredOn: c.resolution(i)?.slice(0, 10) ?? null,
        });
        break;
      }
      case 'evidence': {
        const links = c.links(i, 'Evidences');
        const item = links.find((t) => w.workById.has(t.id));
        const outcome = links.map((t) => outcomes.get(t.id)).find(Boolean);
        const deliverableId = w.resolve(i) ?? (item && w.resolve(item)) ?? outcome?.deliverableId;
        if (!deliverableId) {
          c.unresolved(i, 'evidence');
          break;
        }
        const kind = c.option(i, 'evidenceKind', evidenceKinds);
        let result = c.option(i, 'evidenceResult', ['pass', 'conditional', 'fail', 'pending']);
        const sourceSystem = c.option(i, 'sourceSystem', sources);
        const sourceRef = c.get(i, 'sourceRef');
        const observed = c.get(i, 'observedAt');
        if (!kind || !result || !sourceSystem || !sourceRef || !observed) {
          for (const k of ['evidenceKind', 'evidenceResult', 'sourceSystem', 'sourceRef', 'observedAt'])
            if (!c.get(i, k)) c.error(i, 'missing-required', k);
          c.skip('evidence');
          break;
        }
        if (!validInstant(observed)) {
          c.error(i, 'invalid-date', 'observedAt');
          c.skip('evidence');
          break;
        }
        const conditions = result === 'conditional' ? c.get(i, 'evidenceConditions') : null;
        if (result === 'conditional' && !conditions) {
          result = 'pending';
          c.error(i, 'missing-required', 'evidenceConditions');
        }
        const stageId = PDLC_STAGES.find((s) => s.name === c.get(i, 'pdlcStage'))?.id ?? null;
        if (!stageId && c.get(i, 'pdlcStage')) c.error(i, 'unknown-option', 'pdlcStage');
        rows.evidence.push({
          ...entity(i),
          title,
          kind,
          result,
          sourceSystem,
          sourceRef,
          observedAt: iso(observed),
          recordedById: c.person(f.reporter),
          provenance: 'reported',
          conditions,
          stageId,
          deliverableId,
          workItemKey: item?.key ?? null,
          outcomeId: outcome?.id ?? null,
        });
        if (stageId) {
          const key = deliverableId + '/' + stageId;
          const position = evidencePositions.get(key) ?? 0;
          rows.pdlcStageEvidence.push({ runId: deliverableId, stageId, position, evidenceId: idOf(i) });
          evidencePositions.set(key, position + 1);
        }
        break;
      }
    }
  }
}
