// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createDemoStore } from '@/lib/store/store';
import { DemoStoreProvider } from '@/lib/store/provider';
import { emptyValuesBook, sparseBook } from '@/lib/engine/sparse-fixture';
import { evidence } from '@/lib/engine/test-fixtures';
import { SideNav } from './shell/SideNav';
import { PageMetaProvider } from './shell/page-meta';
import { HierarchyScreen } from './hierarchy/HierarchyScreen';
import { PlanScreen } from './plan/PlanScreen';
import { LifecycleScreen } from './lifecycle/LifecycleScreen';
import { WorkflowScreen } from './workflow/WorkflowScreen';
import { GlobalScreen } from './global/GlobalScreen';
import { EvidenceScreen } from './evidence/EvidenceScreen';
import { AgentsScreen } from './agents/AgentsScreen';
import { RolesScreen } from './roles/RolesScreen';
import { AboutScreen } from './about/AboutScreen';
import { SlidesScreen } from './slides/SlidesScreen';
import { BlueprintScreen } from './blueprint/BlueprintScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

function renderPage(element: React.ReactNode, book = sparseBook) {
  const data = book();
  const td = data.deliverables[0]!;
  td.hubIds = [];
  const stage = data.pdlcRuns[0]!.stages[td.pdlcStage];
  Object.assign(stage.workProducts[0]!, {
    state: 'complete',
    jira: { key: 'DEMO-501', ownerId: 'p-owner', documentLink: 'https://docs.example.com/DEMO-501' },
  });
  const store = createDemoStore({ sourceId: 'db', label: 'Jira sample', data, loadable: [] });
  const html = renderToStaticMarkup(
    <DemoStoreProvider store={store}>
      <PageMetaProvider>{element}</PageMetaProvider>
    </DemoStoreProvider>,
  );
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return body;
}

const routes = {
  Navigation: <SideNav />,
  Hierarchy: <HierarchyScreen />,
  Plan: <PlanScreen />,
  Lifecycle: <LifecycleScreen />,
  Workflow: <WorkflowScreen id="td-1" />,
  Global: <GlobalScreen />,
  Evidence: <EvidenceScreen />,
  Agents: <AgentsScreen />,
  Roles: <RolesScreen />,
  About: <AboutScreen />,
  Slides: <SlidesScreen />,
  Blueprint: <BlueprintScreen />,
};

it.each(Object.entries(routes))('renders incomplete records on %s', (name, page) => {
  const body = renderPage(page);
  const text = body.textContent ?? '';
  expect(text.length).toBeGreaterThan(100);
  expect(
    text.match(
      /\b(?:null|undefined|NaN|Infinity)\b|Invalid Date|0 of 0|agree for every|Not recorded requires|Not required for Not recorded/i,
    ),
  ).toBeNull();
  expect(text).not.toContain('p-presenter');
  if (name === 'Navigation') {
    expect(body.querySelector('[data-testid="nav-deliverable"]')?.getAttribute('href')).toMatch(/^\/deliverables\/td-1\/?$/);
    expect(body.querySelector('[data-testid="nav-workflow"]')?.getAttribute('href')).toMatch(/^\/lifecycle\/td-1\/?$/);
  }
  if (name === 'Global') expect(text).toContain('Hub not recorded');
  if (name === 'Hierarchy') expect(body.querySelector('[data-testid="unlinked-work"]')?.textContent).toContain('Programme one');
  if (name === 'Plan') expect(body.querySelector('[data-testid="unplotted-work"]')?.textContent).toContain('Not recorded');
  if (name === 'Workflow') {
    expect(text).toContain('Risk tier not recorded');
    expect(text).toContain('DEMO-501');
    expect(text).toContain('Olive Owner');
    expect(body.querySelector('a[href="https://docs.example.com/DEMO-501"]')).toBeTruthy();
  }
});

it.each(Object.entries(routes))('shows the values the Jira sync left empty in words on %s', (name, page) => {
  const body = renderPage(page, emptyValuesBook);
  const text = body.textContent ?? '';
  expect(text.match(/\b(?:null|undefined|NaN|Infinity)\b|Invalid Date|1 Jan 1970/i)).toBeNull();
  if (name === 'Global') {
    const list = body.querySelector('[data-testid="hub-not-recorded"]')!.textContent!;
    expect(list).toContain('2 dependencies, 2 people outside the map');
    expect(list).toContain('Dependency dep-1');
    expect(list).toContain('Dependency dep-2');
    expect(list).toContain('Olive Owner, Ada Acceptor');
    expect(body.querySelector('[data-testid="global-headline"]')!.textContent).toContain('0 cross-hub dependencies');
  }
  if (name === 'Plan') {
    const tiles = body.querySelector('[data-testid="plan-summary"]')!.textContent!;
    expect(tiles).toContain('2 milestones with no date');
    expect(tiles).toContain('Regulatory milestones at risk1');
  }
});

it('does not offer the first gate on a validation with no date', () => {
  const gate = (observedAt: string | null) =>
    renderPage(<WorkflowScreen id="td-1" />, () => {
      const data = sparseBook();
      const run = data.pdlcRuns[0]!;
      run.currentStage = 'ideation-requirements';
      data.deliverables[0]!.pdlcStage = run.currentStage;
      for (const r of run.stages[run.currentStage].reviews) r.state = r.roleId === 'product-manager' ? 'pending' : 'approved';
      data.evidence.push(evidence('ev-rv', 'td-1', 'requirements-validation', { observedAt }));
      return data;
    }).querySelector('[data-testid="review-product-manager"]')!;
  const blocked = (e: Element) => e.querySelector('[data-target="approve-review:product-manager"]')!.getAttribute('aria-disabled') === 'true';
  expect(blocked(gate(null))).toBe(true);
  expect(blocked(gate('2027-03-05T10:00:00.000Z'))).toBe(false);
});
