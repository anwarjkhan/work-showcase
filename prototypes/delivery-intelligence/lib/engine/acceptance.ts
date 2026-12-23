/**
 * Measure 2, accepted outcomes. An outcome is accepted only when every
 * mandatory acceptance is accepted by a named human AND a passing
 * business-acceptance evidence record with a date exists for it, with no failing
 * record after it or with no date. An outcome with
 * no reported status is never accepted. Work completion and readiness play no
 * part. The deliverable figure is accepted weight / total weight, and it is not
 * computable when any outcome has no weight.
 */
import { terms } from '@/lib/config/terminology';
import type { AcceptedOutcomes, Computable, Outcome, OutcomeAcceptance, Reason } from '@/lib/types';
import type { EngineContext } from './context';
import { latestRecord } from './evidence';
import { evidenceKindLabel, lowerFirst, plural, quote } from './messages';
import { computable, notComputable, toPercent } from './util';

/** True when `personId` names a known human (agents are never people). */
export function isNamedHuman(ctx: EngineContext, personId: string | null): personId is string {
  return personId !== null && ctx.idx.people.has(personId) && !ctx.idx.agentIdentities.has(personId);
}

export function outcomeAcceptance(ctx: EngineContext, outcome: Outcome): OutcomeAcceptance {
  const criteria = ctx.idx.criteriaByOutcome.get(outcome.id) ?? [];
  const mandatory = criteria.filter((c) => c.mandatory);
  const acceptedByHuman = mandatory.filter((c) => c.state === 'accepted' && isNamedHuman(ctx, c.acceptedById));
  const records = (ctx.evidenceByDeliverable.get(outcome.deliverableId) ?? []).filter(
    (e) => e.kind === 'business-acceptance' && ctx.resolveOutcome(e.outcomeId)?.id === outcome.id,
  );
  const passes = records.filter((e) => e.result === 'pass');
  // A pass with no date cannot be called current, so it proves nothing yet.
  const businessEvidence = passes.filter((e) => e.observedAt !== null);

  const reasons: Reason[] = [];
  const outcomeRef = { kind: 'outcome', id: outcome.id } as const;
  if (mandatory.length === 0) {
    reasons.push({
      code: 'no-mandatory-criteria',
      message: `${terms.hierarchy.outcome} ${quote(outcome.title)} has no mandatory acceptances, so acceptance cannot be shown.`,
      refs: [outcomeRef],
    });
  } else if (acceptedByHuman.length < mandatory.length) {
    const outstanding = mandatory.filter((c) => !acceptedByHuman.includes(c));
    const unnamed = outstanding.filter((c) => c.state === 'accepted');
    reasons.push({
      code: 'criteria-not-accepted',
      message:
        (mandatory.length === 1
          ? 'The mandatory acceptance is not accepted by a named person'
          : `${acceptedByHuman.length} of ${mandatory.length} mandatory acceptances are accepted by a named person`) +
        (unnamed.length > 0 ? `; ${unnamed.length} marked accepted without a named person` : '') +
        '.',
      refs: outstanding.map((c) => ({ kind: 'criterion', id: c.id })),
    });
  }
  if (businessEvidence.length === 0) {
    reasons.push({
      code: 'no-business-acceptance',
      message: passes.length
        ? `The ${evidenceKindLabel('business-acceptance')} record for ${quote(outcome.title)} has no date, so it does not count as passing.`
        : `No passing ${evidenceKindLabel('business-acceptance')} record is held for ${quote(outcome.title)}.`,
      refs: [outcomeRef, ...passes.map((e) => ({ kind: 'evidence' as const, id: e.id }))],
    });
  }
  const latest = latestRecord(records);
  if (businessEvidence.length > 0 && latest?.result === 'fail') {
    reasons.push({
      code: 'business-acceptance-failed',
      message: `A failing ${evidenceKindLabel('business-acceptance')} record for ${quote(outcome.title)} ${latest.observedAt ? 'is later than the passing one' : 'has no date, so nothing shows it was cleared'}.`,
      refs: [outcomeRef, { kind: 'evidence', id: latest.id }],
    });
  }
  if (outcome.reportedStatus === null) {
    reasons.push({
      code: 'status-not-recorded',
      message: `The status of ${quote(outcome.title)} is not recorded, so it does not count as accepted.`,
      refs: [outcomeRef],
    });
  }

  return {
    outcomeId: outcome.id,
    accepted: reasons.length === 0,
    mandatoryCount: mandatory.length,
    mandatoryAccepted: acceptedByHuman.length,
    businessAcceptanceEvidenceIds: businessEvidence.map((e) => e.id),
    reasons,
  };
}

/** One missing weight makes every share of the total unknown. Leaving the outcome out would hide it. */
export function missingWeight(missing: number): Computable<AcceptedOutcomes> {
  const detail = `${plural(missing, 'outcome')} ${missing === 1 ? 'has' : 'have'} no weight.`;
  return { computable: false, reason: 'missing-weight', detail, missing };
}

/** Accepted weight / total weight over a set of outcomes. */
export function acceptedOutcomesOf(
  outcomes: readonly Outcome[],
  acceptance: ReadonlyMap<string, OutcomeAcceptance>,
): Computable<AcceptedOutcomes> {
  if (outcomes.length === 0) return notComputable('no-outcomes', `No ${lowerFirst(terms.hierarchy.outcome)}s are recorded.`);
  const missing = outcomes.filter((o) => o.weight === null).length;
  if (missing > 0) return missingWeight(missing);
  let acceptedCount = 0;
  let acceptedWeight = 0;
  let totalWeight = 0;
  const list: OutcomeAcceptance[] = [];
  for (const o of outcomes) {
    const a = acceptance.get(o.id);
    if (!a) continue;
    list.push(a);
    const weight = o.weight !== null && Number.isFinite(o.weight) ? Math.max(0, o.weight) : 0;
    totalWeight += weight;
    if (a.accepted) {
      acceptedCount++;
      acceptedWeight += weight;
    }
  }
  if (totalWeight === 0) {
    return notComputable('zero-weight', `All ${plural(outcomes.length, 'outcome')} have zero weight.`);
  }
  const ratio = acceptedWeight / totalWeight;
  return computable({ acceptedCount, totalCount: list.length, acceptedWeight, totalWeight, ratio, percent: toPercent(ratio), outcomes: list });
}
