/**
 * app schema: what only the app creates. Agent runs, findings, proposals, the
 * named human decisions on them, drafts, the audit trail, and the queue of
 * writes back to Jira.
 *
 * Written by the di_app role. The sync worker (di_sync) may only read the write
 * queue and the OAuth credential, and update a queued write's status.
 *
 * Records here point at core records through EntityRef values ({ kind, id }) in
 * jsonb, or by plain text ids, never by foreign key into core. A re-sync or a soft
 * delete in core must never break an approval or the audit trail.
 */
import { sql } from 'drizzle-orm';
import {
  app,
  bigint,
  check,
  customType,
  index,
  integer,
  isoTs,
  jsonb,
  smallint,
  text,
  unique,
  uuid,
} from './_columns';
import {
  agentIdEnum,
  agentRunStatusEnum,
  agentStepKindEnum,
  agentStepStatusEnum,
  approvalDecisionEnum,
  auditActionEnum,
  autonomyCeilingEnum,
  draftKindEnum,
  jiraWriteOpEnum,
  jiraWriteStatusEnum,
  proposalStatusEnum,
  provenanceEnum,
  riskTierEnum,
  ruleIdEnum,
  severityEnum,
} from './enums';
import { syncRun } from './sync';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/** AgentRun. Steps, findings and the proposal ids live in their own tables. */
export const agentRun = app.table(
  'agent_run',
  {
    id: text('id').primaryKey(),
    agentId: agentIdEnum('agent_id').notNull(),
    /** AgentScope: { kind: 'portfolio' } | { kind: 'deliverable', deliverableId } | { kind: 'pdlc-stage', ... }. */
    scope: jsonb('scope').notNull(),
    /** Jira issue the run is about, for write-back comments; null for portfolio-wide runs. */
    targetKey: text('target_key'),
    status: agentRunStatusEnum('status').notNull(),
    /** Named human who started it. */
    startedById: text('started_by_id').notNull(),
    startedAt: isoTs('started_at').notNull(),
    completedAt: isoTs('completed_at'),
    findingIds: text('finding_ids').array().notNull().default(sql`'{}'::text[]`),
    proposalIds: text('proposal_ids').array().notNull().default(sql`'{}'::text[]`),
    draftId: text('draft_id'),
    summary: text('summary').notNull().default(''),
    providerId: text('provider_id').notNull(),
    provenance: provenanceEnum('provenance').notNull(),
    /** Freshness of the data the run read: the sync run it started after. */
    dataSyncRunId: uuid('data_sync_run_id').references(() => syncRun.id),
  },
  (t) => [index('agent_run_target_idx').on(t.targetKey, t.startedAt.desc())],
);

export const agentStep = app.table(
  'agent_step',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => agentRun.id),
    index: integer('index').notNull(),
    kind: agentStepKindEnum('kind').notNull(),
    label: text('label').notNull(),
    detail: text('detail').notNull().default(''),
    /** EntityRef[] */
    refs: jsonb('refs').notNull().default(sql`'[]'::jsonb`),
    durationMs: integer('duration_ms').notNull().default(0),
    status: agentStepStatusEnum('status').notNull(),
  },
  (t) => [unique('agent_step_order_uq').on(t.runId, t.index)],
);

/**
 * Findings: from the engine after each sync (sync_run_id set, for trend views) and
 * from agent runs (agent_run_id set).
 */
export const finding = app.table(
  'finding',
  {
    id: text('id').primaryKey(),
    ruleId: ruleIdEnum('rule_id').notNull(),
    severity: severityEnum('severity').notNull(),
    /** EntityRef */
    subject: jsonb('subject').notNull(),
    deliverableId: text('deliverable_id'),
    message: text('message').notNull(),
    /** EntityRef[] */
    evidence: jsonb('evidence').notNull().default(sql`'[]'::jsonb`),
    detectedAt: isoTs('detected_at').notNull(),
    provenance: provenanceEnum('provenance').notNull(),
    agentRunId: text('agent_run_id').references(() => agentRun.id),
    syncRunId: uuid('sync_run_id').references(() => syncRun.id),
  },
  (t) => [
    check('finding_provenance_ck', sql`${t.provenance} IN ('computed', 'scripted-agent')`),
    index('finding_sync_run_idx').on(t.syncRunId, t.ruleId),
  ],
);

