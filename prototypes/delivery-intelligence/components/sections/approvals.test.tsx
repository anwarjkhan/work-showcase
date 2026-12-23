// @vitest-environment jsdom
/** Work packet 32: the Approvals screen, the approval queue and the decisions that wait behind a hidden screen. */
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsScreen } from '@/components/agents/AgentsScreen';
import { ApprovalsScreen } from '@/components/agents/ApprovalsScreen';
import { PortfolioScreen } from '@/components/portfolio/PortfolioScreen';
import { SideNav } from '@/components/shell/SideNav';
import { WorkflowScreen } from '@/components/workflow/WorkflowScreen';
import { describeWorkflow } from '@/lib/agents/workflow';
import type { SwitchTable } from '@/lib/config/section-switches';
import { portfolioOfDeliverable } from '@/lib/sections/scope';
import { ALL_ON, exceptPortfolios, hasId, hrefsOf, mountStore, renderPage, without, type Mounted } from './harness';
import { live, switchTo } from './live';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

/** A session in which the RAID quality agent has looked at the whole portfolio, then a build with these switches. */
function afterRun(switches: SwitchTable, scope = 'all'): Mounted {
  const m = mountStore(ALL_ON, undefined, scope);
  const r = m.actions.startAgentRun('raid-quality', { kind: 'portfolio' });
  if (!r.ok) throw new Error(r.reason);
  switchTo(m.store, switches);
  return m;
}
const statuses = (m: Mounted) => new Map(m.store.getState().proposals.map((p) => [p.id, p.status]));
const portfolioOf = (m: Mounted, id: string | null) => (id ? portfolioOfDeliverable(m.store.getState().data, id) : null);
const count = (id: string) => Number(screen.getByTestId(id).textContent);

/** Presses the bulk button and returns the ids whose status changed, and how many the button promised. */
function pressBulk(m: Mounted) {
  const before = statuses(m);
  const button = screen.getByTestId('bulk-approve');
  const promised = Number(/\((\d+) of \d+\)/.exec(button.textContent ?? '')![1]);
  // The pending proposals the button's group lists: the only ones it may try.
  const group = button.closest('[data-testid="queue-group"]')!;
  const listed = [...group.querySelectorAll('[data-testid="proposal-card"][data-status="pending"]')].map((c) => c.getAttribute('data-proposal-id')!);
  fireEvent.click(button);
  const after = statuses(m);
  const refused = m.store.getState().audit.filter((e) => e.action === 'governance.blocked').map((e) => e.subject.id);
  return { promised, listed, refused, changed: [...after].filter(([id, s]) => before.get(id) !== s).map(([id]) => id), after };
}

describe('"Approve all eligible" approves what the queue lists, and nothing else', () => {
  it.each(['pf-mrc', 'pf-rdp', 'pf-ccr', 'risk-capital', 'all'])('on Approvals in the scope %s', (scope) => {
    const m = afterRun(without('agents'), scope);
    const s = m.store.getState();
    live(<ApprovalsScreen />, m, without('agents'));
    if (!screen.queryByTestId('bulk-approve')) return expect(screen.queryAllByTestId('proposal-card').length).toBeLessThan(2);
    const last = pressBulk(m);
    const { promised, changed, after } = last;
    expect(promised).toBeGreaterThan(0);
    expect(changed).toHaveLength(promised);
    for (const id of changed) {
      expect(after.get(id)).toBe('approved');
      const p = s.proposals.find((x) => x.id === id)!;
      if (scope.startsWith('pf-')) expect(portfolioOf(m, p.deliverableId)).toBe(scope);
    }
    // The audit trail holds one approval for each, and a refusal for each listed one that could not be approved (as at the merge base).
    const events = m.store.getState().audit;
    expect(events.filter((e) => e.action === 'proposal.approved')).toHaveLength(promised);
    const { listed, refused } = last;
    expect(refused.every((id) => listed.includes(id))).toBe(true);
    expect(refused).toHaveLength(listed.length - promised);
  });
  it('approves none that the person acting may not approve, and records a refusal for each listed one, none for others', () => {
    const m = afterRun(without('agents'));
    const pending = m.store.getState().proposals.filter((p) => p.status === 'pending');
    const assignee = pending.find((p) => p.assigneeId)!.assigneeId!;
    m.actions.setActingAs(assignee);
    live(<ApprovalsScreen />, m, without('agents'));
    const { promised, changed, listed, refused } = pressBulk(m);
    expect(promised).toBeLessThan(listed.length);
    expect(changed).toHaveLength(promised);
    expect(m.store.getState().proposals.filter((p) => p.assigneeId === assignee && p.status === 'pending').length).toBe(pending.filter((p) => p.assigneeId === assignee).length);
    expect(refused.length).toBe(listed.length - promised);
    expect(refused.every((id) => listed.includes(id))).toBe(true);
    // The refusal sentence is on each refused card.
    for (const id of refused) expect(document.querySelector(`[data-proposal-id="${id}"] [data-testid="governance-refusal"]`), id).not.toBeNull();
  });
  it('in pf-mrc that is fewer than the run proposed', () => {
    const m = afterRun(without('agents'), 'pf-mrc');
    live(<ApprovalsScreen />, m, without('agents'));
    pressBulk(m);
    const left = m.store.getState().proposals.filter((p) => p.status === 'pending');
    expect(left.length).toBeGreaterThan(0);
    expect(left.every((p) => portfolioOf(m, p.deliverableId) !== 'pf-mrc' || p.assigneeId !== null)).toBe(true);
  });
  it('in the Agent centre, with one portfolio left out', () => {
    const switches = exceptPortfolios('agents', ['pf-ccr']);
    const m = afterRun(switches);
    const s = m.store.getState();
    live(<AgentsScreen />, m, switches);
    fireEvent.click(screen.getByTestId('queue-filter-pending'));
    const { promised, changed, refused } = pressBulk(m);
    expect(changed).toHaveLength(promised);
    for (const id of [...changed, ...refused]) expect(portfolioOf(m, s.proposals.find((x) => x.id === id)!.deliverableId)).not.toBe('pf-ccr');
    expect(m.store.getState().proposals.some((p) => p.status === 'pending' && portfolioOf(m, p.deliverableId) === 'pf-ccr')).toBe(true);
  });
  it('the Agent centre lists and counts no proposal of a portfolio it leaves out', () => {
    const m = afterRun(ALL_ON);
    const pending = (left: string[]) => m.store.getState().proposals.filter((p) => p.status === 'pending' && !left.includes(portfolioOf(m, p.deliverableId) ?? '')).length;
    expect(pending(['pf-ccr'])).toBeLessThan(pending([]));
    live(<AgentsScreen />, m, ALL_ON);
    expect(count('headline-pending')).toBe(pending([]));
    cleanup();
    const switches = exceptPortfolios('agents', ['pf-ccr']);
    switchTo(m.store, switches);
    live(<AgentsScreen />, m, switches);
    expect(count('headline-pending')).toBe(pending(['pf-ccr']));
    expect(count('pending-count')).toBe(pending(['pf-ccr']));
  });
});

