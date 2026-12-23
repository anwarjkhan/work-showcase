/**
 * Writes down what every screen shows in every scope, so "with everything on, nothing changed" can be tested.
 *
 * The same file runs on two versions of the app: on the merge base it produced `merge-base.json`
 * (see `merge-base.test.tsx`), and in the test it runs on the code as it is now. So it uses only what both have.
 */
import { createHash } from 'node:crypto';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { ReactNode } from 'react';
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
import { AGENT_IDS } from '@/lib/agents/catalogue';
import { availableKinds, buildPack, buildSlides, packsFor, scopeKey, type SlideContext, type SlideScope } from '@/lib/slides';
import { createDemoActions } from '@/lib/store/actions';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import type { PortfolioData } from '@/lib/types';

/** A page: its whole text and its links (as fingerprints), and a few named blocks in words. */
export interface Page {
  text: string;
  links: string;
  /** Every button and form control: its text and whether it can be used. */
  controls?: string;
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
    controls: fingerprint(
      [...root.querySelectorAll('button, select, input, textarea')]
        .map((c) => `${c.tagName} ${c.textContent?.trim() ?? ''} ${(c as HTMLInputElement).value ?? ''} ${c.hasAttribute('disabled') || c.getAttribute('aria-disabled') === 'true' ? 'off' : 'on'}`)
        .join('\n'),
    ),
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

/** The scopes in which every deliverable and workflow page is drawn with each of its tabs. */
const PAGE_SCOPES = ['risk-capital', 'all', 'finance', 'pf-mrc'];
const TABS = ['', '#outcomes', '#work', '#evidence', '#raid', '#milestones', '#pod', '#status'];
const AGENT_RUNS = ['raid-quality', 'dependency-discovery', 'portfolio-reconciliation', 'executive-briefing', 'outcome-mapping'] as const;

function storeFor(data: PortfolioData | undefined, scope: string) {
  const store = createDemoStore(data ? { sourceId: 'db', label: 'Jira sample', data, loadable: [] } : undefined);
  const actions = createDemoActions(store);
  if (store.getState().scopeId !== scope) {
    const r = actions.setScope(scope);
    if (!r.ok) throw new Error(`scope ${scope}: ${r.reason}`);
  }
  return { store, actions };
}

/** Reads the slide context the screens use. */
function SlideContextOf({ into }: { into: (ctx: SlideContext) => void }) {
  into(useSlideContext());
  return null;
}

/** Every pack and every single slide for a subject, as a fingerprint each. */
function slidesOf(ctx: SlideContext, subject: SlideScope): Record<string, string> {
  const out: Record<string, string> = {};
  const attempt = (f: () => unknown) => {
    try {
      return fingerprint(JSON.stringify(f()));
    } catch (e) {
      return `error: ${e instanceof Error ? e.message : String(e)}`;
    }
  };
  for (const pack of packsFor(subject, ctx)) out[`pack ${pack}`] = attempt(() => buildPack(pack, subject, { includeRoleQueue: true } as never, ctx));
  for (const kind of availableKinds(subject)) out[`slide ${kind}`] = attempt(() => buildSlides(subject, [kind], ctx));
  return out;
}

/**
 * What the app shows with every switch on, mounted with effects (so hash tabs and `#hero` count):
 * - every screen in every scope (or the scopes given), `#hero` on Global, and the plan drawer of every deliverable;
 * - every deliverable page with each of its tabs, and every workflow page, in four scopes;
 * - every pack and single slide for a sample of subjects, in two scopes;
 * - every agent run on each kind of scope (what it says and proposes);
 * - "Approve all eligible" in the Agent centre, pressed by each person in turn (what is approved and refused).
 * The portfolio-wide agents have run in the scope `all`, so the queue and the drafts are not empty there.
 */
export function capture(data?: PortfolioData, scopes: readonly string[] = SCOPES): Capture {
  const out: Capture = {};
  for (const scope of scopes) {
    const { store, actions } = storeFor(data, scope);
    const wrap = (el: ReactNode) => (
      <DemoStoreProvider store={store}>
        <PageMetaProvider>{el}</PageMetaProvider>
      </DemoStoreProvider>
    );
    const put = (name: string, el: ReactNode, hash = '') => {
      window.location.hash = hash;
      render(wrap(el));
      out[`${scope} ${name}`] = pageOf(document.body);
      cleanup();
      window.location.hash = '';
    };
    for (const [name, screen] of Object.entries(SCREENS)) put(name, screen());
    put('global #hero', <GlobalScreen />, '#hero');
    for (const d of store.getState().data.deliverables) {
      if (PAGE_SCOPES.includes(scope) || scope === scopes[0]) {
        for (const tab of TABS) put(`deliverable ${d.id}${tab}`, <DeliverableScreen id={d.id} />, tab);
        put(`workflow ${d.id}`, <WorkflowScreen id={d.id} />);
      }
      put(`drawer ${d.id}`, <OpenDrawer id={d.id} />);
    }
    if (scope === 'all' || scope === 'pf-mrc') {
      let ctx: SlideContext | null = null;
      render(wrap(<SlideContextOf into={(c) => (ctx = c)} />));
      cleanup();
      const book = store.getState().data;
      const programmes = book.pmNodes.filter((n) => n.level === 'programme').slice(0, 3);
      const projects = book.pmNodes.filter((n) => n.level !== 'programme').slice(0, 2);
      const subjects: SlideScope[] = [
        { kind: 'portfolio' },
        { kind: 'blueprint' },
        ...[...programmes, ...projects].map((n) => ({ kind: 'pm-node', pmNodeId: n.id }) as SlideScope),
        ...['td-1001', 'td-1007', 'td-1016', 'td-2001'].filter((id) => book.deliverables.some((d) => d.id === id)).map((id) => ({ kind: 'deliverable', deliverableId: id }) as SlideScope),
        ...book.outcomes.slice(0, 3).map((o) => ({ kind: 'outcome', outcomeId: o.id }) as SlideScope),
      ];
      for (const subject of subjects) out[`${scope} slides ${scopeKey(subject)}`] = { text: '', links: '', blocks: slidesOf(ctx!, subject) };
    }
    if (scope === 'all') {
      for (const id of AGENT_RUNS) actions.startAgentRun(id, { kind: 'portfolio' });
      for (const name of ['agents', 'portfolio', 'plan', 'nav', 'pack'] as const) put(`${name} after runs`, SCREENS[name]!());
    }
  }
  if (scopes.includes('all')) {
    agentRuns(data, out);
    bulkApprovals(data, out);
  }
  return out;
}

/** Every agent on each kind of scope it might be given: whether it runs, what it says, finds and proposes. */
function agentRuns(data: PortfolioData | undefined, out: Capture) {
  const book = storeFor(data, 'all').store.getState().data;
  const programme = book.pmNodes.find((n) => n.level === 'programme');
  const subjects = [
    { kind: 'portfolio' },
    ...(programme ? [{ kind: 'programme', pmNodeId: programme.id }] : []),
    ...['td-1001', 'td-1016', 'td-2001'].filter((id) => book.deliverables.some((d) => d.id === id)).map((id) => ({ kind: 'deliverable', deliverableId: id })),
  ];
  for (const agent of AGENT_IDS) {
    for (const subject of subjects) {
      const { store, actions } = storeFor(data, 'all');
      const r = actions.startAgentRun(agent, subject as never);
      const s = store.getState();
      const run = s.agentRuns.at(-1);
      out[`run ${agent} ${JSON.stringify(subject)}`] = {
        text: fingerprint(JSON.stringify({ proposals: s.proposals.map((p) => [p.deliverableId, p.status, p.title]), drafts: s.drafts.length, findings: s.results.findings.length })),
        links: '',
        blocks: { result: r.ok ? 'ok' : `refused: ${r.reason}`, summary: (run?.summary ?? '').slice(0, 200) },
      };
    }
  }
}

/** "Approve all eligible" pressed in the Agent centre by each person, after two portfolio runs. */
function bulkApprovals(data: PortfolioData | undefined, out: Capture) {
  const people = storeFor(data, 'all').store.getState().data.people;
  for (const person of people) {
    const { store, actions } = storeFor(data, 'all');
    actions.startAgentRun('raid-quality', { kind: 'portfolio' });
    actions.startAgentRun('dependency-discovery', { kind: 'portfolio' });
    actions.setActingAs(person.id);
    render(
      <DemoStoreProvider store={store}>
        <PageMetaProvider>
          <AgentsScreen />
        </PageMetaProvider>
      </DemoStoreProvider>,
    );
    for (const button of [...document.querySelectorAll<HTMLButtonElement>('[data-testid="bulk-approve"]')]) if (!button.disabled) fireEvent.click(button);
    const s = store.getState();
    const count = (action: string) => String(s.audit.filter((e) => e.action === action).length);
    out[`bulk as ${person.id}`] = {
      ...pageOf(document.body),
      blocks: {
        approved: count('proposal.approved'),
        refused: count('governance.blocked'),
        refusedIds: s.audit.filter((e) => e.action === 'governance.blocked').map((e) => e.subject.id).join(','),
        statuses: s.proposals.map((p) => p.status[0]).join(''),
      },
    };
    cleanup();
  }
}
