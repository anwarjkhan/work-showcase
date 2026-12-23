// @vitest-environment jsdom
/** Work packet 32: the Plan. Forecasts come from the whole book; hiding dependencies hides only how they are drawn. */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanScreen } from '@/components/plan/PlanScreen';
import type { SwitchTable } from '@/lib/config/section-switches';
import { portfolioOfDeliverable } from '@/lib/sections/scope';
import { ALL_ON, exceptPortfolios, hasId, mountStore, renderPage, without } from './harness';
import { live } from './live';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/plan/', useSearchParams: () => new URLSearchParams() }));
afterEach(cleanup);

const plan = (switches: SwitchTable, scope = 'all') => renderPage(<PlanScreen />, mountStore(switches, undefined, scope), switches);
const tiles = (doc: Document) => [...doc.querySelectorAll('[data-testid="plan-summary"] > *')].map((e) => e.textContent ?? '');
const headline = (doc: Document) => `${doc.getElementById('plan-heading')?.textContent} ${doc.querySelector('[data-testid="plan-headline"] p')?.textContent}`;
const idsStarting = (doc: ParentNode, ...starts: string[]) => [...doc.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid')!).filter((id) => starts.some((s) => id.startsWith(s)));

/** Opens the drawer of a deliverable on the live timeline. */
function openDrawer(switches: SwitchTable, id: string, scope = 'all') {
  live(<PlanScreen />, mountStore(switches, undefined, scope), switches);
  fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
  fireEvent.click(document.querySelector(`[data-plan-bar="${id}"]`)!);
  return document.querySelector('[role="dialog"]')!;
}

describe('plan.dependencies off', () => {
  const off = without('plan.dependencies');
  it.each(['all', 'risk-capital', 'pf-ccr', 'pf-mrc', 'pf-rdp', 'pf-ledger'])('changes no forecast in the scope %s', (scope) => {
    const on = plan(ALL_ON, scope);
    const hidden = plan(off, scope);
    expect(headline(hidden)).toBe(headline(on));
    expect(tiles(hidden)).toEqual(tiles(on).filter((t) => !t.startsWith('Late dependencies')));
    expect(idsStarting(hidden, 'plan-ghost-', 'plan-slip-', 'plan-ms-shift-')).toEqual(idsStarting(on, 'plan-ghost-', 'plan-slip-', 'plan-ms-shift-'));
  });
  it('still says what slips in pf-ccr, and that a regulatory milestone is at risk', () => {
    const doc = plan(off, 'pf-ccr');
    expect(headline(doc)).toContain('3 of 14 commitments');
    expect(tiles(doc).find((t) => t.startsWith('Regulatory milestones at risk'))).toMatch(/^Regulatory milestones at risk1/);
  });
  it('hides the tile, the knock-on block, the connectors, the marks on the rows and the key of the connectors', () => {
    const on = plan(ALL_ON);
    expect(hasId(on, 'plan-late-tile') && hasId(on, 'plan-knock-ons')).toBe(true);
    const doc = plan(off);
    for (const id of ['plan-late-tile', 'plan-knock-ons']) expect(hasId(doc, id), id).toBe(false);
    expect(idsStarting(doc, 'plan-connector-', 'plan-in-', 'plan-out-')).toEqual([]);
    const key = (d: Document) => d.querySelector('[aria-label="Legend"]')!.textContent;
    expect(key(on)).toContain('Late dependency');
    expect(key(doc)).not.toContain('Late dependency');
    // The shifted bars are still drawn, so their key stays.
    expect(key(doc)).toContain('(shifted)');
  });
  it('the drawer shows no dependency rows, and still says why the dates moved', () => {
    const shown = openDrawer(ALL_ON, 'td-1001').textContent!;
    expect(shown).toContain('Incoming dependencies (');
    expect(shown).toContain('With dependency delay');
    cleanup();
    const hidden = openDrawer(off, 'td-1001').textContent!;
    expect(hidden).not.toContain('Incoming dependencies');
    expect(hidden).not.toContain('Outgoing dependencies');
    expect(hidden).not.toContain('With dependency delay');
    expect(hidden).toContain('passing the delay through');
  });
});

describe('plan.dependencies off for one portfolio', () => {
  const off = exceptPortfolios('plan.dependencies', ['pf-ccr']);
  it('hides the dependencies that portfolio receives, in every scope, and says how many are missing', () => {
    const s = mountStore(ALL_ON).store.getState();
    const toCcr = new Set(s.data.dependencies.filter((d) => portfolioOfDeliverable(s.data, d.toDeliverableId) === 'pf-ccr').map((d) => d.id));
    const marks = (doc: Document) => idsStarting(doc, 'plan-out-').map((id) => id.slice('plan-out-'.length));
    const expandedOut = (switches: SwitchTable) => {
      live(<PlanScreen />, mountStore(switches, undefined, 'pf-rdp'), switches);
      fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
      const out = marks(document);
      cleanup();
      return out;
    };
    const before = expandedOut(ALL_ON);
    expect(before.some((id) => toCcr.has(id))).toBe(true);
    expect(expandedOut(off)).toEqual(before.filter((id) => !toCcr.has(id)));
    const tile = plan(off, 'pf-rdp').querySelector('[data-testid="plan-late-tile"]')!.textContent;
    expect(tile).toMatch(/more to portfolios left out of this view/);
    expect(plan(ALL_ON, 'pf-rdp').querySelector('[data-testid="plan-late-tile"]')!.textContent).not.toContain('left out');
  });
  it('the drawer of a provider says how many of its dependencies are left out', () => {
    const text = openDrawer(off, 'td-1017', 'pf-rdp').textContent!;
    expect(text).toMatch(/Outgoing dependencies \(\d\)/);
    expect(text).toMatch(/\d more to portfolios left out of this view/);
  });
  it('with every outgoing dependency left out, the drawer draws the note and no empty list', () => {
    // td-1002 (pf-ccr) has one outgoing dependency, to td-1010 in pf-mrc.
    const drawer = openDrawer(exceptPortfolios('plan.dependencies', ['pf-mrc']), 'td-1002', 'pf-ccr');
    expect(drawer.textContent).toContain('Outgoing dependencies (0)');
    expect(drawer.textContent).toContain('1 more to portfolios left out of this view');
    expect([...drawer.querySelectorAll('ul')].filter((u) => u.children.length === 0)).toHaveLength(0);
  });
});

describe('the other parts of the plan', () => {
  it('plan.totals off for one portfolio narrows the totals and not the timeline', () => {
    const off = exceptPortfolios('plan.totals', ['pf-ccr']);
    const doc = plan(off);
    const others = plan(ALL_ON, 'pf-ccr');
    const n = (d: Document) => Number(/^Due this quarter(\d+?)\d+ deliverable/.exec(tiles(d)[0]!)?.[1] ?? NaN);
    const count = (d: Document) => d.querySelector('[data-testid="plan-summary"] > *')!.textContent!;
    expect(count(doc)).not.toBe(count(plan(ALL_ON)));
    expect(n(others)).toBeGreaterThan(0);
    expect(doc.querySelectorAll('[data-testid="plan-timeline"] [data-row]').length).toBe(plan(ALL_ON).querySelectorAll('[data-testid="plan-timeline"] [data-row]').length);
  });
  it('the programme filter offers every programme, less those the timeline leaves out altogether', () => {
    const options = (d: Document) => [...d.querySelectorAll('[data-testid="plan-timeline"] select option')].map((o) => o.getAttribute('value')).filter(Boolean);
    const s = mountStore(ALL_ON).store.getState();
    const programmes = s.data.pmNodes.filter((n) => n.level === 'programme').map((n) => n.id);
    expect(options(plan(ALL_ON, 'pf-mrc'))).toEqual(programmes);
    const ccrOnly = options(plan(exceptPortfolios('plan.timeline', ['pf-mrc', 'pf-rdp', 'pf-ledger'])));
    expect(ccrOnly.length).toBeGreaterThan(0);
    expect(ccrOnly.length).toBeLessThan(programmes.length);
  });
});

describe('the drawer of a deliverable whose portfolio hides the plan', () => {
  for (const id of ['plan', 'plan.timeline'] as const) {
    it(`is not offered or opened, with ${id} on except pf-rdp`, () => {
      const switches = exceptPortfolios(id, ['pf-rdp']);
      const drawer = openDrawer(switches, 'td-1001');
      const text = drawer.textContent!;
      // dep-01 comes from TD-1016 (pf-rdp): it is listed, but as text, not as a way into its plan.
      expect(text).toContain('TD-1016');
      const buttons = [...drawer.querySelectorAll('button')].map((b) => b.textContent ?? '');
      expect(buttons.some((b) => b.includes('TD-1016'))).toBe(false);
      expect(buttons.some((b) => /from TD-\d+/.test(b))).toBe(true);
      cleanup();
      // With everything on the button is there, and opens TD-1016's drawer.
      const on = openDrawer(ALL_ON, 'td-1001');
      const button = [...on.querySelectorAll('button')].find((b) => b.textContent?.includes('from TD-1016'))!;
      fireEvent.click(button);
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Stressed market-data extract service');
    });
  }
  it('the drawer itself renders nothing for such a deliverable', async () => {
    const { PlanDrawer } = await import('@/components/plan/PlanDrawer');
    const { usePlanIndex } = await import('@/components/plan/usePlanIndex');
    function Probe({ id }: { id: string }) {
      const state = usePlanIndex();
      return <PlanDrawer state={state} deliverableId={id} onClose={() => {}} onSelect={() => {}} />;
    }
    const switches = exceptPortfolios('plan.timeline', ['pf-rdp']);
    live(<Probe id="td-1016" />, mountStore(switches), switches);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    cleanup();
    live(<Probe id="td-1016" />, mountStore(ALL_ON), ALL_ON);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Stressed market-data extract service');
  });
});
