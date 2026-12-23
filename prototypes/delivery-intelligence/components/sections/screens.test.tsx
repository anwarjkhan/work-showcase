// @vitest-environment jsdom
/**
 * Work packet 32: gates and links, figures by portfolio, pickers, the guided demo and the Preview marks.
 * Each test is here because breaking the line behind it used to pass.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AboutScreen } from '@/components/about/AboutScreen';
import { AgentsScreen } from '@/components/agents/AgentsScreen';
import { BlueprintScreen } from '@/components/blueprint/BlueprintScreen';
import { DeliverableScreen } from '@/components/deliverable/DeliverableScreen';
import { DemoControl } from '@/components/demo/DemoControl';
import { DemoOverlay } from '@/components/demo/DemoOverlay';
import { demoStore } from '@/components/demo/demo-state';
import { EvidenceScreen } from '@/components/evidence/EvidenceScreen';
import { GlobalScreen } from '@/components/global/GlobalScreen';
import { PortfolioScreen } from '@/components/portfolio/PortfolioScreen';
import { RolesScreen } from '@/components/roles/RolesScreen';
import { SectionLink } from '@/components/sections/SectionLink';
import { PortfolioSwitcher } from '@/components/shell/PortfolioSwitcher';
import { ScopeBanner } from '@/components/shell/ScopeBanner';
import { SideNav } from '@/components/shell/SideNav';
import { TopBar } from '@/components/shell/TopBar';
import { SlidesScreen } from '@/components/slides/SlidesScreen';
import { WorkflowScreen } from '@/components/workflow/WorkflowScreen';
import { DEMO_STEPS } from '@/lib/config/demo-script';
import type { SwitchTable } from '@/lib/config/section-switches';
import { HERO_DELIVERABLE_ID, WORKFLOW_DELIVERABLE_ID } from '@/lib/config/story';
import { SectionScopeProvider } from '@/lib/sections/context';
import { availableDemoSteps } from '@/lib/sections/demo';
import { portfolioOfDeliverable } from '@/lib/sections/scope';
import { createDemoActions } from '@/lib/store/actions';
import { createDemoStore } from '@/lib/store/store';
import type { PortfolioData } from '@/lib/types';
import { ALL_ON, exceptPortfolios, hasId, hrefsOf, mountStore, ORDINARY, PREVIEWER, renderPage, without, type Mounted } from './harness';
import { live } from './live';

const push = vi.fn();
const at = { path: '/' };
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => at.path, useSearchParams: () => new URLSearchParams() }));
afterEach(() => {
  cleanup();
  demoStore.exit();
  push.mockClear();
  at.path = '/';
  window.location.hash = '';
});

const text = (doc: ParentNode, id: string) => doc.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
const page = (element: React.ReactNode, switches: SwitchTable, scope = 'all') => renderPage(element, mountStore(switches, undefined, scope), switches);

describe('links and moves to an address', () => {
  it('a select that points at a hidden deliverable does not move there', () => {
    // The page is open when the switches change: its list still holds the others, so the move itself must refuse.
    const m = mountStore(ALL_ON);
    live(<DeliverableScreen id="td-1001" />, m, exceptPortfolios('deliverable', ['pf-mrc']));
    const select = document.querySelector<HTMLSelectElement>('#deliverable-switcher')!;
    fireEvent.change(select, { target: { value: 'td-1002' } });
    expect(push).toHaveBeenCalledWith(expect.stringContaining('td-1002'));
    push.mockClear();
    select.append(new Option('hidden', 'td-1007'));
    fireEvent.change(select, { target: { value: 'td-1007' } });
    expect(push).not.toHaveBeenCalled();
  });
  it('a hidden target leaves the text of a link in a sentence, and nothing of a button', () => {
    const doc = page(<><SectionLink href="/plan/">in a sentence</SectionLink><SectionLink href="/plan/" plain="hide">as a button</SectionLink></>, without('plan'));
    expect(doc.body.textContent).toBe('in a sentence');
    expect(hrefsOf(doc)).toEqual([]);
  });
  it('a link to a hidden tab, or to a hidden run console, is not offered', () => {
    const links = (s: SwitchTable) => hrefsOf(page(<><SectionLink href="/deliverables/td-1001/#raid">a</SectionLink><SectionLink href="/deliverables/td-1001/">b</SectionLink><SectionLink href="/agents/#run-raid-quality">c</SectionLink><SectionLink href="/agents/">d</SectionLink></>, s));
    expect(links(ALL_ON)).toHaveLength(4);
    expect(links(without('deliverable.raid'))).toEqual(expect.not.arrayContaining([expect.stringContaining('#raid')]));
    expect(links(without('deliverable.raid'))).toHaveLength(3);
    expect(links(without('agents.run'))).toEqual(expect.not.arrayContaining([expect.stringContaining('#run-')]));
    expect(links(without('agents.run'))).toHaveLength(3);
  });
  it('the portfolio switcher has no button to the connection plan when About is hidden', () => {
    const open = (switches: SwitchTable) => {
      live(<PortfolioSwitcher />, mountStore(switches), switches);
      fireEvent.click(screen.getByTestId('portfolio-switcher'));
      for (let i = 0; i < 4; i++) for (const t of [...document.querySelectorAll<HTMLElement>('[data-testid^="portfolio-toggle-"]')]) if (t.closest('[role="none"]')?.querySelector('[aria-expanded="false"]')) fireEvent.click(t);
      const target = document.querySelector<HTMLElement>('[data-testid^="portfolio-option-"][data-status="not-loaded"]');
      if (!target) throw new Error('no portfolio opens the preview');
      fireEvent.click(target);
      return screen.getByTestId('portfolio-preview');
    };
    const on = open(ALL_ON);
    const label = on.querySelector('[data-testid="portfolio-preview-plan"]')!.textContent!;
    cleanup();
    const off = open(without('about'));
    expect(off.querySelector('[data-testid="portfolio-preview-plan"]')).toBeNull();
    expect(off.textContent).not.toContain(label);
  });
});

describe('figures of a partly left out portfolio', () => {
  const left = ['pf-ccr'];
  const outside = (id: string, data: PortfolioData) => portfolioOfDeliverable(data, id) !== 'pf-ccr';
  it('a screen that reads the whole book is narrowed, and says so', () => {
    const switches = exceptPortfolios('agents', left);
    const n = (s: SwitchTable) => Number(text(page(<AgentsScreen />, s), 'headline-findings'));
    expect(n(switches)).toBeLessThan(n(ALL_ON));
  });
  it.each([
    ['agents', <AgentsScreen key="a" />],
    ['evidence', <EvidenceScreen key="e" />],
    ['slides', <SlidesScreen key="s" />],
    ['about', <AboutScreen key="b" />],
    ['blueprint', <BlueprintScreen key="t" />],
  ] as const)('%s says what it leaves out, whatever the scope, and nothing with everything on', (id, element) => {
    for (const scope of ['all', 'pf-mrc']) {
      expect(text(page(element, exceptPortfolios(id, left), scope), 'book-left-out')).toContain('Counterparty');
      expect(text(page(element, ALL_ON, scope), 'book-left-out')).toBeNull();
    }
  });
  it('the scope banner counts what the screen shows, not the whole scope', () => {
    const switches = exceptPortfolios('portfolio', left);
    const { data } = mountStore(ALL_ON).store.getState();
    const n = (s: SwitchTable) => Number.parseInt(text(page(<PortfolioScreen />, s), 'scope-banner-count')!, 10);
    expect(n(ALL_ON)).toBe(data.deliverables.length);
    // Judged by the screen in view, as it wraps its own banner.
    const banner = (s: SwitchTable) => Number.parseInt(text(page(<SectionScopeProvider scope={{ id: 'plan' }}>{<ScopeBanner />}</SectionScopeProvider>, s), 'scope-banner-count')!, 10);
    expect(banner(exceptPortfolios('plan', left))).toBe(data.deliverables.filter((d) => outside(d.id, data)).length);
    expect(n(switches)).toBeLessThanOrEqual(n(ALL_ON));
  });
  it('the map of the Global screen has its own figures', () => {
    // The map card itself (hubs, arcs and legend), drawn from the map's own model.
    const map = (s: SwitchTable) => page(<GlobalScreen />, s).querySelector('[data-testid="global-map"]')!.outerHTML;
    const only = exceptPortfolios('global.map', left);
    const list = exceptPortfolios('global.list', left);
    expect(map(only)).not.toBe(map(ALL_ON));
    expect(map(list)).toBe(map(ALL_ON));
  });
  it('a map hidden after it was chosen does not stay chosen', () => {
    const doc = page(<GlobalScreen />, without('global.map'));
    expect(hasId(doc, 'global-map-view')).toBe(false);
    expect(doc.querySelector('[data-testid="global-list-view"]')!.closest('[hidden]')).toBeNull();
    window.location.hash = '#hero';
    live(<GlobalScreen />, mountStore(without('global.map')), without('global.map'));
    expect(screen.queryByTestId('global-map-view')).toBeNull();
    expect(screen.getByTestId('global-list-view')).toBeTruthy();
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? 'List').not.toContain('Map');
  });
  it('with the seat gaps hidden, By role gives no gap figure anywhere', () => {
    expect(page(<RolesScreen />, ALL_ON).body.textContent).toMatch(/\d seat gap/);
    const doc = page(<RolesScreen />, without('roles.seat-gaps'));
    expect(doc.body.textContent).not.toMatch(/seat gap/i);
    expect(text(doc, 'role-counts')).toContain('coming up');
  });
});

/** A small book: the first deliverable of two portfolios, one of them taken out of its portfolio. */
function smallBook(): PortfolioData {
  const book = createDemoStore().getState().data;
  const keep = ['td-1001', 'td-1017'].map((id) => book.deliverables.find((d) => d.id === id)!);
  return {
    ...book,
    deliverables: keep,
    investmentRequests: book.investmentRequests.map((ir) => (ir.id === keep[1]!.investmentRequestId ? ({ ...ir, portfolioId: null } as unknown as typeof ir) : ir)),
  };
}
function mountBook(data: PortfolioData, switches: SwitchTable): Mounted {
  const base = createDemoStore(undefined, undefined, { switches, viewer: ORDINARY });
  base.setState((s) => ({ ...s, data }));
  const actions = createDemoActions(base);
  actions.setScope('all');
  return { store: base, actions };
}

