'use client';

/**
 * Approvals and audit (`/approvals`), the screen that is always on (work packet 32, section 5).
 *
 * Hiding a screen never hides a decision somebody has to make, and never relaxes a rule, required evidence,
 * an approval or the audit trail. So this screen holds:
 *  - agent proposals waiting for a named approver (the same queue, desk and governance checks as the Agent centre);
 *  - stage reviews waiting for a Core Four decision, each opening its deliverable's workflow (the decision view
 *    when the workflow screen is hidden for it);
 *  - deliverables whose reviews are all approved and that wait to be moved forward, opened the same way;
 *  - the audit trail and the run history (without Reopen).
 */
import { BadgeCheck, ClipboardCheck, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SectionGate } from '@/components/sections/SectionGate';
import { SectionLink } from '@/components/sections/SectionLink';
import { ScopeBanner } from '@/components/shell/ScopeBanner';
import { Badge, EmptyState, Section, SectionHeading, StatTile, TabPanel, Tabs } from '@/components/ui';
import { stageDefinition } from '@/lib/config/pdlc';
import { hrefs } from '@/lib/config/routes';
import { useWaitingDecisions } from '@/lib/sections/hooks';
import { useAgentRuns, useAuditTrail, usePortfolioData, useProposals } from '@/lib/store';
import { ApprovalQueue } from './ApprovalQueue';
import { AuditTrail, RunHistory } from './AuditTrail';
import { RefPanelProvider } from './RefPanel';
import { useApprovalDesk } from './useApprovalDesk';

export function ApprovalsScreen() {
  return (
    <SectionGate id="approvals">
      <RefPanelProvider>
        <ApprovalsBody />
      </RefPanelProvider>
    </SectionGate>
  );
}

