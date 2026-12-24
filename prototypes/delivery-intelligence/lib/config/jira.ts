/**
 * The Jira Cloud sync's config: what to read and what the names are. Nothing
 * site-specific lives here. The cloud id, the credentials, the project keys
 * and the board ids come from the environment (`lib/sync/jira/env.ts`), and the
 * sync run merges them in. This file is not in the `lib/config` barrel, so the
 * static app never bundles it.
 *
 * Field, issue type and status names come from `lib/jira/template.ts` and
 * `lib/config/pdlc.ts`, so the sync cannot drift from the template.
 */
import { PDLC_STAGES } from '@/lib/config/pdlc';
import { CHANGELOG_BATCH_SIZE, SEARCH_PAGE_SIZE, SPRINT_PAGE_SIZE, USER_BATCH_SIZE } from '@/lib/sync/jira/page-sizes';
import { CUSTOM_FIELDS, ISSUE_TYPES, SYSTEM_FIELDS, WORKFLOWS, type FieldDefinition } from '@/lib/jira/template';
import type { PdlcStageId } from '@/lib/types';

/** The name Jira uses for story points on most sites, and the one a few sites use instead (N07). */
export const STORY_POINTS_PREFERRED = 'Story point estimate';
export const STORY_POINTS_FALLBACK = 'Story Points';
export const STORY_POINTS_KEY = 'points';

/**
 * A custom field the sync must find. Every custom field in the template, except
 * one that automation writes and the sync never reads (`mapsTo` starts "Not read").
 */
export function isRequiredField(field: FieldDefinition): boolean {
  return !(field.writer === 'automation' && field.mapsTo.startsWith('Not read'));
}

/** `Start date` becomes `startDate`. */
function systemKey(name: string): string {
  const words = name.split(/\s+/);
  return words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase())).join('');
}

const pdlcWorkflow = WORKFLOWS.find((w) => w.id === 'pdlc');
const closedStatus = pdlcWorkflow?.statuses.find((s) => s.category === 'done')?.name ?? 'Closed';

export const JIRA_CONFIG = {
  /** Logical key to Jira field name, for every custom field in the template. Ids are resolved at run time. */
  fields: Object.fromEntries(CUSTOM_FIELDS.map((f) => [f.key, f.name])) as Readonly<Record<string, string>>,
  /** Logical keys that must exist on the site. */
  requiredFields: CUSTOM_FIELDS.filter(isRequiredField).map((f) => f.key) as readonly string[],
  /** Built-in fields, read when the site has them. Story points are handled apart (`points`). */
  systemFields: Object.fromEntries(SYSTEM_FIELDS.filter((f) => f.name !== STORY_POINTS_PREFERRED).map((f) => [systemKey(f.name), f.name])) as Readonly<Record<string, string>>,
  /** Built-in fields with a fixed id on every site: looked up by id first, so a renamed field is still found. */
  systemFieldIds: { dueDate: 'duedate', assignee: 'assignee' } as Readonly<Record<string, string>>,
  points: { key: STORY_POINTS_KEY, preferred: STORY_POINTS_PREFERRED, fallback: STORY_POINTS_FALLBACK },
  /** Issue type id to Jira issue type name. */
  issueTypes: Object.fromEntries(ISSUE_TYPES.map((t) => [t.id, t.name])) as Readonly<Record<string, string>>,
  /** PDLC status name to stage id. */
  pdlcStatuses: Object.fromEntries(PDLC_STAGES.map((s) => [s.name, s.id])) as Readonly<Record<string, PdlcStageId>>,
  /** The status after the last stage. */
  pdlcClosedStatus: closedStatus,
  /** Board ids for sprints. Set from the environment; none means no sprints are read. */
  boards: [] as number[],
  /** Incremental runs are due this often. Below `staleAfterMinutes`, so a healthy schedule never shows "stale". */
  pollMinutes: 10,
  /** Jira data whose last good run started this many minutes ago or more is stale (packet 12, section 5). */
  staleAfterMinutes: 15,
  /**
   * What a request costs against the hourly points limit (packet 12, 4.2). Every number is a PLACEHOLDER ESTIMATE.
   * Atlassian's page, read 2026-12-23: https://developer.atlassian.com/cloud/jira/platform/rate-limiting/
   * It gives a base cost of 1 point per request, 1 point per core object read (issues included) and 2 per identity
   * object (users included). It does not list search or changelog costs, and it does not say whether
   * X-RateLimit-Remaining counts points or requests (for burst limits it counts requests in the current second).
   */
  requestPoints: {
    estimate: true as boolean,
    /** Every try, retries included. */
    perTry: 1,
    perItem: { search: 1, changelogs: 1, users: 2, sprints: 0, fields: 0, statuses: 0 },
    maxItems: { search: SEARCH_PAGE_SIZE, changelogs: CHANGELOG_BATCH_SIZE, users: USER_BATCH_SIZE, sprints: SPRINT_PAGE_SIZE, fields: 0, statuses: 0 },
  },
  /**
   * How a stepped backfill remembers where it is (packet 12, 4.3, P2). `issue-id`: by numeric issue id, ordered by id.
   * `key-number`: by the number in the issue key, ordered by key, for a Jira whose `ORDER BY id` sorts by key.
   * Confirm on the sandbox before a real site.
   */
  backfillPosition: 'issue-id' as 'issue-id' | 'key-number',
  /** Each incremental run reads from the cursor minus this, to absorb clock skew. */
  overlapMinutes: 5,
  /** Reconcile pauses above this fraction when more than five issues disappear. */
  maxDeletionShare: 0.1,
  /**
   * InfoSec's setting (threat model, section 6). When true, a reconcile that would mark issues deleted purges them
   * instead, once the deletion threshold has passed or a person has confirmed: for a service account that cannot see
   * restricted issues, where a newly restricted issue looks deleted. The cost: an issue that was only deleted or
   * archived is purged too, and if it comes back it is rebuilt only from what Jira sends then (packet 13, 6.2 item 10).
   */
  purgeDeleted: false as boolean,
  /** The one hub a run without its own directory starts with. No person or deliverable is put in it (C4). */
  defaultHubId: 'hub-ldn',
  /** The model has no theme level, so a Theme becomes a programme node (N27). */
  themeLevel: 'programme' as const,
};

export type JiraConfig = typeof JIRA_CONFIG;