describe('deliverables in no portfolio', () => {
  const doc = (switches: SwitchTable) => renderPage(<SectionScopeProvider scope={{ id: 'plan' }}><ScopeBanner /></SectionScopeProvider>, mountBook(smallBook(), switches), switches);
  it('with everything on, they are counted and nothing is said to be left out', () => {
    expect(portfolioOfDeliverable(smallBook(), 'td-1017')).toBeNull();
    expect(text(doc(ALL_ON), 'scope-banner-count')).toMatch(/^2 /);
    expect(text(doc(ALL_ON), 'scope-banner-left-out')).toBeNull();
  });
  it('when an exception leaves them out too, the banner says so', () => {
    const switches = exceptPortfolios('plan', ['pf-ccr']);
    const d = doc(switches);
    const left = text(d, 'scope-banner-left-out') ?? '';
    const counted = Number.parseInt(text(d, 'scope-banner-count')!, 10);
    expect(left).toContain('Counterparty');
    // Whichever way the rule goes for them, the count and the note agree.
    expect(left.includes('deliverables in no portfolio')).toBe(counted === 0);
  });
  it('when a switch for chosen portfolios leaves them out, the banner names them and does not count them', () => {
    const switches: SwitchTable = { ...ALL_ON, plan: { state: 'chosen', portfolios: ['pf-ccr'] } };
    const d = doc(switches);
    expect(text(d, 'scope-banner-count')).toMatch(/^1 /);
    expect(text(d, 'scope-banner-left-out')).toContain('deliverables in no portfolio');
  });

});

