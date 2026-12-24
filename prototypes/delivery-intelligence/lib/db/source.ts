/**
 * `DbSource`: reads the database back into a `PortfolioData`.
 *
 * About one select per table, ordered by `position`, assembled in memory. Only
 * live rows (`deleted_at IS NULL`) are read, and child rows only when their
 * parent is live. The snapshot script reads it before `next build`; the browser never does.
 */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type {
  AcceptanceCriterion,
  Actor,
  AgentIdentity,
  CoreRole,
  CoreTeamSeat,
  DeliveryPortfolio,
  Dependency,
  Evidence,
  Hub,
  InvestmentRequest,
  Milestone,
  Outcome,
  PdlcMove,
  PdlcReviewState,
  PdlcRun,
  PdlcStageId,
  PdlcStageState,
  Person,
  PmNode,
  PortfolioData,
  Pod,
  RaidItem,
  SourceFreshness,
  Sprint,
  TechDeliverable,
  WorkItem,
} from '@/lib/types';
import type { DataSource } from '@/lib/data/source';
import type { Database } from './client';
import * as t from './schema';
import { CORE_ROLE, PDLC_STAGE_ID } from './schema/enums';
import { finishedOnly, jiraFreshness, portfolioFreshness } from './freshness';

/** Timestamps come back from Postgres as text ("2027-03-08 09:00:00+00"); the model holds "YYYY-MM-DDTHH:mm:ss.sssZ". */
function iso(value: string): string {
  const normalised = value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
  return new Date(normalised).toISOString();
}
const isoOrNull = (value: string | null): string | null => (value === null ? null : iso(value));

