/**
 * Evidence-based RAG, always shown beside the reported RAG and never replacing it.
 *   Red      any critical finding, or a missed committed date
 *   Amber    any high finding, or stale data (reported status older than the stale window)
 *   Unknown  too little data to say Green (no story-level work or no evidence at all)
 *   Green    otherwise
 * A known problem is never hidden behind Unknown: Red and Amber take precedence.
 * Roll-ups take the worst child, ordering Red > Amber > Unknown > Green, so a
 * parent is only Green when every deliverable under it is Green. Beside it, a
 * weighted view scores each deliverable by size (see `weightedRag`).
 */
import { terms } from '@/lib/config/terminology';
import type { EntityRef, EvidenceRag, EvidenceRagStatus, Finding, Milestone, RagStatus, Reason, RuleId, TechDeliverable, WeightedRag } from '@/lib/types';
import { RAG_RULES, RULE_THRESHOLDS } from './constants';
import type { EngineContext } from './context';
import type { MeasuresResult } from './measures';
import { date, days, listPhrases, lowerFirst, plural, portfolioSystem, quote } from './messages';
import { RULE_DESCRIPTIONS, WEIGHTED_RAG } from '@/lib/config/thresholds';
import { isDependencyOpen } from './dependencies';
import { isDated } from './evidence';
import { compareIds, dayDiff, RAG_RANK, SEVERITY_RANK } from './util';

/** Milestones that are missed (with or without a date), or planned with their date already passed. */
export function missedMilestones(ctx: EngineContext, deliverableId: string): Milestone[] {
  return (ctx.milestonesByDeliverable.get(deliverableId) ?? []).filter(
    (m) => m.status === 'missed' || (m.status === 'planned' && m.date !== null && dayDiff(m.date, ctx.clock.today) > 0),
  );
}

function findingReasons(findings: Finding[], code: string): Reason[] {
  const byRule = new Map<RuleId, Finding[]>();
  for (const f of findings) {
    const list = byRule.get(f.ruleId);
    if (list) list.push(f);
    else byRule.set(f.ruleId, [f]);
  }
  const reasons: Reason[] = [];
  for (const [ruleId, list] of byRule) {
    const first = list[0] as Finding;
    const refs: EntityRef[] = list.map((f) => ({ kind: 'finding', id: f.id }));
    reasons.push({
      code: `${code}-${ruleId}`,
      message:
        list.length === 1
          ? first.message
          : `${plural(list.length, `${lowerFirst(terms.severity[first.severity])} finding`)} (${ruleId}: ${RULE_DESCRIPTIONS[ruleId]}). First: ${first.message}`,
      refs,
    });
  }
  return reasons;
}

