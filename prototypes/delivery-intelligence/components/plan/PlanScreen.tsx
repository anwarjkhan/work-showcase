'use client';

import { CalendarCheck2, CalendarClock, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, CircleDot, Landmark, Link2Off, TrendingUp, Diamond } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { SectionLink } from '@/components/sections/SectionLink';
import { hrefs } from '@/lib/config/routes';
import { RecordPanelProvider } from '@/components/records/RecordPanel';
import { SectionGate, SectionPart } from '@/components/sections/SectionGate';
import { ScopeBanner } from '@/components/shell/ScopeBanner';
import { useBookSection, useSection } from '@/lib/sections/hooks';
import { deliverableIncluded } from '@/lib/sections/scope';
import { useScope } from '@/lib/store';
import { ProvenanceBadge, ProvenanceBadges } from '@/components/shell';
import { AddToSlides } from '@/components/slides/AddToSlides';
import { Button, Chip, IconButton, StatTile, Tabs, cx } from '@/components/ui';
import { FOCUS_RING } from '@/components/ui/cx';

import { terms } from '@/lib/config/terminology';
import { PLAN_ZOOMS, planWindow, stepWindow } from '@/lib/engine';
import type { IsoDate, PlanZoom } from '@/lib/types';
import {
  ancestorsOf,
  buildRows,
  defaultExpanded,
  filterDeliverables,
  isFiltered,
  NO_FILTERS,
  WINDOW_NOUN,
  windowKnockOns,
  windowSummary,
  windowTitle,
  zoomAnchor,
  type PlanFilters,
} from './layout';
import { formatDateCached as formatDate } from './layout';
import { planText } from './PlanBits';
import { PlanDrawer } from './PlanDrawer';
import { PlanTimeline } from './PlanTimeline';
import { usePlanIndex } from './usePlanIndex';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const ZOOM_LABEL: Record<PlanZoom, string> = { year: 'Year', quarter: 'Quarter', month: 'Month', sprint: 'Sprint' };

export function PlanScreen() {
  return (
    <SectionGate id="plan">
      <PlanBody />
    </SectionGate>
  );
}

