/**
 * Shared extraction context: what every extractor reads.
 *
 * `SlideContext` is what callers pass in (the store's data, engine result,
 * drafts and clock). `SlideEnv` adds lookups built once per snapshot: the
 * portfolio index, the engine's own context, hierarchy roll-ups, forecasts,
 * knock-on and the disagreement order. Everything here comes from engine
 * helpers; nothing recomputes a measure.
 */
import {
  buildContext,
  computeHierarchyRollups,
  computePlanExtras,
  statusDisagreements,
  type EngineContext,
  type Forecast,
  type HierarchyRollups,
  type KnockOn,
} from '@/lib/engine';
import { indexPortfolio, type PortfolioIndex } from '@/lib/store/indexes';
import type { SlideKind, SlideScope } from '../types';
import type { DemoClock, EngineResult, PortfolioData, PortfolioMeta, StatusDraft } from '@/lib/types';

/** What the slide layer needs from the app. Pass the store's `data`, `results`, `drafts` and `clock`. */
export interface SlideContext {
  data: PortfolioData;
  result: EngineResult;
  /** Agent drafts from the store (`DemoState.drafts`), oldest first. Optional: without them no narrative is shown. */
  drafts?: readonly StatusDraft[];
  /** The demo clock. Defaults to the engine's `computedFor`. */
  clock?: DemoClock;
  /** Which slides may be built, and what a slide may read. Absent: every slide, from this context. */
  gate?: SlideGate;
  /**
   * Set by the gate on a narrowed context: the book the plan is computed on (forecasts and knock-on come from the
   * whole book, as on the Plan screen; only rows and totals are narrowed), and the names of what is left out.
   */
  narrowed?: { planBook: { data: PortfolioData; result: EngineResult }; leftOut: readonly string[] };
}

/** The section switches as the slide layer sees them (work packet 32). Built by `makeSlideGate`. */
export interface SlideGate {
  allowed(kind: SlideKind, scope: SlideScope, ctx: SlideContext): boolean;
  /** The slides feature itself is shown for this subject (the basket, the buttons and the packs go with it). */
  shown(scope: SlideScope, ctx: SlideContext): boolean;
  /** The context a slide is built from: narrowed to what the slide's entry includes. */
  contextFor(kind: SlideKind, scope: SlideScope, ctx: SlideContext): SlideContext;
}

/** What lives in the store rather than the data: latest drafts, the clock and meta. */
export interface ExtractExtras {
  clock: DemoClock;
  meta: PortfolioMeta;
  /** Latest weekly-status draft per deliverable id. */
  statusDrafts: ReadonlyMap<string, StatusDraft>;
  /** Latest portfolio executive brief, if one was generated. */
  executiveBrief: StatusDraft | null;
}

export function extrasFrom(ctx: SlideContext): ExtractExtras {
  const statusDrafts = new Map<string, StatusDraft>();
  let executiveBrief: StatusDraft | null = null;
  // Later drafts replace earlier ones: the store appends, so the last wins (as useLatestDraft does).
  for (const d of ctx.drafts ?? []) {
    if (d.kind === 'weekly-status' && d.deliverableId) statusDrafts.set(d.deliverableId, d);
    if (d.kind === 'executive-brief' && d.deliverableId === null) executiveBrief = d;
  }
  const today = ctx.result.computedFor;
  const clock = ctx.clock ?? { today, now: `${today}T00:00:00.000Z`, timeZone: 'UTC' };
  return { clock, meta: ctx.data.meta, statusDrafts, executiveBrief };
}

/** Lookups shared by every extractor for one snapshot. */
export interface SlideEnv {
  data: PortfolioData;
  result: EngineResult;
  extras: ExtractExtras;
  idx: PortfolioIndex;
  /** The engine's own lookups (stories by outcome, deliverables under a node, ...). */
  eng: EngineContext;
  rollups: HierarchyRollups;
  forecasts: ReadonlyMap<string, Forecast>;
  knockOn: readonly KnockOn[];
  /** Deliverable ids whose reported and evidence-based status disagree, worst first. */
  disagreements: readonly string[];
  /** Today, from the engine result. */
  asOf: string;
  synthetic: boolean;
  /** What this slide leaves out (portfolio names, "deliverables in no portfolio"); empty when nothing is. */
  leftOut: readonly string[];
  /** Set on the portfolio-brief slide when its brief is a programme brief: the programme's ref and title. */
  briefProgramme?: string;
  /** The ref of any deliverable of the whole book (a knock-on may come from a portfolio the slide leaves out). */
  refOf: (deliverableId: string) => string | undefined;
}

