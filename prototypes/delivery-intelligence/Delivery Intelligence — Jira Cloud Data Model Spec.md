# Delivery Intelligence — Jira Cloud Data Model Spec

Draft, 4 December 2026. Source of truth for the schema: `lib/db/schema/`. This file is an export of the working spec; diagrams are redrawn in Mermaid.

## Summary

Replace the seeded generator with a Postgres database that a read-only sync job fills from Jira Cloud. Screens, the engine and the agents stay as they are. The `PortfolioData` contract in `lib/types.ts` stays the seam: a new `DbSource` assembles it from the database, the same way `SyntheticSource` assembles it from the generator.

For that to work, Jira has to hold the whole simplified hierarchy. This spec defines one Jira template, "PM Simplification", that carries deliverables, outcomes, acceptance criteria, evidence, RAID, dependencies, milestones and the five PDLC stages as issue types and fields.

**Goals**

- Every screen runs on real Jira data with the `jira` provenance label, and synthetic mode stays available for demos.
- One Jira template configuration, set up once per project, gives everything the engine needs. No per-team mapping code.
- Read-only first. Write-back is the last phase: agent runs and approved changes go to the Jira issues they concern.
- Data is at most 15 minutes stale, and a webhook brings it down to seconds.

**Out of scope:** a portfolio-system connector (CSV import stands in for it until a PTS MCP connector exists), money and headcount, and live model calls.

## Current state

The app is a fully static Next.js export with no server, no network and no persistence. All data comes from one call: `getDataSource().load()` in `lib/data/source.ts`, which returns a seeded `PortfolioData` snapshot.

| Layer | Today | What changes |
| --- | --- | --- |
| `lib/data/synthetic/*` | Seeded generator: 26 deliverables, 855 work items, 301 evidence records, 18 hubs, 12 pods | Kept for demo mode and as test fixtures |
| `lib/data/source.ts` | `DataSource.load()` runs synchronously; `JiraSourceOptions` is an interface only | `load()` becomes async; `DbSource` added |
| `lib/store` | Client store seeded once; approvals, audit and agent runs live in memory; a refresh resets everything | App-owned records are persisted to the database |
| `lib/engine`, `lib/agents` | Pure functions over `PortfolioData` + `DemoClock` | No change. The clock becomes the real date in live mode |
| `lib/config/pdlc.ts`, `blueprint.ts` | Five PDLC stages, the target template, 8 workflows, field catalogue | Become the source of the Jira template spec and the mapping config |
| `next.config.ts` | `output: 'export'` | Server runtime in phase 5 (see the plan) |

`PortfolioMeta.sourceKind` already allows `'jira'`, and `SourceFreshness` already models per-system sync times. The type model was built for this swap, so the work is mostly in ingestion and storage.

## Preferred template: PDLC + PM Simplification

The template is the `target` profile in `lib/config/blueprint.ts`, made concrete. It adds 3 issue types (Outcome, Acceptance Criterion, Evidence), so everything the engine reads has a home in Jira. The five PDLC stages become the workflow of the Tech Deliverable issue type.

### Hierarchy (Jira Premium hierarchy levels)