function ApprovalsBody() {
  const data = usePortfolioData();
  const runs = useAgentRuns();
  const allProposals = useProposals();
  const audit = useAuditTrail();
  const waiting = useWaitingDecisions();
  // The proposals of the scope in view (a proposal about nothing in particular is in every scope).
  const inScope = useMemo(() => new Set(waiting.proposals.map((w) => w.proposal.id)), [waiting.proposals]);
  const proposals = useMemo(() => allProposals.filter((p) => p.status !== 'pending' || inScope.has(p.id)), [allProposals, inScope]);
  const firstPending = waiting.proposals[0]?.proposal.agentId ?? null;
  const desk = useApprovalDesk({ agentId: firstPending, initialFilter: 'pending' });
  const [tab, setTab] = useState<'audit' | 'history'>('audit');
  const deliverables = useMemo(() => new Map(data.deliverables.map((d) => [d.id, d])), [data.deliverables]);

  return (
    <div className="flex flex-col gap-8" data-testid="approvals-screen">
      <ScopeBanner />
      <section data-testid="approvals-headline" aria-label="Decisions waiting" className="grid grid-cols-2 gap-4 xl:grid-cols-3">
        <h2 className="sr-only">What is waiting for a decision</h2>
        <StatTile label="Proposals waiting for a named approver" value={<span data-testid="approvals-proposal-count">{waiting.proposals.length}</span>} caption="Agents only propose; a person who is not the assignee decides" icon={<ShieldCheck />} />
        <StatTile label="Stage reviews waiting" value={<span data-testid="approvals-review-count">{waiting.reviews.length}</span>} caption={waiting.moves.length > 0 ? `Also ${waiting.moves.length} ready to move forward` : 'Each decided by the person holding that Core Four role'} icon={<ClipboardCheck />} />
        <StatTile label="Waiting where the screen is not offered" value={<span data-testid="approvals-hidden-count">{waiting.hiddenCount}</span>} caption="Decisions that can be made here" icon={<BadgeCheck />} />
      </section>

      <section data-testid="approvals-proposals" aria-labelledby="approvals-proposals-h" className="flex flex-col gap-4">
        <SectionHeading id="approvals-proposals-h" title="Agent proposals waiting" description="Approving, rejecting and refusing follow the same governance checks wherever they are made." />
        <div className="flex min-h-0 flex-col">
          <ApprovalQueue
            data={data}
            proposals={proposals}
            runs={runs}
            actingAs={desk.actingAs}
            personas={desk.personas}
            onActAs={desk.onActAs}
            onApprove={desk.onApprove}
            onReject={desk.onReject}
            onBulkApprove={desk.onBulkApprove}
            refusals={desk.refusals}
            effect={desk.effect}
            filter={desk.filter}
            onFilter={desk.onFilter}
            personName={desk.personName}
            heldRunId={null}
            proposers={[]}
          />
        </div>
      </section>

      <Section data-testid="approvals-reviews" id="approvals-reviews-h" title="Stage reviews waiting" description="Each review is decided in its deliverable's workflow, by the person holding the role. A review that cannot be decided yet says why. Approving the last review does not move the deliverable: one that is ready is listed until it is moved.">
        {waiting.reviews.length + waiting.moves.length === 0 ? (
          <EmptyState icon={<BadgeCheck />} variant="inline" title="No reviews waiting" description="Every review in this scope is decided, and nothing waits to be moved forward." />
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-md border border-line p-0" aria-label="Reviews waiting">
            {waiting.reviews.map((r) => {
              const d = deliverables.get(r.deliverableId);
              return (
                <li key={r.deliverableId} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3" data-testid="approvals-review-row" data-deliverable-id={r.deliverableId}>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-title">{d?.title ?? r.deliverableId}</div>
                    <div className="font-mono text-[11.5px] text-fg-muted">{d?.ref}</div>
                  </div>
                  <div className="min-w-0 text-[12.5px] text-fg-muted">
                    <span className="font-medium text-fg">{r.blocked ? `The ${r.step.roleLabel} review is blocked` : r.step.label}</span>
                    <span className="block">{r.step.detail}</span>
                    {r.blocked ? (
                      <Badge size="sm" tone="amber" className="mt-1" data-testid="approvals-review-blocked">
                        {r.blocked}
                      </Badge>
                    ) : null}
                  </div>
                  <SectionLink href={hrefs.workflow(r.deliverableId)} allowWorkflowDecision plain="hide" data-testid="approvals-open-decision" className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-[12.5px] font-medium text-on-accent hover:bg-accent-strong">
                    Open the review
                  </SectionLink>
                </li>
              );
            })}
            {waiting.moves.map((m) => {
              const d = deliverables.get(m.deliverableId);
              return (
                <li key={m.deliverableId} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3" data-testid="approvals-move-row" data-deliverable-id={m.deliverableId}>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-title">{d?.title ?? m.deliverableId}</div>
                    <div className="font-mono text-[11.5px] text-fg-muted">{d?.ref}</div>
                  </div>
                  <div className="min-w-0 text-[12.5px] text-fg-muted">
                    <span className="font-medium text-fg">Ready to move forward to {stageDefinition(m.to).name}</span>
                    <span className="block">Every review of its stage is approved.</span>
                  </div>
                  <SectionLink href={hrefs.workflow(m.deliverableId)} allowWorkflowDecision plain="hide" data-testid="approvals-open-decision" className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-[12.5px] font-medium text-on-accent hover:bg-accent-strong">
                    Open to move it
                  </SectionLink>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <section data-testid="approvals-audit" id="approvals-audit" aria-labelledby="approvals-audit-h" className="flex flex-col gap-4">
        <SectionHeading id="approvals-audit-h" title="Audit trail" description="Every run, step, proposal, approval, rejection, automatic application and governance refusal, with who did it and when on the demo clock." />
        <Tabs
          items={[
            { id: 'audit', label: 'Events', count: audit.length },
            { id: 'history', label: 'Run history', count: runs.length },
          ]}
          value={tab}
          onChange={(t) => setTab(t as 'audit' | 'history')}
          ariaLabel="Audit trail and run history"
        >
          <TabPanel id="audit">
            <AuditTrail audit={audit} runs={runs} data={data} />
          </TabPanel>
          <TabPanel id="history">
            <RunHistory runs={runs} proposals={allProposals} data={data} activeRunId={null} personName={desk.personName} />
          </TabPanel>
        </Tabs>
      </section>
    </div>
  );
}

