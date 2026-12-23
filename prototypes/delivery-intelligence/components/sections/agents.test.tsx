// @vitest-environment jsdom
/** Work packet 32: an agent that is hidden is offered nowhere, and what a run reads. */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AboutScreen } from '@/components/about/AboutScreen';
import { AgentsScreen } from '@/components/agents/AgentsScreen';
import { DeliverableScreen } from '@/components/deliverable/DeliverableScreen';
import { LifecycleScreen } from '@/components/lifecycle/LifecycleScreen';
import { WorkflowScreen } from '@/components/workflow/WorkflowScreen';
import { AGENT_CATALOGUE, AGENT_IDS } from '@/lib/agents/catalogue';
import { describeWorkflow } from '@/lib/agents/workflow';
import type { SwitchTable } from '@/lib/config/section-switches';
import { HERO_DELIVERABLE_ID, WORKFLOW_DELIVERABLE_ID } from '@/lib/config/story';
import { portfolioOfDeliverable } from '@/lib/sections/scope';
import { ALL_ON, exceptPortfolios, hasId, mountStore, renderPage, without } from './harness';
import { live } from './live';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/agents/', useSearchParams: () => new URLSearchParams() }));
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const centre = (switches: SwitchTable) => renderPage(<AgentsScreen />, mountStore(switches), switches);
const optionsOf = (root: ParentNode, select: string) => [...root.querySelectorAll(`${select} option`)].map((o) => o.getAttribute('value')!);

describe('a hidden agent', () => {
  it.each(AGENT_IDS)('%s is offered nowhere in the Agent centre, and the count is right', (id) => {
    const on = centre(ALL_ON);
    expect(hasId(on, `agent-card-${id}`)).toBe(true);
    expect(optionsOf(on, '[data-testid="agent-select"]')).toContain(id);
    expect(on.body.textContent).toContain('Nine scripted agents, one set of rules');
    const doc = centre(without(`agent.${id}`));
    expect(hasId(doc, `agent-card-${id}`)).toBe(false);
    expect(optionsOf(doc, '[data-testid="agent-select"]')).toHaveLength(AGENT_IDS.length - 1);
    expect(optionsOf(doc, '[data-testid="agent-select"]')).not.toContain(id);
    expect(doc.body.textContent).toContain('Eight scripted agents, one set of rules');
    expect(doc.body.textContent).not.toMatch(/\bnine\b/i);
    expect(doc.body.textContent).not.toContain(AGENT_CATALOGUE[id].name);
  });
  it('has no preset, and a link to one, or to the agent, chooses another agent', () => {
    expect(hasId(centre(ALL_ON), 'preset-run-raid-quality')).toBe(true);
    const switches = without('agent.raid-quality');
    expect(hasId(centre(switches), 'preset-run-raid-quality')).toBe(false);
    window.location.hash = '#run-raid-quality';
    live(<AgentsScreen />, mountStore(switches), switches);
    expect((screen.getByTestId('agent-select') as HTMLSelectElement).value).not.toBe('raid-quality');
  });
  it('is not counted or named on About', () => {
    const about = (s: SwitchTable) => renderPage(<AboutScreen />, mountStore(s), s).querySelector('[data-testid="about-register"]')!.textContent!;
    expect(about(ALL_ON)).toContain('Nine deterministic agents');
    expect(about(without('agent.raid-quality'))).toContain('Eight deterministic agents');
    expect(about(without('agents'))).not.toContain('deterministic agent');
  });
  it('is not offered in the workflow, and no text there asks to run it', () => {
    const s = mountStore(ALL_ON).store.getState();
    const id = s.data.deliverables.find((d) => describeWorkflow(s.data, s.results, d.id, s.actingAsPersonId)?.stages.find((x) => x.current)?.agentId)!.id;
    const agent = describeWorkflow(s.data, s.results, id, s.actingAsPersonId)!.stages.find((x) => x.current)!.agentId!;
    const page = (switches: SwitchTable) => renderPage(<WorkflowScreen id={id} />, mountStore(switches), switches);
    expect(hasId(page(ALL_ON), 'agent-panel')).toBe(true);
    for (const switches of [without(`agent.${agent}`), without('workflow.agents'), without('agents'), exceptPortfolios(`agent.${agent}`, [portfolioOfDeliverable(s.data, id)!])]) {
      const doc = page(switches);
      expect(hasId(doc, 'agent-panel')).toBe(false);
      expect(doc.body.textContent).not.toMatch(/Run (the|agent|again)/);
    }
  });
  it('an empty history does not ask to run it', () => {
    // The workflow deliverable has no events yet in the sample book.
    const history = (switches: SwitchTable) => renderPage(<WorkflowScreen id={WORKFLOW_DELIVERABLE_ID} />, mountStore(switches), switches).querySelector('[data-testid="workflow-history-section"]')!.textContent!;
    expect(history(ALL_ON)).toContain('Run the stage agent to start the record.');
    for (const switches of [without('workflow.agents'), without('agents')]) {
      expect(history(switches)).toContain('No workflow events yet');
      expect(history(switches)).not.toContain('Run the stage agent');
    }
  });
  it('is not the next step of any deliverable, at any stage', () => {
    const asksOn: string[] = [];
    for (const d of mountStore(ALL_ON).store.getState().data.deliverables) {
      const next = (switches: SwitchTable) => renderPage(<WorkflowScreen id={d.id} />, mountStore(switches), switches).querySelector('[data-testid="next-step"]')?.textContent ?? '';
      if (/Run the .* agent/.test(next(ALL_ON))) asksOn.push(d.id);
      expect(next(without('workflow.agents')), d.id).not.toMatch(/Run the .* agent/);
    }
    expect(asksOn.length).toBeGreaterThan(0);
  });
  it('is not named on the lifecycle board', () => {
    const page = (switches: SwitchTable) => renderPage(<LifecycleScreen />, mountStore(switches), switches);
    expect(page(ALL_ON).body.textContent).toContain('Agents assist');
    const doc = page(without('agents'));
    expect(hasId(doc, 'cross-cutting-band')).toBe(false);
    expect(doc.body.textContent).not.toMatch(/Agents assist|stage agent/);
    for (const id of AGENT_IDS) expect(doc.body.textContent).not.toContain(AGENT_CATALOGUE[id].name);
  });
});

