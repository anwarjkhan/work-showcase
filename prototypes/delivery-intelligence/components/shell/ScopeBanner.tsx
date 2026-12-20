'use client';

/**
 * One line at the top of each list screen saying which part of the organisation
 * it shows, how many deliverables that covers, whether the scope is only partly
 * loaded, and a way back to the default scope.
 */
import { Info, Undo2 } from 'lucide-react';
import { cx, FOCUS_RING } from '@/components/ui/cx';
import { DEFAULT_SCOPE_ID } from '@/lib/config/portfolios';
import { terms } from '@/lib/config/terminology';
import { useLeftOut } from '@/lib/sections/hooks';
import { useDemoActions, useScope } from '@/lib/store';

const t = terms.portfolioSwitch;

export function ScopeBanner({ className }: { className?: string }) {
  const scope = useScope(null);
  // The count is of what this screen shows: deliverables of portfolios it leaves out are not counted.
  const shown = useScope();
  const leftOut = useLeftOut();
  const actions = useDemoActions();
  const defaultEntry = scope.tree.find((e) => e.id === DEFAULT_SCOPE_ID);
  const n = shown.deliverableIds.size;
  const parentPath = scope.path.slice(0, -1);
  return (
    <div data-testid="scope-banner" data-scope={scope.id} className={cx('flex flex-col gap-1.5 rounded-md border border-line bg-surface-2 px-3 py-2 text-[12.5px]', className)}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-fg-muted">{t.showing}</span>
        <span className="font-semibold text-title" data-testid="scope-banner-name">
          {scope.entry.name}
        </span>
        {scope.entry.ref ? <span className="font-mono text-[11.5px] text-fg-muted">{scope.entry.ref}</span> : null}
        <span aria-hidden className="text-fg-subtle">
          ·
        </span>
        <span className="text-fg tabular-nums" data-testid="scope-banner-count">
          {n} {t.deliverablesInScope}
        </span>
        {parentPath.length ? <span className="text-fg-muted">in {parentPath.join(' › ')}</span> : null}
        {scope.id !== DEFAULT_SCOPE_ID && defaultEntry ? (
          <button
            type="button"
            data-testid="scope-banner-reset"
            onClick={() => actions.setScope(DEFAULT_SCOPE_ID)}
            className={cx('ml-auto inline-flex items-center gap-1 rounded-sm text-accent hover:underline', FOCUS_RING)}
          >
            <Undo2 aria-hidden className="size-3.5" />
            {t.backToDefault} {defaultEntry.name}
          </button>
        ) : null}
      </div>
      {leftOut.length > 0 ? (
        <p className="m-0 flex items-start gap-1.5 text-fg-muted" data-testid="scope-banner-left-out">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          Leaves out: {leftOut.join(', ')}
        </p>
      ) : null}
      {scope.entry.partialNote ? (
        <p className="m-0 flex items-start gap-1.5 text-fg-muted" data-testid="scope-banner-partial">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {scope.entry.partialNote}
        </p>
      ) : null}
    </div>
  );
}
