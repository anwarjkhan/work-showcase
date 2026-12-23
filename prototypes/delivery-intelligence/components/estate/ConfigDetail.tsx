'use client';

import { Badge, Button, Drawer } from '@/components/ui';
import { isSetAside } from '@/lib/estate/export';
import { CONFIG_DIMENSIONS } from '@/lib/estate/types';
import { CLASS_LABEL, DIMENSION_LABEL, ITEM_LABEL, MATCH_LABEL, gapSummary, thingsOfGap, type ConfigRow, type EstateView, type ViewSuggestion } from '@/lib/estate/view';
import { ClassBadge, ScoreBadge } from './badges';

interface Props {
  row: ConfigRow;
  view: EstateView;
  onClose: () => void;
  /** Present only where a server can approve. */
  onApprove?: (s: ViewSuggestion) => void | Promise<void>;
  /** Why Approve is off. */
  approveReason?: string;
  busy?: boolean;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The detail of one configuration (work packet 08, section 10): its seven scores, its gaps, the maps suggested for it and
 * its projects. A configuration whose projects are all set aside as Incompatible shows its projects only.
 */
export function ConfigDetail({ row, view, onClose, onApprove, approveReason, busy }: Props) {
  const projectsOnly = row.listedAs === 'incompatible';
  return (
    <Drawer open onClose={onClose} width="xl" eyebrow="Configuration" title={<span data-testid="estate-detail-title" className="font-mono">{row.shortId}</span>}>
      <div data-testid="estate-detail" className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2">
          <ClassBadge cls={row.listedAs} testId="estate-detail-class" />
          <span className="text-sm text-fg-muted" data-testid="estate-detail-counts">
            {plural(row.projects.length, 'project')}
            {row.setAside > 0 ? `, ${row.setAside} set aside or not assessed` : ''}
          </span>
        </div>

        {projectsOnly ? (
          <p className="text-sm text-fg-muted" data-testid="estate-detail-set-aside-only">
            Every project in this configuration is set aside, so its setup is not scored and has no gaps to close. The projects and why each is set aside are below.
          </p>
        ) : (
          <>
            <ul className="flex flex-col gap-1 text-sm text-fg-muted" data-testid="estate-detail-reasons">
              {row.config.reasons.map((r) => (
                <li key={r.code}>{r.text}</li>
              ))}
            </ul>

            <div data-testid="estate-detail-scores" className="flex flex-col gap-2">
              <h3 className="font-display text-[15px] font-semibold text-title">Scores</h3>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CONFIG_DIMENSIONS.map((d) => (
                  <li key={d} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-sm">
                    <span>{DIMENSION_LABEL[d]}</span>
                    <ScoreBadge score={row.scores[d]} testId={`estate-score-detail-${d}`} />
                  </li>
                ))}
                <li className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-sm">
                  <span>{DIMENSION_LABEL.usage}</span>
                  <span data-testid="estate-score-detail-usage" className="text-right text-[13px]">
                    {row.usage.lowProjects > 0 ? <Badge tone="amber">{plural(row.usage.lowProjects, 'project')} with a gap</Badge> : row.usage.counted === 0 ? <Badge tone="unknown">Not measured</Badge> : <Badge tone="green">{`No gap in ${row.usage.measuredFields.length} of ${row.usage.measuredFields.length + row.usage.notMeasured.length} fields`}</Badge>}
                  </span>
                </li>
              </ul>
              {row.usage.counted > 0 && row.usage.notMeasured.length > 0 ? (
                <p className="text-xs text-fg-muted" data-testid="estate-usage-not-measured">
                  Not measured: {row.usage.notMeasured.join(', ')}.
                </p>
              ) : null}
              <p className="text-xs text-fg-muted">Each score is out of 100, rounded down, so 100 means everything matches. Usage is per project and never changes the class.</p>
            </div>

            <div data-testid="estate-detail-gaps" className="flex flex-col gap-2">
              <h3 className="font-display text-[15px] font-semibold text-title">Gaps</h3>
              {row.gaps.length === 0 ? (
                <p className="text-sm text-fg-muted">None. Every item matches.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {row.gaps.map((g) => (
                    <li key={g.position} data-testid={`estate-gap-${g.position}`} className="flex flex-col gap-1 rounded-md border border-line px-3 py-2 text-sm">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge tone={g.kind === 'absorbed' ? 'accent' : g.kind === 'ambiguous' ? 'amber' : 'red'} size="sm">{g.kind === 'absorbed' ? 'Absorbed' : g.kind === 'ambiguous' ? 'Several candidates' : g.kind === 'missing' ? 'Missing' : 'Wrong'}</Badge>
                        <span className="font-medium">{gapSummary(g)}</span>
                      </span>
                      <span className="text-fg-muted">{g.action}</span>
                      {g.issueTypes.length > 0 ? <span className="text-xs text-fg-muted">Issue types: {g.issueTypes.join(', ')}</span> : null}
                      <span className="text-xs text-fg-muted">
                        {(() => {
                          const things = thingsOfGap(view, g);
                          return things.length === 0 ? (g.kind === 'absorbed' ? 'Nothing to change in Jira.' : 'No thing to change was found.') : `Change: ${things.map((t) => `${t.label} (${plural(t.projects, 'project')})`).join('; ')}`;
                        })()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div data-testid="estate-detail-maps" className="flex flex-col gap-2">
              <h3 className="font-display text-[15px] font-semibold text-title">Suggested maps</h3>
              {row.suggestions.length === 0 ? (
                <p className="text-sm text-fg-muted">None. Nothing here could stand for a template item under another name.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {row.suggestions.map((s, i) => (
                    <li key={`${s.itemKind}-${s.issueType}-${s.templateItem}-${s.candidate}`} data-testid={`estate-map-${i}`} data-state={s.state} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                      <Badge tone={s.state === 'approved' ? 'green' : 'neutral'} size="sm">{s.state === 'approved' ? 'Approved' : 'Suggested'}</Badge>
                      <Badge tone={s.match === 'similar' ? 'amber' : 'accent'} size="sm">{MATCH_LABEL[s.match]}</Badge>
                      <span className="min-w-0 flex-1">
                        “{s.candidate}” for the {ITEM_LABEL[s.itemKind]} “{s.templateItem}”{s.issueType ? ` on ${s.issueType}` : ''}
                        {s.state === 'approved' && s.approvedBy ? <span className="block text-xs text-fg-muted">Approved by {s.approvedBy}</span> : null}
                        {s.match === 'similar' && s.state === 'suggested' ? <span className="block text-xs text-fg-muted">Counts only once a person approves it.</span> : null}
                      </span>
                      {s.state === 'suggested' ? (
                        <Button size="sm" variant="secondary" loading={busy} disabledReason={approveReason} onClick={() => void onApprove?.(s)} data-testid={`estate-approve-${i}`}>
                          Approve
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        <div data-testid="estate-detail-projects" className="flex flex-col gap-2">
          <h3 className="font-display text-[15px] font-semibold text-title">Projects</h3>
          <ul className="flex flex-col gap-1.5">
            {row.projects.map((p) => (
              <li key={p.id} data-testid={`estate-project-${p.key}`} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-24 shrink-0 font-mono text-xs font-semibold">{p.key}</span>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <ClassBadge cls={p.class} />
                {isSetAside(p.class) && p.reasons[0] ? <span className="basis-full pl-24 text-xs text-fg-muted">{p.reasons[0].text}</span> : null}
              </li>
            ))}
          </ul>
          <p className="text-xs text-fg-muted">Class of each project: {Object.entries(row.projects.reduce<Record<string, number>>((n, p) => ({ ...n, [CLASS_LABEL[p.class]]: (n[CLASS_LABEL[p.class]] ?? 0) + 1 }), {})).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')}.</p>
        </div>
      </div>
    </Drawer>
  );
}
