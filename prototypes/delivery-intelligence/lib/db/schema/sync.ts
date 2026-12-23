/**
 * The `sync` Postgres schema: the snapshot header and the load runs.
 * `raw` is in raw.ts; `app` arrives with persistence (phase 5).
 */
import { sql } from 'drizzle-orm';
import { check, date as pgDate, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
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
