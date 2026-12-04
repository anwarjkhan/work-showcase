/**
 * sync schema: control tables for the sync worker and the PTS CSV loader.
 * Written only by the di_sync role.
 */
import { sql } from 'drizzle-orm';
import { index, jsonb, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { recordSourceEnum, statusCategoryEnum, sync, syncModeEnum, syncRunStatusEnum } from './enums';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/** One row per sync or load: Jira backfill, incremental, webhook, nightly reconcile, or a PTS CSV extract. */
export const syncRun = sync.table(
  'sync_run',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: recordSourceEnum('source').notNull(),
    mode: syncModeEnum('mode').notNull(),
    status: syncRunStatusEnum('status').notNull(),
    /** Null for site-wide runs. */
    projectKey: text('project_key'),
    /** PTS CSV loads only: the extract folder name, and the snapshot time from its manifest. */
    extractId: text('extract_id'),
    asOf: ts('as_of'),
    startedAt: ts('started_at').notNull().defaultNow(),
    finishedAt: ts('finished_at'),
    /** fetched, inserted, updated, deleted, rejected. */
    counts: jsonb('counts').notNull().default(sql`'{}'::jsonb`),
    errors: jsonb('errors').notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [
    // Freshness on screen: the last successful run per source.
    index('sync_run_freshness_idx').on(t.source, t.finishedAt.desc()).where(sql`${t.status} = 'succeeded'`),
  ],
);

/** Per Jira project: the last `updated` timestamp seen, for incremental sync. */
export const syncCursor = sync.table('sync_cursor', {
  projectKey: text('project_key').primaryKey(),
  lastUpdated: ts('last_updated').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** Logical field (deliverableId) to the Jira custom field id on one site (customfield_10421). */
export const fieldMap = sync.table(
  'field_map',
  {
    siteId: text('site_id').notNull(),
    logicalField: text('logical_field').notNull(),
    jiraFieldId: text('jira_field_id').notNull(),
    resolvedAt: ts('resolved_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.logicalField] })],
);

/** Jira status id to a PDLC stage or a domain status, per workflow. */
export const statusMap = sync.table(
  'status_map',
  {
    workflow: text('workflow').notNull(),
    jiraStatusId: text('jira_status_id').notNull(),
    domainStatus: text('domain_status').notNull(),
    category: statusCategoryEnum('category').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workflow, t.jiraStatusId] })],
);
