/**
 * The `raw` Postgres schema: what Jira and the portfolio feed sent, as it arrived.
 * Re-running the normaliser over these rows rebuilds `core` without calling Jira again.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const rawSchema = pgSchema('raw');

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const id = (name: string) => bigint(name, { mode: 'number' });

/** Latest payload of each issue, overwritten on change. */
export const jiraIssue = rawSchema.table(
  'jira_issue',
  {
    jiraId: id('jira_id').primaryKey(),
    key: text('key').notNull(),
    projectKey: text('project_key').notNull(),
    issueType: text('issue_type').notNull(),
    updated: timestamptz('updated').notNull(),
    payload: jsonb('payload').notNull(),
    /** sha256 of the canonical JSON, keys sorted. */
    payloadHash: text('payload_hash').notNull(),
    fetchedAt: timestamptz('fetched_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [index('jira_issue_project_updated_idx').on(t.projectKey, t.updated)],
);

export const jiraChangelog = rawSchema.table(
  'jira_changelog',
  {
    historyId: id('history_id').primaryKey(),
    issueId: id('issue_id').notNull(),
    authorAccountId: text('author_account_id'),
    // Kept so a removed app account is never taken for a person; null when Jira did not say.
    authorAccountType: text('author_account_type'),
    created: timestamptz('created').notNull(),
    items: jsonb('items').notNull(),
  },
  (t) => [index('jira_changelog_issue_created_idx').on(t.issueId, t.created)],
);

export const jiraIssueLink = rawSchema.table('jira_issue_link', {
  linkId: id('link_id').primaryKey(),
  type: text('type').notNull(),
  inwardIssueId: id('inward_issue_id').notNull(),
  outwardIssueId: id('outward_issue_id').notNull(),
});

export const jiraSprint = rawSchema.table('jira_sprint', {
  sprintId: id('sprint_id').primaryKey(),
  boardId: id('board_id').notNull(),
  name: text('name').notNull(),
  state: text('state').notNull(),
  // A future sprint has no dates yet.
  start: timestamptz('start'),
  end: timestamptz('end'),
});

export const jiraUser = rawSchema.table('jira_user', {
  accountId: text('account_id').primaryKey(),
  displayName: text('display_name').notNull(),
  /** `atlassian`, `app` or `customer`. */
  accountType: text('account_type').notNull(),
  active: boolean('active').notNull(),
  /** Jira hides it unless the user allows it. */
  email: text('email'),
});

/** Every row of an uploaded portfolio extract, with its reason when it failed a check. */
export const portfolioImport = rawSchema.table(
  'portfolio_import',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    extractId: text('extract_id').notNull(),
    file: text('file').notNull(),
    rowNumber: integer('row_number').notNull(),
    /** The raw strings of the row. */
    row: jsonb('row').notNull(),
    error: jsonb('error'),
    // No foreign key: the run record is rewritten by phase 1's writer and the importer owns this link.
    syncRunId: uuid('sync_run_id').notNull(),
  },
  (t) => [index('portfolio_import_rejected_idx').on(t.extractId).where(sql`${t.error} IS NOT NULL`)],
);