export function deliverableEvidenceRag(
  ctx: EngineContext,
  d: TechDeliverable,
  findings: Finding[],
  measures: MeasuresResult,
): EvidenceRag {
  const redRank = SEVERITY_RANK[RAG_RULES.redSeverity];
  const amberRank = SEVERITY_RANK[RAG_RULES.amberSeverity];
  const red = findings.filter((f) => SEVERITY_RANK[f.severity] >= redRank);
  const amber = findings.filter((f) => SEVERITY_RANK[f.severity] >= amberRank && SEVERITY_RANK[f.severity] < redRank);

  const redReasons: Reason[] = findingReasons(red, 'critical-finding');
  for (const m of missedMilestones(ctx, d.id)) {
    redReasons.push({
      code: 'missed-milestone',
      message: `${m.regulatory ? 'Regulatory milestone' : 'Milestone'} ${quote(m.title)} ${m.date ? `was due on ${date(m.date)} and has not been met` : 'was missed; its date is not recorded'}.`,
      refs: [{ kind: 'milestone', id: m.id }],
    });
  }
  const work = measures.deliverables[d.id]?.workCompletion;
  const workDone = work?.computable === true && work.value.closedItemCount >= work.value.itemCount;
  const pastEnd = d.plannedEnd ? dayDiff(d.plannedEnd, ctx.clock.today) : null;
  if (pastEnd !== null && pastEnd > 0 && !workDone) {
    redReasons.push({
      code: 'missed-planned-end',
      message: `Planned end ${date(d.plannedEnd)} passed ${days(pastEnd)} ago with work still open.`,
      refs: [{ kind: 'deliverable', id: d.id }],
    });
  }

  const amberReasons: Reason[] = findingReasons(amber, 'high-finding');
  const reportAge = d.reportedAt && d.reportedRag ? dayDiff(d.reportedAt, ctx.clock.today) : null;
  if (reportAge !== null && reportAge > RULE_THRESHOLDS.staleDataDays) {
    amberReasons.push({
      code: 'stale-report',
      message: `The status in ${portfolioSystem()} was last updated on ${date(d.reportedAt)}, ${days(reportAge)} ago.`,
      refs: [{ kind: 'deliverable', id: d.id }],
    });
  }

  const stories = ctx.storiesByDeliverable.get(d.id) ?? [];
  const evidence = ctx.evidenceByDeliverable.get(d.id) ?? [];
  const tooLittle: Reason[] = [];
  if (!d.plannedEnd || !d.riskTier) {
    tooLittle.push({ code: 'incomplete-assessment', message: 'A planned end and risk tier are needed to rule out missed commitments and required evidence gaps.', refs: [{ kind: 'deliverable', id: d.id }] });
  }
  for (const dep of ctx.dependenciesInto.get(d.id) ?? []) {
    if (!dep.critical || !isDependencyOpen(dep) || dep.needBy) continue;
    tooLittle.push({
      code: 'dependency-no-need-by',
      message: `Critical dependency ${quote(dep.title)} is open and has no need-by date, so missed dates cannot be ruled out.`,
      refs: [{ kind: 'dependency', id: dep.id }],
    });
  }
  for (const m of ctx.milestonesByDeliverable.get(d.id) ?? []) {
    if (m.status !== 'planned' || m.date) continue;
    tooLittle.push({
      code: 'milestone-no-date',
      message: `Milestone ${quote(m.title)} has no date, so missed dates cannot be ruled out.`,
      refs: [{ kind: 'milestone', id: m.id }],
    });
  }
  if (stories.length < RAG_RULES.minWorkItemsForRag) {
    tooLittle.push({ code: 'no-work', message: `No story-level work is linked yet, so status cannot be judged from evidence.`, refs: [{ kind: 'deliverable', id: d.id }] });
  }
  if (evidence.length === 0) {
    tooLittle.push({ code: 'no-evidence', message: `No evidence records are held yet, so status cannot be judged from evidence.`, refs: [{ kind: 'deliverable', id: d.id }] });
  }

  if (evidence.length > 0 && !evidence.some(isDated)) {
    tooLittle.push({ code: 'no-dated-evidence', message: 'No evidence record has a date, so none can be called current.', refs: evidence.map((e) => ({ kind: 'evidence', id: e.id })) });
  }

  let status: EvidenceRagStatus;
  let reasons: Reason[];
  if (redReasons.length > 0) {
    status = 'red';
    reasons = [...redReasons, ...amberReasons];
  } else if (amberReasons.length > 0) {
    status = 'amber';
    reasons = amberReasons;
  } else if (tooLittle.length > 0) {
    status = 'unknown';
    reasons = tooLittle;
  } else {
    status = 'green';
    const undated = ctx.data.outcomes.filter((o) => o.deliverableId === d.id && !o.dueDate).length;
    const undatedNote = undated > 0 ? ` ${plural(undated, 'outcome')} ${undated === 1 ? 'has' : 'have'} no due date, so overdue outcomes could not be checked.` : '';
    const unstated = ctx.data.outcomes.filter((o) => o.deliverableId === d.id && !o.reportedStatus).length;
    const unstatedNote = unstated > 0 ? ` ${plural(unstated, 'outcome')} ${unstated === 1 ? 'has' : 'have'} no reported status, so it could not be compared with acceptance.` : '';
    reasons = [
      {
        code: 'no-exceptions',
        message: (reportAge === null ? 'No critical or high findings or missed dates. Report freshness cannot be assessed.' : 'No critical or high findings, no missed dates and the reported status is current.') + undatedNote + unstatedNote,
        refs: [{ kind: 'deliverable', id: d.id }],
      },
    ];
  }
  return withDisagreement({ kind: 'deliverable', id: d.id }, d.reportedRag, status, reasons);
}

function withDisagreement(entity: EntityRef, reported: RagStatus | null, evidence: EvidenceRagStatus, reasons: Reason[]): EvidenceRag {
  return { entity, reported, evidence, disagrees: reported !== null && evidence !== 'unknown' && evidence !== reported, reasons };
}

/** Worst status, ordering Red > Amber > Unknown > Green. Empty gives Unknown. */
export function worstRag(statuses: EvidenceRagStatus[]): EvidenceRagStatus {
  if (statuses.length === 0) return 'unknown';
  return statuses.reduce((worst, s) => (RAG_RANK[s] > RAG_RANK[worst] ? s : worst), 'green' as EvidenceRagStatus);
}

