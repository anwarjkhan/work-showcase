/**
 * Scoping: the same snapshot narrowed to the deliverables of one part of the
 * organisation (a portfolio, a sub-function, a function).
 *
 * The engine always runs over the whole book, so a deliverable's own results
 * (measures, evidence-based RAG, findings, dependency effects) never change with
 * the view. Scoping only narrows lists and recomputes the totals from the
 * records in scope: totals are never averaged from other summaries.
 */
import type { EngineResult, DemoClock, PortfolioData } from '@/lib/types';
import { buildContext } from './context';
import { buildPortfolioSummary } from './portfolio';

export interface ScopedSnapshot {
  data: PortfolioData;
  results: EngineResult;
  deliverableIds: ReadonlySet<string>;
}

/** `data` filtered to the deliverables in `ids`, with every record that hangs off them. */
export function scopeData(data: PortfolioData, ids: ReadonlySet<string>): PortfolioData {
  const deliverables = data.deliverables.filter((d) => ids.has(d.id));
  const irIds = new Set(deliverables.flatMap((d) => d.investmentRequestId ? [d.investmentRequestId] : []));
  const parents = new Map(data.pmNodes.map((n) => [n.id, n.parentId]));
  const ancestors = new Set<string>();
  for (const d of deliverables) {
    let parent = d.pmNodeId;
    while (parent && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = parents.get(parent) ?? null;
    }
  }
  const investmentRequests = data.investmentRequests.filter((ir) => irIds.has(ir.id));
  const portfolioIds = new Set(investmentRequests.map((ir) => ir.portfolioId));
  const outcomes = data.outcomes.filter((o) => ids.has(o.deliverableId));
  const outcomeIds = new Set(outcomes.map((o) => o.id));

  // Work items: each in-scope deliverable's Epics and everything below them.
  const keep = new Set(deliverables.flatMap((d) => d.epicKeys));
  let grew = true;
  while (grew) {
    grew = false;
    for (const w of data.workItems) {
      if (keep.has(w.key)) continue;
      const parent = w.parentKey ?? w.epicKey;
      if (parent && keep.has(parent)) {
        keep.add(w.key);
        grew = true;
      }
    }
  }

  return {
    ...data,
    portfolios: data.portfolios.filter((p) => portfolioIds.has(p.id)),
    investmentRequests,
    pmNodes: data.pmNodes.filter((n) => ancestors.has(n.id) || (n.investmentRequestId !== null && irIds.has(n.investmentRequestId))),
    deliverables,
    outcomes,
    criteria: data.criteria.filter((c) => outcomeIds.has(c.outcomeId)),
    workItems: data.workItems.filter((w) => keep.has(w.key)),
    evidence: data.evidence.filter((e) => ids.has(e.deliverableId)),
    raid: data.raid.filter((r) => ids.has(r.deliverableId)),
    // Either end in scope: a dependency on another portfolio is still a fact about this one.
    dependencies: data.dependencies.filter((x) => ids.has(x.fromDeliverableId) || ids.has(x.toDeliverableId)),
    milestones: data.milestones.filter((m) => ids.has(m.deliverableId)),
    pdlcRuns: data.pdlcRuns.filter((r) => ids.has(r.deliverableId)),
  };
}

/** Results for the scope: the full per-record maps, findings narrowed to the scope, totals recomputed. */
export function scopeResults(scoped: PortfolioData, full: EngineResult, ids: ReadonlySet<string>, clock: DemoClock): EngineResult {
  const findings = full.findings.filter((f) => f.deliverableId !== null && ids.has(f.deliverableId));
  const ctx = buildContext(scoped, clock);
  // The summary reads whole maps in places (status disagreements), so hand it only the scope's entries.
  const pick = <T,>(m: Record<string, T>, keys: Iterable<string>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const k of keys) if (k in m) out[k] = m[k] as T;
    return out;
  };
  const deliverableRag = pick(full.deliverableRag, ids);
  const pmNodeRag = pick(full.pmNodeRag, scoped.pmNodes.map((n) => n.id));
  return {
    ...full,
    findings,
    portfolio: buildPortfolioSummary(ctx, pick(full.deliverables, ids), deliverableRag, pmNodeRag, findings),
  };
}

export function scopeSnapshot(data: PortfolioData, results: EngineResult, ids: ReadonlySet<string>, clock: DemoClock): ScopedSnapshot {
  const scoped = scopeData(data, ids);
  return { data: scoped, results: scopeResults(scoped, results, ids, clock), deliverableIds: ids };
}