describe('agents.run left out for one portfolio', () => {
  const switches = exceptPortfolios('agents.run', ['pf-ccr']);
  it('the console does not offer its deliverables or presets about them', () => {
    const m = mountStore(switches);
    const { data } = m.store.getState();
    live(<AgentsScreen />, m, switches);
    expect(screen.queryByTestId('preset-status-hero')).toBeNull();
    fireEvent.change(screen.getByTestId('agent-select'), { target: { value: 'status-reporting' } });
    const offered = optionsOf(screen.getByTestId('run-console'), 'select:not([data-testid])').filter((v) => v.startsWith('td-'));
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((id) => portfolioOfDeliverable(data, id) === 'pf-ccr')).toEqual([]);
    expect(offered).toHaveLength(data.deliverables.filter((d) => portfolioOfDeliverable(data, d.id) !== 'pf-ccr').length);
  });
  it('a run across the portfolio reads nothing of it, and one about a deliverable reads the whole book', () => {
    const targets = (s: SwitchTable) => {
      const m = mountStore(s);
      expect(m.actions.startAgentRun('raid-quality', { kind: 'portfolio' }).ok).toBe(true);
      const st = m.store.getState();
      return st.proposals.map((p) => portfolioOfDeliverable(st.data, p.deliverableId!));
    };
    expect(targets(ALL_ON)).toContain('pf-ccr');
    for (const s of [switches, exceptPortfolios('agent.raid-quality', ['pf-ccr'])]) {
      const seen = targets(s);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen).not.toContain('pf-ccr');
    }
    const draft = (s: SwitchTable) => {
      const m = mountStore(s);
      const r = m.actions.startAgentRun('status-reporting', { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID });
      expect(r.ok).toBe(true);
      expect(m.store.getState().drafts.some((d) => d.runId === (r.ok && r.value.runId))).toBe(true);
      return JSON.stringify(m.store.getState().drafts);
    };
    // Another portfolio left out: the report about this deliverable still names what it depends on there.
    expect(draft(exceptPortfolios('agent.status-reporting', ['pf-mrc', 'pf-rdp', 'pf-ledger']))).toBe(draft(ALL_ON));
  });
});

