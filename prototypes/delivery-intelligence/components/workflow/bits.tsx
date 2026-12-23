'use client';

import { CheckCircle2, CircleDashed, CircleDot, Clock3, FileWarning, Hourglass, Lock, Undo2, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { terms } from '@/lib/config/terminology';
import { Badge } from '@/components/ui';
import { documentUrl } from '@/lib/work-product';
import { useWorkflow } from './context';
import type { PdlcWorkProductState, EvidenceHeldState, EvidenceResult, ReviewState, WorkProductState } from '@/lib/types';

export function ResultBadge({ result }: { result: EvidenceResult | 'missing' | 'undated' }) {
  if (result === 'missing') return <Badge size="sm" tone="unknown" icon={<CircleDashed />}>{terms.evidenceHeld.missing}</Badge>;
  if (result === 'undated') return <HeldBadge state="undated" />;
  if (result === 'pass') return <Badge size="sm" tone="green" icon={<CheckCircle2 />}>{terms.evidenceResults.pass}</Badge>;
  if (result === 'fail') return <Badge size="sm" tone="red" icon={<XCircle />}>{terms.evidenceResults.fail}</Badge>;
  if (result === 'conditional') return <Badge size="sm" tone="amber" icon={<CheckCircle2 />}>{terms.evidenceResults.conditional}</Badge>;
  return <Badge size="sm" tone="amber" icon={<Hourglass />}>{terms.evidenceResults.pending}</Badge>;
}

export function HeldBadge({ state }: { state: EvidenceHeldState }) {
  const map: Record<EvidenceHeldState, { tone: 'green' | 'red' | 'amber' | 'unknown'; icon: ReactNode }> = {
    passing: { tone: 'green', icon: <CheckCircle2 /> },
    failing: { tone: 'red', icon: <XCircle /> },
    pending: { tone: 'amber', icon: <Hourglass /> },
    stale: { tone: 'amber', icon: <Clock3 /> },
    undated: { tone: 'unknown', icon: <Clock3 /> },
    missing: { tone: 'unknown', icon: <CircleDashed /> },
  };
  return (
    <Badge size="sm" tone={map[state].tone} icon={map[state].icon}>
      {terms.evidenceHeld[state]}
    </Badge>
  );
}

const REVIEW_LABEL: Record<ReviewState, string> = {
  'not-requested': 'Not requested',
  pending: 'Pending',
  approved: 'Approved',
  returned: 'Returned',
};

export function ReviewStateBadge({ state }: { state: ReviewState }) {
  switch (state) {
    case 'approved':
      return <Badge size="sm" tone="green" icon={<CheckCircle2 />}>{REVIEW_LABEL[state]}</Badge>;
    case 'pending':
      return <Badge size="sm" tone="amber" icon={<Hourglass />}>{REVIEW_LABEL[state]}</Badge>;
    case 'returned':
      return <Badge size="sm" tone="red" icon={<Undo2 />}>{REVIEW_LABEL[state]}</Badge>;
    default:
      return <Badge size="sm" tone="neutral" icon={<CircleDashed />}>{REVIEW_LABEL[state]}</Badge>;
  }
}

const WP_LABEL: Record<WorkProductState, string> = { missing: 'Missing', drafted: 'Drafted', complete: 'Complete' };

/**
 * A slot that a purge holds (packet 13, 6.4): it shows no better than it did before, until a person releases it. The
 * words name no issue and no person, and no section switch hides them (`held-slot` is in NOT_SWITCHABLE).
 */
export const HELD_WORDS = 'Held: ask the product owner';
export const HELD_RETURNED_WORDS = 'Returned. Decision recorded earlier: ask the product owner.';
export function HeldMark() {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-status-amber-fg" data-testid="held-slot">
      <Lock aria-hidden className="size-3" />
      {HELD_WORDS}
    </span>
  );
}

export function WorkProductChip({ label, product }: { label: string; product?: PdlcWorkProductState }) {
  const { person } = useWorkflow();
  const state = product?.state ?? 'missing';
  const jira = product?.jira;
  const href = documentUrl(jira?.documentLink ?? null);
  const icon = state === 'complete' ? <CheckCircle2 /> : state === 'drafted' ? <CircleDot /> : <FileWarning />;
  const chip = (
    <Badge size="sm" tone={state === 'complete' ? 'green' : state === 'drafted' ? 'accent' : 'neutral'} icon={icon} title={`${label}: ${WP_LABEL[state]}`}>
      {label}
      <span className={jira ? 'font-normal' : 'sr-only'}> · {WP_LABEL[state]}</span>
    </Badge>
  );
  if (!jira && !product?.held) return chip;
  if (!jira)
    return (
      <div className="flex flex-col gap-1 text-[11px] text-fg-muted">
        {chip}
        <HeldMark />
      </div>
    );
  return (
    <div className="flex flex-col gap-1 text-[11px] text-fg-muted">
      {chip}
      {product?.held ? <HeldMark /> : null}
      <span>{jira.key} · {person(jira.ownerId)?.name ?? 'Owner not recorded'}</span>
      {href ? <a className="text-accent underline" href={href} target="_blank" rel="noopener noreferrer">Open {label}</a> : <span>Document link not recorded</span>}
    </div>
  );
}

/** Small uppercase header for each of the three beats. */
export function BeatHeader({ index, icon, title, aside }: { index: number; icon: ReactNode; title: string; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold text-title">
        <span className="inline-flex size-5 items-center justify-center rounded-full bg-accent-soft text-[10.5px] font-bold text-accent">{index}</span>
        <span className="inline-flex text-accent [&>svg]:size-4" aria-hidden>
          {icon}
        </span>
        {title}
      </h3>
      {aside ? <div className="flex shrink-0 items-center gap-1.5">{aside}</div> : null}
    </div>
  );
}