describe('lists of records to choose from', () => {
  it('the workflow picker leaves out deliverables whose workflow is hidden', () => {
    const options = (s: SwitchTable) => [...page(<WorkflowScreen id="td-1007" />, s).querySelectorAll('[data-testid="deliverable-switcher"] option')].map((o) => o.getAttribute('value')!);
    const { data } = mountStore(ALL_ON).store.getState();
    const all = options(ALL_ON);
    expect(all.some((id) => portfolioOfDeliverable(data, id) === 'pf-ccr')).toBe(true);
    expect(options(exceptPortfolios('workflow', ['pf-ccr']))).toEqual(all.filter((id) => portfolioOfDeliverable(data, id) !== 'pf-ccr'));
  });
  it('previous and next on a deliverable page skip hidden deliverables', () => {
    const { data } = mountStore(ALL_ON).store.getState();
    const buttons = (s: SwitchTable, id: string) => [...page(<DeliverableScreen id={id} />, s).querySelectorAll('[data-testid="deliverable-detail-switcher"] button')].map((b) => b.getAttribute('aria-label') ?? '').join(' ');
    let met = 0;
    for (const d of data.deliverables) {
      const own = portfolioOfDeliverable(data, d.id)!;
      const others = ['pf-ccr', 'pf-mrc', 'pf-rdp', 'pf-ledger'].filter((p) => p !== own);
      const hidden = data.deliverables.filter((x) => portfolioOfDeliverable(data, x.id) !== own).map((x) => x.ref);
      const names = (t: string) => hidden.filter((ref) => t.includes(ref));
      if (names(buttons(ALL_ON, d.id)).length === 0) continue;
      met += 1;
      expect(names(buttons(exceptPortfolios('deliverable', others), d.id)), d.id).toEqual([]);
    }
    expect(met).toBeGreaterThan(0);
  });
  it.each(['all', 'risk-capital', 'finance', 'pf-mrc', 'pf-ccr', 'pf-ledger'])('the navigation opens the pinned records in the scope %s', (scope) => {
    const nav = (s: SwitchTable) => hrefsOf(page(<SideNav />, s, scope)).filter((h) => /td-/.test(h)).join(' ');
    expect(nav(ALL_ON)).toContain(HERO_DELIVERABLE_ID);
    expect(nav(ALL_ON)).toContain(WORKFLOW_DELIVERABLE_ID);
    const without_ = nav(exceptPortfolios('workflow', ['pf-ccr'], exceptPortfolios('deliverable', ['pf-ccr'])));
    expect(without_).not.toContain(HERO_DELIVERABLE_ID);
    expect(without_).not.toContain(WORKFLOW_DELIVERABLE_ID);
    if (scope !== 'pf-ccr') expect(without_.match(/td-/g)).toHaveLength(2);
  });
});

