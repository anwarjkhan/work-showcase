/**
 * Which steps of the guided demo can be shown (work packet 32, section 8). A step is skipped when a screen or
 * part it shows is hidden. Stored step numbers stay as the index in `DEMO_STEPS`; only the display is
 * renumbered, with no gap. The demo control is not offered when fewer than two steps are left.
 */
import type { SectionId } from '@/lib/config/sections';
import { DEMO_STEPS } from '@/lib/config/demo-script';
import { HERO_DELIVERABLE_ID, WORKFLOW_DELIVERABLE_ID } from '@/lib/config/story';
import type { PortfolioData } from '@/lib/types';
import { evaluateForDeliverable, evaluateInScope, type SectionsConfig } from './scope';

interface Need {
  /** Judged for the current scope. */
  scope: SectionId[];
  /** Judged for one deliverable's own portfolio. */
  deliverable?: { id: string; sections: SectionId[] };
}

/** What each step (by its `n`) shows. */
export const DEMO_NEEDS: Readonly<Record<number, Need>> = {
  1: { scope: ['portfolio'] },
  2: { scope: ['hierarchy'] },
  3: { scope: [], deliverable: { id: HERO_DELIVERABLE_ID, sections: ['deliverable', 'deliverable.why'] } },
  4: { scope: ['global'] },
  5: { scope: ['plan'] },
  6: { scope: ['lifecycle'] },
  7: { scope: ['roles'] },
  8: { scope: [], deliverable: { id: WORKFLOW_DELIVERABLE_ID, sections: ['workflow'] } },
  9: { scope: ['agents', 'agents.run', 'agent.raid-quality'] },
  10: { scope: [], deliverable: { id: HERO_DELIVERABLE_ID, sections: ['deliverable', 'deliverable.status-report'] } },
  11: { scope: ['blueprint'] },
  12: { scope: ['evidence'] },
};

/** Indexes into `DEMO_STEPS` of the steps that can be shown, in order. */
export function availableDemoSteps(config: SectionsConfig, data: PortfolioData, scopeId: string): number[] {
  const out: number[] = [];
  DEMO_STEPS.forEach((step, index) => {
    const need = DEMO_NEEDS[step.n];
    const ok =
      !need ||
      (need.scope.every((id) => evaluateInScope(id, config, data, scopeId).visible) &&
        (need.deliverable?.sections ?? []).every((id) => evaluateForDeliverable(id, config, data, need.deliverable!.id).visible));
    if (ok) out.push(index);
  });
  return out;
}

export const DEMO_MIN_STEPS = 2;
