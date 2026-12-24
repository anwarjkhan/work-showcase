/**
 * Governance modes (proposal change 5, backlog B1). A deliverable's mode says how
 * closely it is governed. The Product Manager chooses it, advised by the
 * In-Business Risk Lead. Illustrative, set for the prototype; not the firm's
 * official policy.
 *
 * In this build the mode is recorded, shown and checked (rule R17); it does not
 * yet change which reviews or evidence a stage needs. Which reviews a relaxed
 * mode may skip is a question for the central PDLC team (see DESIGN section 13).
 */
import type { GovernanceMode, RiskTier } from '@/lib/types';

export interface GovernanceModeDefinition {
  id: GovernanceMode;
  label: string;
  summary: string;
  /** A relaxed mode takes fewer checkpoints; rule R17 flags it on the tiers below. */
  relaxed: boolean;
}

export const GOVERNANCE_MODES: Record<GovernanceMode, GovernanceModeDefinition> = {
  standard: {
    id: 'standard',
    label: 'Standard',
    summary: 'Every review and every record its risk tier requires, at every stage.',
    relaxed: false,
  },
  light: {
    id: 'light',
    label: 'Light-touch',
    summary: 'Fewer checkpoints, for low-risk change. Not meant for high-risk or regulated work.',
    relaxed: true,
  },
};

/** Display order. */
export const GOVERNANCE_MODE_IDS: GovernanceMode[] = ['standard', 'light'];

/** Risk tiers on which a relaxed mode raises rule R17. */
export const RELAXED_MODE_FLAGGED_TIERS: readonly RiskTier[] = ['T3', 'T4'];

/** The mode a deliverable starts in when nobody has chosen otherwise. */
export function defaultGovernanceMode(tier: RiskTier): GovernanceMode {
  return tier === 'T1' ? 'light' : 'standard';
}

export function isRelaxed(mode: GovernanceMode): boolean {
  return GOVERNANCE_MODES[mode].relaxed;
}

/** True when the mode is relaxed and the tier is one R17 checks. */
export function relaxedOnFlaggedTier(mode: GovernanceMode, tier: RiskTier | null): boolean {
  return tier !== null && isRelaxed(mode) && RELAXED_MODE_FLAGGED_TIERS.includes(tier);
}
