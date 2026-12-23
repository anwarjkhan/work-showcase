'use client';

import { ChevronDown } from 'lucide-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { RecordPanelProvider } from '@/components/records/RecordPanel';
import { ProvenanceBadges } from '@/components/shell';
import { Card, SectionHeading, cx } from '@/components/ui';
import { FOCUS_RING } from '@/components/ui/cx';
import { terms } from '@/lib/config/terminology';
import { SectionGate, SectionPart } from '@/components/sections/SectionGate';
import { ScopeBanner } from '@/components/shell/ScopeBanner';
import { useScopedSnapshot } from '@/lib/store';
import { ExplorerTree } from './ExplorerTree';
import { ModelDiagram } from './ModelDiagram';
import { buildTreeModel, type ExplorerView } from './model';

/** A page section whose content can be hidden and shown again; the heading stays put. */
function CollapsibleSection({ title, description, testId, defaultOpen = true, children }: { title: string; description: string; testId: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const headingId = useId();
  const regionId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-4" data-testid={testId} data-open={open}>
      <SectionHeading
        id={headingId}
        title={title}
        description={description}
        actions={
          <button
            type="button"
            aria-expanded={open}
            aria-controls={regionId}
            onClick={() => setOpen((o) => !o)}
            data-testid={`${testId}-toggle`}
            className={cx('inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 text-[12.5px] font-medium text-fg hover:border-accent-line hover:text-accent', FOCUS_RING)}
          >
            <ChevronDown aria-hidden className={cx('size-4 transition-transform duration-(--di-duration-base) ease-standard', !open && '-rotate-90')} />
            {open ? 'Hide' : 'Show'}
            <span className="sr-only"> {title}</span>
          </button>
        }
      />
      <div
        id={regionId}
        role="region"
        aria-labelledby={headingId}
        inert={!open}
        className={cx('grid transition-[grid-template-rows] duration-(--di-duration-base) ease-standard', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}
      >
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </section>
  );
}

/** Hierarchy explorer: the model diagram on top, the real portfolio as an expandable tree below. Both sections collapse. */
export function HierarchyScreen() {
  return (
    <SectionGate id="hierarchy">
      <HierarchyBody />
    </SectionGate>
  );
}

function HierarchyBody() {
  const [view, setView] = useState<ExplorerView>('all');
  return (
    <RecordPanelProvider>
      <div className="flex flex-col gap-8">
        <ScopeBanner />
        <SectionPart id="hierarchy.model">
          <DiagramPart view={view} onView={setView} />
        </SectionPart>
        <SectionPart id="hierarchy.explorer">
          <ExplorerPart view={view} onView={setView} />
        </SectionPart>
      </div>
    </RecordPanelProvider>
  );
}

/** Each part builds its own model from the portfolios it includes, so its counts never include one it leaves out. */
function DiagramPart({ view, onView }: { view: ExplorerView; onView: (v: ExplorerView) => void }) {
  const { data } = useScopedSnapshot('hierarchy.model');
  const model = useMemo(() => buildTreeModel(data), [data]);
  const c = model.counts;
  const perEpic = c.deliverables > 0 ? (c.epics / c.deliverables).toFixed(1) : '0';
  return (
    <CollapsibleSection
      testId="hierarchy-diagram"
      defaultOpen={false}
      title="How work moves through the hierarchy"
      description={`${c.requests} investment requests: ${c.formal} deliverables take the formal route, ${c.standalone} the standalone route. ${c.deliverables} deliverables map to ${c.epics} Epics (${perEpic} each), joined to ${c.stories + c.subTasks} work items by two fields.`}
    >
      <Card padding="sm" footerLabel footer={<ProvenanceBadges kinds={['computed', 'sample']} size="sm" />}>
        <ModelDiagram model={model} view={view} onView={onView} />
      </Card>
    </CollapsibleSection>
  );
}

function ExplorerPart({ view, onView }: { view: ExplorerView; onView: (v: ExplorerView) => void }) {
  return (
    <CollapsibleSection
      testId="hierarchy-explorer"
      title="Explore the portfolio"
      description={`Every level from ${terms.hierarchy.investmentRequest.toLowerCase()} down to story-level items. Rows above the boundary belong to the ${terms.systems['portfolio-system'].toLowerCase()}; rows below are ${terms.systems['work-tracker']}. Click a key to open the record and see which system holds it.`}
    >
      <ExplorerTree view={view} onViewChange={onView} />
    </CollapsibleSection>
  );
}