1. **Theme** → maps to `PmNode` level `initiative` (optional grouping)
2. **Initiative** → maps to `PmNode` level `programme` or `project`
3. **Tech Deliverable** (Epic level) → `TechDeliverable`. Carries the Deliverable ID. Plain **Epics** carry the same Deliverable ID and roll up to it.
4. **Story level:** Story, New Feature, Task, Bug, Improvement, Spike, Production Issue → `WorkItem`; **Outcome** → `Outcome`; **RAID** → `RaidItem`; **Dependency** → `Dependency`; **Milestone** → `Milestone`; **Evidence** → `Evidence`. Template 0.3.0 also adds **Work Product** under a Tech Deliverable → `PdlcWorkProductState` (ingestion in task 11.5).
5. **Sub-task level:** Sub-task → `WorkItem`; **Acceptance Criterion** (under an Outcome) → `AcceptanceCriterion`; **PDLC Review** (under a Tech Deliverable's stage) → `PdlcReviewDecision`

### Workflows

| Workflow | Issue types | Statuses | Gate (transition validator) |
| --- | --- | --- | --- |
| PDLC | Tech Deliverable | Ideation & Requirements → Design & Specifications → Risk, Control & Compliance → Build, Test & Validate → Delivery & Launch → Closed | Forward needs every PDLC Review sub-task for the current stage approved; back moves to the neighbour only |
| Outcome | Outcome | Defined → In delivery → Awaiting acceptance → Accepted | Accepted needs all mandatory criteria accepted |
| Criterion | Acceptance Criterion | Open → Accepted / Rejected | Accepted By must be a named user, never an agent account |
| Delivery | Story, New Feature, Improvement | To do → In progress → In review → In test → Done | Done at T2 and above needs a linked passing Evidence item |
| Task | Task, Spike, Epic | To do → In progress → Done | none |
| Defect | Bug, Production Issue | Raised → Triaged → Fixing → Verified → Closed | Closed needs a verifying test |
| Risk | RAID | Identified → Assessed → Mitigating → Closed | Needs owner and mitigation due date |
| Dependency | Dependency | Requested → Committed → In progress → Delivered (+ Blocked) | Committed needs a date |
| Review | PDLC Review | Pending → Approved / Returned | Returned needs a reason |
| Work Product | Work Product | To do → Drafted → Complete, reopen to Drafted | Creation requires Work Product Type. Completion requires Assignee and Document Link. |

Status categories (To Do, In Progress, Done) map straight to `StatusCategory`. The sync reads category, not status name, so teams can rename statuses safely.

### Custom fields

| Field | Jira type | On | Maps to |
| --- | --- | --- | --- |
| Deliverable ID | Short text, validated (`TD-\d+`) | Tech Deliverable, Epic | `TechDeliverable.ref`, `epicKeys` |
| Outcome ID | Issue picker (Outcome) | Story-level work | `WorkItem.outcomeId` |
| Template | Select: rapid, advanced, target | Tech Deliverable | `template` |
| Risk Tier | Select: T1 to T4 | Tech Deliverable, Epic, story level | `riskTier` |
| Activity Risk | Select: low, moderate, high | Initiative, Tech Deliverable | `InvestmentRequest.activityRisk` |
| Reported RAG | Select: red, amber, green | Tech Deliverable, Initiative | `reportedRag` (read only, set by the portfolio feed) |
| RAG Commentary | Paragraph | Tech Deliverable | `reportedCommentary` |
| Forecast End | Date | Tech Deliverable | `reportedForecastEnd` |
| Pod | Select | Epic, story level | `podId` (hub from the pod table) |
| Assignee Type | Select: human, agent | Story level, Sub-task | `assigneeType` |
| Agent ID | Short text, validated | Story level, Sub-task | `assigneeId` when agent |
| Human Reviewer | User | Story level, Sub-task | `reviewerId` |
| Weight | Number | Outcome | `Outcome.weight` |
| Mandatory | Checkbox | Acceptance Criterion | `mandatory` |
| Accepted By | User | Acceptance Criterion | `acceptedById` |
| Work Product Type | Select from `PDLC_STAGES` work product labels | Work Product | Identifies the stage and `PdlcWorkProductState.id` |
| Document Link | URL | Work Product | `PdlcWorkProductState.ref` |
| Review Role | Select (4 roles) | PDLC Review | `roleId` |
| PDLC Stage (at review) | Select (5 stages) | PDLC Review, Evidence | `stageId` |
| Evidence Kind | Select (7 kinds) | Evidence | `Evidence.kind` |
| Evidence Result | Select: pass, conditional, fail, pending | Evidence | `result` |
| Source System | Select | Evidence | `source` |
| Observed At | Date-time | Evidence | `observedAt` |
| RAID Kind | Select: risk, assumption, issue, dependency | RAID | `kind` |
| Severity | Select: critical to low | RAID, Dependency | `severity` |
| Need By, Committed | Date | Dependency | `needBy`, `committed` |
| Critical | Checkbox | Dependency | `critical` |
| Regulatory | Checkbox | Milestone | `regulatory` |
| Start date, Due date | System fields | All | `plannedStart`, `plannedEnd`, `due` |
| Story points | System field | Story level | `points` |

Issue links carry the relations: **depends on** (Dependency → the two Tech Deliverables), **evidences** (Evidence → work item or Outcome), **delivers** (Milestone → Outcomes and work items).

Investment Requests stay outside Jira, in the portfolio system. Until the PTS MCP connector exists, a CSV import loads them, plus the Reported RAG values, into the database.

## Target architecture

One sync worker is the only code that talks to Jira. Everything above the database is the existing app, with one new data source. The shaded boxes are new.

```mermaid
flowchart LR
  JC[Jira Cloud] -->|REST, read-only until phase 6| SW[Sync worker<br/>lib/sync]
  PTS[PTS CSV extract] --> CL[CSV loader]
  SW --> RAW[(raw)]
  CL --> RAW
  RAW -->|normalize| CORE[(core)]
  CORE --> DB[DbSource]
  DB --> PD[PortfolioData]
  PD --> ENG[Engine and agents]
  ENG --> UI[Screens]
  UI -->|approvals, runs, audit| APP[(app)]
  APP -->|jira_write queue, phase 6| SW
  SW -->|comments, approved changes| JC
```

- **Source switch.** `DATA_SOURCE=synthetic|db` picks the source. `DataSource.load()` becomes `Promise<PortfolioData>`, and the store is seeded from a server-loaded prop instead of calling `load()` itself.
- **Clock.** Synthetic mode keeps the fixed `DEMO_CLOCK` (8 March 2027). Database mode uses today's date, so forecasts and staleness rules run against real time.
- **Rendering, phase 3.** Keep the static export; `next build` reads the database. The rebuild after each sync, planned for phase 4, is dropped: the pilot uses the phase 5 server from the start (decided 19 December 2026, extensions plan decision 15).
- **Rendering, phase 5.** Drop `output: 'export'`. Server components load `PortfolioData` per request with a 60-second cache, and store actions call route handlers that write to the `app` schema, so approvals and the audit trail survive a refresh.

## Database model

Postgres 16 with Drizzle ORM, in three schemas. `raw` keeps Jira's payloads as they arrived, `core` holds the normalized domain that `DbSource` reads, and `app` holds what only the app creates. Re-running normalization from `raw` rebuilds `core` without calling Jira again.

**Conventions:** primary keys are Jira's stable ids (`jira_id` bigint) and the issue key is kept as a unique column, because keys change when issues move between projects. Every `core` row has `source` (`jira`, `portfolio-csv`, `synthetic`), `synced_at` and `deleted_at` (soft delete). People are keyed by Atlassian `account_id`. Enums are Postgres enums named after the TypeScript unions.

### `raw` schema

| Table | Key | Holds |
| --- | --- | --- |
| `jira_issue` | `jira_id` | Full issue JSON (`jsonb`), `key`, `project_key`, `issue_type`, `updated`, `payload_hash` |
| `jira_changelog` | `history_id` | One row per changelog history entry: `issue_id`, `author_account_id`, `created`, `items jsonb` |
| `jira_issue_link` | `link_id` | `type`, `inward_issue_id`, `outward_issue_id` |
| `jira_sprint` | `sprint_id` | Board id, name, state, start, end |
| `jira_user` | `account_id` | Display name, account type (`atlassian`, `app`), active |
| `portfolio_import` | `id` | Uploaded CSV rows for investment requests and reported RAG |

### `core` schema (one table per `PortfolioData` array)

| Table | From | Key columns and foreign keys |
| --- | --- | --- |
| `investment_request` | Portfolio CSV | `ref`, `title`, `objective`, `owner_id`, `activity_risk`, `route`, `status`, `approved_on` |
| `pm_node` | Theme, Initiative | `ref`, `level`, `parent_id → pm_node`, `investment_request_id`, `reported_rag`, planned dates |
| `deliverable` | Tech Deliverable | `ref` (Deliverable ID, unique), `pm_node_id`, `investment_request_id`, `template`, `reported_rag`, `pdlc_stage`, `risk_tier`, `pod_id`, `owner_id`, planned and forecast dates |
| `deliverable_epic` | Epic with Deliverable ID | `epic_key` (unique, so an Epic has one deliverable), `deliverable_id` |
| `deliverable_core_seat` | PDLC Review assignees | `deliverable_id`, `role_id`, `person_id` |
| `outcome` | Outcome | `ref`, `deliverable_id`, `weight`, `due_date`, `reported_status`, `acceptance_owner_id` |
| `acceptance_criterion` | Acceptance Criterion | `outcome_id`, `text`, `mandatory`, `state`, `accepted_by_id`, `accepted_at`, `rejection_reason` |
| `work_item` | Story level, Sub-task, Epic | `key`, `type`, `status`, `status_category`, `deliverable_id`, `epic_key`, `outcome_id`, `parent_key`, `assignee_type`, `assignee_id`, `reviewer_id`, `pod_id`, `sprint_id`, `points`, `risk_tier`, dates, `labels text[]` |
| `evidence` | Evidence | `kind`, `result`, `deliverable_id`, `outcome_id`, `work_item_key`, `stage_id`, `source`, `source_ref`, `observed_at`, `recorded_by_id`, `provenance` |
| `raid_item` | RAID | `key`, `kind`, `deliverable_id`, `owner_id`, `severity`, `status`, `mitigation_due` |
| `dependency` | Dependency + links | `from_deliverable_id`, `to_deliverable_id`, hubs, `need_by`, `committed`, `delivered_on`, `status`, `critical`, `origin` |
| `milestone` | Milestone + links | `deliverable_id`, `date`, `regulatory`, `status`; join tables `milestone_outcome`, `milestone_work_item` |
| `pdlc_stage_state` | Tech Deliverable changelog | `deliverable_id`, `stage_id`, `status`, `entered_at`, `exited_at` |
| `pdlc_move` | Status changes in changelog | `deliverable_id`, `from`, `to`, `direction`, `at`, `actor_id`, `reason` |
| `pdlc_review_decision` | PDLC Review sub-tasks | `deliverable_id`, `stage_id`, `role_id`, `decision`, `reviewer_id`, `decided_at`, `reason` |
| `sprint`, `person`, `hub`, `pod`, `agent_identity` | Agile API, users, config | Reference data. `hub` and `pod` are seeded from config; `pod` maps a Jira select value to a hub |

### `app` schema (written by the app, never by the sync)

| Table | Holds |
| --- | --- |
| `agent_run`, `agent_step` | Agent runs and their steps |
| `proposed_change`, `approval` | Proposals and the named human decision on each |
| `audit_event` | Append-only trail, with sequence number |
| jira\_write | Outbound Jira writes (phase 6): target issue, operation, payload, approval\_id, idempotency key, status, Jira response |
| `status_draft` | Drafted status reports |
| `finding` | Engine findings per sync run, for trend views |

### Sync control

| Table | Holds |
| --- | --- |
| `sync_run` | Start, end, mode (`backfill`, `incremental`, `webhook`, `reconcile`), counts, errors |
| `sync_cursor` | Per project: last `updated` timestamp seen |
| `field_map` | Logical field (`deliverableId`) → Jira custom field id (`customfield_10421`), per site |
| `status_map` | Jira status id → PDLC stage or domain status, per workflow |

`DbSource.load()` runs about 17 indexed selects and builds `PortfolioData`. `meta.freshness` comes from the last successful `sync_run` per source system. Engine output is still computed in memory. At the estimate of 10,000 work items that takes well under a second, so nothing derived is stored except `the engine findings in app.finding`.

## Database implementation

One PostgreSQL 16 database per environment, run by the internal platform, with four schemas and four least-privilege roles. The Drizzle schema files in the repository are the single source of truth; the DDL below is what they generate.

### Platform setup

| Item | Decision |
| --- | --- |
| Engine | PostgreSQL 16, the internal platform's managed service if offered, else a platform-run instance |
| Databases | delivery\_intel\_dev, delivery\_intel\_test, delivery\_intel\_prod; developers run postgres:16 in Docker locally, and CI uses the same image |
| Schemas | raw, core, app, sync |
| Extensions | pgcrypto (gen\_random\_uuid) only |
| Connections | TLS required (sslmode=verify-full with the platform CA). App: a pool of 10 through node-postgres, statement\_timeout 30 s. Sync worker: one connection, statement\_timeout 10 min |
| Secrets | DATABASE\_URL\_APP, DATABASE\_URL\_SYNC and DATABASE\_URL\_MIGRATE from the platform secret store, never in the repository |
| Encryption | At rest by the platform. OAuth refresh tokens are also encrypted by the app (AES-256-GCM, key from the secret store) before they reach app.oauth\_credential |

### Roles

| Role | Can do | Used by |
| --- | --- | --- |
| di\_owner | Owns every schema; DDL only | Migrations in the deploy pipeline |
| di\_sync | Read and write raw, core and sync; read app.jira\_write and app.oauth\_credential, and update jira\_write's status columns | Sync worker and CSV loader |
| di\_app | Read core and sync; read and write app | The app's server and route handlers |
| di\_readonly | Read everything | Support and reporting |

### Migrations

1. Drizzle schema files live in lib/db/schema/ (enums.ts, raw.ts, core.ts, app.ts, sync.ts).
2. Enums are const arrays in lib/db/schema/enums.ts, each checked at compile time against its union in lib/types.ts, so the database and the TypeScript model can't drift. Adding a value is a migration (ALTER TYPE … ADD VALUE).
3. drizzle-kit generate writes SQL to lib/db/migrations/. Each file is reviewed in its pull request and never edited after it has run anywhere.
4. The deploy pipeline runs drizzle-kit migrate as di\_owner before the new app version starts. Migrations are forward-only; a rollback is a new migration.
5. CI builds a fresh database from the migrations and runs the DbSource contract test against it.

### Table definitions

The schema lives in the repository, in prototypes/delivery-intelligence: the Drizzle files in lib/db/schema/ and the SQL they generate in lib/db/migrations/0000\_initial\_schema.sql. The code is the reference for every column and constraint; this section lists the tables and the conventions. lib/db/schema.test.ts proves the whole synthetic portfolio loads into it.

Conventions:

- Ids are the text domain ids from lib/types.ts, so synthetic and Jira data share one shape. Jira rows also carry jira\_id, unique, which the sync matches on, so a moved issue's new key updates in place.
- Real foreign keys wherever the model guarantees the reference. None on references people type into Jira fields (Deliverable ID, Outcome ID, Epic, parent, assignee), because rules R9 and R14 exist to find dangling values and the database must hold them.
- Child lists whose order matters carry a position column.
- Every core table has source, synced\_at and deleted\_at, and its indexes cover live rows only.
- Dates and timestamps are read back as strings; DbSource converts timestamps to the model's ISO form.

| Schema | Tables | Holds |
| --- | --- | --- |
| sync | sync\_run, sync\_cursor, field\_map, status\_map | Sync and CSV load runs, cursors, field and status mapping |
| raw | jira\_issue, jira\_changelog, jira\_issue\_link, jira\_sprint, jira\_user, portfolio\_import | Jira payloads and PTS CSV rows as received |
| core: reference | hub, pod, person, agent\_identity, sprint | Places, teams, people, agent identities, sprints |
| core: hierarchy | portfolio, investment\_request, pm\_node, deliverable, deliverable\_epic, deliverable\_core\_seat | Portfolios down to Tech Deliverables, their Epics and Core Four |
| core: delivery | outcome, acceptance\_criterion, work\_item, evidence, raid\_item, dependency, milestone, milestone\_outcome, milestone\_work\_item | Outcomes, acceptance, Jira work, evidence, RAID, dependencies, milestones |
| core: PDLC | pdlc\_run, pdlc\_stage\_state, pdlc\_work\_product, pdlc\_review, pdlc\_review\_decision, pdlc\_move | Each deliverable's run through the five stages |
| core: PTS feed | investment\_request\_link, reported\_status | Request-to-Jira links and reported RAG history |
| app | agent\_run, agent\_step, finding, proposed\_change, approval, status\_draft, audit\_event, jira\_write, oauth\_credential | Everything the app creates |

Rules the database enforces itself, each covered by a test:

- Nothing but a comment is queued for Jira without an approval, and a write is tried at most 5 times.
- An accepted criterion names who accepted it and when; a returned PDLC review and a backward stage move carry a reason.
- One Investment Request per Jira target; a red or amber reported status carries commentary.
- Low activity risk takes the standalone route, and only low does; a Deliverable ID matches TD-number.
- Every enum value is one the TypeScript model knows.

Roles and grants are in lib/db/sql/roles.sql, run once per environment by the platform.

### Indexes

Primary keys and UNIQUE constraints above already index every key lookup. These add the indexes the loads, the sync and the write queue need. Indexes on core are partial (WHERE deleted\_at IS NULL), because DbSource reads live rows only.

| Index | Serves |
| --- | --- |
| raw.jira\_issue (project\_key, updated) | Incremental sync and reconcile per project |
| raw.jira\_changelog (issue\_id, created) | Building PDLC moves and accepted-at times |
| raw.portfolio\_import (extract\_id) WHERE error IS NOT NULL | The rejected-rows view for a CSV load |
| core.pm\_node (parent\_id) | Walking the hierarchy |
| core.deliverable (pm\_node\_id), (pod\_id), (pdlc\_stage) | Portfolio, hub and stage screens |
| core.deliverable\_epic (deliverable\_id) | Epic roll-up |
| core.outcome (deliverable\_id) | Outcomes per deliverable |
| core.acceptance\_criterion (outcome\_id) | Criteria per outcome |
| core.work\_item (deliverable\_id, status\_category) | Progress and flow measures |
| core.work\_item (outcome\_id), (sprint\_id), (parent\_key), (epic\_key) | Outcome coverage, sprint views, parent-chain resolution |
| core.work\_item (assignee\_type, assignee\_id) | Agent versus human work |
| core.evidence (deliverable\_id, stage\_id), (work\_item\_key) | Stage readiness and the evidence-on-Done gate |
| core.raid\_item (deliverable\_id, status) | Open RAID per deliverable |
| core.dependency (from\_deliverable\_id), (to\_deliverable\_id) | Dependency map both ways |
| core.milestone (deliverable\_id, date) | Milestone timelines |
| core.pdlc\_move (run\_id, position) | Stage history |
| core.pdlc\_review\_decision (run\_id, stage\_id, role\_id, position) | Gate state per stage |
| core.reported\_status (target\_type, target\_ref, period\_end DESC) | Latest RAG and RAG trend |
| sync.sync\_run (source, finished\_at DESC) WHERE status = 'succeeded' | Freshness on screen |
| app.agent\_run (target\_key, started\_at DESC) | Run history per issue |
| app.proposed\_change (created\_at) WHERE status = 'pending' | The approvals inbox |
| app.jira\_write (status, created\_at) WHERE status IN ('queued', 'failed') | Draining the write queue |
| app.audit\_event (subject kind, subject id, seq) | Audit trail per issue |

At the estimate of 10,000 work items, these keep DbSource.load() well under a second. Add any further index only with an EXPLAIN plan in the pull request.

### Backup, recovery and retention

Only the app schema holds data that can't be rebuilt: core comes back from raw, and raw comes back from Jira and the PTS extracts. Backups and retention are set around that.

**Backup and recovery** (proposed targets, to confirm with the platform team):

- Daily full backup plus continuous WAL archiving, giving point-in-time recovery for 35 days.
- Recovery point objective 15 minutes; recovery time objective 4 hours.
- A restore into delivery\_intel\_test is rehearsed every quarter. The test passes when the DbSource contract test and a row-count check against production both pass.
- If core is lost or corrupt, rebuild it from raw by re-running normalization; no Jira calls are needed.
- Dev and test hold synthetic data only. Production data is never copied down.

**Retention** (the 7-year figure is a placeholder for the firm's records retention schedule; confirm it with Records Management):

| Data | Kept for | Then |
| --- | --- | --- |
| raw.jira\_issue | Latest payload only, overwritten on change | Purged 90 days after the issue leaves scope |
| raw.jira\_changelog | As long as the issue is in scope | Purged with the issue |
| raw.portfolio\_import | 13 months of extracts | Purged |
| core tables | Live rows | Soft-deleted rows purged after 90 days |
| core.reported\_status | 7 years | Purged |
| app.audit\_event, approval, proposed\_change, jira\_write | 7 years | Purged by a records job, never by the app |
| app.agent\_run | 7 years | Purged with the audit trail |
| app.agent\_step inputs and outputs | 13 months | Payloads dropped, step rows kept |
| app.status\_draft | Approved drafts 7 years; others 90 days | Purged |
| app.finding (engine snapshots), sync.sync\_run | 13 months | Purged |

A nightly job run as di\_owner applies these rules and writes what it purged to app.audit\_event.

## Jira Cloud integration

A standalone sync worker (`lib/sync/`, run by `npm run sync` or a scheduled job) is the only code that calls Jira. The worker is read-only until phase 6. It is driven by one config file, `lib/config/jira.ts`, which replaces the `JiraSourceOptions` stub.

### Authentication

| Stage | Method | Scopes |
| --- | --- | --- |
| Pilot (phases 2 to 4) | Service account with a scoped API token, called through `api.atlassian.com/ex/jira/{cloudId}` | `read:jira-work`, `read:jira-user`, `read:sprint:jira-software`, `read:board-scope:jira-software` |
| Production (phase 5 on) | OAuth 2.0 (3LO) app from the Atlassian developer console, refresh tokens stored encrypted | The read scopes plus `manage:jira-webhook` |
| Write-back (phase 6) | Same app, writing through the app.jira\_write queue | Adds `write:jira-work` |

Secrets live in environment variables (`JIRA_CLOUD_ID`, `JIRA_EMAIL`, `JIRA_API_TOKEN` or the OAuth client pair), never in the repository.

### Config shape

```ts
export const JIRA_CONFIG = {
  projects: ['RISK', 'FRTB', 'LEDGER'],            // projects using the template
  scopeJql: 'project in (RISK, FRTB, LEDGER)',
  fields: {                                        // logical name -> field *name*; ids resolved at runtime
    deliverableId: 'Deliverable ID',
    outcomeId: 'Outcome ID',
    riskTier: 'Risk Tier',
    pod: 'Pod',
    assigneeType: 'Assignee Type',
    agentId: 'Agent ID',
    humanReviewer: 'Human Reviewer',
    // ...one entry per custom field in the template
  },
  issueTypes: { techDeliverable: 'Tech Deliverable', outcome: 'Outcome', criterion: 'Acceptance Criterion', /* ... */ },
  pdlcStatuses: { 'Ideation & Requirements': 'ideation-requirements', /* ... */ },
  boards: [42, 43],                                 // for sprints
  pollMinutes: 15,
} as const;
```

Field ids differ per Jira site, so the worker calls `GET /rest/api/3/field` at start, resolves names to ids and writes `field_map`. A missing field fails the run with a clear message naming the field.

### Endpoints used

| Purpose | Endpoint |
| --- | --- |
| Field discovery | `GET /rest/api/3/field` |
| Issue search (backfill and incremental) | `POST /rest/api/3/search/jql` with `nextPageToken` paging and an explicit `fields` list |
| Changelogs (PDLC moves, accepted-at times) | `POST /rest/api/3/changelog/bulkfetch` |
| Issue links | Returned in the `issuelinks` field of each search result |
| Sprints | `GET /rest/agile/1.0/board/{boardId}/sprint` |
| Users | `GET /rest/api/3/user/bulk?accountId=...` |
| Statuses and categories | `GET /rest/api/3/status` |
| Webhooks | `POST /rest/api/3/webhook`, refreshed every 25 days with `PUT /rest/api/3/webhook/refresh` (they expire after 30) |

### Sync modes

1. **Backfill.** Run `scopeJql ORDER BY updated ASC` across all pages, then bulk-fetch changelogs for Tech Deliverables, Outcomes and criteria. Write to `raw`, then normalize into `core` in one transaction per project.
2. **Incremental, every 15 minutes.** For each project, search `project = "KEY" AND updated >= "-Nm"`, where N is the minutes back to the cursor plus 5. The 5-minute overlap absorbs clock skew, and upserts by `jira_id` with `payload_hash` make re-reads free.
3. **Webhook.** Handle `jira:issue_created`, `jira:issue_updated`, `jira:issue_deleted` and `issuelink_*` events. Each event queues the issue for re-fetch; the payload itself is not trusted as complete.
4. **Nightly reconcile.** Fetch every id in scope (`fields=id`), then soft-delete `core` rows that are missing. This catches deletes and moves that webhooks missed.

### Normalization rules

- A Tech Deliverable becomes a `deliverable` row. An Epic with the same Deliverable ID becomes a `deliverable_epic` row. If two deliverables claim one Epic, the Epic is flagged and engine rule R8 picks it up.
- `work_item.deliverable_id` is resolved through the parent chain: sub-task → story level → Epic → Deliverable ID.
- `pdlc_move` rows come from the Tech Deliverable's `status` changelog items, through `status_map`. A move between non-neighbouring stages is kept but raises a data-quality finding.
- `assignee_type = agent` comes from the Assignee Type field. If that is empty, it falls back to Jira's `accountType = app` on the assignee.
- `provenance` is `reported` for Jira data, and `sample` only in synthetic mode.
- Values that fail validation (unknown pod, bad Deliverable ID) are kept as null and logged to `sync_run.errors`. They never fail the run.

### Limits and failure handling

Jira Cloud enforces points-based rate limits. The worker runs one request at a time per site, follows `Retry-After` on a 429 with jittered backoff, and stops after 5 tries with a failed `sync_run`. The app then shows the last good data with its freshness time, never a blank screen.

### Write-back (phase 6)

Every agent run posts its result on the Jira issue it ran against. Changes to fields, statuses or new issues are written only after a named human approves them in the app. The table is the proposed map of what is written where; confirm or trim it before phase 6 starts.

| App event | Jira issue written to | Write | Approval |
| --- | --- | --- | --- |
| Agent run finishes | The issue the run targeted (Tech Deliverable, Outcome or work item) | Comment: agent, run id, summary, findings, link to the run in the app | None, information only |
| Agent finding needs an owner | The Tech Deliverable | Comment naming the finding and the rule (R1 to R8) | None |
| Proposed field change approved | The issue named in the proposal | Field edit (PUT /rest/api/3/issue/{key}) + comment naming the approver | Named human |
| Proposed status move approved | The issue named in the proposal | Transition (POST /rest/api/3/issue/{key}/transitions); Jira's own gate still runs | Named human |
| Acceptance criterion accepted or rejected | The Acceptance Criterion sub-task | Transition + Accepted By or rejection reason | Acceptance owner |
| PDLC review decided | The PDLC Review sub-task | Transition + decision and reason | Named reviewer |
| Status report approved | The Tech Deliverable or Initiative | Reported Commentary field + the report as a comment | Deliverable owner |
| New RAID item approved | Created under the Tech Deliverable | New RAID issue with owner, severity and mitigation due date | Named human |

Never written by the app: Evidence (integrations only), Reported RAG and Investment Requests (portfolio feed), and Deliverable ID.

How writes run:

1. The app writes each outbound change to a new app.jira\_write table: target issue, operation, payload, approval\_id, idempotency key, status.
2. The sync worker drains the queue one request at a time, under the same rate-limit rules as reads.
3. Each Jira response is stored on the row and in audit\_event. A failed write stays queued and shows on the run in the app; it never retries silently past 5 tries.
4. The next incremental sync reads the change back from Jira, so core stays sourced from Jira, never from the app.
5. Comments are posted by the app's own account and start with a fixed tag ("\[Delivery Intelligence\]"), so people and the reconcile job can tell them apart.

## PTS CSV feed

PTS sends one extract as four CSV files plus a manifest, all in one folder. Each file holds one kind of record, and its columns are the field names of the PortfolioFeed interface. When the PTS MCP connector arrives, it returns the same records, so only the transport changes.

| File | One row per | Load mode | Feeds |
| --- | --- | --- | --- |
| investment\_requests.csv | Investment Request | Full snapshot | core.investment\_request |
| investment\_request\_links.csv | Link from an Investment Request to a Jira Initiative or Tech Deliverable | Full snapshot | investment\_request\_id on pm\_node and deliverable |
| reported\_status.csv | Reported status of one item for one reporting period | History: insert or replace by period | reported\_rag on pm\_node and deliverable, plus RAG history |
| portfolio\_nodes.csv (optional) | Theme or Initiative held in PTS | Full snapshot | pm\_node, only where Jira has no Theme or Initiative (Standard plan fallback) |
| manifest.csv | File in the extract | Checked first | Accept or reject the whole extract |

Format rules, for every file:

- RFC 4180 CSV: UTF-8 without a byte-order mark, comma separator, double quotes around any value holding a comma, quote or line break, and a doubled quote inside a quoted value.
- One header row with the exact snake\_case names below. Column order is free; unknown columns are ignored and logged.
- Empty means null. No placeholders such as N/A, TBC or 0.
- Dates are YYYY-MM-DD. Timestamps are ISO 8601 in UTC with a Z, for example 2026-11-26T17:30:00Z.
- Enum values are lowercase and exact.
- People are identified by work email. The loader maps them to Atlassian accounts.
- The folder is named after the extract id, for example pts-20261126-1730, and holds files with exactly the names above.

### investment\_requests.csv

Key: ir\_ref.

| Column | Type | Required | Rules |
| --- | --- | --- | --- |
| ir\_ref | Text | Yes | PTS's own id for the request. Unique in the file and never reused |
| title | Text | Yes | Up to 255 characters |
| objective | Text | No | Line breaks allowed inside quotes |
| owner\_email | Email | Yes | The accountable owner |
| activity\_risk | Enum | Yes | low, moderate, high |
| route | Enum | Yes | A value of the InvestmentRequest route union in lib/types.ts |
| status | Enum | Yes | A value of the InvestmentRequest status union in lib/types.ts |
| approved\_on | Date | When approved | Required once the status means approved; empty before |
| pts\_updated\_at | Timestamp | Yes | Last change in PTS. Rows not changed since the last load are skipped |

### investment\_request\_links.csv

Key: ir\_ref + target\_ref.

| Column | Type | Required | Rules |
| --- | --- | --- | --- |
| ir\_ref | Text | Yes | Must exist in investment\_requests.csv |
| target\_type | Enum | Yes | initiative, deliverable, node |
| target\_ref | Text | Yes | Jira issue key for an initiative (ABC-123), Deliverable ID for a deliverable (TD-\\d+), node\_ref for a PTS node |

A target links to one Investment Request at most. A second claim on the same target rejects both rows and raises a data-quality finding.

### reported\_status.csv

Key: target\_type + target\_ref + period\_end.

| Column | Type | Required | Rules |
| --- | --- | --- | --- |
| target\_type | Enum | Yes | investment\_request, initiative, deliverable, node |
| target\_ref | Text | Yes | As in the links file, or an ir\_ref |
| period\_end | Date | Yes | Last day of the reporting period the status covers |
| rag | Enum | Yes | red, amber, green |
| commentary | Text | When red or amber | Line breaks allowed inside quotes |
| forecast\_end | Date | No | Reported forecast completion |
| reported\_by\_email | Email | Yes | Who submitted the status in PTS |
| reported\_at | Timestamp | Yes | When it was submitted. A later reported\_at replaces an earlier row for the same key |

Send every period still open for change, not just the latest. The newest period\_end per target becomes reported\_rag; older rows feed RAG trend views.

### portfolio\_nodes.csv (optional)

Key: node\_ref. Sent only for programmes whose Jira site has no Theme or Initiative level.

| Column | Type | Required | Rules |
| --- | --- | --- | --- |
| node\_ref | Text | Yes | PTS's own id for the node |
| level | Enum | Yes | Same values as PmNode level |
| name | Text | Yes | Up to 255 characters |
| parent\_ref | Text | No | node\_ref of the parent; empty for a top node. No cycles |
| owner\_email | Email | Yes | Accountable owner |
| planned\_start | Date | No |  |
| planned\_end | Date | No | On or after planned\_start |

### manifest.csv

One row per data file in the extract.

| Column | Type | Required | Rules |
| --- | --- | --- | --- |
| extract\_id | Text | Yes | Same on every row; matches the folder name |
| as\_of | Timestamp | Yes | When PTS took the snapshot. Same on every row |
| file | Text | Yes | File name |
| row\_count | Integer | Yes | Data rows, header excluded |
| sha256 | Text | Yes | Hex digest of the file as sent |

### Load and validation

An extract is accepted whole or rejected whole at the file level, and bad rows inside an accepted extract are set aside without stopping the load.

1. **Arrival.** PTS drops the folder on a share inside the internal platform, or someone uploads it on the app's import screen. The loader runs on arrival; nothing polls PTS.
2. **Manifest check.** Every file listed is present, row counts and sha256 match, and extract\_id matches the folder. Any mismatch rejects the extract and keeps the last good data on screen.
3. **Order check.** An as\_of older than the last loaded extract is rejected, so a resent old file can't roll data back.
4. **Structure check.** Required headers present, file parses as RFC 4180. A failure rejects the extract.
5. **Row checks.** Types, enums, required fields, references between files, and the one-request-per-target rule. A failing row is kept in raw.portfolio\_import with its reason, logged to sync\_run.errors, and left out of core, in line with the normalization rules.
6. **Snapshot files** (requests, links, nodes): a ref missing from the new extract is soft-deleted in core. If more than 10% of a file's refs would disappear at once, the load pauses for a person to confirm, since that usually means a partial export.
7. **History file** (reported\_status): rows are upserted by key; a row is never deleted because a later extract leaves it out.
8. **Normalize.** One transaction writes core and records a sync\_run with source portfolio-csv, so freshness on screen shows the extract's as\_of.

The tables this feed needs (raw.portfolio\_import, core.investment\_request, core.investment\_request\_link, core.reported\_status) are defined in Database implementation.

When the PTS MCP connector arrives, it implements the same PortfolioFeed interface and returns these records. Steps 5 to 8 stay as they are; the manifest and file checks are replaced by the connector's own paging and as\_of.

### Example extract

Illustrative rows only. The route and status values are placeholders until the union values are confirmed.

```csv
ir_ref,title,objective,owner_email,activity_risk,route,status,approved_on,pts_updated_at
IR-1042,FRTB SA capital uplift,"Move SA calculation to the strategic engine, retiring the tactical spreadsheet",j.smith@example.com,high,<route>,<status>,2026-09-15,2026-11-24T09:12:00Z
IR-1077,Lineage for CCR exposures,,a.patel@example.com,moderate,<route>,<status>,,2026-11-20T16:40:00Z
```

```csv
ir_ref,target_type,target_ref
IR-1042,initiative,FRTB-12
IR-1042,deliverable,TD-311
IR-1077,deliverable,TD-402
```

```csv
target_type,target_ref,period_end,rag,commentary,forecast_end,reported_by_email,reported_at
deliverable,TD-311,2026-10-31,green,,2027-03-31,j.smith@example.com,2026-11-03T10:00:00Z
deliverable,TD-311,2026-11-30,amber,"Vendor test window slipped two weeks; recovery plan agreed",2027-04-14,j.smith@example.com,2026-11-25T14:30:00Z
investment_request,IR-1077,2026-11-30,green,,,a.patel@example.com,2026-11-24T11:05:00Z
```

```csv
extract_id,as_of,file,row_count,sha256
pts-20261126-1730,2026-11-26T17:30:00Z,investment_requests.csv,2,<sha256>
pts-20261126-1730,2026-11-26T17:30:00Z,investment_request_links.csv,3,<sha256>
pts-20261126-1730,2026-11-26T17:30:00Z,reported_status.csv,3,<sha256>
```

### To confirm with the PTS owner

- [ ] Route and status values for Investment Requests, and which status means approved
- [ ] Can PTS export the request-to-Jira links, or do we keep that mapping ourselves?
- [ ] Reporting cadence, which sets period\_end, and how far back a status can still change
- [ ] Work email available for owners and reporters, or only a staff id?
- [ ] The new fields in the PTS workbook, including the deliverable owner: column names, which file they are in, and whether the owner is an email or a staff id
- [ ] Drop location on the internal platform and who has write access to it
- [ ] Which programmes need portfolio\_nodes.csv because their Jira site has no Theme or Initiative level

## Implementation plan

Phases 0 to 4 take about 6 weeks and put live, read-only Jira data on every screen. Phases 5 and 6 add persistence and write-back. Each phase ends at a gate that can be tested.

| Phase | Scope (estimate) | Gate to move on |
| --- | --- | --- |
| 0 · Jira template (1 wk) | Issue types, fields, workflows in a sandbox; 2 pilot projects | Template signed off by a Jira admin |
| 1 · Schema and round trip (1 wk) | Drizzle schema, migrations, load synthetic data into Postgres | DbSource equals SyntheticSource and all unit tests pass |
| 2 · Jira read connector (2 wks) | Field discovery, backfill to raw, normalize to core | Row counts match JQL counts for both pilot projects |
| 3 · App on the database (1 wk) | Async load, source switch, real clock, build-time snapshot | All 43 browser tests pass on both sources |
| 4 · Live sync (1 wk) | 15-min poll, webhooks, nightly reconcile, freshness | Under 15 min stale for 2 weeks running |
| 5 · Server runtime and persistence (2 wks) | Drop static export, OAuth app, writes to the app schema | Approvals and audit trail survive a refresh |
| 6 · Write-back (2 wks) | Agent-run comments and approved changes to Jira | Separate sign-off and write scope granted |

Phase 1 de-risks the whole plan. It loads the synthetic portfolio into Postgres and reads it back through `DbSource`, and a deep-equality test against `SyntheticSource` proves the schema can hold everything before any Jira call is written. That test stays in CI as the schema's contract test. The durations are estimates for one developer.

### Agent delivery team

Opus 5.5 runs the delivery and owns every component where a wrong design is expensive to undo: the template, the schema, normalization, auth and write-back. Sonnet 5.5 builds the well-specified parts from Opus's designs and writes the tests. No Haiku. Every review is by an Opus instance that did not build the work.

| Phase | Component | Design | Build | Why this split |
| --- | --- | --- | --- | --- |
| All | Delivery Orchestrator | Opus | Opus | Plans packets, routes work, runs gates, decides rework and escalation |
| All | Reviewer | Opus | Opus | Independent review at every gate; never reviews its own packet |
| All | Test Engineer | Sonnet | Sonnet | Unit, contract and browser tests written from each packet's acceptance tests |
| 0 | Jira template (issue types, workflows, validators, automation rules) | Opus | Opus | Regulatory gates and hierarchy choices are hard to change once teams adopt them |
| 1 | Drizzle schema and migrations | Opus | Sonnet | Opus fixes keys, enums and soft-delete rules; Sonnet writes the migrations |
| 1 | DbSource and the round-trip contract test | Opus | Sonnet | Contract is set by PortfolioData; the build is mechanical |
| 2 | Field discovery, search paging, changelog fetch, rate limiting | Sonnet | Sonnet | Fully specified by the endpoint table and limits rules |
| 2 | Normalizer (parent chain, PDLC moves, Deliverable ID claims, data-quality findings) | Opus | Opus | Edge cases decide whether the engine's findings are trusted |
| 2 | CSV importer behind the PortfolioFeed interface | Opus | Sonnet | Opus shapes the interface the PTS MCP source will implement later |
| 3 | Async load, source switch, real clock, build-time snapshot | Sonnet | Sonnet | Contained changes with the 43 browser tests as the check |
| 4 | Polling, webhooks, nightly reconcile, freshness | Sonnet | Sonnet | Specified in Sync modes; Opus reviews the reconcile soft-delete logic |
| 5 | OAuth 3LO, token encryption, internal-platform deployment | Opus | Opus | Security and platform constraints |
| 5 | Route handlers and app-schema writes | Sonnet | Sonnet | Follow the app schema as specified |
| 6 | Write queue, idempotency, approval enforcement | Opus | Opus | A wrong write changes regulated Jira records |
| 6 | Write-back mappings (comments, field edits, transitions) | Opus | Sonnet | One mapping per row of the write-back table |
| All | Runbook and handover notes | Sonnet | Sonnet | Written from the packets and review verdicts |

Model ids: claude-opus-5-5 and claude-sonnet-5-5, pinned in the orchestrator config so a model change is a reviewed commit.

### Orchestration and handoffs

```mermaid
flowchart TB
  H[Product owner · Jira admin<br/>approve gate packs, sign off phase 0, grant write scope]
  O[Delivery Orchestrator · Opus<br/>plans packets, routes work, runs gates]
  B[Builder · Opus or Sonnet]
  T[Test Engineer · Sonnet]
  R[Reviewer · Opus<br/>independent of the builder]
  O -->|gate pack| H
  H -->|approve or send back| O
  O -->|work packet| B
  B -->|build report| T
  T -->|test report| R
  R -->|verdict: pass| O
  R -->|rework with findings| B
```

Work moves one packet at a time through build, test and review. Only a passed review reaches the orchestrator's gate pack, and only the product owner opens the next phase.

### Handoff contracts

Every handoff is a file in the repository under delivery/, so the orchestrator can stop and resume from the files alone, and anyone can audit any packet after the fact.

| Handoff | From → To | Must carry |
| --- | --- | --- |
| Work packet | Orchestrator → Builder | Goal, the spec sections it implements, files it may touch, acceptance tests, definition of done, model to use |
| Build report | Builder → Test Engineer | Branch and diff, what was built, deviations from the spec with reasons, open questions |
| Test report | Test Engineer → Reviewer | Tests added, full suite result, contract test result, coverage of the packet's acceptance tests |
| Review verdict | Reviewer → Orchestrator | Pass or rework, findings by severity, spec sections at risk |
| Gate pack | Orchestrator → product owner (or Jira admin) | Gate criterion, evidence it is met, decisions needed, next phase's packets |

Rules:

1. A builder never reviews or tests its own packet.
2. A Sonnet packet that fails review twice goes back to the orchestrator, which re-plans it or hands it to Opus.
3. Any change to the schema, auth, the normalizer or write-back is an Opus packet, even if it starts as a Sonnet fix.
4. Each agent gets only the spec sections and files named in its packet.
5. Agents never call the production Jira site. Phases 0 to 4 use the sandbox and the two pilot projects; write-back is tested against the sandbox only.
6. Human gates stay human: the Jira admin signs off phase 0, the product owner approves each gate pack, and phase 6 starts only after the write scope is granted.

## Risks and decisions

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Teams don't fill the Outcome ID, Pod or Risk Tier fields | Measures show "not computable", and the screens look broken | Automation rules from `blueprint.ts` make the fields required at transition; a data-quality screen lists the gaps per team |
| Theme and Initiative need Jira Premium or Enterprise | No `pm_node` rows on Standard plans | Fall back to the portfolio CSV for nodes; the formal route still works |
| The Outcome, Acceptance Criterion, Evidence and PDLC Review issue types add admin overhead | Template adoption slows | Ship the template as one exported project configuration; pilot with 2 projects first |
| Evidence written by hand is weak | Readiness is overstated | Only integrations (CI, release tool) create Evidence through a service account; humans can't, enforced by a workflow condition |
| The public repository holds real configuration | Internal names leak | Project keys, field names and site ids go in env vars and `terminology.local.ts`, both git-ignored |
| The webhook endpoint needs a public URL, and the internal platform has none by default | No push updates in a private network | Polling every 15 minutes stays the baseline; webhooks are added only if the platform team exposes an inbound gateway route |

### Decisions taken (26 Nov 2026)

All five open decisions are closed. One action is left: the pilot project keys and data.

| Question | Decision | Effect on this spec |
| --- | --- | --- |
| Hosting | The firm's internal platform | Postgres, the sync worker and the app run inside the network. Production keeps OAuth 2.0 (3LO). Webhooks need an inbound route from Atlassian, so 15-minute polling is the baseline |
| Investment Requests and Reported RAG | Stay CSV-fed for now. A PTS MCP connector replaces the CSV later | portfolio\_import stays. The importer sits behind a PortfolioFeed interface that a PTS MCP source can implement without schema changes |
| Acceptance criteria | Sub-tasks under an Outcome | No change. The hierarchy above stands |
| Pilot projects | The product owner picks the 2 projects and supplies their keys and data | Keys go in env vars and terminology.local.ts. The pilot phases start when they arrive |
| Write-back | Wanted where appropriate. Agent runs write back to the Jira issues they concern | Phase 6 is in scope. See Write-back (phase 6) |

- [ ] Supply the 2 pilot project keys and their data — product owner
