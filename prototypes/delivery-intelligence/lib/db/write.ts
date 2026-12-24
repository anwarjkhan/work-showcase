/**
 * Loads a `PortfolioData` snapshot into the database: `writePortfolio`.
 *
 * One transaction: delete every row of the `core` and `sync` tables (children
 * first), then insert in foreign-key order, every array element with its
 * `position`. Never mutates `data`.
 */
import type { PgTable } from 'drizzle-orm/pg-core';
import type { CoreRole, PortfolioData } from '@/lib/types';
import type { Database } from './client';
import * as t from './schema';
import { PDLC_STAGE_ID } from './schema/enums';

export interface WriteOptions {
  source?: 'synthetic';
}

/** Rows per insert statement (also kept under the 65535-parameter limit of one statement). */
const BATCH_ROWS = 500;
const MAX_PARAMETERS = 60000;

/** Every table of `core` and `sync`, children before parents: the order rows are deleted in. */
const DELETE_ORDER: PgTable[] = [
  t.reportedStatus,
  t.investmentRequestLink,
  t.pdlcReviewDecision,
  t.pdlcMove,
  t.pdlcReview,
  t.pdlcWorkProduct,
  t.pdlcStageEvidence,
  t.pdlcStageState,
  t.pdlcRun,
  t.milestoneWorkItem,
  t.milestoneOutcome,
  t.milestone,
  t.dependency,
  t.raidItem,
  t.evidence,
  t.workItem,
  t.acceptanceCriterion,
  t.outcome,
  t.deliverableCoreSeat,
  t.deliverableHub,
  t.deliverableEpic,
  t.deliverable,
  t.pmNode,
  t.investmentRequest,
  t.portfolio,
  t.podAgentIdentity,
  t.podMember,
  t.agentIdentity,
  t.sprint,
  t.pod,
  t.person,
  t.hub,
  t.syncRun,
  t.syncCursor,
  t.fieldMap,
  t.statusMap,
  t.snapshot,
];

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

async function insertRows<T extends PgTable>(tx: Tx, table: T, rows: Array<T['$inferInsert']>): Promise<void> {
  if (rows.length === 0) return;
  const columns = Math.max(1, Object.keys(rows[0] as object).length);
  const size = Math.max(1, Math.min(BATCH_ROWS, Math.floor(MAX_PARAMETERS / columns)));
  for (let i = 0; i < rows.length; i += size) {
    await tx.insert(table).values(rows.slice(i, i + size));
  }
}

/** Parents before children, so a self-referencing foreign key holds whatever the array order. */
function parentsFirst<T extends { id: string; parentId: string | null }>(rows: T[]): Array<{ row: T; position: number }> {
  const indexed = rows.map((row, position) => ({ row, position }));
  const byId = new Map(indexed.map((entry) => [entry.row.id, entry]));
  const done = new Set<string>();
  const out: typeof indexed = [];
  const visit = (entry: (typeof indexed)[number], trail: Set<string>) => {
    if (done.has(entry.row.id) || trail.has(entry.row.id)) return;
    trail.add(entry.row.id);
    const parent = entry.row.parentId ? byId.get(entry.row.parentId) : undefined;
    if (parent) visit(parent, trail);
    done.add(entry.row.id);
    out.push(entry);
  };
  for (const entry of indexed) visit(entry, new Set());
  return out;
}

