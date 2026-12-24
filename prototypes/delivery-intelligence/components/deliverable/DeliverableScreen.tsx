'use client';

/**
 * Deliverable detail (D13), `/deliverables/[id]`.
 *
 * Supported URL hashes (used by the guided demo):
 *   #status      scrolls to and focuses the drafted weekly status section
 *   #evidence    opens the Evidence tab, scrolls to it and focuses the tab
 *   #outcomes, #work, #raid, #milestones, #pod   open that tab the same way
 *   #why         scrolls to "Why the evidence says ..."
 *
 * Everything is read from the store, so it follows approvals, workflow actions
 * and Reset demo as they happen.
 */
import { CalendarDays, FileCheck2, Network, SquareKanban, Target, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageMeta } from '@/components/shell';
import { SectionGate } from '@/components/sections/SectionGate';
import { useSectionFor } from '@/lib/sections/hooks';
import { AddToSlides } from '@/components/slides/AddToSlides';
import { EmptyState, SectionHeading, TabPanel, Tabs } from '@/components/ui';
import { terms } from '@/lib/config/terminology';
import { useClock, useEngineResult, usePortfolioData } from '@/lib/store';
import { subscribeHash } from '@/lib/nav/hash';
import { UnloadedDeliverable } from '@/components/shell/UnloadedDeliverable';
import { EvidenceTab } from './EvidenceTab';
import { MilestonesTab } from './MilestonesTab';
import { OutcomesTab } from './OutcomesTab';
import { PodTab } from './PodTab';
import { RaidTab } from './RaidTab';
import { RecordsProvider } from './records';
import { StatusReport } from './StatusReport';
import { DeliverableSwitcher, VerdictHeader } from './VerdictHeader';
import { WhyEvidence } from './WhyEvidence';
import { WorkTab } from './WorkTab';
import { buildDeliverableModel } from './model';

const TAB_SLIDE_KIND = { outcomes: 'td-outcomes', raid: 'td-raid', milestones: 'td-plan', pod: 'td-pod' } as const;
const TAB_IDS = ['outcomes', 'work', 'evidence', 'raid', 'milestones', 'pod'] as const;
type TabId = (typeof TAB_IDS)[number];

export function DeliverableScreen({ id }: { id: string }) {
  const exists = usePortfolioData().deliverables.some((x) => x.id === id);
  // A deliverable that is not loaded keeps today's message; a loaded one is judged by its own portfolio.
  if (!exists) return <DeliverableBody id={id} />;
  return (
    <SectionGate id="deliverable" deliverableId={id}>
      <DeliverableBody id={id} />
    </SectionGate>
  );
}

