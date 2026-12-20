// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createDemoStore } from '@/lib/store/store';
import { DemoStoreProvider } from '@/lib/store/provider';
import { sparseBook } from '@/lib/engine/sparse-fixture';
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

function renderPage(element: React.ReactNode) {
  const data = sparseBook();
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
