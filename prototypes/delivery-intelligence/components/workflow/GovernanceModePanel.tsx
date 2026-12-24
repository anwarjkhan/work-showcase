'use client';

import { Scale, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { formatDate } from '@/lib/config/clock';
import { GOVERNANCE_MODE_IDS, GOVERNANCE_MODES, relaxedOnFlaggedTier } from '@/lib/config/governance-modes';
import { terms } from '@/lib/config/terminology';
import { recordedLabel } from '@/lib/recorded';
import { Badge, Button, cx } from '@/components/ui';
import { FOCUS_RING } from '@/components/ui/cx';
import type { GovernanceMode } from '@/lib/types';
import { useWorkflow } from './context';

/**
 * The deliverable's governance mode (proposal change 5): chosen by the Product Manager,
 * advised by the In-Business Risk Lead. Both buttons act as the person acting now, so a
 * wrong persona is refused with a sentence, like every other decision on this page.
 */
export function GovernanceModePanel() {
  const { id, deliverable: d, actions, act, actingAs, personName, view } = useWorkflow();
  const g = d.governance ?? null;
  const [choice, setChoice] = useState<GovernanceMode>(g?.mode ?? 'standard');
  const pm = view.coreTeam.find((s) => s.roleId === 'product-manager')?.personId ?? null;
  const riskLead = view.coreTeam.find((s) => s.roleId === 'risk-lead')?.personId ?? null;
  const flagged = g ? relaxedOnFlaggedTier(g.mode, d.riskTier) : false;
  const label = (m: GovernanceMode) => GOVERNANCE_MODES[m].label;

  return (
    <section className="flex flex-col gap-2 rounded-md border border-line bg-surface-2 p-2.5" aria-label={terms.governanceMode.name} data-testid="governance-mode">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-title">
          <Scale aria-hidden className="size-3.5 text-fg-subtle" />
          {terms.governanceMode.name}
        </span>
        <Badge size="sm" tone={flagged ? 'amber' : g ? 'neutral' : 'unknown'} icon={flagged ? <TriangleAlert /> : undefined}>
          <span data-testid="governance-mode-value">{g ? label(g.mode) : terms.governanceMode.notSet}</span>
        </Badge>
      </div>
      <div className="flex flex-col gap-0.5 text-[11.5px] leading-snug text-fg-muted">
        <span data-testid="governance-mode-set-by">
          {g?.setById ? `Set by ${personName(g.setById)}, ${terms.coreRoles['product-manager']}${g.setOn ? `, ${formatDate(g.setOn)}` : ''}.` : `Not set by a ${terms.coreRoles['product-manager']}.`}
        </span>
        <span data-testid="governance-mode-advice">
          {g?.advice
            ? `${terms.governanceMode.advice}: ${label(g.advice.mode)} (${personName(g.advice.personId)}, ${formatDate(g.advice.on)})${g.advice.mode !== g.mode ? ', not followed' : ''}.`
            : `${terms.governanceMode.advice}: none recorded.`}
        </span>
        {g ? <span className="text-fg-subtle">{GOVERNANCE_MODES[g.mode].summary}</span> : null}
      </div>
      {flagged && g ? (
        <p className="text-[11.5px] leading-snug font-medium text-status-amber-fg" data-testid="governance-mode-flag">
          {recordedLabel(terms.riskTiers, d.riskTier)} work in {label(g.mode)} governance raises rule R17. The {terms.coreRoles['product-manager']} should confirm the mode with the {terms.coreRoles['risk-lead']}.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="sr-only" htmlFor={`gov-mode-${id}`}>
          {terms.governanceMode.name}
        </label>
        <select
          id={`gov-mode-${id}`}
          data-testid="governance-mode-select"
          value={choice}
          onChange={(e) => setChoice(e.target.value as GovernanceMode)}
          className={cx('h-7 rounded-md border border-line-strong bg-surface px-2 text-[12px] text-fg', FOCUS_RING)}
        >
          {GOVERNANCE_MODE_IDS.map((m) => (
            <option key={m} value={m}>
              {label(m)}
            </option>
          ))}
        </select>
        <Button size="sm" variant="secondary" data-testid="governance-mode-advise" title={riskLead ? `${terms.coreRoles['risk-lead']}: ${personName(riskLead)}` : undefined} onClick={() => act(() => actions.adviseGovernanceMode(id, choice, actingAs))}>
          Advise as {terms.coreRolesShort['risk-lead']}
        </Button>
        <Button size="sm" variant="secondary" data-testid="governance-mode-set" title={pm ? `${terms.coreRoles['product-manager']}: ${personName(pm)}` : undefined} onClick={() => act(() => actions.setGovernanceMode(id, choice, actingAs))}>
          Set as {terms.coreRolesShort['product-manager']}
        </Button>
      </div>
      <span className="text-[10.5px] text-fg-subtle">as {personName(actingAs)}. Only the seat holder can advise or set it.</span>
    </section>
  );
}