describe('a run about one deliverable is judged by that deliverable', () => {
  const run = (switches: SwitchTable, id: string) => mountStore(switches).actions.startAgentRun('status-reporting', { kind: 'deliverable', deliverableId: id }).ok;
  it('it is refused in a portfolio the agent leaves out, and runs in the others', () => {
    const switches = exceptPortfolios('agent.status-reporting', ['pf-ccr']);
    expect(run(switches, HERO_DELIVERABLE_ID)).toBe(false);
    expect(run(switches, 'td-1007')).toBe(true);
    expect(mountStore(exceptPortfolios('agent.requirements-structuring', ['pf-ccr'])).actions.startAgentRun('requirements-structuring', { kind: 'deliverable', deliverableId: WORKFLOW_DELIVERABLE_ID }).ok).toBe(false);
  });
  it('the deliverable page does not promise an agent that is hidden', () => {
    const page = renderPage(<DeliverableScreen id={HERO_DELIVERABLE_ID} />, mountStore(without('agents')), without('agents'));
    expect(page.body.textContent).not.toContain('can propose them in the workflow');
  });
});

describe('a run that reads a narrowed book', () => {
  const summary = (switches: SwitchTable, agent: 'release-readiness' | 'portfolio-reconciliation') => {
    const m = mountStore(switches);
    const r = m.actions.startAgentRun(agent, { kind: 'portfolio' });
    expect(r.ok).toBe(true);
    return m.store.getState().agentRuns.at(-1)!.summary;
  };
  it.each(['release-readiness', 'portfolio-reconciliation'] as const)('%s says what it leaves out, and nothing with everything on', (agent) => {
    expect(summary(ALL_ON, agent)).not.toContain('Leaves out');
    expect(summary(exceptPortfolios(`agent.${agent}`, ['pf-rdp']), agent)).toContain('Leaves out: Risk Data Platforms.');
    expect(summary(exceptPortfolios('agents.run', ['pf-ccr', 'pf-rdp']), agent)).toContain('Leaves out: Counterparty');
  });
  it('the run history shows it', () => {
    const switches = exceptPortfolios('agent.release-readiness', ['pf-rdp']);
    const m = mountStore(switches);
    m.actions.startAgentRun('release-readiness', { kind: 'portfolio' });
    live(<AgentsScreen />, m, switches);
    fireEvent.click(screen.getByRole('tab', { name: /Run history/ }));
    expect(screen.getByTestId('run-history').textContent).toContain('Leaves out: Risk Data Platforms');
  });
});

describe('a programme left out of a run', () => {
  it('is refused as not available, not as missing', () => {
    const m = mountStore(exceptPortfolios('agents.run', ['pf-ccr']));
    const { data } = m.store.getState();
    const parent = new Map(data.pmNodes.map((n) => [n.id, n.parentId]));
    const programme = data.pmNodes.find((n) => n.level === 'programme' && data.deliverables.filter((d) => {
      for (let at: string | null | undefined = d.pmNodeId; at; at = parent.get(at)) if (at === n.id) return true;
      return false;
    }).every((d) => portfolioOfDeliverable(data, d.id) === 'pf-ccr'))!;
    const r = m.actions.startAgentRun('raid-quality', { kind: 'programme', pmNodeId: programme.id } as never);
    expect(r.ok === false && r.reason).toBe('That programme is not available here.');
    expect(mountStore(ALL_ON).actions.startAgentRun('raid-quality', { kind: 'programme', pmNodeId: 'pm-nope' } as never)).toMatchObject({ ok: false, reason: 'That programme does not exist.' });
  });
});