interface Heavy {
  eng: EngineContext;
  rollups: HierarchyRollups;
  forecasts: ReadonlyMap<string, Forecast>;
  knockOn: readonly KnockOn[];
  disagreements: readonly string[];
}

// Heavy lookups depend only on (data, result); cache them per snapshot pair.
const heavyCache = new WeakMap<EngineResult, WeakMap<PortfolioData, Heavy>>();

function heavyFor(data: PortfolioData, result: EngineResult, clock: DemoClock): Heavy {
  let perResult = heavyCache.get(result);
  if (!perResult) {
    perResult = new WeakMap();
    heavyCache.set(result, perResult);
  }
  const hit = perResult.get(data);
  if (hit) return hit;
  const extras = computePlanExtras(data, clock);
  const heavy: Heavy = {
    eng: buildContext(data, clock),
    rollups: computeHierarchyRollups(data, result),
    forecasts: extras.forecasts,
    knockOn: extras.knockOn,
    disagreements: statusDisagreements(result.deliverableRag),
  };
  perResult.set(data, heavy);
  return heavy;
}

const refCache = new WeakMap<PortfolioData, (id: string) => string | undefined>();
function refsOf(data: PortfolioData): (id: string) => string | undefined {
  let hit = refCache.get(data);
  if (!hit) {
    const refs = new Map(data.deliverables.map((d) => [d.id, d.ref]));
    refCache.set(data, (hit = (id) => refs.get(id)));
  }
  return hit;
}

/**
 * The draft a narrative slide is built from may have been written from less than the book (the run console
 * narrowed by the section switches). Such a slide leaves out what its draft left out, as well as what its own
 * entry leaves out.
 */
export function withDraftLeftOut(env: SlideEnv, kind: SlideKind, scope: SlideScope): SlideEnv {
  const draft =
    kind === 'portfolio-brief' ? env.extras.executiveBrief : kind === 'td-status' && scope.kind === 'deliverable' ? env.extras.statusDrafts.get(scope.deliverableId) : undefined;
  const extra = (draft?.leftOut ?? []).filter((name) => !env.leftOut.includes(name));
  const node = kind === 'portfolio-brief' && env.extras.executiveBrief?.programmeId ? env.idx.pmNodes.get(env.extras.executiveBrief.programmeId) : undefined;
  const out = extra.length > 0 ? { ...env, leftOut: [...env.leftOut, ...extra] } : env;
  return node ? { ...out, briefProgramme: `${node.ref} ${node.title}` } : out;
}

export function slideEnv(ctx: SlideContext): SlideEnv {
  const extras = extrasFrom(ctx);
  const heavy = heavyFor(ctx.data, ctx.result, extras.clock);
  let plan: Pick<Heavy, 'forecasts' | 'knockOn'> = heavy;
  if (ctx.narrowed) {
    // Forecasts and knock-on of the whole book; the knock-on rows of the deliverables this slide shows.
    const whole = heavyFor(ctx.narrowed.planBook.data, ctx.narrowed.planBook.result, extras.clock);
    const shown = new Set(ctx.data.deliverables.map((d) => d.id));
    plan = { forecasts: whole.forecasts, knockOn: whole.knockOn.filter((k) => shown.has(k.receiverId)) };
  }
  return {
    data: ctx.data,
    result: ctx.result,
    extras,
    idx: indexPortfolio(ctx.data),
    ...heavy,
    ...plan,
    asOf: ctx.result.computedFor,
    synthetic: ctx.data.meta.sourceKind === 'synthetic',
    leftOut: ctx.narrowed?.leftOut ?? [],
    refOf: refsOf(ctx.narrowed?.planBook.data ?? ctx.data),
  };
}
