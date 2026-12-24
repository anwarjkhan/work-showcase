// @vitest-environment jsdom
/**
 * U01 and U02 (work packet 32, section 7): loop over the section list itself, hiding each switchable
 * screen and each switchable part in turn, so a new entry is tested without extra work.
 */
import { describe, expect, it, vi } from 'vitest';
import { AboutScreen } from '@/components/about/AboutScreen';
import { AgentsScreen } from '@/components/agents/AgentsScreen';
import { ApprovalsScreen } from '@/components/agents/ApprovalsScreen';
import { BlueprintScreen } from '@/components/blueprint/BlueprintScreen';
import { DeliverableScreen } from '@/components/deliverable/DeliverableScreen';
import { EstateScreen } from '@/components/estate/EstateScreen';
import { EvidenceScreen } from '@/components/evidence/EvidenceScreen';
import { GlobalScreen } from '@/components/global/GlobalScreen';
import { HierarchyScreen } from '@/components/hierarchy/HierarchyScreen';
import { LifecycleScreen } from '@/components/lifecycle/LifecycleScreen';
import { PlanScreen } from '@/components/plan/PlanScreen';
import { PortfolioScreen } from '@/components/portfolio/PortfolioScreen';
import { RolesScreen } from '@/components/roles/RolesScreen';
import { SideNav } from '@/components/shell/SideNav';
import { SlidesScreen } from '@/components/slides/SlidesScreen';
import { WorkflowScreen } from '@/components/workflow/WorkflowScreen';
import { sectionById, SECTIONS, type SectionId } from '@/lib/config/sections';
import { HERO_DELIVERABLE_ID, WORKFLOW_DELIVERABLE_ID } from '@/lib/config/story';
import { targetOfHref } from '@/lib/sections/href';
import { ALL_ON, hasId, hrefsOf, mountStore, renderPage, without } from './harness';

vi.setConfig({ testTimeout: 60_000 });
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const SCREEN_ELEMENT: Record<string, () => React.ReactNode> = {
  portfolio: () => <PortfolioScreen />,
  hierarchy: () => <HierarchyScreen />,
  plan: () => <PlanScreen />,
  global: () => <GlobalScreen />,
  lifecycle: () => <LifecycleScreen />,
  workflow: () => <WorkflowScreen id={WORKFLOW_DELIVERABLE_ID} />,
  roles: () => <RolesScreen />,
  agents: () => <AgentsScreen />,
  deliverable: () => <DeliverableScreen id={HERO_DELIVERABLE_ID} />,
  blueprint: () => <BlueprintScreen />,
  evidence: () => <EvidenceScreen />,
  slides: () => <SlidesScreen />,
  about: () => <AboutScreen />,
  approvals: () => <ApprovalsScreen />,
  estate: () => <EstateScreen />,
};

const topScreen = (id: SectionId): SectionId => {
  let at = sectionById(id);
  while (at.parent) at = sectionById(at.parent);
  return at.id;
};

const switchableScreens = SECTIONS.filter((s) => s.kind === 'screen' && !s.always && !s.fixed);
// Pages that carry links to other screens.
const LINK_CARRIERS = ['portfolio', 'lifecycle', 'plan', 'hierarchy', 'global', 'roles', 'deliverable', 'agents', 'blueprint'] as const;

describe('U01 each switchable screen hidden in turn', () => {
  for (const def of switchableScreens) {
    it(`${def.id}: its address says Not available, no link to it remains, no page throws`, () => {
      const switches = without(def.id);
      const m = mountStore(switches, undefined, 'all');
      const own = renderPage(SCREEN_ELEMENT[def.id]!(), m, switches);
      // The workflow may open its decision view while a review waits (section 5); every other screen is simply not available.
      if (def.id === 'workflow') expect(hasId(own, 'not-available') || hasId(own, 'workflow-decision-view')).toBe(true);
      else expect(hasId(own, 'not-available'), `${def.id} own page`).toBe(true);

      const nav = renderPage(<SideNav />, m, switches);
      expect(hasId(nav, `nav-${def.id}`), `nav entry for ${def.id}`).toBe(false);
      // No empty row is left in the navigation where the entry was.
      for (const li of nav.querySelectorAll('li')) expect((li.textContent ?? '').trim(), 'empty navigation row').not.toBe('');
      const docs = [nav, ...LINK_CARRIERS.filter((c) => c !== def.id).map((c) => renderPage(SCREEN_ELEMENT[c]!(), m, switches))];
      for (const doc of docs) {
        for (const href of hrefsOf(doc)) {
          const t = targetOfHref(href);
          if (t && t.screen === def.id) {
            // The only link that may remain is the one from a waiting decision to its own decision view.
            expect(def.id === 'workflow' && hasId(doc, 'approvals-open-decision'), `${def.id}: ${href}`).toBe(true);
          }
        }
      }
    });
  }
});

describe('U02 each switchable part hidden in turn', () => {
  const parts = SECTIONS.filter((s) => s.kind === 'part' && !s.fixed && s.id !== 'guided-demo');
  const present: string[] = [];
  for (const def of parts) {
    it(`${def.id}: its test ids are absent and nothing throws`, () => {
      const top = topScreen(def.id);
      const ids = [...(typeof def.rootTestId === 'string' ? [def.rootTestId] : (def.rootTestId ?? [])), ...(def.testIds ?? [])];
      const element = SCREEN_ELEMENT[top]!;
      const onMount = mountStore(ALL_ON, undefined, 'all');
      const onDoc = renderPage(element(), onMount, ALL_ON);
      if (ids.some((id) => hasId(onDoc, id))) present.push(def.id);

      const switches = without(def.id);
      const m = mountStore(switches, undefined, 'all');
      const doc = renderPage(element(), m, switches);
      for (const id of ids) expect(hasId(doc, id), `${def.id}: ${id}`).toBe(false);
      for (const p of def.testIdPrefixes ?? []) expect(doc.querySelector(`[data-testid^="${p}"]`), `${def.id}: ${p}`).toBeNull();
      // The screen itself still stands.
      expect(hasId(doc, 'not-available'), `${def.id}: screen`).toBe(false);
    });
  }
  it('the loop really saw parts on the page (so the absence checks mean something)', () => {
    expect(present.length).toBeGreaterThan(15);
  });
});