describe('the Approvals screen', () => {
  it('U08 a proposal can be approved there by pressing the button', () => {
    const m = afterRun(without('agents'));
    live(<ApprovalsScreen />, m, without('agents'));
    const before = statuses(m);
    const button = screen.getAllByTestId('approve-button').find((b) => !b.hasAttribute('disabled') && b.getAttribute('aria-disabled') !== 'true')!;
    fireEvent.click(button);
    const changed = [...statuses(m)].filter(([id, s]) => before.get(id) !== s);
    expect(changed).toHaveLength(1);
    expect(changed[0]![1]).toBe('approved');
    expect(count('pending-count')).toBe([...before.values()].filter((s) => s === 'pending').length - 1);
  });
  it('lists the waiting proposals of the scope in view only', () => {
    const m = afterRun(without('agents'), 'pf-mrc');
    const inScope = m.store.getState().proposals.filter((p) => p.status === 'pending' && portfolioOf(m, p.deliverableId) === 'pf-mrc').length;
    const doc = renderPage(<ApprovalsScreen />, m, without('agents'));
    expect(inScope).toBeGreaterThan(0);
    expect(doc.querySelectorAll('[data-testid="proposal-card"]')).toHaveLength(inScope);
    expect(doc.querySelector('[data-testid="pending-count"]')!.textContent).toBe(String(inScope));
    expect(doc.querySelector('[data-testid="approvals-proposal-count"]')!.textContent).toBe(String(inScope));
  });
  it('is in the navigation whenever the Agent centre is hidden, also with nothing waiting behind it', () => {
    const nav = (switches: SwitchTable) => hrefsOf(renderPage(<SideNav />, mountStore(switches), switches));
    expect(nav(without('agents')).some((h) => h.startsWith('/approvals'))).toBe(true);
    expect(nav(ALL_ON).some((h) => h.startsWith('/approvals'))).toBe(false);
  });
  it('does not offer to reopen a run: there is no console to reopen it in', () => {
    const m = afterRun(without('agents'));
    live(<ApprovalsScreen />, m, without('agents'));
    fireEvent.click(screen.getByRole('tab', { name: /Run history/ }));
    expect(screen.getByTestId('run-history')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Reopen/ })).toBeNull();
    cleanup();
    // The Agent centre offers it while its console is shown.
    for (const [switches, offered] of [[ALL_ON, true], [without('agents.run'), false]] as const) {
      const n = afterRun(switches);
      live(<AgentsScreen />, n, switches);
      fireEvent.click(screen.getByRole('tab', { name: /Run history/ }));
      expect(screen.queryAllByRole('button', { name: /Reopen/ }).length > 0).toBe(offered);
      cleanup();
    }
  });
  it('does not tell anybody to run an agent', () => {
    const empty = (switches: SwitchTable, screen_ = <ApprovalsScreen />) => renderPage(screen_, mountStore(switches), switches).querySelector('[data-testid="queue-body"]')!.textContent!;
    expect(empty(without('agents'))).not.toContain('Run an agent');
    expect(empty(ALL_ON, <AgentsScreen />)).toContain('Run an agent that proposes changes');
    expect(empty(without('agents.run'), <AgentsScreen />)).not.toContain('Run an agent');
    const some = empty(without('agent.raid-quality'), <AgentsScreen />);
    expect(some).toContain('Run an agent');
    expect(some).not.toContain('RAID');
  });
});

