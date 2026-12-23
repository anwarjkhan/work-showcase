'use client';

/**
 * Side-by-side view of the portfolios in the current scope (shown when the scope
 * holds more than one). Every figure is computed from that portfolio's records
 * through the same engine summary; nothing is averaged. A portfolio's name narrows
 * the whole app to it.
 */
import { ProvenanceBadge } from '@/components/shell';
import { SectionHeading, StatusGlyph, cx } from '@/components/ui';
import { FOCUS_RING } from '@/components/ui/cx';
import { deliverablesInScope, portfoliosInScope } from '@/lib/config/portfolios';
import { terms } from '@/lib/config/terminology';
import { scopeSnapshot } from '@/lib/engine/scope';
import { useClock, useDemoActions, useEngineResult, usePortfolioData, useScope } from '@/lib/store';
import type { EvidenceRagStatus } from '@/lib/types';

const RAG_ORDER: EvidenceRagStatus[] = ['green', 'amber', 'red', 'unknown'];

export function PortfolioComparison() {
  const data = usePortfolioData();
  const results = useEngineResult();
  const clock = useClock();
  const scope = useScope();
  const actions = useDemoActions();
  // Only the portfolios this part includes: one it leaves out is neither listed nor counted.
  const included = scope.section?.included;
  const ids = new Set([...portfoliosInScope(data, scope.id)].filter((id) => !included || included.has(id)));
  const portfolios = data.portfolios.filter((p) => ids.has(p.id));
  if (portfolios.length < 2) return null;

  const rows = portfolios.map((p) => {
    const snap = scopeSnapshot(data, results, deliverablesInScope(data, p.id), clock);
    const s = snap.results.portfolio;
    return { p, s, n: snap.deliverableIds.size };
  });

  return (
    <section aria-labelledby="pf-compare-h" className="flex flex-col gap-3" data-testid="portfolio-comparison">
      <div className="flex items-end justify-between gap-3">
        <SectionHeading id="pf-compare-h" title={`Portfolios in ${scope.entry.name}`} description="Each portfolio computed from its own records. Choose one to narrow every screen to it." />
        <ProvenanceBadge kind="computed" size="sm" />
      </div>
      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-[11px] tracking-wide text-fg-subtle uppercase">
              <th className="px-4 py-2 font-semibold">Portfolio</th>
              <th className="px-3 py-2 text-right font-semibold">{terms.hierarchy.deliverableShort}s</th>
              <th className="px-3 py-2 font-semibold">{terms.ragKinds.evidence}</th>
              <th className="px-3 py-2 text-right font-semibold">Status disagreements</th>
              <th className="px-3 py-2 text-right font-semibold">{terms.readiness.ready}</th>
              <th className="px-3 py-2 text-right font-semibold">High and critical findings</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, s, n }) => (
              <tr key={p.id} className="border-b border-line/70 last:border-b-0" data-testid="portfolio-comparison-row" data-portfolio-id={p.id}>
                <td className="px-4 py-2.5">
                  <button type="button" onClick={() => actions.setScope(p.id)} className={cx('rounded-sm text-left font-medium text-accent hover:underline', FOCUS_RING)}>
                    {p.name}
                  </button>
                  <div className="font-mono text-[11px] text-fg-subtle">{p.ref}</div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{n}</td>
                <td className="px-3 py-2.5">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {!n && <span className="text-fg-muted">No deliverables</span>}
                    {RAG_ORDER.filter((r) => s.evidenceRag[r] > 0).map((r) => (
                      <span key={r} className="inline-flex items-center gap-1 tabular-nums" title={terms.rag[r]}>
                        <StatusGlyph status={r} />
                        {s.evidenceRag[r]} <span className="text-fg-muted">{terms.rag[r]}</span>
                      </span>
                    ))}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{s.disagreementDeliverableIds.length}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {n ? <>{s.readiness.ready} <span className="text-fg-muted">of {n}</span></> : 'No deliverables'}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{s.findingsBySeverity.critical + s.findingsBySeverity.high}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
