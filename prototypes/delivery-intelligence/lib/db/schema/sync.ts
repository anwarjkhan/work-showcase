/**
 * The `sync` Postgres schema: the snapshot header and the load runs.
 * `raw` arrives with the Jira sync (phase 2) and `app` with persistence (phase 5).
 */
import { sql } from 'drizzle-orm';
import { date as pgDate, index, integer, pgSchema, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { metaSourceKind, sourceSystemId, syncStatus } from './enums';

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
    snapshotId: text('snapshot_id')
      .notNull()
      .references(() => snapshot.id),
    system: sourceSystemId('system').notNull(),
    finishedAt: timestamptz('finished_at').notNull(),
    recordCount: integer('record_count').notNull(),
    status: syncStatus('status').notNull(),
    position: integer('position').notNull(),
  },
  (t) => [
    unique('sync_run_position_uq').on(t.snapshotId, t.position),
    index('sync_run_system_finished_idx')
      .on(t.system, t.finishedAt.desc())
      .where(sql`status = 'succeeded'`),
  ],
);