/** Approves whatever still waits at the current stage of a deliverable, so that it is ready to move forward. */
function makeReady(m: Mounted): string {
  for (const d of m.store.getState().data.deliverables) {
    for (let guard = 0; guard < 6; guard++) {
      const s = m.store.getState();
      const view = describeWorkflow(s.data, s.results, d.id, s.actingAsPersonId);
      if (!view) break;
      if (!view.nextReview) {
        if (view.forward.allowed) return d.id;
        break;
      }
      if (view.nextReview.blocked || !view.nextReview.personId) break;
      if (!m.actions.approveReview(d.id, view.nextReview.stageId, view.nextReview.roleId as never, view.nextReview.personId).ok) break;
    }
  }
  throw new Error('no deliverable can be made ready');
}

describe('a deliverable ready to move forward, with the workflow screen hidden', () => {
  it('is listed on Approvals, counted on Home and offered in the navigation', () => {
    const switches = without('workflow');
    const m = mountStore(switches);
    const hidden = () => Number(renderPage(<ApprovalsScreen />, m, switches).querySelector('[data-testid="approvals-hidden-count"]')!.textContent);
    const already = new Set([...renderPage(<ApprovalsScreen />, m, switches).querySelectorAll('[data-testid="approvals-move-row"]')].map((r) => r.getAttribute('data-deliverable-id')));
    const before = hidden();
    const id = makeReady(m);
    expect(already.size === 0 || already.has(id)).toBe(true);
    const desk = renderPage(<ApprovalsScreen />, m, switches);
    const row = desk.querySelector(`[data-testid="approvals-move-row"][data-deliverable-id="${id}"]`)!;
    expect(row.textContent).toContain('Ready to move forward to');
    expect(row.querySelector('a')!.getAttribute('href')).toContain(id);
    expect(hidden()).toBe(before);
    expect(renderPage(<PortfolioScreen />, m, switches).querySelector('[data-testid="decisions-waiting"]')!.textContent).toContain(`${before} decision`);
    // Only this one left: it alone keeps the note on Home and the item in the navigation.
    const one = exceptPortfolios('workflow', [portfolioOf(m, id)!]);
    expect(hrefsOf(renderPage(<SideNav />, m, one)).some((h) => h.startsWith('/approvals'))).toBe(true);
    // It opens, it can be moved there, and then it is no longer waiting for that.
    live(<WorkflowScreen id={id} />, m, switches);
    const to = describeWorkflow(m.store.getState().data, m.store.getState().results, id, 'p-presenter')!.forward.to;
    const move = within(screen.getByTestId('move-bar')).getAllByRole('button').pop()!;
    fireEvent.click(move);
    expect(m.store.getState().data.deliverables.find((d) => d.id === id)!.pdlcStage).toBe(to);
    expect(hasId(renderPage(<ApprovalsScreen />, m, switches), 'approvals-screen')).toBe(true);
  });
  it('every review approved but not moved counts as one decision', () => {
    const switches = without('workflow');
    const m = mountStore(switches);
    const id = makeReady(m);
    const doc = renderPage(<ApprovalsScreen />, m, switches);
    const rows = doc.querySelectorAll('[data-testid="approvals-review-row"]').length + doc.querySelectorAll('[data-testid="approvals-move-row"]').length;
    expect(doc.querySelector('[data-testid="approvals-hidden-count"]')!.textContent).toBe(String(rows));
    expect(doc.querySelector(`[data-testid="approvals-review-row"][data-deliverable-id="${id}"]`)).toBeNull();
  });
});

describe('the queue filter in the Agent centre', () => {
  it('is kept when the first run of the session arrives', () => {
    const m = mountStore(ALL_ON);
    live(<AgentsScreen />, m, ALL_ON);
    fireEvent.click(screen.getByTestId('queue-filter-advisory'));
    expect(screen.getByTestId('queue-filter-advisory').getAttribute('aria-pressed')).toBe('true');
    expect(m.store.getState().audit).toHaveLength(0);
    fireEvent.click(screen.getByTestId('run-button'));
    expect(m.store.getState().agentRuns).toHaveLength(1);
    expect(screen.getByTestId('queue-filter-advisory').getAttribute('aria-pressed')).toBe('true');
  });
});