function PlanBody() {
  // Forecasts and knock-on use the whole book (a late input from another portfolio still counts); rows follow the scope.
  // The totals and the timeline narrow to the portfolios they include. Dependencies are narrowed one by one, by
  // the portfolio that receives them (`dependencyShown`); the headline always counts them all.
  const state = usePlanIndex();
  const totals = useScope('plan.totals');
  const timeline = useScope('plan.timeline');
  const scope = useScope(null);
  const totalsShown = useSection('plan.totals').visible;
  const dependenciesShown = useSection('plan.dependencies').visible;
  const timelineBook = useBookSection('plan.timeline');
  const { index, clock, data, result, dependencyShown } = state;
  const sprints = data.sprints;

  const [zoom, setZoom] = useState<PlanZoom>('quarter');
  const [anchor, setAnchor] = useState<IsoDate>(clock.today);
  const [filters, setFilters] = useState<PlanFilters>(NO_FILTERS);
  const [expanded, setExpanded] = useState<Set<string>>(() => defaultExpanded(index));
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const window = useMemo(() => planWindow(zoom, clock, sprints, anchor), [zoom, clock, sprints, anchor]);
  const title = windowTitle(window, clock, sprints);
  const noun = WINDOW_NOUN[zoom];
  const sprint = zoom === 'sprint' ? (sprints.find((s) => s.start === window.start) ?? null) : null;

  const disagrees = useCallback((id: string) => result.deliverableRag[id]?.disagrees ?? false, [result]);
  const visibleIn = (ids: ReadonlySet<string>) => new Set([...filterDeliverables(index, filters, disagrees)].filter((id) => ids.has(id)));
  const visible = useMemo(() => visibleIn(timeline.deliverableIds), [index, filters, disagrees, timeline.deliverableIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibleTotals = useMemo(() => visibleIn(totals.deliverableIds), [index, filters, disagrees, totals.deliverableIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibleDeps = useMemo(() => visibleIn(scope.deliverableIds), [index, filters, disagrees, scope.deliverableIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => buildRows(index, { expanded, visibleDeliverables: visible, zoom, sprintId: sprint?.id ?? null }), [index, expanded, visible, zoom, sprint]);
  const summary = useMemo(() => windowSummary(index, window, visibleTotals, clock), [index, window, visibleTotals, clock]);
  const depsSummary = useMemo(() => windowSummary(index, window, visibleDeps, clock, dependencyShown), [index, window, visibleDeps, clock, dependencyShown]);
  // Late dependencies left out of view are counted, so none goes missing in silence.
  const lateElsewhere = useMemo(() => {
    const all = windowSummary(index, window, visibleDeps, clock);
    return all.lateDependencies.length + all.undatedLateDependencies.length - depsSummary.lateDependencies.length - depsSummary.undatedLateDependencies.length;
  }, [index, window, visibleDeps, clock, depsSummary]);
  const knockOns = useMemo(() => windowKnockOns(index, depsSummary, window), [index, depsSummary, window]);
  const allKnockOns = useMemo(() => windowKnockOns(index, summary, window), [index, summary, window]);
  // Every programme of the book, less those whose deliverables the timeline leaves out altogether.
  const programmes = useMemo(() => {
    const all = [...index.deliverables, ...index.unplotted];
    return index.programmes.filter((p) => {
      const own = all.filter(([, info]) => info.programmeIds.includes(p.id));
      return own.length === 0 || own.some(([id]) => deliverableIncluded(data, timelineBook, id));
    });
  }, [index, data, timelineBook]);

  const changeZoom = (z: string) => {
    setAnchor(zoomAnchor(window, clock.today));
    setZoom(z as PlanZoom);
  };
  const step = (n: number) => setAnchor(stepWindow(window, n, sprints));
  const toToday = () => setAnchor(clock.today);

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const expandAll = () => setExpanded(new Set([...index.descendants.keys(), ...index.deliverables.keys()]));
  const collapseAll = () => setExpanded(new Set(index.children.get(null)?.map((s) => s.entity.id) ?? []));

  const reveal = useCallback(
    (id: string) => {
      // The plan of a portfolio that hides it is never opened.
      if (!state.planShown(id)) return;
      setExpanded((prev) => new Set([...prev, ...ancestorsOf(index, id)]));
      setSelectedId(id);
      // Scroll the row into view once it has rendered.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => document.querySelector(`[data-row-key="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })),
      );
    },
    [index, state],
  );

  const unplotted = useMemo(() => {
    const ids = filterDeliverables(index, filters, disagrees, true);
    return data.deliverables.filter(d => timeline.deliverableIds.has(d.id) && ids.has(d.id));
  }, [index, filters, disagrees, timeline.deliverableIds, data.deliverables]);
  const insight = !totalsShown
    ? { headline: title, detail: '' }
    : !visible.size && unplotted.length
      ? { headline: 'No complete schedules to plot', detail: 'The timeline needs a planned start and end in date order. See the records below.' }
      : buildInsight(summary, allKnockOns.length, noun, title);

  return (
    <RecordPanelProvider>
    <div className="flex flex-col gap-6">
      <ScopeBanner />
      {/* Insight first */}
      <section data-testid="plan-headline" aria-labelledby="plan-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex max-w-[980px] flex-col gap-1.5">
            <span className="di-eyebrow">
              {title} · {formatDate(window.start, { withYear: false })} – {formatDate(window.end)}
            </span>
            <h2 id="plan-heading" className="font-display text-[22px] leading-tight font-semibold text-title">
              {insight.headline}
            </h2>
            {insight.detail ? <p className="text-[13.5px] leading-relaxed text-fg-muted">{insight.detail}</p> : null}
          </div>
          <div className="flex items-center gap-2">
            <AddToSlides kind="portfolio-quarter" scope={{ kind: 'portfolio' }} />
            <ProvenanceBadges kinds={['computed', 'reported', 'sample']} size="sm" />
          </div>
        </div>

        <SectionPart id="plan.totals">
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4" data-testid="plan-summary">
          <StatTile
            label={`Due this ${noun}`}
            value={summary.commitments}
            icon={<CalendarCheck2 />}
            caption={`${plural(summary.deliverablesDue.length, 'deliverable end')} · ${plural(summary.milestonesDue.length, 'milestone')}${summary.undatedMilestones.length ? ` · ${plural(summary.undatedMilestones.length, 'milestone')} with no date` : ''}`}
          />
          <StatTile
            label="Forecast to slip"
            value={summary.slippingDeliverables.length + summary.slippingMilestones.length}
            icon={<TrendingUp />}
            caption={
              summary.slippingDeliverables.length + summary.slippingMilestones.length === 0
                ? 'Every commitment is projected on plan'
                : `${plural(summary.slippingDeliverables.length, 'deliverable')}, ${plural(summary.slippingMilestones.length, 'milestone')} · ${summary.leavingWindow.length} leave${summary.leavingWindow.length === 1 ? 's' : ''} the ${noun}`
            }
          />
          <StatTile
            label="Regulatory milestones at risk"
            value={summary.regulatoryAtRisk.length}
            icon={<Landmark />}
            caption={summary.regulatoryAtRisk.length ? regulatoryCaption(state, summary.regulatoryAtRisk) : `None due this ${noun} is at risk${summary.undatedMilestones.length ? `; ${plural(summary.undatedMilestones.length, 'milestone')} with no date could not be checked` : ''}`}
          />
          {dependenciesShown ? (
            <StatTile
              data-testid="plan-late-tile"
              label="Late dependencies"
              value={depsSummary.lateDependencies.length + depsSummary.undatedLateDependencies.length}
              icon={<Link2Off />}
              caption={lateDependencyCaption(depsSummary, noun, lateElsewhere)}
            />
          ) : null}
        </div>
        </SectionPart>

        {dependenciesShown && knockOns.length > 0 ? (
          <SectionPart id="plan.dependencies">
          <div className="di-card flex flex-col gap-0 overflow-hidden p-0" data-testid="plan-knock-ons">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
              <h3 className="text-[13px] font-semibold text-title">Knock-on effect on this {noun}&rsquo;s commitments</h3>
              <span className="text-xs text-fg-subtle">Delay passed straight through to the receiver; one level deep</span>
            </div>
            <ul className="divide-y divide-line">
              {knockOns.slice(0, 3).map((k) => {
                const provider = index.deliverables.get(k.providerId)?.deliverable;
                const receiver = index.deliverables.get(k.receiverId)?.deliverable;
                const dep = data.dependencies.find((x) => x.id === k.dependencyId);
                const hubs = dep ? [data.hubs.find((h) => h.id === dep.fromHubId), data.hubs.find((h) => h.id === dep.toHubId)] : [];
                const reg = k.affectedMilestones.filter((m) => m.regulatory).length;
                return (
                  <li key={k.dependencyId}>
                    <button
                      type="button"
                      onClick={() => reveal(k.receiverId)}
                      disabled={!state.planShown(k.receiverId)}
                      className={cx('grid w-full grid-cols-[auto_1fr_auto] items-center gap-4 px-4 py-2.5 text-left hover:bg-hover', FOCUS_RING)}
                    >
                      <span className="inline-flex h-6 items-center gap-1 rounded-pill border border-status-red-line bg-status-red-soft px-2 text-[11.5px] font-semibold whitespace-nowrap text-status-red-fg">
                        <CircleDot aria-hidden className="size-3" />
                        {k.blocked ? terms.dependencyStatus.blocked : `${k.lateDays} days late`}
                      </span>
                      <span className="min-w-0 text-[13px] text-fg">
                        <span className="font-mono text-[12px] text-fg-muted">{provider?.ref}</span>
                        <span className="mx-1.5 text-fg-subtle">→</span>
                        <span className="font-mono text-[12px] font-semibold">{receiver?.ref}</span>
                        <span className="ml-2 font-medium">{receiver?.title}</span>
                        {hubs[0] && hubs[1] && hubs[0].id !== hubs[1].id ? (
                          <span className="ml-2 text-xs text-fg-muted">
                            {hubs[0].name} → {hubs[1].name}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center gap-3 text-xs whitespace-nowrap text-fg-muted">
                        <span>
                          End {formatDate(k.receiverPlannedEnd, { withYear: false })} <span className="text-fg-subtle">→</span>{' '}
                          <span className="font-semibold text-status-red-fg">{formatDate(k.receiverEndWithDelay, { withYear: false })}</span>
                        </span>
                        {k.affectedMilestones.length ? (
                          <span className={cx('font-medium', reg ? 'text-heading' : '')}>
                            {k.affectedMilestones.length} milestone{k.affectedMilestones.length === 1 ? '' : 's'} move{reg ? ` · ${reg} ${planText.regulatory.toLowerCase()}` : ''}
                          </span>
                        ) : null}
                        <ChevronRight aria-hidden className="size-4 text-fg-subtle" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          </SectionPart>
        ) : null}
      </section>

      {/* Timeline */}
      <SectionPart id="plan.timeline">
      <section data-testid="plan-timeline" aria-label="Plan timeline" className="di-card flex flex-col overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs variant="segmented" ariaLabel="Zoom" value={zoom} onChange={changeZoom} items={PLAN_ZOOMS.map((z) => ({ id: z, label: ZOOM_LABEL[z] }))} />
            <div className="flex items-center gap-1">
              <IconButton label={`Previous ${noun}`} icon={<ChevronLeft />} size="sm" variant="secondary" onClick={() => step(-1)} data-testid="plan-prev" />
              <Button size="sm" variant="secondary" onClick={toToday} icon={<CalendarClock />}>
                {planText.today}
              </Button>
              <IconButton label={`Next ${noun}`} icon={<ChevronRight />} size="sm" variant="secondary" onClick={() => step(1)} data-testid="plan-next" />
            </div>
            <span aria-live="polite" className="min-w-[150px] font-display text-[15px] font-semibold text-title" data-testid="plan-window-title">
              {title}
              <span className="ml-2 font-sans text-xs font-normal text-fg-muted">
                {formatDate(window.start, { withYear: false })} – {formatDate(window.end, { withYear: false })}
              </span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-fg-muted">
              <span className="sr-only">{terms.hierarchy.programme}</span>
              <select
                value={filters.programmeId ?? ''}
                onChange={(e) => setFilters((f) => ({ ...f, programmeId: e.target.value || null }))}
                className={cx('h-7 rounded-pill border border-line-strong bg-surface px-2.5 text-xs text-fg', FOCUS_RING)}
              >
                <option value="">All programmes</option>
                {programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <Chip selected={filters.disagreementOnly} onClick={() => setFilters((f) => ({ ...f, disagreementOnly: !f.disagreementOnly }))}>
              Status disagreements only
            </Chip>
            <Chip selected={filters.regulatoryOnly} icon={<Landmark />} onClick={() => setFilters((f) => ({ ...f, regulatoryOnly: !f.regulatoryOnly }))}>
              Regulatory only
            </Chip>
            {isFiltered(filters) ? (
              <Button size="sm" variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
                Clear
              </Button>
            ) : null}
            <span aria-hidden className="mx-1 h-5 w-px bg-line" />
            <IconButton label="Expand all" icon={<ChevronsUpDown />} size="sm" onClick={expandAll} />
            <IconButton label="Collapse all" icon={<ChevronsDownUp />} size="sm" onClick={collapseAll} />
          </div>
        </div>

        {unplotted.length > 0 && (
          <details className="border-t border-line p-4 text-sm" open={rows.length === 0} data-testid="unplotted-work">
            <summary className="cursor-pointer font-medium">{plural(unplotted.length, 'deliverable')} without a valid date range</summary>
            <ul className="mt-2 divide-y divide-line">
              {unplotted.map(d => (
                <li key={d.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <SectionLink href={hrefs.deliverable(d.id)} className="text-accent hover:underline">{d.ref} · {d.title}</SectionLink>
                  <span className="text-fg-muted">Start · {d.plannedStart ? formatDate(d.plannedStart) : 'Not recorded'} · End · {d.plannedEnd ? formatDate(d.plannedEnd) : 'Not recorded'}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {rows.length === 0 ? (
          unplotted.length === 0 && <div className="px-6 py-16 text-center text-sm text-fg-muted">No deliverables match these filters.</div>
        ) : (
          <PlanTimeline
            state={state}
            window={window}
            rows={rows}
            sprint={sprint}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onToggle={toggle}
            focusIds={visible}
            ariaLabel={`Plan timeline, ${title}. Use the arrow keys on a row name to move and expand; Tab to reach the bars.`}
          />
        )}
        <Legend dependencies={dependenciesShown} />
      </section>
      </SectionPart>

      <PlanDrawer state={state} deliverableId={selectedId} onClose={() => setSelectedId(null)} onSelect={reveal} />
    </div>
    </RecordPanelProvider>
  );
}

function regulatoryCaption(state: ReturnType<typeof usePlanIndex>, ids: string[]): string {
  const first = state.data.milestones.find((m) => m.id === ids[0]);
  const d = first ? state.index.deliverables.get(first.deliverableId)?.deliverable : undefined;
  if (!first || !d) return '';
  return `${d.ref} “${first.title}”${ids.length > 1 ? ` and ${ids.length - 1} more` : ''}`;
}

function lateDependencyCaption(s: ReturnType<typeof windowSummary>, noun: string, elsewhere: number): string {
  const undated = s.undatedLateDependencies.length;
  const parts = [
    s.lateDependencies.length ? `Worst ${s.worstLateDays} days past need-by` : '',
    undated ? `${undated} with no need-by date` : '',
    elsewhere ? `${elsewhere} more to portfolios left out of this view` : '',
  ].filter(Boolean);
  return parts.join('; ') || `None affecting this ${noun}`;
}

function buildInsight(s: ReturnType<typeof windowSummary>, knockOnCount: number, noun: string, title: string) {
  const slipping = s.slippingDeliverables.length + s.slippingMilestones.length;
  if (s.commitments === 0) {
    return { headline: `No commitments fall due in ${title}`, detail: `Step to another ${noun} or zoom out to see what is planned.` };
  }
  const headline =
    slipping === 0
      ? `All ${s.commitments} commitments due in ${title} are projected on plan`
      : `${slipping} of ${s.commitments} commitments due in ${title} are forecast to slip`;
  const parts: string[] = [];
  if (s.leavingWindow.length) parts.push(`${s.leavingWindow.length} deliverable${s.leavingWindow.length === 1 ? '' : 's'} would finish after the ${noun} ends`);
  if (s.regulatoryAtRisk.length) parts.push(`${s.regulatoryAtRisk.length} regulatory milestone${s.regulatoryAtRisk.length === 1 ? ' is' : 's are'} at risk`);
  if (knockOnCount) parts.push(`${knockOnCount} late or blocked dependenc${knockOnCount === 1 ? 'y carries' : 'ies carry'} the delay into this ${noun}`);
  if (s.undatedMilestones.length) parts.push(`${s.undatedMilestones.length} milestone${s.undatedMilestones.length === 1 ? ' has' : 's have'} no date and could not be placed`);
  const detail = parts.length
    ? `${parts.join('; ')}. Forecasts project recent throughput; knock-on passes each dependency delay straight through to its receiver.`
    : 'Forecasts project recent throughput against the planned end.';
  return { headline, detail: detail.charAt(0).toUpperCase() + detail.slice(1) };
}

function Legend({ dependencies }: { dependencies: boolean }) {
  const item = (swatch: ReactNode, label: string) => (
    <span className="inline-flex items-center gap-1.5">
      {swatch}
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line bg-surface-2 px-4 py-2.5 text-[11.5px] text-fg-muted" aria-label="Legend">
      {item(
        <span className="relative inline-block h-2.5 w-8 overflow-hidden rounded-xs border border-accent-line bg-accent-soft">
          <span className="absolute inset-y-0 left-0 w-1/2 bg-accent" />
        </span>,
        `${planText.planned}, filled to ${terms.measures.workCompletion.toLowerCase()}`,
      )}
      {item(<span className="inline-block h-2.5 w-8 rounded-xs border border-dashed border-accent bg-accent-soft" />, planText.standalone)}
      {item(<span className="inline-block h-2.5 w-6 rounded-r-xs border border-status-red" style={{ backgroundImage: 'repeating-linear-gradient(135deg, var(--di-status-red) 0 2px, transparent 2px 6px)' }} />, planText.forecastSlip)}
      {item(<span className="inline-block h-2.5 w-8 rounded-xs border-[1.5px] border-dashed border-status-amber" />, `${planText.knockOn} (shifted)`)}
      {item(<Diamond aria-hidden className="size-3 fill-current text-fg-muted" />, 'Milestone')}
      {item(
        <span className="inline-flex items-center gap-0.5">
          <Landmark aria-hidden className="size-3 text-heading" />
          <span className="rounded-xs border border-accent-line bg-accent-soft px-0.5 text-[8.5px] leading-[11px] font-bold text-heading">{planText.regulatoryShort}</span>
        </span>,
        `${planText.regulatory} milestone`,
      )}
      {dependencies ? item(<span className="inline-block h-0 w-6 border-t-[1.75px] border-dashed border-status-red" />, 'Late dependency') : null}
      {item(<span className="inline-block h-3.5 w-0.5 rounded-pill bg-title" />, 'Forecast end (on or before plan)')}
      {item(<span className="inline-block h-3 w-0.5 bg-accent" />, planText.today)}
      <span className="di-demo-label ml-auto inline-flex items-center gap-1.5">
        <ProvenanceBadge kind="computed" size="sm" />
      </span>
    </div>
  );
}
