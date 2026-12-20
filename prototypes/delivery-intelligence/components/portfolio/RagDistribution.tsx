'use client';

import { motion } from 'motion/react';
import { StatusGlyph, TONE } from '@/components/ui/status';
import { cx } from '@/components/ui/cx';
import { AddToSlides } from '@/components/slides/AddToSlides';
import { Card } from '@/components/ui';
import { terms } from '@/lib/config/terminology';
import type { EvidenceRagStatus, RagCounts } from '@/lib/types';

const ORDER: EvidenceRagStatus[] = ['red', 'amber', 'green', 'unknown'];

function Row({ label, counts, testId }: { label: string; counts: RagCounts; testId: string }) {
  const statusLabel = (s: EvidenceRagStatus) => testId === 'rag-reported' && s === 'unknown' ? 'Not recorded' : terms.rag[s];
  return (
    <div data-testid={testId} className="grid grid-cols-[132px_minmax(0,1fr)_auto] items-center gap-4">
      <span className="text-[13px] font-medium text-fg">{label}</span>
      <div className="flex h-5 w-full gap-0.5 overflow-hidden rounded-pill bg-inset" role="img" aria-label={`${label}: ${ORDER.map((s) => `${counts[s]} ${statusLabel(s)}`).join(', ')}`}>
        {ORDER.map((s) =>
          counts[s] > 0 ? (
            <motion.div
              key={s}
              className={cx(TONE[s].fill, 'origin-left')}
              style={{ flexGrow: counts[s], flexBasis: 0 }}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}
            />
          ) : null,
        )}
      </div>
      <div className="grid grid-cols-4 gap-3">
        {ORDER.map((s) => (
          <span key={s} data-testid={`${testId}-${s}`} className="w-[68px] text-right font-display text-lg font-semibold text-title tabular-nums">
            {counts[s]}
            <span className="sr-only"> {statusLabel(s)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function RagDistribution({ reported, evidence, total }: { reported: RagCounts; evidence: RagCounts; total: number }) {
  return (
    <Card data-testid="rag-distribution" title="Reported against evidence-based status" description={`All ${total} deliverables on one scale: the gap between the bars is the finding.`} padding="sm" bodyClassName="flex flex-col gap-3" actions={<AddToSlides kind="portfolio-rag" scope={{ kind: 'portfolio' }} />}>
      <div className="grid grid-cols-[132px_minmax(0,1fr)_auto] items-center gap-4" aria-hidden>
        <span />
        <span />
        <div className="grid grid-cols-4 gap-3">
          {ORDER.map((s) => (
            <span key={s} className="flex w-[68px] items-center justify-end gap-1 text-[11px] text-fg-muted">
              <StatusGlyph status={s} className="size-3" />
              {terms.rag[s]}
            </span>
          ))}
        </div>
      </div>
      <Row label={terms.ragKinds.reported} counts={reported} testId="rag-reported" />
      <Row label={terms.ragKinds.evidence} counts={evidence} testId="rag-evidence" />
      {reported.unknown > 0 && (
        <p className="text-xs text-fg-muted" data-testid="missing-reports">
          Reported status <strong className="font-medium text-fg">Not recorded</strong> for {reported.unknown} of {total} deliverables. These are excluded from comparisons.
        </p>
      )}
    </Card>
  );
}
