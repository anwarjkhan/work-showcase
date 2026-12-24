import { Badge } from '@/components/ui';
import { TONE } from '@/components/ui/status';
import type { EstateClass } from '@/lib/estate/types';
import { CLASS_LABEL, scoreTone, type ScoreShown } from '@/lib/estate/view';

const CLASS_TONE: Record<EstateClass, 'green' | 'accent' | 'amber' | 'neutral'> = {
  conformant: 'green',
  mappable: 'accent',
  remediable: 'amber',
  incompatible: 'neutral',
  'not-assessed': 'neutral',
};
export const CLASS_BAR: Record<EstateClass, string> = {
  conformant: TONE.green.fill,
  mappable: 'bg-accent',
  remediable: TONE.amber.fill,
  incompatible: 'bg-fg-subtle',
  'not-assessed': 'bg-line-strong',
};

export function ClassBadge({ cls, testId }: { cls: EstateClass; testId?: string }) {
  return (
    <Badge tone={CLASS_TONE[cls]} dashed={cls === 'not-assessed'} data-testid={testId}>
      {CLASS_LABEL[cls]}
    </Badge>
  );
}

export function ScoreBadge({ score, testId }: { score: ScoreShown; testId?: string }) {
  if (score.kind === 'percent') return <Badge tone={scoreTone(score.value)} data-testid={testId}>{score.value}</Badge>;
  if (score.kind === 'none') return <Badge tone="unknown" title="Nothing to score" data-testid={testId}>None</Badge>;
  return <Badge tone="unknown" dashed title="This could not be read" data-testid={testId}>Not read</Badge>;
}