export const proposedChange = app.table(
  'proposed_change',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => agentRun.id),
    agentId: agentIdEnum('agent_id').notNull(),
    deliverableId: text('deliverable_id'),
    /** EntityRef of the main record affected. */
    target: jsonb('target').notNull(),
    title: text('title').notNull(),
    rationale: text('rationale').notNull(),
    /** EntityRef[] */
    evidence: jsonb('evidence').notNull().default(sql`'[]'::jsonb`),
    /** ChangePatch: set-field, merge-raid, add-dependency or add-work-items. */
    patch: jsonb('patch').notNull(),
    beforeText: text('before_text').notNull(),
    afterText: text('after_text').notNull(),
    riskTier: riskTierEnum('risk_tier').notNull(),
    ceiling: autonomyCeilingEnum('ceiling').notNull(),
    status: proposalStatusEnum('status').notNull(),
    /** Assignee of the target item: may not approve it. */
    assigneeId: text('assignee_id'),
    createdAt: isoTs('created_at').notNull(),
  },
  (t) => [index('proposed_change_pending_idx').on(t.createdAt).where(sql`${t.status} = 'pending'`)],
);

/** The named human decision on a proposal. One per proposal. */
export const approval = app.table(
  'approval',
  {
    id: text('id').primaryKey(),
    proposalId: text('proposal_id')
      .notNull()
      .unique()
      .references(() => proposedChange.id),
    decision: approvalDecisionEnum('decision').notNull(),
    /** Named human; never an agent, never the target's assignee (checked by the app before insert). */
    approverId: text('approver_id').notNull(),
    decidedAt: isoTs('decided_at').notNull(),
    note: text('note'),
  },
);

export const statusDraft = app.table('status_draft', {
  id: text('id').primaryKey(),
  kind: draftKindEnum('kind').notNull(),
  /** Null for portfolio-wide drafts such as the executive brief. */
  deliverableId: text('deliverable_id'),
  title: text('title').notNull(),
  agentId: agentIdEnum('agent_id').notNull(),
  runId: text('run_id')
    .notNull()
    .references(() => agentRun.id),
  generatedAt: isoTs('generated_at').notNull(),
  /** DraftSection[]: headings with cited sentences. */
  sections: jsonb('sections').notNull(),
  provenance: provenanceEnum('provenance').notNull(),
  /** Set when a person approves the draft for write-back. */
  approvedById: text('approved_by_id'),
  approvedAt: isoTs('approved_at'),
});

/**
 * Append-only audit trail. di_app has INSERT and SELECT only on this table, so
 * nothing in the app can change or delete an event.
 */
export const auditEvent = app.table(
  'audit_event',
  {
    id: text('id').primaryKey(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().notNull().unique(),
    at: isoTs('at').notNull().defaultNow(),
    /** Actor: { kind: 'human', personId } | { kind: 'agent', agentId, identityId } | { kind: 'system' }. */
    actor: jsonb('actor').notNull(),
    action: auditActionEnum('action').notNull(),
    /** EntityRef */
    subject: jsonb('subject').notNull(),
    summary: text('summary').notNull(),
    /** EntityRef[] */
    refs: jsonb('refs').notNull().default(sql`'[]'::jsonb`),
    details: jsonb('details').notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [index('audit_event_subject_idx').on(sql`(${t.subject} ->> 'kind')`, sql`(${t.subject} ->> 'id')`, t.seq)],
);

/**
 * Outbound writes to Jira (phase 6). The sync worker drains the queue one request
 * at a time. Nothing but a comment can be queued without an approval.
 */
export const jiraWrite = app.table(
  'jira_write',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    targetKey: text('target_key').notNull(),
    op: jiraWriteOpEnum('op').notNull(),
    payload: jsonb('payload').notNull(),
    runId: text('run_id').references(() => agentRun.id),
    approvalId: text('approval_id').references(() => approval.id),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    status: jiraWriteStatusEnum('status').notNull().default('queued'),
    attempts: smallint('attempts').notNull().default(0),
    response: jsonb('response'),
    createdAt: isoTs('created_at').notNull().defaultNow(),
    sentAt: isoTs('sent_at'),
  },
  (t) => [
    check('jira_write_approval_ck', sql`${t.op} = 'comment' OR ${t.approvalId} IS NOT NULL`),
    check('jira_write_attempts_ck', sql`${t.attempts} BETWEEN 0 AND 5`),
    index('jira_write_queue_idx').on(t.status, t.createdAt).where(sql`${t.status} IN ('queued', 'failed')`),
  ],
);

/** OAuth 2.0 (3LO) refresh token per Jira site, encrypted by the app before it reaches the database. */
export const oauthCredential = app.table('oauth_credential', {
  siteId: text('site_id').primaryKey(),
  /** AES-256-GCM ciphertext; the key is in the platform secret store, never in the database. */
  refreshTokenEnc: bytea('refresh_token_enc').notNull(),
  keyVersion: smallint('key_version').notNull(),
  scopes: text('scopes').array().notNull(),
  updatedAt: isoTs('updated_at').notNull().defaultNow(),
});