function DeliverableBody({ id }: { id: string }) {
  const data = usePortfolioData();
  const shown: Record<TabId | 'why' | 'status', boolean> = {
    outcomes: useSectionFor('deliverable.outcomes', id).visible,
    work: useSectionFor('deliverable.work', id).visible,
    evidence: useSectionFor('deliverable.evidence', id).visible,
    raid: useSectionFor('deliverable.raid', id).visible,
    milestones: useSectionFor('deliverable.milestones', id).visible,
    pod: useSectionFor('deliverable.pod', id).visible,
    why: useSectionFor('deliverable.why', id).visible,
    status: useSectionFor('deliverable.status-report', id).visible,
  };
  const result = useEngineResult();
  const clock = useClock();
  const model = useMemo(() => buildDeliverableModel(data, result, clock, id), [data, result, clock, id]);
  const [wanted, setTab] = useState<TabId>('outcomes');
  const present = model !== null;

  const applyHash = useCallback(() => {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    const go = (fn: () => void) => window.setTimeout(fn, 60);
    if ((TAB_IDS as readonly string[]).includes(hash)) {
      setTab(hash as TabId);
      go(() => {
        const wrap = document.getElementById('detail');
        wrap?.scrollIntoView({ block: 'start' });
        wrap?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
      });
    } else if (hash === 'status' || hash === 'why') {
      go(() => {
        const el = document.getElementById(hash === 'status' ? 'status' : 'why-evidence-wrap');
        el?.scrollIntoView({ block: 'start' });
        el?.focus({ preventScroll: true });
      });
    }
  }, [setTab]);

  useEffect(() => {
    if (!present) return;
    const first = window.setTimeout(applyHash, 0);
    const stop = subscribeHash(applyHash);
    return () => {
      window.clearTimeout(first);
      stop();
    };
  }, [present, applyHash, id]);

  const d = model?.deliverable;
  if (!model || !d) {
    return <UnloadedDeliverable id={id} fallback={<EmptyState title="Deliverable not found" description={`No deliverable has the id ${id} in the current data.`} />} />;
  }

  const allTabs = [
    { id: 'outcomes', label: terms.hierarchy.outcome + 's', count: model.outcomes.length, icon: <Target /> },
    { id: 'work', label: 'Work', count: model.work.length, icon: <SquareKanban /> },
    { id: 'evidence', label: 'Evidence register', count: model.evidence.length, icon: <FileCheck2 /> },
    { id: 'raid', label: 'RAID and dependencies', count: model.raid.length + model.dependencies.length, icon: <Network /> },
    { id: 'milestones', label: 'Milestones', count: model.milestones.length, icon: <CalendarDays /> },
    { id: 'pod', label: 'Pod', count: model.members.length + model.agents.length, icon: <Users /> },
  ];
  const tabs = allTabs.filter((t) => shown[t.id as TabId]);
  // A tab that is hidden (also one asked for in the address) falls back to the first tab that is shown.
  const tab: TabId | null = tabs.some((t) => t.id === wanted) ? wanted : ((tabs[0]?.id as TabId | undefined) ?? null);

  return (
    <RecordsProvider deliverableId={id}>
      <PageMeta title={d.title} subtitle={`${d.ref} · ${terms.hierarchy.deliverable}`} provenance={['computed', 'reported', 'sample']} />
      <div className="flex min-w-0 flex-col gap-6" data-testid="deliverable-screen" data-deliverable={id}>
        <h2 className="sr-only">Verdict for {d.ref}</h2>
        <DeliverableSwitcher model={model} />
        <VerdictHeader model={model} />
        {shown.why && (
          <div id="why-evidence-wrap" data-testid="why-evidence-block" tabIndex={-1} className="scroll-mt-20 outline-none">
            <WhyEvidence model={model} />
          </div>
        )}

        {tab !== null && (
        <section data-testid="deliverable-records" id="detail" aria-labelledby="detail-heading" className="flex min-w-0 scroll-mt-20 flex-col gap-4">
          <SectionHeading id="detail-heading" title="The records behind the verdict" description="Outcomes, work, evidence, risks, dependencies, milestones and the pod. Click any row for the full record."
            actions={tab in TAB_SLIDE_KIND ? <AddToSlides kind={TAB_SLIDE_KIND[tab as keyof typeof TAB_SLIDE_KIND]} scope={{ kind: 'deliverable', deliverableId: id }} label={`the ${tabs.find((t) => t.id === tab)?.label ?? ''} tab`} /> : undefined}
          />
          <Tabs ariaLabel="Deliverable sections" items={tabs} value={tab} onChange={(v) => setTab(v as TabId)}>
            {shown.outcomes && <TabPanel id="outcomes" data-testid="deliverable-outcomes">
              <OutcomesTab model={model} />
            </TabPanel>}
            {shown.work && <TabPanel id="work" data-testid="deliverable-work">
              <WorkTab model={model} />
            </TabPanel>}
            {shown.evidence && <TabPanel id="evidence" data-testid="deliverable-evidence">
              <EvidenceTab model={model} />
            </TabPanel>}
            {shown.raid && <TabPanel id="raid" data-testid="deliverable-raid">
              <RaidTab model={model} />
            </TabPanel>}
            {shown.milestones && <TabPanel id="milestones" data-testid="deliverable-milestones">
              <MilestonesTab model={model} />
            </TabPanel>}
            {shown.pod && <TabPanel id="pod" data-testid="deliverable-pod">
              <PodTab model={model} />
            </TabPanel>}
          </Tabs>
        </section>
        )}

        {shown.status && <StatusReport deliverableId={id} />}
      </div>
    </RecordsProvider>
  );
}

