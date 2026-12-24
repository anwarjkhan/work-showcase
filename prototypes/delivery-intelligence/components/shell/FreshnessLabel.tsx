'use client';

import { CircleCheck, CircleOff, ClockAlert, Database, Hand, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { describeMeta, isSample, nextChange, type FreshnessItem } from '@/lib/data/freshness';
import { useDemoState } from '@/lib/store';
import type { PortfolioMeta } from '@/lib/types';

/**
 * How fresh the data is, in the top bar of every screen (packet 12, section 5). Words plus an icon, never colour
 * alone. It is not a demo label, so the labels switch never hides it, and it is in `NOT_SWITCHABLE`, so no section
 * switch can either.
 *
 * The age is worked out in the browser from the built `asOf`. The label sets one `setTimeout` for the exact moment the
 * next source turns stale, not a polling interval, and announces that change once through its polite live region.
 */
export function FreshnessLabel() {
  const meta = useDemoState((s) => s.seed.meta);
  return <FreshnessLabelView meta={meta} />;
}

const ICON: Record<FreshnessItem['state'] | 'sample', LucideIcon> = {
  fresh: CircleCheck,
  stale: TriangleAlert,
  'clock-problem': ClockAlert,
  'not-loaded': CircleOff,
  waiting: Hand,
  sample: Database,
};

const TONE: Record<FreshnessItem['state'] | 'sample', string> = {
  fresh: 'text-fg-muted border-line',
  stale: 'text-status-amber-fg bg-status-amber-soft border-status-amber-line',
  'clock-problem': 'text-status-red-fg bg-status-red-soft border-status-red-line',
  'not-loaded': 'text-status-unknown-fg bg-status-unknown-soft border-status-unknown-line',
  waiting: 'text-status-amber-fg bg-status-amber-soft border-status-amber-line',
  sample: 'text-prov-sample bg-prov-sample-soft border-prov-sample/25',
};

const ORDER: Array<FreshnessItem['state']> = ['fresh', 'waiting', 'not-loaded', 'stale', 'clock-problem'];
const worst = (items: FreshnessItem[]) => items.reduce<FreshnessItem['state']>((w, i) => (ORDER.indexOf(i.state) > ORDER.indexOf(w) ? i.state : w), 'fresh');

const never = () => () => {};

export function FreshnessLabelView({ meta }: { meta: Pick<PortfolioMeta, 'sourceKind' | 'freshness'> }) {
  const sample = isSample(meta);
  // The browser's clock, read once at mount (the static HTML has no age), then again only when the timer fires.
  const [mounted] = useState(() => Date.now());
  const initial = useSyncExternalStore(never, () => mounted, () => null);
  const [later, setLater] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const now = later ?? initial;
  const items = now === null ? [] : describeMeta(meta, now);
  const next = nextChange(items);
  const metaRef = useRef(meta);
  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  useEffect(() => {
    if (sample || next === null || now === null) return;
    const before = describeMeta(metaRef.current, now);
    // One timer, for the exact moment the next source reaches its limit.
    const id = setTimeout(() => {
      const at = Date.now();
      const after = describeMeta(metaRef.current, at);
      const turned = after.filter((a) => a.state === 'stale' && before.find((b) => b.system === a.system)?.state === 'fresh');
      if (turned.length > 0) setAnnouncement(`Data is now stale. ${turned.map((t) => t.text).join('. ')}.`);
      setLater(at);
    }, Math.max(0, next - now));
    return () => clearTimeout(id);
  }, [sample, next, now]);

  const state = sample ? 'sample' : now === null ? 'pending' : worst(items);
  return (
    <div data-testid="freshness-label" data-state={state} className="flex min-w-0 shrink items-center gap-1.5">
      {sample ? (
        <Pill state="sample" text="Sample data" title="Sample data: never stale, because nothing syncs it." />
      ) : (
        items.map((item) => (
          <span key={item.system} data-testid="freshness-item" data-system={item.system} data-state={item.state} className="flex min-w-0 items-center gap-1">
            <Pill state={item.state} text={item.lead} title={item.text} />
            {item.unreadableText ? <Unreadable item={item} /> : null}
          </span>
        ))
      )}
      <span data-testid="freshness-announcement" aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </div>
  );
}

function Pill({ state, text, title }: { state: FreshnessItem['state'] | 'sample'; text: string; title: string }) {
  const Icon = ICON[state];
  return (
    <span
      data-testid="freshness-text"
      title={title}
      className={`inline-flex h-6 min-w-0 items-center gap-1.5 rounded-pill border px-2 text-[11.5px] font-medium whitespace-nowrap ${TONE[state]}`}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2.2} />
      <span className="truncate">{text}</span>
    </span>
  );
}

/** "3 records could not be read", which opens the list: issue key and error code, nothing more (rule 6). */
function Unreadable({ item }: { item: FreshnessItem }) {
  return (
    <details data-testid="freshness-unreadable" className="relative shrink-0">
      <summary className="inline-flex h-6 cursor-pointer list-none items-center gap-1.5 rounded-pill border border-status-amber-line bg-status-amber-soft px-2 text-[11.5px] font-medium whitespace-nowrap text-status-amber-fg">
        <TriangleAlert aria-hidden className="size-3.5 shrink-0" strokeWidth={2.2} />
        {item.unreadableText}
      </summary>
      <ul
        data-testid="freshness-unreadable-list"
        aria-label="Records that could not be read: issue key and error code"
        className="absolute right-0 z-40 mt-1 max-h-72 min-w-56 overflow-auto rounded-md border border-line bg-surface p-2 text-xs shadow-overlay"
      >
        {item.unreadable.map((u) => (
          <li key={`${u.key} ${u.code}`} className="flex justify-between gap-3 py-0.5 font-mono">
            <span>{u.key}</span>
            <span className="text-fg-muted">{u.code}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
