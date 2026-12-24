'use client';

import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { ProvenanceBadge } from '@/components/shell';
import { SectionPart } from '@/components/sections/SectionGate';
import { SectionHeading } from '@/components/ui';
import { daysBetween, formatDate } from '@/lib/config/clock';
import { terms, systemLabel } from '@/lib/config/terminology';
import type { ScopedSnapshot } from '@/lib/engine/scope';
import { useScopedSnapshot } from '@/lib/store';
import { useSection } from '@/lib/sections/hooks';
import { HierarchyCounts, ProgrammeHealth, StageDistribution, TopFindings } from './BookShape';
import { Disagreements } from './Disagreements';
import { Headline } from './Headline';
import { buildPortfolioView, type PortfolioView as View } from './model';
import { RagDistribution } from './RagDistribution';

function Reveal({ children, i, testId }: { children: ReactNode; i: number; testId?: string }) {
  return (
    <motion.div data-testid={testId} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: i * 0.06, ease: [0.16, 1, 0.3, 1] }}>
      {children}
    </motion.div>
  );
}

function syncedText(iso: string, today: string): string {
  const d = daysBetween(iso, today);
  return d <= 0 ? 'synced today' : d === 1 ? 'synced 1 day ago' : `synced ${d} days ago`;
}

const viewCache = new WeakMap<object, View>();

/** The model of a snapshot, built once for it. */
export function portfolioViewOf(snap: ScopedSnapshot): View {
  let v = viewCache.get(snap);
  if (!v) viewCache.set(snap, (v = buildPortfolioView(snap.data, snap.results)));
  return v;
}

/** A part's own model: built from the portfolios that part includes, so no figure counts one it leaves out. */
function usePartView(id: NonNullable<Parameters<typeof useScopedSnapshot>[0]>): View {
  return portfolioViewOf(useScopedSnapshot(id));
}

export function PortfolioView({ view }: { view: View }) {
  const shape = useSection('portfolio.shape').visible;
  const programmes = useSection('portfolio.programmes').visible;
  const stages = useSection('portfolio.stages').visible;
  const findings = useSection('portfolio.findings').visible;
  const showBook = shape || programmes || stages || findings;
  return (
    <div className="flex flex-col gap-8" data-testid="portfolio-screen">
      <section data-testid="home-headline" aria-label="Headline" className="flex flex-col gap-4">
        <h2 className="sr-only">Portfolio headline</h2>
        <Reveal i={0}><Headline view={view} /></Reveal>
        <Reveal i={1}>
          <RagDistribution reported={view.summary.reportedRag} evidence={view.summary.evidenceRag} total={view.total} />
        </Reveal>
      </section>

      <SectionPart id="portfolio.disagreements">
        <Reveal i={2} testId="disagreements-block">
          <PartDisagreements />
        </Reveal>
      </SectionPart>

      {showBook ? (
      <Reveal i={3}>
        <section data-testid="book-shape" aria-labelledby="shape-h" className="flex flex-col gap-4">
          <SectionHeading id="shape-h" title="The shape of the book" description="What sits in the portfolio, how healthy each programme is, and where the work is in the lifecycle." />
          <SectionPart id="portfolio.shape"><PartCounts /></SectionPart>
          <div className={programmes && (stages || findings) ? 'grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]' : 'flex flex-col gap-4'}>
            <SectionPart id="portfolio.programmes"><PartProgrammes /></SectionPart>
            {stages || findings ? (
              <div className="flex flex-col gap-4">
                <SectionPart id="portfolio.stages"><PartStages /></SectionPart>
                <SectionPart id="portfolio.findings"><PartFindings /></SectionPart>
              </div>
            ) : null}
          </div>
        </section>
      </Reveal>
      ) : null}

      <Reveal i={4}>
        <footer data-testid="data-freshness" aria-label="Data freshness and provenance" className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-4 text-xs text-fg-muted">
          <span>As of {formatDate(view.today)}</span>
          {/* A source that has not loaded yet has no sync to report here; the top bar's label says "not loaded". */}
          {view.freshness.flatMap((f) => (f.lastSyncedAt === null ? [] : [{ ...f, lastSyncedAt: f.lastSyncedAt }])).map((f) => (
            <span key={f.system} className="tabular-nums">
              {systemLabel(f.system)}: {f.recordCount.toLocaleString('en-GB')} records, {syncedText(f.lastSyncedAt, view.today)}
            </span>
          ))}
          <span className="ml-auto flex items-center gap-2">
            <ProvenanceBadge kind={view.sourceKind === 'synthetic' ? 'sample' : 'reported'} size="sm" />
            <ProvenanceBadge kind="computed" size="sm" />
            <span className="sr-only">{terms.app.demoNotice}</span>
          </span>
        </footer>
      </Reveal>
    </div>
  );
}

function PartDisagreements() {
  return <Disagreements view={usePartView('portfolio.disagreements')} />;
}
function PartCounts() {
  return <HierarchyCounts view={usePartView('portfolio.shape')} />;
}
function PartProgrammes() {
  return <ProgrammeHealth view={usePartView('portfolio.programmes')} />;
}
function PartStages() {
  return <StageDistribution view={usePartView('portfolio.stages')} />;
}
function PartFindings() {
  return <TopFindings view={usePartView('portfolio.findings')} />;
}
