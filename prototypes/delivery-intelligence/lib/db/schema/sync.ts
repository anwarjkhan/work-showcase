/**
 * The `sync` Postgres schema: the snapshot header and the load runs.
 * `raw` is in raw.ts; `app` arrives with persistence (phase 5).
 */
import { sql } from 'drizzle-orm';
import { bigint, check, date as pgDate, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { metaSourceKind, rowSource, sourceSystemId, syncMode, syncStatus } from './enums';

export const syncSchema = pgSchema('sync');

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/** One row per loaded snapshot: `PortfolioMeta` without `freshness`. */
export const snapshot = syncSchema.table('snapshot', {
  id: text('id').primaryKey(),
  sourceId: text('source_id').notNull(),
  sourceKind: metaSourceKind('source_kind').notNull(),
  seed: integer('seed'),
  generatedAt: timestamptz('generated_at').notNull(),
  asOf: pgDate('as_of', { mode: 'string' }).notNull(),
  heroDeliverableId: text('hero_deliverable_id').notNull(),
  workflowDeliverableId: text('workflow_deliverable_id').notNull(),
  loadedAt: timestamptz('loaded_at').notNull().defaultNow(),
});

/** One row per source system of a load. `PortfolioMeta.freshness` is the succeeded runs of the current snapshot. */
export const syncRun = syncSchema.table(
  'sync_run',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    // Null for Jira and CSV runs: they have no synthetic snapshot.
    snapshotId: text('snapshot_id').references(() => snapshot.id),
    system: sourceSystemId('system').notNull(),
    // Null only while the run is running.
    finishedAt: timestamptz('finished_at'),
    recordCount: integer('record_count').notNull().default(0),
    status: syncStatus('status').notNull(),
    position: integer('position').notNull().default(0),
    source: rowSource('source').notNull().default('synthetic'),
    mode: syncMode('mode').notNull().default('seed'),
    startedAt: timestamptz('started_at').notNull().defaultNow(),
    counts: jsonb('counts').notNull().default(sql`'{}'::jsonb`),
    errors: jsonb('errors').notNull().default(sql`'[]'::jsonb`),
    findings: jsonb('findings').notNull().default(sql`'[]'::jsonb`),
    /** The extract's `as_of` for CSV runs, the run start for Jira runs. */
    asOf: timestamptz('as_of'),
    extractId: text('extract_id'),
    /** The Jira projects a run covers. Empty for the portfolio import. */
    projectKeys: text('project_keys')
      .array()
      .notNull()
      .default(sql`'{}'`),
  },
  (t) => [
    check('sync_run_finished_ck', sql`${t.finishedAt} IS NOT NULL OR ${t.status} = 'running'`),
    unique('sync_run_position_uq').on(t.snapshotId, t.position),
    index('sync_run_system_finished_idx')
      .on(t.system, t.finishedAt.desc())
      .where(sql`status = 'succeeded'`),
    // Which interrupted runs a new run may mark: those that share a project.
    index('sync_run_project_keys_idx').using('gin', t.projectKeys),
    // The newest succeeded run of each source (the no-snapshot read in DbSource).
    index('sync_run_source_finished_idx')
      .on(t.source, t.finishedAt.desc())
      .where(sql`status = 'succeeded'`),
  ],
);

/** Per project: the newest `updated` an incremental run has seen. */
export const syncCursor = syncSchema.table('sync_cursor', {
  projectKey: text('project_key').primaryKey(),
  lastUpdated: timestamptz('last_updated').notNull(),
});

