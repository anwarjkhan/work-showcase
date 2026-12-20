/**
 * The contract of the Jira normaliser: what it is given, and what it returns.
 * It is a pure function, so everything it needs is on the input: no clock, no
 * database, no Jira. The cases it must satisfy (N01 to N82) and the conventions
 * (C1 to C22) are in /delivery/phase-2/normaliser-cases.md.
 *
 * Rows are Drizzle insert types, so the output can only hold what the schema allows.
 */
import type { JiraConfig } from '@/lib/config/jira';
import type * as t from '@/lib/db/schema';
import type { AgentId } from '@/lib/types';
import type { JiraChangelogHistory, JiraIssue, JiraSprint, JiraUser } from '../types';

/** App records the normaliser matches Jira values to. The run builds it from the database and the config. */
export interface NormaliserDirectory {
  /** Hub for a person the directory does not know, and for a deliverable with no pod (C4). */
  defaultHubId: string;
  people: ReadonlyArray<{ id: string; name: string; accountId: string | null; hubId: string | null; podId: string | null }>;
  /** `jiraOption` is the value of the Pod select option. */
  pods: ReadonlyArray<{ jiraOption: string; podId: string; hubId: string }>;
  /** The Agent ID field holds the `handle`. `agentId` names the catalogue agent it runs. */
  agentIdentities: ReadonlyArray<{ id: string; agentId: AgentId; handle: string; accountId: string | null; podId: string | null; hubId: string | null; accountableOwnerId: string }>;
}

/**
 * What one Jira status means in one workflow: a row of `sync.status_map` without the site.
 * Workflows share statuses (`Closed` ends a PDLC run, a RAID item and a defect), so a
 * lookup always names the workflow. `mapsTo` by workflow id (`WORKFLOWS` in lib/jira/template.ts):
 *
 * - `pdlc`: a `PdlcStageId`, or `closed`
 * - `work-product`: `missing`, `drafted`, `complete`
 * - `criterion`: `open`, `accepted`, `rejected`
 * - `risk`: `open`, `mitigating`, `closed`
 * - `dependency`: `blocked`, `delivered`, or `by-date` when the dates decide (N70)
 * - `milestone`: `planned`, `met`, `missed`
 * - `review`: `pending`, `approved`, `returned`
 *
 * The other workflows have no entries: their issues carry the status name and category as Jira sends them.
 */
export interface StatusMapEntry {
  workflow: string;
  statusId: string;
  statusName: string;
  mapsTo: string;
}

export interface NormaliserInput {
  mode: 'backfill' | 'incremental' | 'reconcile';
  /** When the run started, ISO 8601 UTC. The only clock the normaliser has. */
  runAt: string;
  config: Pick<JiraConfig, 'issueTypes' | 'themeLevel'>;
  /** Logical field key to this site's field id, from `resolveFieldMap`. */
  fieldMap: Readonly<Record<string, string>>;
  statusMap: readonly StatusMapEntry[];
  directory: NormaliserDirectory;
  /** May hold one issue twice (N42), in any order (N81). */
  issues: readonly JiraIssue[];
  /** Issue id to its histories, pages joined. An issue without an entry has no history. */
  changelogs: ReadonlyMap<string, readonly JiraChangelogHistory[]>;
  sprints: readonly JiraSprint[];
  /** What `/user/bulk` returned. An account it left out is a former user (N38). */
  users: readonly JiraUser[];
  /** Jira id to the key the database holds now, for key changes (N40). Empty on a first run. */
  previousKeys: ReadonlyMap<number, string>;
  /** Reconcile only: every Jira id in scope. */
  inScopeJiraIds?: readonly number[];
}

/** The writer sets these two, so the normaliser never does. */
type Written<T> = Omit<T, 'syncedAt' | 'deletedAt'>;
/** Columns the portfolio feed owns on deliverables and nodes. */
type FeedOwned = 'investmentRequestId' | 'reportedRag' | 'reportedAt';