export async function writePortfolio(db: Database, data: PortfolioData, options: WriteOptions = {}): Promise<void> {
  const source = options.source ?? 'synthetic';
  const base = (position: number) => ({ position, source });

  await db.transaction(async (tx) => {
    for (const table of DELETE_ORDER) await tx.delete(table);

    // ---- 6.1 Reference data ----
    await insertRows(
      tx,
      t.hub,
      data.hubs.map((h, i) => ({ ...h, ...base(i) })),
    );
    await insertRows(
      tx,
      t.person,
      data.people.map((p, i) => ({ ...p, ...base(i) })),
    );
    await insertRows(
      tx,
      t.pod,
      data.pods.map((p, i) => ({ id: p.id, name: p.name, hubId: p.hubId, focus: p.focus, leadId: p.leadId, ...base(i) })),
    );
    await insertRows(
      tx,
      t.agentIdentity,
      data.agentIdentities.map((a, i) => ({ ...a, ...base(i) })),
    );
    await insertRows(
      tx,
      t.sprint,
      data.sprints.map((s, i) => ({ ...s, ...base(i) })),
    );
    await insertRows(
      tx,
      t.podMember,
      data.pods.flatMap((p) => p.memberIds.map((personId, position) => ({ podId: p.id, position, personId }))),
    );
    await insertRows(
      tx,
      t.podAgentIdentity,
      data.pods.flatMap((p) => p.agentIdentityIds.map((agentIdentityId, position) => ({ podId: p.id, position, agentIdentityId }))),
    );

    // ---- 6.2 Hierarchy ----
    await insertRows(
      tx,
      t.portfolio,
      data.portfolios.map((p, i) => ({ ...p, ...base(i) })),
    );
    await insertRows(
      tx,
      t.investmentRequest,
      data.investmentRequests.map((r, i) => ({ ...r, ...base(i) })),
    );
    await insertRows(
      tx,
      t.pmNode,
      parentsFirst(data.pmNodes).map(({ row, position }) => ({ ...row, ...base(position) })),
    );
    await insertRows(
      tx,
      t.deliverable,
      data.deliverables.map((d, i) => ({
        id: d.id,
        ref: d.ref,
        title: d.title,
        summary: d.summary,
        pmNodeId: d.pmNodeId,
        investmentRequestId: d.investmentRequestId,
        template: d.template,
        reportedRag: d.reportedRag,
        reportedAt: d.reportedAt,
        reportedCommentary: d.reportedCommentary,
        pdlcStage: d.pdlcStage,
        riskTier: d.riskTier,
        podId: d.podId,
        ownerId: d.ownerId,
        governanceMode: d.governance?.mode ?? null,
        governanceSetById: d.governance?.setById ?? null,
        governanceSetOn: d.governance?.setOn ?? null,
        advicePersonId: d.governance?.advice?.personId ?? null,
        adviceMode: d.governance?.advice?.mode ?? null,
        adviceOn: d.governance?.advice?.on ?? null,
        plannedStart: d.plannedStart,
        plannedEnd: d.plannedEnd,
        reportedForecastEnd: d.reportedForecastEnd,
        ...base(i),
      })),
    );
    await insertRows(
      tx,
      t.deliverableEpic,
      data.deliverables.flatMap((d) => d.epicKeys.map((epicKey, position) => ({ deliverableId: d.id, position, epicKey }))),
    );
    await insertRows(
      tx,
      t.deliverableHub,
      data.deliverables.flatMap((d) => d.hubIds.map((hubId, position) => ({ deliverableId: d.id, position, hubId }))),
    );
    await insertRows(
      tx,
      t.deliverableCoreSeat,
      data.deliverables.flatMap((d) =>
        Object.entries(d.coreTeam).flatMap(([roleId, seat]) => (seat ? [{ deliverableId: d.id, roleId: roleId as CoreRole, personId: seat.personId, joinedAt: seat.joinedAt }] : [])),
      ),
    );

    // ---- 6.3 Delivery ----
    await insertRows(
      tx,
      t.outcome,
      data.outcomes.map((o, i) => ({ ...o, ...base(i) })),
    );
    await insertRows(
      tx,
      t.acceptanceCriterion,
      data.criteria.map((c, i) => ({ ...c, ...base(i) })),
    );
    await insertRows(
      tx,
      t.workItem,
      data.workItems.map((w, i) => ({ ...w, labels: [...w.labels], ...base(i) })),
    );
    await insertRows(
      tx,
      t.evidence,
      data.evidence.map((e, i) => ({
        id: e.id,
        kind: e.kind,
        title: e.title,
        deliverableId: e.deliverableId,
        outcomeId: e.outcomeId,
        workItemKey: e.workItemKey,
        stageId: e.stageId,
        result: e.result,
        sourceSystem: e.source,
        sourceRef: e.sourceRef,
        observedAt: e.observedAt,
        recordedById: e.recordedById,
        provenance: e.provenance,
        conditions: e.conditions ?? null,
        ...base(i),
      })),
    );
    await insertRows(
      tx,
      t.raidItem,
      data.raid.map((r, i) => ({ ...r, ...base(i) })),
    );
    await insertRows(
      tx,
      t.dependency,
      data.dependencies.map((d, i) => ({ ...d, ...base(i) })),
    );
    await insertRows(
      tx,
      t.milestone,
      data.milestones.map((m, i) => ({ id: m.id, deliverableId: m.deliverableId, title: m.title, date: m.date, regulatory: m.regulatory, status: m.status, ...base(i) })),
    );
    await insertRows(
      tx,
      t.milestoneOutcome,
      data.milestones.flatMap((m) => m.outcomeIds.map((outcomeId, position) => ({ milestoneId: m.id, position, outcomeId }))),
    );
    await insertRows(
      tx,
      t.milestoneWorkItem,
      data.milestones.flatMap((m) => m.workItemKeys.map((workItemKey, position) => ({ milestoneId: m.id, position, workItemKey }))),
    );

    // ---- 6.4 PDLC ----
    await insertRows(
      tx,
      t.pdlcRun,
      data.pdlcRuns.map((r, i) => ({ id: r.id, deliverableId: r.deliverableId, currentStage: r.currentStage, startedAt: r.startedAt, updatedAt: r.updatedAt, ...base(i) })),
    );
    const stages = data.pdlcRuns.flatMap((run) => PDLC_STAGE_ID.map((stageId) => ({ run, stage: run.stages[stageId] })));
    await insertRows(
      tx,
      t.pdlcStageState,
      stages.map(({ run, stage }) => ({
        runId: run.id,
        stageId: stage.stageId,
        status: stage.status,
        enteredAt: stage.enteredAt,
        exitedAt: stage.exitedAt,
        agentRunIds: [...stage.agentRunIds],
      })),
    );
    await insertRows(
      tx,
      t.pdlcStageEvidence,
      stages.flatMap(({ run, stage }) => stage.evidenceIds.map((evidenceId, position) => ({ runId: run.id, stageId: stage.stageId, position, evidenceId }))),
    );
    await insertRows(
      tx,
      t.pdlcWorkProduct,
      stages.flatMap(({ run, stage }) =>
        stage.workProducts.map((w, position) => ({
          runId: run.id, stageId: stage.stageId, position, id: w.id, state: w.state,
          refKind: w.ref?.kind ?? null, refId: w.ref?.id ?? null,
          issueKey: w.jira?.key ?? null, ownerId: w.jira?.ownerId ?? null, documentLink: w.jira?.documentLink ?? null,
        })),
      ),
    );
    await insertRows(
      tx,
      t.pdlcReview,
      stages.flatMap(({ run, stage }) => stage.reviews.map((r, position) => ({ runId: run.id, stageId: stage.stageId, roleId: r.roleId, state: r.state, reviewerId: r.reviewerId, position }))),
    );
    await insertRows(
      tx,
      t.pdlcReviewDecision,
      stages.flatMap(({ run, stage }) =>
        stage.reviews.flatMap((r) =>
          r.decisions.map((d, position) => ({
            id: d.id,
            runId: run.id,
            stageId: stage.stageId,
            roleId: r.roleId,
            decision: d.decision,
            reviewerId: d.reviewerId,
            decidedAt: d.decidedAt,
            reason: d.reason,
            position,
          })),
        ),
      ),
    );
    await insertRows(
      tx,
      t.pdlcMove,
      data.pdlcRuns.flatMap((run) =>
        run.moves.map((m, position) => ({
          id: m.id,
          runId: run.id,
          from: m.from,
          to: m.to,
          direction: m.direction,
          at: m.at,
          actorKind: m.by.kind,
          actorPersonId: m.by.kind === 'human' ? m.by.personId : null,
          actorAgentId: m.by.kind === 'agent' ? m.by.agentId : null,
          actorIdentityId: m.by.kind === 'agent' ? m.by.identityId : null,
          reason: m.reason,
          position,
        })),
      ),
    );

    // ---- 6.5 Sync ----
    const snapshotId = `${data.meta.sourceId}-${data.meta.generatedAt}`;
    await tx.insert(t.snapshot).values({
      id: snapshotId,
      sourceId: data.meta.sourceId,
      sourceKind: data.meta.sourceKind,
      seed: data.meta.seed,
      generatedAt: data.meta.generatedAt,
      asOf: data.meta.asOf,
      heroDeliverableId: data.meta.heroDeliverableId,
      workflowDeliverableId: data.meta.workflowDeliverableId,
    });
    await insertRows(
      tx,
      t.syncRun,
      data.meta.freshness.map((f, position) => ({ snapshotId, system: f.system, finishedAt: f.lastSyncedAt, recordCount: f.recordCount, status: 'succeeded' as const, position })),
    );
  });
}