/** Logical field name to Jira field id, per site (cloud id). */
export const fieldMap = syncSchema.table(
  'field_map',
  {
    site: text('site').notNull(),
    logicalName: text('logical_name').notNull(),
    fieldId: text('field_id').notNull(),
    fieldName: text('field_name').notNull(),
    resolvedAt: timestamptz('resolved_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'field_map_pk', columns: [t.site, t.logicalName] })],
);

/** Jira status id to PDLC stage or domain status, per workflow and site. */
export const statusMap = syncSchema.table(
  'status_map',
  {
    site: text('site').notNull(),
    statusId: text('status_id').notNull(),
    statusName: text('status_name').notNull(),
    workflow: text('workflow').notNull(),
    mapsTo: text('maps_to').notNull(),
    resolvedAt: timestamptz('resolved_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'status_map_pk', columns: [t.site, t.workflow, t.statusId] })],
);

/**
 * Restricted issues (packet 13, 6.4). A slot of an open deliverable whose issue was purged keeps, as its ceiling,
 * the state it had just before the purge, so a purge never makes a gate look better. The row names no issue.
 * `pdlc_run_id` is `'jira-' || <the deliverable issue's Jira id>`, so it survives a change of the Deliverable ID,
 * key or project. Only a person releases a hold (`npm run sync:held -- --release`).
 */
export const heldSlot = syncSchema.table(
  'held_slot',
  {
    pdlcRunId: text('pdlc_run_id').notNull(),
    stageId: text('stage_id').notNull(),
    slotKind: text('slot_kind').notNull(),
    /** The role id, or the work product id. */
    slot: text('slot').notNull(),
    /** The slot's state just before the purge. */
    ceiling: text('ceiling').notNull(),
    heldAt: timestamptz('held_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'held_slot_pk', columns: [t.pdlcRunId, t.stageId, t.slotKind, t.slot] }),
    check('held_slot_kind_ck', sql`${t.slotKind} in ('review', 'work-product')`),
  ],
);

/** Every release of a hold. Never updated or deleted: a trigger refuses both (test R33). */
export const heldRelease = syncSchema.table(
  'held_release',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    pdlcRunId: text('pdlc_run_id').notNull(),
    stageId: text('stage_id').notNull(),
    slotKind: text('slot_kind').notNull(),
    slot: text('slot').notNull(),
    ceiling: text('ceiling').notNull(),
    heldAt: timestamptz('held_at').notNull(),
    /** A core.person id. */
    releasedBy: text('released_by').notNull(),
    /**
     * The right the release used (decision 21): `gate-seat`, the deliverable's product manager, or `product-owner`,
     * the person `SYNC_PRODUCT_OWNER` named for that command. Until sign-in exists (stage 3) both are taken on trust.
     */
    basis: text('basis').notNull(),
    reason: text('reason').notNull(),
    releasedAt: timestamptz('released_at').notNull(),
  },
  (t) => [
    check('held_release_reason_ck', sql`length(btrim(${t.reason})) >= 10`),
    check('held_release_basis_ck', sql`${t.basis} in ('gate-seat', 'product-owner')`),
  ],
);

/**
 * A hash of each restricted Deliverable ID (`'ref:' || ref`) and restricted issue key (`'key:' || key`), never the
 * text. Replaced by every run. `DbSource` and the portfolio assignments leave out the PTS rows whose target hashes to one.
 */
export const withheldRef = syncSchema.table('withheld_ref', {
  refHash: text('ref_hash').primaryKey(),
  since: timestamptz('since').notNull(),
});

/**
 * The points ledger (packet 12, 4.2): one row for each reservation. The points of a reservation belong to its
 * `reserved_at`. One that never finished has `points_used` null and counts in full, so a crash hides no spending.
 */
export const budgetUse = syncSchema.table(
  'budget_use',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    /** Null for accept:check, which writes no run record. */
    runId: uuid('run_id'),
    mode: text('mode').notNull(),
    reservedAt: timestamptz('reserved_at').notNull(),
    pointsReserved: integer('points_reserved').notNull(),
    pointsUsed: integer('points_used'),
    releasedAt: timestamptz('released_at'),
  },
  (t) => [
    check('budget_use_mode_ck', sql`${t.mode} in ('backfill','incremental','reconcile','accept','dry-run')`),
    check('budget_use_reserved_ck', sql`${t.pointsReserved} > 0`),
    check('budget_use_used_ck', sql`${t.pointsUsed} >= 0`),
    index('budget_use_reserved_idx').on(t.reservedAt),
  ],
);

/** Where a stepped backfill of a project is (packet 12, 4.3). */
export const backfillPosition = syncSchema.table(
  'backfill_position',
  {
    projectKey: text('project_key').primaryKey(),
    firstRunId: uuid('first_run_id').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    phase: text('phase').notNull(),
    /** Highest issue id (or key number, see `JIRA_CONFIG.backfillPosition`) committed in `issues`, then in `catch-up`. */
    afterIssueId: bigint('after_issue_id', { mode: 'number' }).notNull().default(0),
    catchUpFrom: timestamptz('catch_up_from'),
    /** Start of the run in which the catch-up phase began: the cursor of the finished backfill. */
    catchUpStartedAt: timestamptz('catch_up_started_at'),
    afterHistoryId: bigint('after_history_id', { mode: 'number' }).notNull().default(0),
    pages: integer('pages').notNull().default(0),
    /** The run whose core step paused for a person. */
    pausedRunId: uuid('paused_run_id'),
    completedAt: timestamptz('completed_at'),
  },
  (t) => [check('backfill_position_phase_ck', sql`${t.phase} in ('issues','catch-up','histories','core')`)],
);

/** One-off scrubs that have run, such as `reduce-v1` (the reduction of payloads stored before 13.1). */
export const scrubMarker = syncSchema.table('scrub_marker', {
  name: text('name').primaryKey(),
  appliedAt: timestamptz('applied_at').notNull(),
});