const WEIGHT_SCORE: Partial<Record<EvidenceRagStatus, number>> = { green: 0, amber: 1, red: 2 };

/**
 * Evidence-based status weighted by size: Green 0, Amber 1, Red 2, each weighted by
 * the deliverable's total story points (`points`). Unknown deliverables, and those
 * with no points, are left out. Thresholds from `WEIGHTED_RAG`.
 */
export function weightedRag(deliverableIds: string[], rags: Record<string, EvidenceRag>, points: Readonly<Record<string, number>>): WeightedRag {
  let total = 0;
  let sum = 0;
  const weighedIds: string[] = [];
  const excludedIds: string[] = [];
  for (const id of deliverableIds) {
    const rag = rags[id];
    if (!rag) continue;
    const score = WEIGHT_SCORE[rag.evidence];
    const weight = points[id] ?? 0;
    if (score === undefined || weight <= 0) {
      excludedIds.push(id);
      continue;
    }
    total += weight;
    sum += score * weight;
    weighedIds.push(id);
  }
  if (total === 0) return { status: 'unknown', score: null, weighedPoints: 0, weighedIds, excludedIds };
  const score = sum / total;
  const status: EvidenceRagStatus = score >= WEIGHTED_RAG.redFrom ? 'red' : score >= WEIGHTED_RAG.amberFrom ? 'amber' : 'green';
  return { status, score: Math.round(score * 100) / 100, weighedPoints: total, weighedIds, excludedIds };
}

/**
 * Roll-up RAG for a set of deliverables (programme, project, initiative, investment request):
 * the worst child in `evidence`, and the size-weighted view in `weighted`.
 */
export function rollupRag(
  entity: EntityRef,
  reported: RagStatus | null,
  deliverableIds: string[],
  rags: Record<string, EvidenceRag>,
  deliverables: ReadonlyMap<string, TechDeliverable>,
  points: Readonly<Record<string, number>> = {},
): EvidenceRag {
  const children = deliverableIds.map((id) => rags[id]).filter((r): r is EvidenceRag => r !== undefined);
  const status = worstRag(children.map((r) => r.evidence));
  const reasons: Reason[] = [];
  if (children.length === 0) {
    reasons.push({ code: 'no-deliverables', message: 'No deliverables sit under it, so status cannot be judged from evidence.', refs: [entity] });
  } else {
    const order: EvidenceRagStatus[] = ['red', 'amber', 'unknown', 'green'];
    for (const s of order) {
      const ids = children.filter((r) => r.evidence === s).map((r) => r.entity.id);
      if (ids.length === 0) continue;
      const refsText = listPhrases(ids.map((id) => deliverables.get(id)?.ref ?? id));
      reasons.push({
        code: `deliverables-${s}`,
        message: `${ids.length} of ${plural(children.length, 'deliverable')} ${ids.length === 1 ? 'is' : 'are'} ${terms.rag[s]} on evidence: ${refsText}.`,
        refs: ids.map((id) => ({ kind: 'deliverable', id })),
      });
    }
  }
  return { ...withDisagreement(entity, reported, status, reasons), weighted: weightedRag(deliverableIds, rags, points) };
}

const REPORTED_RANK: Record<RagStatus, number> = { red: 2, amber: 1, green: 0 };
const EVIDENCE_RANK: Record<EvidenceRagStatus, number> = { red: 2, amber: 1, green: 0, unknown: -1 };

/**
 * Deliverables whose reported and evidence-based RAG disagree, worst first:
 * the widest gap (reported Green, evidence Red) first, then the worse evidence
 * status, then evidence worse than reported before evidence better than reported,
 * then by deliverable id.
 */
export function statusDisagreements(rags: Record<string, EvidenceRag>): string[] {
  return Object.values(rags)
    .filter((r): r is EvidenceRag & { reported: RagStatus } => r.disagrees && r.reported !== null)
    .sort((a, b) => {
      const gapA = EVIDENCE_RANK[a.evidence] - REPORTED_RANK[a.reported];
      const gapB = EVIDENCE_RANK[b.evidence] - REPORTED_RANK[b.reported];
      return (
        Math.abs(gapB) - Math.abs(gapA) ||
        EVIDENCE_RANK[b.evidence] - EVIDENCE_RANK[a.evidence] ||
        gapB - gapA ||
        compareIds(a.entity.id, b.entity.id)
      );
    })
    .map((r) => r.entity.id);
}
