/**
 * raw schema: Jira payloads and PTS CSV rows exactly as they arrived.
 * Re-running normalization from raw rebuilds core without calling Jira again.
 * Written only by the di_sync role.
 */
import { sql } from 'drizzle-orm';
import { bigint, bigserial, boolean, char, index, integer, jsonb, raw, text, timestamp, unique, uuid } from './_columns';
import { syncRun } from './sync';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const jiraIssue = raw.table(
  'jira_issue',
  {
    jiraId: bigint('jira_id', { mode: 'number' }).primaryKey(),
    issueKey: text('issue_key').notNull(),
    projectKey: text('project_key').notNull(),
    issueType: text('issue_type').notNull(),
    updated: ts('updated').notNull(),
    payload: jsonb('payload').notNull(),
    /** sha256 of payload; an unchanged issue is skipped on re-read. */
    payloadHash: char('payload_hash', { length: 64 }).notNull(),
    fetchedAt: ts('fetched_at').notNull().defaultNow(),
    syncRunId: uuid('sync_run_id')
      .notNull()
      .references(() => syncRun.id),
  },
  (t) => [index('jira_issue_project_updated_idx').on(t.projectKey, t.updated)],
);

export const jiraChangelog = raw.table(
  'jira_changelog',
  {
    historyId: bigint('history_id', { mode: 'number' }).primaryKey(),
    /** No foreign key: a changelog can arrive before its issue. */
    issueId: bigint('issue_id', { mode: 'number' }).notNull(),
    authorAccountId: text('author_account_id'),
    created: ts('created').notNull(),
    items: jsonb('items').notNull(),
  },
  (t) => [index('jira_changelog_issue_created_idx').on(t.issueId, t.created)],
);

export const jiraIssueLink = raw.table('jira_issue_link', {
  linkId: bigint('link_id', { mode: 'number' }).primaryKey(),
  linkType: text('link_type').notNull(),
  inwardIssueId: bigint('inward_issue_id', { mode: 'number' }).notNull(),
  outwardIssueId: bigint('outward_issue_id', { mode: 'number' }).notNull(),
  fetchedAt: ts('fetched_at').notNull().defaultNow(),
});

export const jiraSprint = raw.table('jira_sprint', {
  sprintId: bigint('sprint_id', { mode: 'number' }).primaryKey(),
  boardId: bigint('board_id', { mode: 'number' }).notNull(),
  name: text('name').notNull(),
  state: text('state').notNull(),
  startDate: ts('start_date'),
  endDate: ts('end_date'),
});

export const jiraUser = raw.table('jira_user', {
  accountId: text('account_id').primaryKey(),
  displayName: text('display_name').notNull(),
  /** Only where the site's privacy settings expose it. */
  email: text('email'),
  /** atlassian | app */
  accountType: text('account_type').notNull(),
  active: boolean('active').notNull(),
});

/** PTS CSV rows as uploaded, one row per CSV line, with the reason when a row was rejected. */
export const portfolioImport = raw.table(
  'portfolio_import',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    extractId: text('extract_id').notNull(),
    file: text('file').notNull(),
    rowNumber: integer('row_number').notNull(),
    row: jsonb('row').notNull(),
    /** Null when the row loaded. */
    error: text('error'),
    loadedAt: ts('loaded_at').notNull().defaultNow(),
  },
  (t) => [
    unique('portfolio_import_row_uq').on(t.extractId, t.file, t.rowNumber),
    index('portfolio_import_rejected_idx').on(t.extractId).where(sql`${t.error} IS NOT NULL`),
  ],
);
