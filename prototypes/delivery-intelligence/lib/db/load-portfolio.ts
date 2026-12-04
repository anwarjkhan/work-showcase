/**
 * Writes a complete PortfolioData snapshot into the core schema.
 *
 * Used to load the synthetic portfolio into Postgres (phase 1 of the plan: the
 * schema contract test loads synthetic data, reads it back through DbSource and
 * compares). It is also the shape the Jira normalizer writes to.
 *
 * Every row is written in one transaction, in foreign-key order, so a constraint
 * failure leaves the database untouched.
 */
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { PdlcStageId, PortfolioData } from '@/lib/types';
import * as s from './schema';

type Source = (typeof s.RECORD_SOURCE)[number];
// Any Drizzle Postgres database: node-postgres in the app, PGlite in tests.
type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** Inserts in chunks so a large table stays under Postgres's bind-parameter limit. */
async function insertAll<T extends Record<string, unknown>>(
  db: Db,
  table: Parameters<Db['insert']>[0],
  rows: T[],
  chunk = 500,
): Promise<void> {
  for (let i = 0; i < rows.length; i += chunk) {
    await db.insert(table).values(rows.slice(i, i + chunk) as never);
  }
}

export async function writePortfolio(db: Db, data: PortfolioData, source: Source = 'synthetic'): Promise<void> {
  const lin = { source };

  await db.transaction(async (tx) => {
    const t = tx as unknown as Db;

    await insertAll(t, s.hub, data.hubs.map((h) => ({ ...h, ...lin })));
    await insertAll(t, s.pod, data.pods.map((p) => ({ ...p, ...lin })));
    await insertAll(t, s.person, data.people.map((p) => ({ ...p, ...lin })));
    await insertAll(t, s.agentIdentity, data.agentIdentities.map((a) => ({ ...a, ...lin })));
    await insertAll(t, s.sprint, data.sprints.map((x) => ({ ...x, ...lin })));
    await insertAll(t, s.portfolio, data.portfolios.map((x) => ({ ...x, ...lin })));
    await insertAll(t, s.investmentRequest, data.investmentRequests.map((x) => ({ ...x, ...lin })));

    // Parents before children, so the pm_node self-reference resolves.
    const nodes = [...data.pmNodes];
    const placed = new Set<string>();
    const ordered: typeof nodes = [];
    while (ordered.length < nodes.length) {
      const before = ordered.length;
      for (const n of nodes) {
        if (!placed.has(n.id) && (n.parentId === null || placed.has(n.parentId))) {
          ordered.push(n);
          placed.add(n.id);
        }
      }
      if (ordered.length === before) throw new Error('pm_node parents form a cycle or point outside the snapshot');
    }
    await insertAll(t, s.pmNode, ordered.map((x) => ({ ...x, ...lin })));

    await insertAll(
      t,
      s.deliverable,
      data.deliverables.map(({ epicKeys: _e, coreTeam: _c, ...d }) => ({ ...d, ...lin })),
    );
    await insertAll(
      t,
      s.deliverableEpic,
      data.deliverables.flatMap((d) => d.epicKeys.map((epicKey, position) => ({ epicKey, deliverableId: d.id, position, ...lin }))),
    );
    await insertAll(
      t,
      s.deliverableCoreSeat,
      data.deliverables.flatMap((d) =>
        Object.entries(d.coreTeam).map(([role, seat]) => ({
          deliverableId: d.id,
          role: role as (typeof s.CORE_ROLE)[number],
          personId: seat.personId,
          joinedAt: seat.joinedAt,
          ...lin,
        })),
      ),
    );

    await insertAll(t, s.outcome, data.outcomes.map((x) => ({ ...x, ...lin })));
    await insertAll(t, s.acceptanceCriterion, data.criteria.map((x) => ({ ...x, ...lin })));
    await insertAll(t, s.workItem, data.workItems.map((x) => ({ ...x, ...lin })));
    await insertAll(
      t,
      s.evidence,
      data.evidence.map((x) => ({ ...x, recordSource: source })),
    );
    await insertAll(t, s.raidItem, data.raid.map((x) => ({ ...x, ...lin })));
    await insertAll(t, s.dependency, data.dependencies.map((x) => ({ ...x, ...lin })));

    await insertAll(
      t,
      s.milestone,
      data.milestones.map(({ outcomeIds: _o, workItemKeys: _w, ...m }) => ({ ...m, ...lin })),
    );
    await insertAll(
      t,
      s.milestoneOutcome,
      data.milestones.flatMap((m) => m.outcomeIds.map((outcomeId, position) => ({ milestoneId: m.id, outcomeId, position }))),
    );
    await insertAll(
      t,
      s.milestoneWorkItem,
      data.milestones.flatMap((m) => m.workItemKeys.map((workItemKey, position) => ({ milestoneId: m.id, workItemKey, position }))),
    );

    // PdlcRun and its nested stages, work products, reviews, decisions and moves.
    await insertAll(
      t,
      s.pdlcRun,
      data.pdlcRuns.map(({ stages: _s, moves: _m, ...r }) => ({ ...r, ...lin })),
    );
    const stages = data.pdlcRuns.flatMap((r) =>
      (Object.entries(r.stages) as [PdlcStageId, PortfolioData['pdlcRuns'][number]['stages'][PdlcStageId]][]).map(([stageId, st]) => ({ run: r, stageId, st })),
    );
    await insertAll(
      t,
      s.pdlcStageState,
      stages.map(({ run, stageId, st }) => ({
        runId: run.id,
        stageId,
        status: st.status,
        agentRunIds: st.agentRunIds,
        evidenceIds: st.evidenceIds,
        enteredAt: st.enteredAt,
        exitedAt: st.exitedAt,
      })),
    );
    await insertAll(
      t,
      s.pdlcWorkProduct,
      stages.flatMap(({ run, stageId, st }) =>
        st.workProducts.map((wp, position) => ({
          runId: run.id,
          stageId,
          productId: wp.id,
          position,
          state: wp.state,
          refKind: wp.ref?.kind ?? null,
          refId: wp.ref?.id ?? null,
        })),
      ),
    );
    await insertAll(
      t,
      s.pdlcReview,
      stages.flatMap(({ run, stageId, st }) =>
        st.reviews.map((rv, position) => ({ runId: run.id, stageId, roleId: rv.roleId, position, state: rv.state, reviewerId: rv.reviewerId })),
      ),
    );
    await insertAll(
      t,
      s.pdlcReviewDecision,
      stages.flatMap(({ run, st }) =>
        st.reviews.flatMap((rv) => rv.decisions.map((d, position) => ({ ...d, runId: run.id, position }))),
      ),
    );
    await insertAll(
      t,
      s.pdlcMove,
      data.pdlcRuns.flatMap((r) =>
        r.moves.map((m, position) => ({
          id: m.id,
          runId: r.id,
          position,
          fromStage: m.from,
          toStage: m.to,
          direction: m.direction,
          at: m.at,
          actorKind: m.by.kind,
          actorPersonId: m.by.kind === 'human' ? m.by.personId : null,
          actorAgentId: m.by.kind === 'agent' ? m.by.agentId : null,
          actorIdentityId: m.by.kind === 'agent' ? m.by.identityId : null,
          reason: m.reason,
        })),
      ),
    );
  });
}