function group<K, V>(rows: Iterable<V>, key: (row: V) => K): Map<K, V[]> {
  const out = new Map<K, V[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/** A successful run must have a finish timestamp. */
function need<T>(table: string, column: string, id: string, value: T | null): T {
  if (value === null) {
    throw new Error(`DbSource: ${table}.${column} is null on row ${id}, but the app needs a value there. No snapshot was returned.`);
  }
  return value;
}

/** Keeps the references whose target is live: a list column with a foreign key never points at a soft-deleted row. */
const keepLive = (ids: ReadonlySet<string>) => (id: string) => ids.has(id);

const byRef = (a: { ref: string }, b: { ref: string }) => a.ref.localeCompare(b.ref, 'en', { numeric: true });

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export class DbSource implements DataSource {
  readonly id = 'db';
  readonly label = 'Postgres';

  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async load(): Promise<PortfolioData> {
    // One snapshot of the database for all the selects.
    return this.db.transaction((tx) => this.read(tx), { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  private async read(tx: Tx): Promise<PortfolioData> {
    // Equal positions still read in a fixed order: by id, or by key for work items.
    const tieBreak = (table: PgTable): PgColumn => ((table as unknown as { id?: PgColumn }).id ?? (table as unknown as { key: PgColumn }).key);
    const live = <T extends PgTable & { deletedAt: unknown; position: unknown }>(table: T) =>
      tx
        .select()
        .from(table as PgTable)
        .where(isNull((table as unknown as typeof t.hub).deletedAt))
        .orderBy(asc((table as unknown as typeof t.hub).position), asc(tieBreak(table)));

    // ---- meta ----
    const snapshots = await tx.select().from(t.snapshot).orderBy(desc(t.snapshot.loadedAt));
    const snapshot = snapshots[0];
    // Only the columns meta needs: a run's errors and findings can be large.
    const runColumns = {
      id: t.syncRun.id,
      source: t.syncRun.source,
      system: t.syncRun.system,
      finishedAt: t.syncRun.finishedAt,
      recordCount: t.syncRun.recordCount,
      asOf: t.syncRun.asOf,
      startedAt: t.syncRun.startedAt,
    };
    let runs: Array<{ id: string; source: 'synthetic' | 'jira' | 'portfolio-csv'; system: (typeof t.syncRun.$inferSelect)['system']; finishedAt: string | null; recordCount: number; asOf: string | null; startedAt: string }>;
    if (snapshot) {
      runs = await tx
        .select(runColumns)
        .from(t.syncRun)
        .where(and(eq(t.syncRun.snapshotId, snapshot.id), eq(t.syncRun.status, 'succeeded')))
        .orderBy(asc(t.syncRun.position));
    } else {
      // No snapshot row (a database loaded only by Jira and CSV runs): the latest succeeded run of each source.
      runs = await tx
        .selectDistinctOn([t.syncRun.source], runColumns)
        .from(t.syncRun)
        .where(eq(t.syncRun.status, 'succeeded'))
        .orderBy(asc(t.syncRun.source), desc(t.syncRun.finishedAt), asc(t.syncRun.id));
      if (runs.length === 0) throw new Error('DbSource: sync.snapshot is empty and no sync run has succeeded. Load a snapshot first (npm run db:seed) or run a sync.');
    }

    // ---- reference data ----
    const hubRows = (await live(t.hub)) as Array<typeof t.hub.$inferSelect>;
    const personRows = (await live(t.person)) as Array<typeof t.person.$inferSelect>;
    const podRows = (await live(t.pod)) as Array<typeof t.pod.$inferSelect>;
    const agentRows = (await live(t.agentIdentity)) as Array<typeof t.agentIdentity.$inferSelect>;
    const sprintRows = (await live(t.sprint)) as Array<typeof t.sprint.$inferSelect>;
    const members = group(
      (await tx.select({ row: t.podMember }).from(t.podMember).innerJoin(t.pod, eq(t.podMember.podId, t.pod.id)).where(isNull(t.pod.deletedAt)).orderBy(asc(t.podMember.podId), asc(t.podMember.position))).map((r) => r.row),
      (r) => r.podId,
    );
    const podAgents = group(
      (
        await tx
          .select({ row: t.podAgentIdentity })
          .from(t.podAgentIdentity)
          .innerJoin(t.pod, eq(t.podAgentIdentity.podId, t.pod.id))
          .where(isNull(t.pod.deletedAt))
          .orderBy(asc(t.podAgentIdentity.podId), asc(t.podAgentIdentity.position))
      ).map((r) => r.row),
      (r) => r.podId,
    );

    // ---- hierarchy ----
    const portfolioRows = (await live(t.portfolio)) as Array<typeof t.portfolio.$inferSelect>;
    const irRows = (await live(t.investmentRequest)) as Array<typeof t.investmentRequest.$inferSelect>;
    const pmRows = (await live(t.pmNode)) as Array<typeof t.pmNode.$inferSelect>;
    const deliverableRows = (await live(t.deliverable)) as Array<typeof t.deliverable.$inferSelect>;
    const epics = group(
      (
        await tx
          .select({ row: t.deliverableEpic })
          .from(t.deliverableEpic)
          .innerJoin(t.deliverable, eq(t.deliverableEpic.deliverableId, t.deliverable.id))
          .where(isNull(t.deliverable.deletedAt))
          .orderBy(asc(t.deliverableEpic.deliverableId), asc(t.deliverableEpic.position))
      ).map((r) => r.row),
      (r) => r.deliverableId,
    );
    const deliverableHubs = group(
      (
        await tx
          .select({ row: t.deliverableHub })
          .from(t.deliverableHub)
          .innerJoin(t.deliverable, eq(t.deliverableHub.deliverableId, t.deliverable.id))
          .where(isNull(t.deliverable.deletedAt))
          .orderBy(asc(t.deliverableHub.deliverableId), asc(t.deliverableHub.position))
      ).map((r) => r.row),
      (r) => r.deliverableId,
    );
    const seats = group(
      (
        await tx
          .select({ row: t.deliverableCoreSeat })
          .from(t.deliverableCoreSeat)
          .innerJoin(t.deliverable, eq(t.deliverableCoreSeat.deliverableId, t.deliverable.id))
          .where(isNull(t.deliverable.deletedAt))
      ).map((r) => r.row),
      (r) => r.deliverableId,
    );

    // ---- delivery ----
    const outcomeRows = (await live(t.outcome)) as Array<typeof t.outcome.$inferSelect>;
    const criterionRows = (await live(t.acceptanceCriterion)) as Array<typeof t.acceptanceCriterion.$inferSelect>;
    const workItemRows = (await live(t.workItem)) as Array<typeof t.workItem.$inferSelect>;
    const evidenceRows = (await live(t.evidence)) as Array<typeof t.evidence.$inferSelect>;
    const raidRows = (await live(t.raidItem)) as Array<typeof t.raidItem.$inferSelect>;
    const dependencyRows = (await live(t.dependency)) as Array<typeof t.dependency.$inferSelect>;
    const milestoneRows = (await live(t.milestone)) as Array<typeof t.milestone.$inferSelect>;
    const milestoneOutcomes = group(
      (
        await tx
          .select({ row: t.milestoneOutcome })
          .from(t.milestoneOutcome)
          .innerJoin(t.milestone, eq(t.milestoneOutcome.milestoneId, t.milestone.id))
          .where(isNull(t.milestone.deletedAt))
          .orderBy(asc(t.milestoneOutcome.milestoneId), asc(t.milestoneOutcome.position))
      ).map((r) => r.row),
      (r) => r.milestoneId,
    );
    const milestoneItems = group(
      (
        await tx
          .select({ row: t.milestoneWorkItem })
          .from(t.milestoneWorkItem)
          .innerJoin(t.milestone, eq(t.milestoneWorkItem.milestoneId, t.milestone.id))
          .where(isNull(t.milestone.deletedAt))
          .orderBy(asc(t.milestoneWorkItem.milestoneId), asc(t.milestoneWorkItem.position))
      ).map((r) => r.row),
      (r) => r.milestoneId,
    );

    // ---- PDLC ----
    const runRows = (await live(t.pdlcRun)) as Array<typeof t.pdlcRun.$inferSelect>;
    const childOfRun = <C extends PgTable>(child: C, runId: unknown) =>
      tx
        .select({ row: child })
        .from(child as PgTable)
        .innerJoin(t.pdlcRun, eq(runId as typeof t.pdlcRun.id, t.pdlcRun.id))
        .where(isNull(t.pdlcRun.deletedAt));
    const stageRows = ((await childOfRun(t.pdlcStageState, t.pdlcStageState.runId)) as Array<{ row: typeof t.pdlcStageState.$inferSelect }>).map((r) => r.row);
    const stageEvidence = group(
      ((await childOfRun(t.pdlcStageEvidence, t.pdlcStageEvidence.runId)) as Array<{ row: typeof t.pdlcStageEvidence.$inferSelect }>).map((r) => r.row).sort((a, b) => a.position - b.position),
      (r) => `${r.runId}|${r.stageId}`,
    );
    const stageProducts = group(
      ((await childOfRun(t.pdlcWorkProduct, t.pdlcWorkProduct.runId)) as Array<{ row: typeof t.pdlcWorkProduct.$inferSelect }>).map((r) => r.row).sort((a, b) => a.position - b.position),
      (r) => `${r.runId}|${r.stageId}`,
    );
    const stageReviews = group(
      ((await childOfRun(t.pdlcReview, t.pdlcReview.runId)) as Array<{ row: typeof t.pdlcReview.$inferSelect }>).map((r) => r.row).sort((a, b) => a.position - b.position),
      (r) => `${r.runId}|${r.stageId}`,
    );
    const decisions = group(
      ((await childOfRun(t.pdlcReviewDecision, t.pdlcReviewDecision.runId)) as Array<{ row: typeof t.pdlcReviewDecision.$inferSelect }>).map((r) => r.row).sort((a, b) => a.position - b.position),
      (r) => `${r.runId}|${r.stageId}|${r.roleId}`,
    );
    const moves = group(
      ((await childOfRun(t.pdlcMove, t.pdlcMove.runId)) as Array<{ row: typeof t.pdlcMove.$inferSelect }>).map((r) => r.row).sort((a, b) => a.position - b.position),
      (r) => r.runId,
    );
    const stagesByRun = group(stageRows, (r) => r.runId);
    // Slots a purge holds (packet 13, 6.4): marked on screen, never named.
    const held = new Set((await tx.select().from(t.heldSlot)).map((h) => [h.pdlcRunId, h.stageId, h.slotKind, h.slot].join('|')));

    // ---- assemble ----
    const liveIds = (rows: Array<{ id: string }>) => new Set(rows.map((r) => r.id));
    const livePeople = keepLive(liveIds(personRows));
    const liveAgents = keepLive(liveIds(agentRows));
    const liveHubs = keepLive(liveIds(hubRows));
    const liveOutcomes = keepLive(liveIds(outcomeRows));
    const liveEvidence = keepLive(liveIds(evidenceRows));
    const hubs: Hub[] = hubRows.map((h) => ({ id: h.id, name: h.name, city: h.city, country: h.country, continent: h.continent, latitude: h.latitude, longitude: h.longitude, timeZone: h.timeZone }));
    const people: Person[] = personRows.map((p) => ({ id: p.id, name: p.name, title: p.title, roles: [...p.roles], hubId: p.hubId, podId: p.podId, initials: p.initials }));
    const pods: Pod[] = podRows.map((p) => ({
      id: p.id,
      name: p.name,
      hubId: p.hubId,
      focus: p.focus,
      memberIds: (members.get(p.id) ?? []).map((m) => m.personId).filter(livePeople),
      agentIdentityIds: (podAgents.get(p.id) ?? []).map((a) => a.agentIdentityId).filter(liveAgents),
      leadId: p.leadId,
    }));
    const agentIdentities: AgentIdentity[] = agentRows.map((a) => ({ id: a.id, agentId: a.agentId, handle: a.handle, podId: a.podId, hubId: a.hubId, accountableOwnerId: a.accountableOwnerId }));
    const sprints: Sprint[] = sprintRows.map((s) => ({ id: s.id, name: s.name, index: s.index, start: s.start, end: s.end }));

    const portfolios: DeliveryPortfolio[] = portfolioRows.map((p) => ({ id: p.id, ref: p.ref, name: p.name, description: p.description, functionId: p.functionId }));
    const investmentRequests: InvestmentRequest[] = irRows.map((r) => ({
      id: r.id,
      portfolioId: r.portfolioId,
      ref: r.ref,
      title: r.title,
      objective: r.objective,
      ownerId: r.ownerId,
      activityRisk: r.activityRisk,
      route: r.route,
      theme: r.theme,
      status: r.status,
      approvedOn: r.approvedOn,
    }));
    const pmNodes: PmNode[] = pmRows.map((n) => ({
      id: n.id,
      ref: n.ref,
      title: n.title,
      level: n.level,
      parentId: n.parentId,
      investmentRequestId: n.investmentRequestId,
      ownerId: n.ownerId,
      reportedRag: n.reportedRag,
      reportedAt: n.reportedAt,
      plannedStart: n.plannedStart,
      plannedEnd: n.plannedEnd,
    }));
    const deliverables: TechDeliverable[] = deliverableRows.map((d) => {
      const coreTeam: Partial<Record<CoreRole, CoreTeamSeat>> = {};
      const seatByRole = new Map((seats.get(d.id) ?? []).map((s) => [s.roleId, s]));
      for (const role of CORE_ROLE) {
        const seat = seatByRole.get(role);
        if (seat && livePeople(seat.personId)) coreTeam[role] = { personId: seat.personId, joinedAt: seat.joinedAt };
      }
      const out: TechDeliverable = {
        id: d.id,
        ref: d.ref,
        title: d.title,
        summary: d.summary,
        pmNodeId: d.pmNodeId,
        investmentRequestId: d.investmentRequestId,
        epicKeys: (epics.get(d.id) ?? []).map((e) => e.epicKey),
        template: d.template,
        reportedRag: d.reportedRag,
        reportedAt: d.reportedAt,
        reportedCommentary: d.reportedCommentary,
        pdlcStage: d.pdlcStage,
        riskTier: d.riskTier,
        hubIds: (deliverableHubs.get(d.id) ?? []).map((h) => h.hubId).filter(liveHubs),
        podId: d.podId,
        ownerId: d.ownerId,
        coreTeam,
        plannedStart: d.plannedStart,
        plannedEnd: d.plannedEnd,
        reportedForecastEnd: d.reportedForecastEnd,
      };
      if (d.governanceMode) {
        out.governance = {
          mode: d.governanceMode,
          setById: d.governanceSetById,
          setOn: d.governanceSetOn,
          advice: d.advicePersonId && d.adviceMode && d.adviceOn ? { personId: d.advicePersonId, mode: d.adviceMode, on: d.adviceOn } : null,
        };
      }
      return out;
    });

    const outcomes: Outcome[] = outcomeRows.map((o) => ({
      id: o.id,
      ref: o.ref,
      deliverableId: o.deliverableId,
      title: o.title,
      description: o.description,
      weight: o.weight,
      dueDate: o.dueDate,
      reportedStatus: o.reportedStatus,
      acceptanceOwnerId: o.acceptanceOwnerId,
    }));
    const criteria: AcceptanceCriterion[] = criterionRows.map((c) => ({
      id: c.id,
      outcomeId: c.outcomeId,
      text: c.text,
      mandatory: c.mandatory,
      state: c.state,
      acceptedById: c.acceptedById,
      acceptedAt: isoOrNull(c.acceptedAt),
      rejectedById: c.rejectedById,
      rejectionReason: c.rejectionReason,
    }));
    const workItems: WorkItem[] = workItemRows.map((w) => ({
      key: w.key,
      type: w.type,
      summary: w.summary,
      status: w.status,
      statusCategory: w.statusCategory,
      deliverableId: w.deliverableId,
      epicKey: w.epicKey,
      outcomeId: w.outcomeId,
      parentKey: w.parentKey,
      assigneeType: w.assigneeType,
      assigneeId: w.assigneeId,
      reviewerId: w.reviewerId,
      podId: w.podId,
      hubId: w.hubId,
      sprintId: w.sprintId,
      points: w.points,
      riskTier: w.riskTier,
      created: iso(w.created),
      updated: iso(w.updated),
      due: w.due,
      resolved: isoOrNull(w.resolved),
      startDate: w.startDate,
      targetDate: w.targetDate,
      ownerId: w.ownerId,
      labels: [...w.labels],
    }));
    const evidence: Evidence[] = evidenceRows.map((e) => {
      const out: Evidence = {
        id: e.id,
        kind: e.kind,
        title: e.title,
        deliverableId: e.deliverableId,
        outcomeId: e.outcomeId,
        workItemKey: e.workItemKey,
        stageId: e.stageId,
        result: e.result,
        source: e.sourceSystem,
        sourceRef: e.sourceRef,
        observedAt: isoOrNull(e.observedAt),
        recordedById: e.recordedById,
        provenance: e.provenance,
      };
      if (e.conditions !== null) out.conditions = e.conditions;
      return out;
    });
    const raid: RaidItem[] = raidRows.map((r) => ({
      id: r.id,
      key: r.key,
      kind: r.kind,
      title: r.title,
      description: r.description,
      deliverableId: r.deliverableId,
      ownerId: r.ownerId,
      severity: r.severity,
      status: r.status,
      created: iso(r.created),
      updated: iso(r.updated),
      mitigationDue: r.mitigationDue,
    }));
    const dependencies: Dependency[] = dependencyRows.map((d) => ({
      id: d.id,
      title: d.title,
      fromDeliverableId: d.fromDeliverableId,
      toDeliverableId: d.toDeliverableId,
      fromHubId: d.fromHubId,
      toHubId: d.toHubId,
      needBy: d.needBy,
      committed: d.committed,
      deliveredOn: d.deliveredOn,
      status: d.status,
      critical: d.critical,
      raidKey: d.raidKey,
      workItemKey: d.workItemKey,
      origin: d.origin,
    }));
    const milestones: Milestone[] = milestoneRows.map((m) => ({
      id: m.id,
      deliverableId: m.deliverableId,
      title: m.title,
      date: m.date,
      regulatory: m.regulatory,
      status: m.status,
      outcomeIds: (milestoneOutcomes.get(m.id) ?? []).map((o) => o.outcomeId).filter(liveOutcomes),
      workItemKeys: (milestoneItems.get(m.id) ?? []).map((w) => w.workItemKey),
    }));

    const pdlcRuns: PdlcRun[] = runRows.map((run) => {
      const stages = {} as Record<PdlcStageId, PdlcStageState>;
      const byStage = new Map((stagesByRun.get(run.id) ?? []).map((s) => [s.stageId, s]));
      for (const stageId of PDLC_STAGE_ID) {
        const s = byStage.get(stageId);
        if (!s) throw new Error(`DbSource: PDLC run ${run.id} has no ${stageId} stage row.`);
        const key = `${run.id}|${stageId}`;
        stages[stageId] = {
          stageId,
          status: s.status,
          workProducts: (stageProducts.get(key) ?? []).map((w) => ({
            id: w.id, state: w.state,
            ref: w.refKind !== null && w.refId !== null ? { kind: w.refKind, id: w.refId } : null,
            ...(w.issueKey ? { jira: { key: w.issueKey, ownerId: w.ownerId, documentLink: w.documentLink } } : {}),
            ...(held.has(`${key}|work-product|${w.id}`) ? { held: true as const } : {}),
          })),
          reviews: (stageReviews.get(key) ?? []).map(
            (r): PdlcReviewState => ({
              roleId: r.roleId,
              state: r.state,
              reviewerId: r.reviewerId,
              decisions: (decisions.get(`${key}|${r.roleId}`) ?? []).map((d) => ({
                id: d.id,
                stageId,
                roleId: r.roleId,
                decision: d.decision,
                reviewerId: d.reviewerId,
                decidedAt: iso(d.decidedAt),
                reason: d.reason,
              })),
              ...(held.has(`${key}|review|${r.roleId}`) ? { held: true as const } : {}),
            }),
          ),
          agentRunIds: [...s.agentRunIds],
          evidenceIds: (stageEvidence.get(key) ?? []).map((e) => e.evidenceId).filter(liveEvidence),
          enteredAt: isoOrNull(s.enteredAt),
          exitedAt: isoOrNull(s.exitedAt),
        };
      }
      return {
        id: run.id,
        deliverableId: run.deliverableId,
        currentStage: run.currentStage,
        stages,
        moves: (moves.get(run.id) ?? []).map((m): PdlcMove => {
          let by: Actor;
          if (m.actorKind === 'human') by = { kind: 'human', personId: m.actorPersonId as string };
          else if (m.actorKind === 'agent') by = { kind: 'agent', agentId: m.actorAgentId as NonNullable<typeof m.actorAgentId>, identityId: m.actorIdentityId };
          else by = { kind: 'system' };
          return { id: m.id, from: m.from, to: m.to, direction: m.direction, at: iso(m.at), by, reason: m.reason };
        }),
        startedAt: iso(run.startedAt),
        updatedAt: iso(run.updatedAt),
      };
    });

    // Only a running run has no finish time, and only succeeded runs are read here.
    const finished = (r: (typeof runs)[number]) => need('sync.sync_run', 'finished_at', r.id, r.finishedAt);
    // A snapshot build keeps its finish times as the as-of. Without one, Jira and the portfolio feed say how fresh
    // they are (packet 12, section 5): Jira by the start of each project's latest good run.
    // A source that has run but never succeeded is listed too, as not loaded with its failure (review 12.3, M1, S2).
    const freshness: SourceFreshness[] = [];
    const newestOf = (source: string) => {
      const r = runs.find((x) => x.source === source);
      return r ? { finishedAt: finished(r), recordCount: r.recordCount, startedAt: r.startedAt, asOf: r.asOf } : null;
    };
    if (snapshot) for (const r of runs) freshness.push(finishedOnly(r.system, iso(finished(r)), r.recordCount));
    else {
      const jira = await jiraFreshness(tx, newestOf('jira'));
      if (jira) freshness.push(jira);
      const feed = await portfolioFreshness(tx, newestOf('portfolio-csv'));
      if (feed) freshness.push(feed);
      for (const r of runs) if (r.source === 'synthetic') freshness.push(finishedOnly(r.system, iso(finished(r)), r.recordCount));
    }
    let meta: PortfolioData['meta'];
    if (snapshot) {
      meta = {
        sourceId: snapshot.sourceId,
        sourceKind: snapshot.sourceKind,
        seed: snapshot.seed,
        generatedAt: iso(snapshot.generatedAt),
        asOf: snapshot.asOf,
        freshness,
        heroDeliverableId: snapshot.heroDeliverableId,
        workflowDeliverableId: snapshot.workflowDeliverableId,
      };
    } else {
      // The Jira run speaks for the book; with no Jira run, the newest run does.
      const primary = runs.find((r) => r.source === 'jira') ?? [...runs].sort((a, b) => finished(b).localeCompare(finished(a)))[0]!;
      // The type needs ids: the first deliverable by ref (empty when there are none).
      const first = [...deliverables].sort(byRef)[0]?.id ?? '';
      meta = {
        sourceId: primary.source,
        sourceKind: 'jira',
        seed: null,
        generatedAt: iso(finished(primary)),
        asOf: iso(primary.asOf ?? finished(primary)).slice(0, 10),
        freshness,
        heroDeliverableId: first,
        workflowDeliverableId: first,
      };
    }

    return {
      meta,
      portfolios,
      investmentRequests,
      pmNodes,
      deliverables,
      outcomes,
      criteria,
      workItems,
      evidence,
      raid,
      dependencies,
      milestones,
      hubs,
      pods,
      people,
      agentIdentities,
      sprints,
      pdlcRuns,
    };
  }
}