/** Rows by table. Each array is sorted by its key, and an entity row's `position` is its index (C13). */
export interface CoreRows {
  /** Only people the directory does not have. */
  person: Array<Written<typeof t.person.$inferInsert>>;
  sprint: Array<Written<typeof t.sprint.$inferInsert>>;
  pmNode: Array<Omit<Written<typeof t.pmNode.$inferInsert>, FeedOwned>>;
  deliverable: Array<Omit<Written<typeof t.deliverable.$inferInsert>, FeedOwned>>;
  deliverableEpic: Array<typeof t.deliverableEpic.$inferInsert>;
  deliverableHub: Array<typeof t.deliverableHub.$inferInsert>;
  deliverableCoreSeat: Array<typeof t.deliverableCoreSeat.$inferInsert>;
  outcome: Array<Written<typeof t.outcome.$inferInsert>>;
  acceptanceCriterion: Array<Written<typeof t.acceptanceCriterion.$inferInsert>>;
  workItem: Array<Written<typeof t.workItem.$inferInsert>>;
  evidence: Array<Written<typeof t.evidence.$inferInsert>>;
  raidItem: Array<Written<typeof t.raidItem.$inferInsert>>;
  dependency: Array<Written<typeof t.dependency.$inferInsert>>;
  milestone: Array<Written<typeof t.milestone.$inferInsert>>;
  milestoneOutcome: Array<typeof t.milestoneOutcome.$inferInsert>;
  milestoneWorkItem: Array<typeof t.milestoneWorkItem.$inferInsert>;
  pdlcRun: Array<Written<typeof t.pdlcRun.$inferInsert>>;
  pdlcStageState: Array<typeof t.pdlcStageState.$inferInsert>;
  pdlcWorkProduct: Array<typeof t.pdlcWorkProduct.$inferInsert>;
  pdlcStageEvidence: Array<typeof t.pdlcStageEvidence.$inferInsert>;
  pdlcReview: Array<typeof t.pdlcReview.$inferInsert>;
  pdlcReviewDecision: Array<typeof t.pdlcReviewDecision.$inferInsert>;
  pdlcMove: Array<typeof t.pdlcMove.$inferInsert>;
}

export type SyncErrorCode =
  | 'invalid-pattern'
  | 'missing-required'
  | 'unknown-option'
  | 'unknown-pod'
  | 'unknown-agent'
  | 'out-of-range'
  | 'invalid-date'
  | 'duplicate-ref'
  | 'assignee-type-conflict'
  | 'agent-cannot-accept'
  | 'unresolved-deliverable'
  | 'missing-link';

/** One bad value. It never stops the run. Goes to `sync_run.errors`. */
export interface SyncError {
  code: SyncErrorCode;
  issueKey: string;
  /** The logical field key (`riskTier`), or the link type name for `missing-link` (`Needs`). */
  field: string;
  /** As Jira sent it, cut to 200 characters. Null when nothing was sent. */
  value: string | null;
  /** A full sentence that names the issue key. */
  message: string;
}

export type DataQualityCode = 'DQ1' | 'DQ2' | 'DQ3' | 'DQ4' | 'DQ5' | 'DQ6' | 'DQ7';

/** One data-quality finding. Goes to `sync_run.findings`. */
export interface DataQualityFinding {
  code: DataQualityCode;
  /** The issues it is about, sorted. */
  issueKeys: string[];
  /** A full sentence that names the issue keys. */
  message: string;
}

export interface KeyChange {
  jiraId: number;
  from: string;
  to: string;
}

export interface NormaliserOutput {
  rows: CoreRows;
  /** Sorted by code, then issue keys, then message. */
  findings: DataQualityFinding[];
  /** Sorted by issue key, then field, then code. */
  errors: SyncError[];
  /** Rows per table under the `CoreRows` names, and `skipped.<name>` for rows left out. */
  counts: Record<string, number>;
  /** Sorted by Jira id. */
  keyChanges: KeyChange[];
  /** Present only for a reconcile run (N41). */
  inScopeJiraIds?: number[];
}

export function emptyRows(): CoreRows {
  return {
    person: [],
    sprint: [],
    pmNode: [],
    deliverable: [],
    deliverableEpic: [],
    deliverableHub: [],
    deliverableCoreSeat: [],
    outcome: [],
    acceptanceCriterion: [],
    workItem: [],
    evidence: [],
    raidItem: [],
    dependency: [],
    milestone: [],
    milestoneOutcome: [],
    milestoneWorkItem: [],
    pdlcRun: [],
    pdlcStageState: [],
    pdlcWorkProduct: [],
    pdlcStageEvidence: [],
    pdlcReview: [],
    pdlcReviewDecision: [],
    pdlcMove: [],
  };
}
