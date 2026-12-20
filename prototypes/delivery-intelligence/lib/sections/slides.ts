/**
 * Which slides may be built (work packet 32, section 7). One function judges a slide for the builder, the packs,
 * the basket, the "Add to slides" buttons and `npm run slides`.
 *
 * A slide is judged by its subject: a deliverable or an outcome by its portfolio, a programme or project by the
 * portfolios beneath it, and a portfolio or blueprint slide by the scope in use (the command uses the whole
 * loaded book). A portfolio slide is built from the book narrowed to what its own entry includes.
 */
import type { SlideKind, SlideScope } from '@/lib/slides/types';
import type { SlideContext, SlideGate } from '@/lib/slides/extract/common';
import { scopeSnapshot } from '@/lib/engine/scope';
import type { DemoClock, PortfolioData } from '@/lib/types';
import type { SectionView } from './evaluate';
import { deliverableFacts, deliverableIdsFor, deliverablePortfolios, evaluateFacts, scopeFacts, type ScopeFacts, type SectionsConfig } from './scope';

/** The deliverables beneath a programme or project node (the node itself included in the walk). */
function deliverablesUnder(data: PortfolioData, nodeId: string): string[] {
  const parent = new Map(data.pmNodes.map((n) => [n.id, n.parentId]));
  const under = (start: string | null): boolean => {
    for (let at = start, guard = 0; at && guard < 50; at = parent.get(at) ?? null, guard++) if (at === nodeId) return true;
    return false;
  };
  return data.deliverables.filter((d) => under(d.pmNodeId)).map((d) => d.id);
}

/** The portfolios (and whether unassigned work) a slide's subject draws on. */
export function slideFacts(data: PortfolioData, scope: SlideScope, scopeId: string): ScopeFacts {
  switch (scope.kind) {
    case 'portfolio':
    case 'blueprint':
      return scopeFacts(data, scopeId);
    case 'deliverable':
      return deliverableFacts(data, scope.deliverableId);
    case 'outcome': {
      const o = data.outcomes.find((x) => x.id === scope.outcomeId);
      return o ? deliverableFacts(data, o.deliverableId) : { portfolios: [], hasUnassigned: true };
    }
    case 'pm-node': {
      const owners = deliverablePortfolios(data);
      const ids = deliverablesUnder(data, scope.pmNodeId);
      const portfolios = [...new Set(ids.flatMap((id) => owners.get(id) ?? []))].sort();
      return { portfolios, hasUnassigned: ids.some((id) => (owners.get(id) ?? null) === null) };
    }
  }
}

export function slideView(kind: SlideKind, scope: SlideScope, data: PortfolioData, config: SectionsConfig, scopeId: string): SectionView {
  return evaluateFacts(`slide.${kind}`, config, slideFacts(data, scope, scopeId));
}

/** The gate the slide layer asks. `scopeId` is the scope in use ('all' for the command). */
export function makeSlideGate(config: SectionsConfig, scopeId: string, clock: DemoClock): SlideGate {
  return {
    allowed: (kind, scope, ctx) => slideView(kind, scope, ctx.data, config, scopeId).visible,
    shown: (scope, ctx) => evaluateFacts('slides', config, slideFacts(ctx.data, scope, scopeId)).visible,
    contextFor: (kind, scope, ctx) => {
      const facts = slideFacts(ctx.data, scope, scopeId);
      const view = evaluateFacts(`slide.${kind}`, config, facts);
      // With nothing left out the context is the caller's own, so everything on gives today's slides.
      if (!view.visible || (view.leftOut.size === 0 && (view.includesUnassigned || !facts.hasUnassigned))) return ctx;
      const ids = deliverableIdsFor(ctx.data, scope.kind === 'portfolio' || scope.kind === 'blueprint' ? scopeId : 'all', view);
      const snap = scopeSnapshot(ctx.data, ctx.result, ids, clock);
      return { ...ctx, data: snap.data, result: snap.results };
    },
  };
}
