/**
 * Writes down what every screen shows in every scope, so "with everything on, nothing changed" can be tested.
 *
 * The same file runs on two versions of the app: on the merge base it produced `merge-base.json`
 * (see `merge-base.test.tsx`), and in the test it runs on the code as it is now. So it uses only what both have.
 */
import { createHash } from 'node:crypto';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AboutScreen } from '@/components/about/AboutScreen';
import { AgentsScreen } from '@/components/agents/AgentsScreen';
import { BlueprintScreen } from '@/components/blueprint/BlueprintScreen';
import { DeliverableScreen } from '@/components/deliverable/DeliverableScreen';
import { EvidenceScreen } from '@/components/evidence/EvidenceScreen';
import { GlobalScreen } from '@/components/global/GlobalScreen';
import { HierarchyScreen } from '@/components/hierarchy/HierarchyScreen';
import { LifecycleScreen } from '@/components/lifecycle/LifecycleScreen';
import { PlanDrawer } from '@/components/plan/PlanDrawer';
import { PlanScreen } from '@/components/plan/PlanScreen';
import { usePlanIndex } from '@/components/plan/usePlanIndex';
import { PortfolioScreen } from '@/components/portfolio/PortfolioScreen';
import { RecordPanelProvider } from '@/components/records/RecordPanel';
import { RolesScreen } from '@/components/roles/RolesScreen';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { SideNav } from '@/components/shell/SideNav';
import { TopBar } from '@/components/shell/TopBar';
import { SlidesScreen } from '@/components/slides/SlidesScreen';
import { useSlideContext } from '@/components/slides/useSlideContext';
import { WorkflowScreen } from '@/components/workflow/WorkflowScreen';
import { buildPack } from '@/lib/slides';
import { createDemoActions } from '@/lib/store/actions';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import type { PortfolioData } from '@/lib/types';

/** A page: its whole text and its links (as fingerprints), and a few named blocks in words. */
export interface Page {
  text: string;
  links: string;
  blocks: Record<string, string>;
}
export type Capture = Record<string, Page>;

const SCOPES = ['risk-capital', 'all', 'markets', 'finance', 'pf-ccr', 'pf-mrc', 'pf-rdp', 'pf-ledger'];
/** The blocks kept in words, so a difference can be read. */
const IN_WORDS = /^(plan-late-tile|plan-heading|plan-drawer-block-(in|out)coming-dependencies-\d+|headline-.*|pending-count|portfolio-findings-count)$/;

const fingerprint = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 8);

function pageOf(root: ParentNode): Page {
  const blocks: Record<string, string> = {};
  for (const el of root.querySelectorAll('[data-testid], [id="plan-heading"]')) {
    const id = el.getAttribute('data-testid') ?? el.id;
    if (IN_WORDS.test(id)) blocks[id] = (el.textContent ?? '').slice(0, 120);
  }
  return {
    text: fingerprint(root.textContent || [...root.children].map((c) => c.textContent).join('')),
    links: fingerprint([...root.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).join('\n')),
    blocks,
  };
}

const SCREENS: Record<string, () => ReactNode> = {
  portfolio: () => <PortfolioScreen />,
  hierarchy: () => <HierarchyScreen />,
  plan: () => <PlanScreen />,
  global: () => <GlobalScreen />,
  lifecycle: () => <LifecycleScreen />,
  roles: () => <RolesScreen />,
  agents: () => <AgentsScreen />,
  blueprint: () => <BlueprintScreen />,
  evidence: () => <EvidenceScreen />,
  slides: () => <SlidesScreen />,
  about: () => <AboutScreen />,
  nav: () => <SideNav />,
  top: () => <TopBar />,
  pack: () => <Pack />,
};

function Pack() {
  const ctx = useSlideContext();
  return <pre>{JSON.stringify(buildPack('portfolio', { kind: 'portfolio' }, { includeRoleQueue: true } as never, ctx))}</pre>;
}

function OpenDrawer({ id }: { id: string }) {
  const state = usePlanIndex();
  return (
    <RecordPanelProvider>
      <PlanDrawer state={state} deliverableId={id} onClose={() => {}} onSelect={() => {}} />
    </RecordPanelProvider>
  );
}

/**
 * Every screen in every scope (or the scopes given), every deliverable and workflow page, and the plan drawer of
 * every deliverable. The portfolio-wide agents have run in the scope `all`, so the queue and the drafts are not empty.
 */
export function capture(data?: PortfolioData, scopes: readonly string[] = SCOPES): Capture {
  const out: Capture = {};
  for (const scope of scopes) {
    const store = createDemoStore(data ? { sourceId: 'db', label: 'Jira sample', data, loadable: [] } : undefined);
    const actions = createDemoActions(store);
    if (store.getState().scopeId !== scope) {
      const r = actions.setScope(scope);
      if (!r.ok) throw new Error(`scope ${scope}: ${r.reason}`);
    }
    const wrap = (el: ReactNode) => (
      <DemoStoreProvider store={store}>
        <PageMetaProvider>{el}</PageMetaProvider>
      </DemoStoreProvider>
    );
    const put = (name: string, el: ReactNode) => {
      out[`${scope} ${name}`] = pageOf(new DOMParser().parseFromString(renderToStaticMarkup(wrap(el)), 'text/html').body);
    };
    for (const [name, screen] of Object.entries(SCREENS)) put(name, screen());
    for (const d of store.getState().data.deliverables) {
      if (scope === scopes[0]) {
        put(`deliverable ${d.id}`, <DeliverableScreen id={d.id} />);
        put(`workflow ${d.id}`, <WorkflowScreen id={d.id} />);
      }
      render(wrap(<OpenDrawer id={d.id} />));
      out[`${scope} drawer ${d.id}`] = pageOf(document.body);
      cleanup();
    }
    if (scope === 'all') {
      for (const id of ['raid-quality', 'dependency-discovery', 'portfolio-reconciliation', 'executive-briefing', 'outcome-mapping'] as const) actions.startAgentRun(id, { kind: 'portfolio' });
      for (const name of ['agents', 'portfolio', 'plan', 'nav', 'pack'] as const) put(`${name} after runs`, SCREENS[name]!());
    }
  }
  return out;
}
