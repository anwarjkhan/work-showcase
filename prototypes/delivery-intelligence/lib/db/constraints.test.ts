import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import { createDb, type Database, type DbHandle } from './client';
import * as t from './schema';
import { writePortfolio } from './write';
import { takeTestSuiteLock } from '@/lib/sync/locks';

const url = process.env.DATABASE_URL;

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
const ROLLBACK = new Error('rollback');

describe.skipIf(!url)('database checks', () => {
  let handle: DbHandle;
  let lock: pg.Client;
  let db: Database;

  beforeAll(async () => {
    // Test files share one database: take a session lock so they run one at a time.
    lock = new pg.Client({ connectionString: url });
    await lock.connect();
    await takeTestSuiteLock(lock);
    handle = createDb(url);
    db = handle.db;
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
    await writePortfolio(db, createSyntheticPortfolio(DEFAULT_SEED));
  }, 240_000);

  afterAll(async () => {
    await handle?.close();
    await lock?.end();
  });

  /** Runs the insert in a transaction that is always rolled back; returns the constraint the database refused, or null when it accepted. */
  async function attempt(insert: (tx: Tx) => Promise<unknown>): Promise<string | null> {
    let refused: string | null = null;
    try {
      await db.transaction(async (tx) => {
        await insert(tx);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) {
        const cause = (error as { cause?: { constraint?: string; message?: string } }).cause;
        refused = cause?.constraint ?? `unexpected: ${cause?.message ?? String(error)}`;
      }
    }
    return refused;
  }
  async function one<T>(rows: Promise<T[]>): Promise<T> {
    const row = (await rows)[0];
    if (!row) throw new Error('fixture row missing');
    return row;
  }

  it('acceptance_criterion: accepted needs a person and a time; rejected needs a person and a reason', async () => {
    const base = await one(db.select().from(t.acceptanceCriterion).limit(1));
    const row = { ...base, id: 'CK-T1', position: 900_001, jiraId: null, acceptedById: null, acceptedAt: null, rejectedById: null, rejectionReason: null };
    const person = (await one(db.select().from(t.person).limit(1))).id;
    const at = '2027-03-01T10:00:00.000Z';
    expect(await attempt((tx) => tx.insert(t.acceptanceCriterion).values({ ...row, state: 'accepted', acceptedById: null, acceptedAt: at }))).toBe('acceptance_criterion_state_ck');
    expect(await attempt((tx) => tx.insert(t.acceptanceCriterion).values({ ...row, state: 'accepted', acceptedById: person, acceptedAt: null }))).toBe('acceptance_criterion_state_ck');
    expect(await attempt((tx) => tx.insert(t.acceptanceCriterion).values({ ...row, state: 'rejected', rejectedById: person, rejectionReason: null }))).toBe('acceptance_criterion_state_ck');
    expect(await attempt((tx) => tx.insert(t.acceptanceCriterion).values({ ...row, state: 'rejected', rejectedById: null, rejectionReason: 'No.' }))).toBe('acceptance_criterion_state_ck');
    expect(await attempt((tx) => tx.insert(t.acceptanceCriterion).values({ ...row, state: 'accepted', acceptedById: person, acceptedAt: at }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.acceptanceCriterion).values({ ...row, state: 'rejected', rejectedById: person, rejectionReason: 'Not met.' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.acceptanceCriterion).values({ ...row, state: 'open' }))).toBeNull();
  });

  it('pdlc_review_decision: a returned decision needs a non-empty reason', async () => {
    const review = await one(db.select().from(t.pdlcReview).limit(1));
    const reviewer = (await one(db.select().from(t.person).limit(1))).id;
    const row = { id: 'RD-T1', runId: review.runId, stageId: review.stageId, roleId: review.roleId, decision: 'returned' as const, reviewerId: reviewer, decidedAt: '2027-03-01T10:00:00.000Z', position: 900_001 };
    expect(await attempt((tx) => tx.insert(t.pdlcReviewDecision).values({ ...row, reason: null }))).toBe('pdlc_review_decision_reason_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcReviewDecision).values({ ...row, reason: '   ' }))).toBe('pdlc_review_decision_reason_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcReviewDecision).values({ ...row, reason: 'Scope unclear.' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.pdlcReviewDecision).values({ ...row, decision: 'approved', reason: null }))).toBeNull();
  });

  it('pdlc_move: moving back needs a non-empty reason; the actor columns match the actor kind', async () => {
    const run = await one(db.select().from(t.pdlcRun).limit(1));
    const person = (await one(db.select().from(t.person).limit(1))).id;
    const row = { id: 'MV-T1', runId: run.id, from: 'design-specifications' as const, to: 'ideation-requirements' as const, at: '2027-03-01T10:00:00.000Z', actorKind: 'system' as const, position: 900_001 };
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...row, direction: 'back', reason: null }))).toBe('pdlc_move_reason_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...row, direction: 'back', reason: ' ' }))).toBe('pdlc_move_reason_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...row, direction: 'back', reason: 'Rework.' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...row, direction: 'forward', reason: null }))).toBeNull();
    // actor columns
    const fwd = { ...row, direction: 'forward' as const, reason: null };
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...fwd, actorKind: 'human', actorPersonId: null }))).toBe('pdlc_move_actor_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...fwd, actorKind: 'system', actorPersonId: person }))).toBe('pdlc_move_actor_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...fwd, actorKind: 'agent', actorAgentId: null }))).toBe('pdlc_move_actor_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...fwd, actorKind: 'human', actorPersonId: person }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.pdlcMove).values({ ...fwd, actorKind: 'agent', actorAgentId: 'raid-quality', actorIdentityId: null }))).toBeNull();
  });

  it('investment_request: the standalone route exactly when the activity risk is low', async () => {
    const base = await one(db.select().from(t.investmentRequest).limit(1));
    const row = { ...base, id: 'IR-T1', ref: 'IR-T-001', position: 900_001, jiraId: null };
    expect(await attempt((tx) => tx.insert(t.investmentRequest).values({ ...row, route: 'standalone', activityRisk: 'high' }))).toBe('investment_request_route_ck');
    expect(await attempt((tx) => tx.insert(t.investmentRequest).values({ ...row, route: 'formal', activityRisk: 'low' }))).toBe('investment_request_route_ck');
    expect(await attempt((tx) => tx.insert(t.investmentRequest).values({ ...row, route: 'standalone', activityRisk: 'low' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.investmentRequest).values({ ...row, route: 'formal', activityRisk: 'moderate' }))).toBeNull();
  });

  it('deliverable: the reference looks like TD-<digits>', async () => {
    const base = await one(db.select().from(t.deliverable).limit(1));
    const row = { ...base, id: 'TD-T1', position: 900_001, jiraId: null };
    for (const ref of ['XX-1', 'TD-', 'TD-12a', 'td-12', 'TD-1 ']) {
      expect(await attempt((tx) => tx.insert(t.deliverable).values({ ...row, ref })), ref).toBe('deliverable_ref_ck');
    }
    expect(await attempt((tx) => tx.insert(t.deliverable).values({ ...row, ref: 'TD-99001' }))).toBeNull();
  });

  it('evidence: conditions are set exactly when the result is conditional', async () => {
    const base = await one(db.select().from(t.evidence).limit(1));
    const row = { ...base, id: 'EV-T1', position: 900_001, jiraId: null };
    expect(await attempt((tx) => tx.insert(t.evidence).values({ ...row, result: 'conditional', conditions: null }))).toBe('evidence_conditions_ck');
    expect(await attempt((tx) => tx.insert(t.evidence).values({ ...row, result: 'pass', conditions: 'Rewrite two criteria.' }))).toBe('evidence_conditions_ck');
    expect(await attempt((tx) => tx.insert(t.evidence).values({ ...row, result: 'conditional', conditions: 'Rewrite two criteria.' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.evidence).values({ ...row, result: 'pass', conditions: null }))).toBeNull();
  });

  it('deliverable: governance columns need a mode; advice columns are all set or all null', async () => {
    const base = await one(db.select().from(t.deliverable).limit(1));
    const person = (await one(db.select().from(t.person).limit(1))).id;
    const none = { governanceMode: null, governanceSetById: null, governanceSetOn: null, advicePersonId: null, adviceMode: null, adviceOn: null };
    const row = { ...base, ...none, id: 'TD-T2', ref: 'TD-99002', position: 900_002, jiraId: null };
    expect(await attempt((tx) => tx.insert(t.deliverable).values({ ...row, governanceSetById: person }))).toBe('deliverable_governance_ck');
    expect(await attempt((tx) => tx.insert(t.deliverable).values({ ...row, governanceSetOn: '2027-01-05' }))).toBe('deliverable_governance_ck');
    expect(await attempt((tx) => tx.insert(t.deliverable).values({ ...row, governanceMode: 'standard', advicePersonId: person }))).toBe('deliverable_advice_ck');
    expect(await attempt((tx) => tx.insert(t.deliverable).values({ ...row, governanceMode: 'standard', advicePersonId: person, adviceMode: 'light', adviceOn: null }))).toBe('deliverable_advice_ck');
    expect(await attempt((tx) => tx.insert(t.deliverable).values(row))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.deliverable).values({ ...row, governanceMode: 'light' }))).toBeNull();
    expect(
      await attempt((tx) =>
        tx.insert(t.deliverable).values({ ...row, governanceMode: 'light', governanceSetById: person, governanceSetOn: '2027-01-05', advicePersonId: person, adviceMode: 'standard', adviceOn: '2027-01-04' }),
      ),
    ).toBeNull();
  });

  it('pdlc_work_product: a reference has both its kind and its id, or neither', async () => {
    const stage = await one(db.select().from(t.pdlcStageState).limit(1));
    const row = { runId: stage.runId, stageId: stage.stageId, position: 900_001, id: 'wp-test', state: 'drafted' as const };
    expect(await attempt((tx) => tx.insert(t.pdlcWorkProduct).values({ ...row, refKind: 'evidence', refId: null }))).toBe('pdlc_work_product_ref_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcWorkProduct).values({ ...row, refKind: null, refId: 'EV-1' }))).toBe('pdlc_work_product_ref_ck');
    expect(await attempt((tx) => tx.insert(t.pdlcWorkProduct).values({ ...row, refKind: 'evidence', refId: 'EV-1' }))).toBeNull();
    expect(await attempt((tx) => tx.insert(t.pdlcWorkProduct).values({ ...row, refKind: null, refId: null }))).toBeNull();
  });

  it('keeps references people type into Jira fields (no foreign key)', async () => {
    const base = await one(db.select().from(t.workItem).limit(1));
    const row = { ...base, key: 'ZZ-1', position: 900_001, jiraId: null, deliverableId: 'TD-0000', epicKey: 'ZZ-0', outcomeId: 'OC-0', parentKey: 'ZZ-0', assigneeId: 'nobody', reviewerId: 'nobody', ownerId: 'nobody' };
    expect(await attempt((tx) => tx.insert(t.workItem).values(row))).toBeNull();
    // ...but a real foreign key still holds where the model guarantees the reference.
    expect(await attempt((tx) => tx.insert(t.workItem).values({ ...row, podId: 'no-such-pod' }))).toBe('work_item_pod_id_pod_id_fk');
  });
});