describe('the guided demo', () => {
  /** Every screen off except these. */
  const only = (...ids: string[]): SwitchTable => {
    let s = ALL_ON;
    for (const id of ['hierarchy', 'deliverable', 'global', 'plan', 'lifecycle', 'roles', 'workflow', 'agents', 'blueprint', 'evidence'] as const) if (!ids.includes(id)) s = without(id, s);
    return s;
  };
  it('is offered with two or more steps only', () => {
    expect(hasId(page(<DemoControl />, ALL_ON), 'demo-start')).toBe(true);
    expect(hasId(page(<DemoControl />, only('plan')), 'demo-start')).toBe(true);
    expect(hasId(page(<DemoControl />, only()), 'demo-start')).toBe(false);
    expect(hasId(page(<DemoControl />, without('guided-demo')), 'demo-start')).toBe(false);
  });
  it('the overlay is gone when the demo is hidden, also while one is running', () => {
    demoStore.start();
    live(<DemoOverlay />, mountStore(ALL_ON), ALL_ON);
    expect(screen.queryByTestId('demo-overlay')).not.toBeNull();
    cleanup();
    live(<DemoOverlay />, mountStore(without('guided-demo')), without('guided-demo'));
    expect(screen.queryByTestId('demo-overlay')).toBeNull();
  });
  it('one that is running with too few steps left shows no step count, and can be left', () => {
    demoStore.start();
    live(<><DemoControl /><DemoOverlay /></>, mountStore(only()), only());
    expect(document.body.textContent).not.toContain('Step 1 of 1');
    expect(screen.queryByTestId('demo-overlay')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Exit guided demo' }));
    expect(demoStore.get().running).toBe(false);
  });
  it('Next and Previous skip a hidden step', () => {
    const switches = without('roles');
    const roles = DEMO_STEPS.findIndex((x) => x.screen === 'By role');
    demoStore.start();
    demoStore.goto(roles - 1);
    live(<DemoControl />, mountStore(switches), switches);
    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(demoStore.get().step).toBe(roles + 1);
    fireEvent.click(screen.getByRole('button', { name: 'Previous step' }));
    expect(demoStore.get().step).toBe(roles - 1);
    expect(push).toHaveBeenCalledTimes(2);
  });
  it('the step about the RAID quality agent needs that agent and the console', () => {
    const { data } = mountStore(ALL_ON).store.getState();
    const step = DEMO_STEPS.findIndex((x) => x.n === 9);
    const has = (switches: SwitchTable) => availableDemoSteps({ switches, viewer: ORDINARY }, data, 'all').includes(step);
    expect(has(ALL_ON)).toBe(true);
    for (const id of ['agents', 'agents.run', 'agent.raid-quality'] as const) expect(has(without(id)), id).toBe(false);
    expect(has(without('agent.release-readiness'))).toBe(true);
  });
});

describe('the Preview mark', () => {
  const switches: SwitchTable = { ...ALL_ON, plan: { state: 'preview' } };
  it('is on the navigation item and on the heading of a screen in preview, for a previewer', () => {
    at.path = '/plan/';
    const doc = renderPage(<><SideNav /><TopBar /></>, mountStore(switches, PREVIEWER), switches, PREVIEWER);
    expect(doc.querySelector('[data-testid="nav-plan"] [data-testid="preview-badge"]')).not.toBeNull();
    expect(doc.querySelector('[data-testid="page-title"]')!.parentElement!.querySelector('[data-testid="preview-badge"]')).not.toBeNull();
    expect(doc.querySelectorAll('[data-testid="preview-badge"]')).toHaveLength(2);
  });
  it('is on nothing else: another page has only the navigation item marked, and an ordinary viewer sees neither', () => {
    const doc = renderPage(<><SideNav /><TopBar /></>, mountStore(switches, PREVIEWER), switches, PREVIEWER);
    expect(doc.querySelectorAll('[data-testid="preview-badge"]')).toHaveLength(1);
    const plain = renderPage(<><SideNav /><TopBar /></>, mountStore(switches), switches);
    expect(hasId(plain, 'nav-plan') || hasId(plain, 'preview-badge')).toBe(false);
  });
});
