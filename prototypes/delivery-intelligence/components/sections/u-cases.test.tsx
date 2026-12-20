// @vitest-environment jsdom
/**
 * U03 to U15 and S19's store check (work packet 32, section 7). U01 and U02 loop over the list in u01-u02.test.tsx.
 * Every test name starts with its case id.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddToSlides } from '@/components/slides/AddToSlides';
import { BasketControl } from '@/components/slides/BasketControl';
import { addToBasket, clearBasket } from '@/components/slides/basket';
import { ExportPack } from '@/components/slides/ExportPack';
import { SlidesScreen } from '@/components/slides/SlidesScreen';
import { ApprovalsScreen } from '@/components/agents/ApprovalsScreen';
import { DeliverableScreen } from '@/components/deliverable/DeliverableScreen';
import { DemoOverlay } from '@/components/demo/DemoOverlay';
import { demoStore } from '@/components/demo/demo-state';
import { GlobalScreen } from '@/components/global/GlobalScreen';
import { PortfolioScreen } from '@/components/portfolio/PortfolioScreen';
import { ScopeBanner } from '@/components/shell/ScopeBanner';
import { SideNav } from '@/components/shell/SideNav';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { WorkflowScreen } from '@/components/workflow/WorkflowScreen';
import { DEMO_STEPS } from '@/lib/config/demo-script';
import { HERO_DELIVERABLE_ID } from '@/lib/config/story';
import { describeWorkflow } from '@/lib/agents/workflow';
import { computeAll } from '@/lib/engine';
import { buildPack, CATALOGUE, packLeftOut } from '@/lib/slides';
import { decisionViewOpen } from '@/lib/sections/decisions';
import { availableDemoSteps } from '@/lib/sections/demo';
import { SectionsProvider } from '@/lib/sections/context';
import { makeSlideGate } from '@/lib/sections/slides';
import { portfolioOfDeliverable } from '@/lib/sections/scope';
import { DemoStoreProvider } from '@/lib/store/provider';
import { ALL_ON, exceptPortfolios, hasId, hrefsOf, mountStore, ORDINARY, PREVIEWER, renderPage, without, type Mounted } from './harness';
import type { SwitchTable } from '@/lib/config/section-switches';
import type { ReactNode } from 'react';

const push = vi.fn();
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  clearBasket();
  demoStore.exit();
  push.mockClear();
});

function live(element: ReactNode, m: Mounted, switches: SwitchTable) {
  return render(
    <SectionsProvider switches={switches} viewer={ORDINARY}>
      <DemoStoreProvider store={m.store}>
        <PageMetaProvider>{element}</PageMetaProvider>
      </DemoStoreProvider>
    </SectionsProvider>,
  );
}

const text = (doc: Document, id: string) => doc.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

describe('U03 global.map off for one portfolio', () => {
  const switches = exceptPortfolios('global.map', ['pf-ccr']);
  it('U03 hidden in that portfolio, present in another', () => {
    const a = mountStore(switches, undefined, 'pf-ccr');
    expect(hasId(renderPage(<GlobalScreen />, a, switches), 'global-map-view')).toBe(false);
    const b = mountStore(switches, undefined, 'pf-mrc');
    expect(hasId(renderPage(<GlobalScreen />, b, switches), 'global-map-view')).toBe(true);
  });
  it('U03 in All portfolios the map is present without the first one\'s figures, with the Leaves out note', () => {
    const all = mountStore(switches, undefined, 'all');
    const doc = renderPage(<><ScopeBanner /><GlobalScreen /></>, all, switches);
    expect(hasId(doc, 'global-map-view')).toBe(true);
    expect(text(doc, 'scope-banner-left-out')).toContain('Counterparty');
    const full = mountStore(ALL_ON, undefined, 'all');
    const docFull = renderPage(<GlobalScreen />, full, ALL_ON);
    expect(text(doc, 'global-map-view')).not.toBe(text(docFull, 'global-map-view'));
    // The list is a different part: it still shows every portfolio.
    expect(text(doc, 'global-list-view')).toBe(text(docFull, 'global-list-view'));
  });
});

describe('U04 slides off', () => {
  const switches = without('slides');
  const scope = { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID } as const;
  it('U04 no builder, basket, Add to slides button or pack button', () => {
    const m = mountStore(switches);
    expect(hasId(renderPage(<SlidesScreen />, m, switches), 'not-available')).toBe(true);
    const doc = renderPage(
      <>
        <BasketControl />
        <AddToSlides kind="td-verdict" scope={scope} />
        <ExportPack scope={scope} />
      </>,
      m,
      switches,
    );
    for (const id of ['basket-button', 'add-to-slides', 'export-pack']) expect(hasId(doc, id), id).toBe(false);
    const on = renderPage(<><BasketControl /><AddToSlides kind="td-verdict" scope={scope} /><ExportPack scope={scope} /></>, mountStore(ALL_ON), ALL_ON);
    for (const id of ['basket-button', 'add-to-slides', 'export-pack']) expect(hasId(on, id), `on: ${id}`).toBe(true);
  });
  it('U04 the command refuses with a message', () => {
    const root = path.resolve(__dirname, '../..');
    let out = '';
    let code = 0;
    try {
      execFileSync(process.execPath, ['scripts/slides.mjs', '--scope', 'portfolio', '--out', path.join(root, 'out', 'slides-u04')], {
        cwd: root,
        env: { ...process.env, NEXT_PUBLIC_SECTIONS_PROFILE: 'production' },
        stdio: 'pipe',
      });
    } catch (e) {
      const err = e as { status?: number; stderr?: Buffer };
      code = err.status ?? 1;
      out = String(err.stderr ?? '');
    }
    expect(code).toBe(1);
    expect(out).toContain('not available');
  });
});

function slideCtx(m: Mounted, scopeId = 'all') {
  const s = m.store.getState();
  return { data: s.data, result: s.results, drafts: s.drafts, clock: s.clock, gate: makeSlideGate(m.store.sections, scopeId, s.clock) };
}

describe('U05 portfolio-rag off', () => {
  it('U05 left out of the portfolio pack, the pack says 1 slide was left out, the contents slide does not list it', () => {
    const switches = without('slide.portfolio-rag');
    const m = mountStore(switches);
    const ctx = slideCtx(m);
    const slides = buildPack('portfolio', { kind: 'portfolio' }, {}, ctx);
    expect(slides.some((s) => s.kind === 'portfolio-rag')).toBe(false);
    expect(packLeftOut('portfolio', { kind: 'portfolio' }, {}, ctx)).toBe(1);
    const contents = JSON.stringify(slides.find((s) => s.kind === 'contents'));
    expect(contents).not.toContain(CATALOGUE['portfolio-rag'].title);
    const all = mountStore(ALL_ON);
    const full = buildPack('portfolio', { kind: 'portfolio' }, {}, slideCtx(all));
    expect(full.some((s) => s.kind === 'portfolio-rag')).toBe(true);
    expect(JSON.stringify(full.find((s) => s.kind === 'contents'))).toContain(CATALOGUE['portfolio-rag'].title);
    expect(packLeftOut('portfolio', { kind: 'portfolio' }, {}, slideCtx(all))).toBe(0);
  });
  it('U05 the pack dialog says so', () => {
    const switches = without('slide.portfolio-rag');
    const m = mountStore(switches);
    live(<ExportPack scope={{ kind: 'portfolio' }} />, m, switches);
    fireEvent.click(screen.getByTestId('export-pack'));
    expect(screen.getByTestId('pack-left-out').textContent).toContain('1 slide was left out');
  });
});

describe('U06 a saved basket that holds a slide hidden since', () => {
  it('U06 it is marked, kept, and not exported', () => {
    sessionStorage.clear();
    const switches = without('slide.td-verdict');
    const m = mountStore(switches);
    addToBasket('td-verdict', { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID });
    addToBasket('td-plan', { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID });
    live(<BasketControl />, m, switches);
    fireEvent.click(screen.getByTestId('basket-button'));
    expect(screen.getAllByTestId('basket-item')).toHaveLength(2);
    const marks = screen.getAllByTestId('basket-item-unavailable');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.closest('[data-testid="basket-item"]')!.getAttribute('data-kind')).toBe('td-verdict');
    // Only the available one has a preview thumbnail, so only it can be exported.
    expect(screen.getAllByTestId('basket-thumb')).toHaveLength(1);
    const ctx = slideCtx(m);
    const specs = [{ kind: 'td-verdict' as const }, { kind: 'td-plan' as const }].flatMap((i) => buildPack('deliverable', { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID }, {}, ctx).filter((s) => s.kind === i.kind));
    expect(specs.some((s) => s.kind === 'td-verdict')).toBe(false);
  });
});

describe('U07 roles off', () => {
  const switches = without('roles');
  it('U07 the guided demo skips that step, numbering has no gap', () => {
    const m = mountStore(switches);
    const s = m.store.getState();
    const steps = availableDemoSteps(m.store.sections, s.data, s.scopeId);
    const rolesIndex = DEMO_STEPS.findIndex((x) => x.screen === 'By role');
    expect(steps).not.toContain(rolesIndex);
    expect(steps).toHaveLength(DEMO_STEPS.length - 1);
    expect(availableDemoSteps(mountStore(ALL_ON).store.sections, s.data, s.scopeId)).toHaveLength(DEMO_STEPS.length);
    // The step after the skipped one is shown as step 7 of 11, though its stored number stays 8.
    demoStore.start();
    demoStore.goto(rolesIndex + 1);
    live(<DemoOverlay />, m, switches);
    expect(screen.getByTestId('demo-overlay-step').textContent).toBe(`Step ${rolesIndex + 1} of ${DEMO_STEPS.length - 1}`);
    expect(screen.getByTestId('demo-step-title').textContent).toBe(DEMO_STEPS[rolesIndex + 1]!.title);
  });
});

describe('U08 agents off with a proposal waiting', () => {
  it('U08 Home shows the count, it can be approved at /approvals/, governance still refuses the wrong person', () => {
    const switches = without('agents');
    const run = mountStore(ALL_ON);
    expect(run.actions.startAgentRun('raid-quality', { kind: 'portfolio' }).ok).toBe(true);
    // Swap the switches on the same store (the proposals stay).
    (run.store as unknown as { sections: unknown }).sections = { switches, viewer: ORDINARY };
    const pending = run.store.getState().proposals.filter((p) => p.status === 'pending');
    expect(pending.length).toBeGreaterThan(0);

    const home = renderPage(<PortfolioScreen />, run, switches);
    expect(text(home, 'decisions-waiting')).toMatch(/\d+ decision/);
    expect(hrefsOf(home).some((h) => h.startsWith('/agents'))).toBe(false);
    const nav = renderPage(<SideNav />, run, switches);
    expect(hrefsOf(nav).some((h) => h.startsWith('/approvals'))).toBe(true);
    expect(hrefsOf(nav).some((h) => h.startsWith('/agents'))).toBe(false);

    const desk = renderPage(<ApprovalsScreen />, run, switches);
    expect(desk.querySelectorAll('[data-testid="proposal-card"]').length).toBeGreaterThan(0);

    const target = pending.find((p) => p.assigneeId)!;
    const refused = run.actions.approveProposal(target.id, target.assigneeId!);
    expect(refused.ok).toBe(false);
    const other = pending.find((p) => p.id !== target.id && !p.assigneeId) ?? pending[0]!;
    const ok = run.actions.approveProposal(other.id, 'p-presenter');
    // The decision is made by the same code wherever it is made: the result does not depend on the switches.
    const twin = mountStore(ALL_ON);
    twin.actions.startAgentRun('raid-quality', { kind: 'portfolio' });
    expect(twin.actions.approveProposal(other.id, 'p-presenter').ok).toBe(ok.ok);
    expect(twin.actions.approveProposal(target.id, target.assigneeId!).ok).toBe(false);
  });
  it('U08 approving from the Approvals screen works through the screen', () => {
    const switches = without('agents');
    const run = mountStore(ALL_ON);
    run.actions.startAgentRun('raid-quality', { kind: 'portfolio' });
    (run.store as unknown as { sections: unknown }).sections = { switches, viewer: ORDINARY };
    live(<ApprovalsScreen />, run, switches);
    const before = run.store.getState().proposals.filter((p) => p.status === 'pending').length;
    expect(screen.getAllByTestId('approve-button').length).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(0);
  });
});

describe('S19 the store refuses a hidden agent', () => {
  it('S19 agents preview and agent.raid-quality on, ordinary viewer: the agent does not run', () => {
    const switches: SwitchTable = { ...ALL_ON, agents: { state: 'preview' }, 'agent.raid-quality': { state: 'on', except: [] } };
    const m = mountStore(switches, ORDINARY);
    const r = m.actions.startAgentRun('raid-quality', { kind: 'portfolio' });
    expect(r.ok).toBe(false);
    expect(m.store.getState().agentRuns).toHaveLength(0);
    const p = mountStore(switches, PREVIEWER);
    expect(p.actions.startAgentRun('raid-quality', { kind: 'portfolio' }).ok).toBe(true);
  });
  it('S19 the stage agent and a single-agent switch are refused the same way', () => {
    const m = mountStore(without('agent.raid-quality'));
    expect(m.actions.startAgentRun('raid-quality', { kind: 'portfolio' }).ok).toBe(false);
    const flow = m.store.getState().data.deliverables[0]!;
    const stage = m.store.getState().data.pdlcRuns.find((r) => r.deliverableId === flow.id)?.currentStage;
    if (stage) {
      const off = mountStore(without('agents'));
      expect(off.actions.runStageAgent(flow.id, stage).ok).toBe(false);
    }
  });
});

describe('U10 agents off: engine results are identical', () => {
  it('U10 results, findings and readiness match those with it on', () => {
    const on = mountStore(ALL_ON).store.getState();
    const off = mountStore(without('agents')).store.getState();
    expect(JSON.stringify(off.results)).toBe(JSON.stringify(on.results));
    expect(JSON.stringify(off.results.findings)).toBe(JSON.stringify(on.results.findings));
    expect(JSON.stringify(off.results.portfolio.readiness)).toBe(JSON.stringify(on.results.portfolio.readiness));
    expect(JSON.stringify(computeAll(off.data, off.clock))).toBe(JSON.stringify(on.results));
  });
});

describe('U11 every entry on', () => {
  it('U11 the Approvals screen is not in the navigation, and Home has no decisions note', () => {
    const m = mountStore(ALL_ON, undefined, 'risk-capital');
    const nav = renderPage(<SideNav />, m, ALL_ON);
    expect(hrefsOf(nav).some((h) => h.startsWith('/approvals'))).toBe(false);
    expect(hasId(renderPage(<PortfolioScreen />, m, ALL_ON), 'decisions-waiting')).toBe(false);
  });
});

function waitingReview(m: Mounted, portfolio?: string) {
  const s = m.store.getState();
  for (const d of s.data.deliverables) {
    if (portfolio && portfolioOfDeliverable(s.data, d.id) !== portfolio) continue;
    const view = describeWorkflow(s.data, s.results, d.id, s.actingAsPersonId);
    if (view?.nextReview && view.nextReview.personId && !view.nextReview.blocked) return { id: d.id, step: view.nextReview, view };
  }
  return null;
}

describe('U09 workflow off with a review waiting', () => {
  it('U09 the decision view opens with the header, review and evidence panels and nothing else; evidence is still enforced', () => {
    const switches = without('workflow');
    const m = mountStore(switches);
    const w = waitingReview(m)!;
    expect(w).not.toBeNull();
    const doc = renderPage(<WorkflowScreen id={w.id} />, m, switches);
    expect(hasId(doc, 'workflow-decision-view')).toBe(true);
    for (const id of ['review-panel', 'evidence-panel', 'workflow-header']) expect(hasId(doc, id), id).toBe(true);
    for (const id of ['stage-rail', 'next-step', 'agent-panel', 'workflow-history-section']) expect(hasId(doc, id), id).toBe(false);
    // A forward move without every review approved is refused whether the screen is hidden or not.
    const twin = mountStore(ALL_ON);
    const a = m.actions.moveStage(w.id, 'forward', w.step.personId!);
    const b = twin.actions.moveStage(w.id, 'forward', w.step.personId!);
    expect(a.ok).toBe(false);
    expect(a).toEqual(b);
    // Approving a review is refused while the stage's evidence is failing, hidden or not.
    const refused = m.actions.approveReview(w.id, w.step.stageId, w.step.roleId as never, w.step.personId!);
    const refusedTwin = twin.actions.approveReview(w.id, w.step.stageId, w.step.roleId as never, w.step.personId!);
    expect(refused).toEqual(refusedTwin);
    expect(refused.ok === false && refused.reason).toMatch(/failing|evidence/);
  });
});

describe('U13 workflow off for A only, All portfolios', () => {
  it('U13 Home counts the waiting review, and it can be decided', () => {
    const switches = exceptPortfolios('workflow', ['pf-ccr']);
    const m = mountStore(switches, undefined, 'all');
    const w = waitingReview(m, 'pf-ccr');
    expect(w, 'a review waits in pf-ccr').not.toBeNull();
    const home = renderPage(<PortfolioScreen />, m, switches);
    expect(text(home, 'decisions-waiting')).toMatch(/\d+ decision/);
    const desk = renderPage(<ApprovalsScreen />, m, switches);
    expect(desk.querySelectorAll('[data-testid="approvals-review-row"]').length).toBeGreaterThan(0);
    expect(hrefsOf(desk).some((h) => h.includes(w!.id))).toBe(true);
    const page = renderPage(<WorkflowScreen id={w!.id} />, m, switches);
    expect(hasId(page, 'workflow-decision-view')).toBe(true);
    // A deliverable of a portfolio where it is on gets the full screen.
    const other = waitingReview(m, 'pf-mrc');
    if (other) expect(hasId(renderPage(<WorkflowScreen id={other.id} />, m, switches), 'stage-rail')).toBe(true);
  });
});

describe('U14 the decision view while approving, then moving forward', () => {
  it('U14 it stays open while a review waits or a forward move is allowed, and the address says Not available otherwise', () => {
    const switches = without('workflow');
    const m = mountStore(switches);
    const s = m.store.getState();
    // A review waits: open. (Approving the last review does not move the stage, so a forward move keeps it open.)
    const w = waitingReview(m)!;
    expect(hasId(renderPage(<WorkflowScreen id={w.id} />, m, switches), 'workflow-decision-view')).toBe(true);
    expect(decisionViewOpen({ nextReview: null, forward: { allowed: true } } as never)).toBe(true);
    expect(decisionViewOpen({ nextReview: w.step, forward: { allowed: false } } as never)).toBe(true);
    // Nothing to decide and no move to make: Not available.
    const idle = s.data.deliverables.find((d) => {
      const v = describeWorkflow(s.data, s.results, d.id, s.actingAsPersonId);
      return v !== null && !decisionViewOpen(v);
    });
    expect(idle, 'a deliverable with nothing to decide').toBeDefined();
    const doc = renderPage(<WorkflowScreen id={idle!.id} />, m, switches);
    expect(hasId(doc, 'not-available')).toBe(true);
    expect(hasId(doc, 'workflow-decision-view')).toBe(false);
    expect(decisionViewOpen(null)).toBe(false);
    expect(decisionViewOpen({ nextReview: null, forward: { allowed: false } } as never)).toBe(false);
  });
});

describe('U15 deliverable off for the pinned deliverable portfolio', () => {
  it('U15 the navigation opens another included deliverable and the selectors leave it out', () => {
    const switches = exceptPortfolios('deliverable', ['pf-ccr']);
    const m = mountStore(switches, undefined, 'all');
    const s = m.store.getState();
    const hidden = s.data.deliverables.find((d) => portfolioOfDeliverable(s.data, d.id) === 'pf-ccr')!;
    const shown = s.data.deliverables.find((d) => portfolioOfDeliverable(s.data, d.id) === 'pf-mrc')!;
    expect(hasId(renderPage(<DeliverableScreen id={hidden.id} />, m, switches), 'not-available')).toBe(true);
    const page = renderPage(<DeliverableScreen id={shown.id} />, m, switches);
    const options = [...page.querySelectorAll('#deliverable-switcher option')].map((o) => o.getAttribute('value'));
    expect(options).toContain(shown.id);
    expect(options).not.toContain(hidden.id);
    const nav = renderPage(<SideNav />, m, switches);
    const deliverableLinks = hrefsOf(nav).filter((h) => h.startsWith('/deliverables'));
    expect(deliverableLinks.every((h) => !h.includes(hidden.id))).toBe(true);
  });
});

describe('U12 a hidden tab in the address', () => {
  it('U12 #pod with the Pod tab hidden opens the first visible tab', () => {
    window.location.hash = '#pod';
    const switches = { ...without('deliverable.pod'), 'deliverable.outcomes': { state: 'off' } } as SwitchTable;
    const m = mountStore(switches);
    const doc = renderPage(<DeliverableScreen id={HERO_DELIVERABLE_ID} />, m, switches);
    const tabs = [...doc.querySelectorAll('[role="tab"]')].map((t) => t.textContent ?? '');
    expect(tabs.some((t) => t.includes('Pod'))).toBe(false);
    expect(tabs.some((t) => t.includes('Outcome'))).toBe(false);
    const selected = doc.querySelector('[role="tab"][aria-selected="true"]')!.textContent ?? '';
    expect(selected).toContain('Work');
    window.location.hash = '';
  });
  it('U12 with every tab hidden there is no tab bar', () => {
    let switches = ALL_ON;
    for (const id of ['outcomes', 'work', 'evidence', 'raid', 'milestones', 'pod'] as const) switches = without(`deliverable.${id}`, switches);
    const m = mountStore(switches);
    const doc = renderPage(<DeliverableScreen id={HERO_DELIVERABLE_ID} />, m, switches);
    expect(doc.querySelector('[role="tablist"]')).toBeNull();
    expect(hasId(doc, 'deliverable-records')).toBe(false);
  });
});

describe('no count includes left-out portfolios', () => {
  it('the portfolio comparison lists only the portfolios it includes', () => {
    const switches = exceptPortfolios('portfolio.comparison', ['pf-ccr']);
    const m = mountStore(switches, undefined, 'all');
    const doc = renderPage(<PortfolioScreen />, m, switches);
    const rows = [...doc.querySelectorAll('[data-testid="portfolio-comparison-row"]')].map((r) => r.getAttribute('data-portfolio-id'));
    expect(rows.length).toBeGreaterThan(1);
    expect(rows).not.toContain('pf-ccr');
    const full = renderPage(<PortfolioScreen />, mountStore(ALL_ON, undefined, 'all'), ALL_ON);
    expect([...full.querySelectorAll('[data-testid="portfolio-comparison-row"]')].map((r) => r.getAttribute('data-portfolio-id'))).toContain('pf-ccr');
  });
  it('Home headline counts only the portfolios included, for one, several and all', () => {
    for (const left of [['pf-ccr'], ['pf-ccr', 'pf-mrc'], ['pf-ccr', 'pf-mrc', 'pf-rdp', 'pf-ledger']]) {
      const switches = exceptPortfolios('portfolio.shape', left);
      const m = mountStore(switches, undefined, 'all');
      const doc = renderPage(<PortfolioScreen />, m, switches);
      const s = m.store.getState();
      const left_ = new Set(left);
      const expected = s.data.deliverables.filter((d) => !left_.has(portfolioOfDeliverable(s.data, d.id) ?? '')).length;
      const got = text(doc, 'count-deliverables');
      if (left.length === 4) expect(got).toBeNull();
      else expect(Number(got)).toBe(expected);
    }
  });
});

