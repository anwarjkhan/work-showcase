/**
 * Framework-free core of the client-side demo store. React bindings are in
 * provider.tsx and hooks.ts; actions (D5) operate on the `DemoStoreApi` below.
 *
 * State is immutable: every change produces a new `DemoState`. When `data`
 * changes reference, the engine re-runs (`computeAll(data, clock)`).
 * Ids and timestamps are deterministic (counters), so a demo replays the same
 * way every time and `reset()` restores the seeded state exactly.
 */
import { clockMode, DEMO_CLOCK, realClock, type AppClock, type ClockMode } from '@/lib/config/clock';
import { DEFAULT_SCOPE_ID } from '@/lib/config/portfolios';
import { PRESENTER_PERSON_ID } from '@/lib/config/story';
import { mergePortfolio } from '@/lib/data/merge';
import { getBundle, type PortfolioBundle } from '@/lib/data/bundle';
import { buildSectionsConfig } from '@/lib/sections/build';
import type { SectionsConfig } from '@/lib/sections/scope';
import { computeAll } from '@/lib/engine';
import type { AuditEvent, DemoState, IsoDateTime, PortfolioData } from '@/lib/types';

export type AuditInput = Omit<AuditEvent, 'id' | 'seq' | 'at'> & { at?: IsoDateTime };

export interface DemoStoreApi {
  getState(): DemoState;
  subscribe(listener: () => void): () => void;
  /**
   * Replaces the state with `recipe(state)`. Return the same object to do nothing.
   * If the returned `data` is a new reference, the engine re-runs automatically.
   */
  setState(recipe: (state: DemoState) => DemoState): void;
  /** Shorthand for changing only `data` (engine re-runs). */
  updateData(recipe: (data: PortfolioData) => PortfolioData): void;
  /** Appends an audit event with the next sequence number and timestamp; returns it. */
  appendAudit(input: AuditInput): AuditEvent;
  /** Deterministic id: `${prefix}-${n}` with a per-session counter. */
  nextId(prefix: string): string;
  /** Time stamp for the next event. Demo clock: its start plus one minute per call (deterministic). Real clock: the real time at the call. */
  now(): IsoDateTime;
  /** Which clock this store started on. */
  readonly clockMode: ClockMode;
  /** The section switches and viewer this store enforces (an agent that is hidden does not run). Hiding is not access control. */
  readonly sections: SectionsConfig;
  /**
   * Moves the clock (engine re-runs). Not a user action, so it is not audited.
   * A no-op when `clock.now` is the current one.
   */
  setClock(clock: AppClock): void;
  /** Restores the seeded state exactly (data, results, runs, proposals, audit, counters). Unloads any function loaded since. */
  reset(): void;
  /** True when the bundle can add this function's portfolios and they are not loaded yet. */
  canLoadFunction(functionId: string): boolean;
  /** Adds a function's portfolios from the bundle to `data` (engine re-runs). False when the bundle cannot. */
  loadFunction(functionId: string): boolean;
  /** For a deliverable that is not in `data` but that a loadable function holds: that function and the deliverable's reference. */
  unloadedFunctionOf(deliverableId: string): { functionId: string; ref: string } | null;
}

function initialState(seed: PortfolioData, clock: AppClock): DemoState {
  return {
    seed,
    data: seed,
    results: computeAll(seed, clock),
    clock,
    agentRuns: [],
    proposals: [],
    approvals: [],
    drafts: [],
    audit: [],
    actingAsPersonId: PRESENTER_PERSON_ID,
    scopeId: seed.meta.sourceKind === 'jira' && seed.deliverables.some(d => !d.investmentRequestId) ? 'all' : DEFAULT_SCOPE_ID,
    revision: 0,
  };
}

/**
 * @param clock Defaults by `APP_CLOCK`: the fixed demo clock, or a real clock at
 * the bundle's `generatedAt` (the same on the server and in the browser; the
 * provider moves it to the present after mount).
 */
export function createDemoStore(bundle: PortfolioBundle = getBundle(), clock?: AppClock, sections: SectionsConfig = buildSectionsConfig()): DemoStoreApi {
  const seed = bundle.data;
  clock ??= clockMode() === 'real' ? realClock(new Date(seed.meta.generatedAt)) : DEMO_CLOCK;
  const mode = clock.mode;
  const pristine = initialState(seed, clock);
  let state = pristine;
  let idCounter = 0;
  let minuteCounter = 0;
  let auditSeq = 0;
  const listeners = new Set<() => void>();

  const emit = () => listeners.forEach((l) => l());

  const api: DemoStoreApi = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState(recipe) {
      const next = recipe(state);
      if (next === state) return;
      const results = next.data !== state.data || next.clock !== state.clock ? computeAll(next.data, next.clock) : next.results;
      state = { ...next, results, revision: state.revision + 1 };
      emit();
    },
    updateData(recipe) {
      api.setState((s) => {
        const data = recipe(s.data);
        return data === s.data ? s : { ...s, data };
      });
    },
    appendAudit(input) {
      auditSeq += 1;
      const event: AuditEvent = { ...input, id: `audit-${auditSeq}`, seq: auditSeq, at: input.at ?? api.now() };
      api.setState((s) => ({ ...s, audit: [...s.audit, event] }));
      return event;
    },
    nextId(prefix) {
      idCounter += 1;
      return `${prefix}-${idCounter}`;
    },
    clockMode: mode,
    sections,
    setClock(next) {
      if (next.now === state.clock.now) return;
      api.setState((s) => ({ ...s, clock: next }));
    },
    now() {
      if (mode === 'real') return new Date(Date.now()).toISOString(); // real time stamps in real mode
      minuteCounter += 1;
      return new Date(Date.parse(state.clock.now) + minuteCounter * 60_000).toISOString();
    },
    reset() {
      idCounter = 0;
      minuteCounter = 0;
      auditSeq = 0;
      // Same seeded objects, fresh revision so every subscriber re-renders.
      // A real clock keeps its present value: only the demo clock is part of the seeded state.
      const clockNow = state.clock;
      state = { ...pristine, revision: state.revision + 1 };
      if (clockNow !== pristine.clock) state = { ...state, clock: clockNow, results: computeAll(pristine.data, clockNow) };
      emit();
    },
    canLoadFunction(functionId) {
      return !!bundle.loadFunction && bundle.loadable.includes(functionId) && !state.data.portfolios.some((p) => p.functionId === functionId);
    },
    loadFunction(functionId) {
      if (!api.canLoadFunction(functionId)) return false;
      const extra = bundle.loadFunction!(functionId);
      api.updateData((d) => mergePortfolio(d, extra));
      return true;
    },
    unloadedFunctionOf(deliverableId) {
      if (state.data.deliverables.some((d) => d.id === deliverableId)) return null;
      for (const functionId of bundle.loadable) {
        if (!api.canLoadFunction(functionId)) continue;
        const d = bundle.loadFunction!(functionId).deliverables.find((x) => x.id === deliverableId);
        if (d) return { functionId, ref: d.ref };
      }
      return null;
    },
  };
  return api;
}
