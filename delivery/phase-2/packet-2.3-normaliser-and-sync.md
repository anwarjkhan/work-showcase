# Work packet 2.3: raw schema, normaliser and the Jira sync run

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator). The schema change and the normaliser are Opus-designed areas: this packet fixes the decisions, and Sonnet builds to them |
| Build model | Sonnet (`claude-sonnet-5-5`). If it fails review twice, it goes to Opus |
| Review | A fresh Opus instance that did not build it |
| Tasks | In the platform extensions plan: 09.6 (section 3, migration and `DbSource`), 09.7 (case tests, written first), 09.8 (the normaliser, by a different instance from 09.7), 09.9 (sections 5 and 6) and 09.10 (section 7) |
| App folder | `prototypes/delivery-intelligence` |
| Depends on | Phase 1 passed review (the migration builds on `0000`). Packets 2.1 and 2.2 merged into the working tree |

## 1. Goal

1. **Migration `0001`.** It adds the `raw` schema, the sync control tables, and the columns that real Jira and PTS data need.
2. **`normaliseJira`.** The normaliser, built test-first to `/delivery/phase-2/normaliser-cases.md`. Write the tests first, one per case, and see them fail before writing the code.
3. **`runJiraSync`.** Fetch through the client, write `raw`, normalise, upsert `core`, and record one `sync_run`. Three modes: `backfill`, `incremental` and `reconcile`.
4. **A command-line entry point** for the gate run in packet 2.5.

Webhooks are not in this packet. They need a public endpoint, which is platform work.

## 2. Files you may touch

Create:

- `lib/db/schema/raw.ts`
- `lib/db/migrations/0001_*` (generated)
- `lib/sync/jira/normalise.ts` and any helpers under `lib/sync/jira/normalise/`
- `lib/sync/jira/normalise.test.ts`, which holds the case tests
- `lib/sync/jira/run.ts`
- `lib/sync/jira/run.test.ts`
- `lib/db/upsert.ts`
- `lib/db/upsert.test.ts`
- `scripts/jira-sync.mjs`
- `/delivery/phase-2/build-report-2.3.md`

Edit:

- `lib/db/schema/core.ts`, `sync.ts`, `enums.ts` and `index.ts`, for the changes in section 3 only
- `lib/db/source.ts`, for section 3.4 only
- `lib/config/jira.ts`, for status-map entries only, if the cases need them
- `package.json`, to add the scripts `sync:jira` and `sync:jira:dry`

## 3. Schema changes (migration 0001)

### 3.1 New `raw` schema

The tables are as in the spec's `raw` table.

- **`raw.jira_issue`:**
  - `jira_id bigint` primary key.
  - `key`, `project_key`, `issue_type`.
  - `updated timestamptz`.
  - `payload jsonb`.
  - `payload_hash text`: the sha256 of the canonical JSON, with keys sorted.
  - `fetched_at`.
  - `deleted_at`.
- **`raw.jira_changelog`:** `history_id bigint` primary key, `issue_id bigint`, `author_account_id`, `created`, `items jsonb`.
- **`raw.jira_issue_link`:** `link_id bigint` primary key, `type`, `inward_issue_id`, `outward_issue_id`.
- **`raw.jira_sprint`:** `sprint_id bigint` primary key, `board_id`, `name`, `state`, `start`, `end`.
- **`raw.jira_user`:** `account_id` primary key, `display_name`, `account_type`, `active`, `email` (nullable; Jira hides it unless the user allows it).
- **`raw.portfolio_import`:**
  - `id uuid` primary key.
  - `extract_id`, `file`, `row_number`.
  - `row jsonb`: the raw strings.
  - `error jsonb` (nullable).
  - `sync_run_id`.
  - The spec's partial index on `(extract_id) WHERE error IS NOT NULL`.
- **Indexes** from the spec: `raw.jira_issue (project_key, updated)` and `raw.jira_changelog (issue_id, created)`.

### 3.2 `sync` schema

- **`sync.sync_run`.** Add:
  - `source` (`row_source`).
  - `mode`: a new enum `sync_mode` with `seed`, `backfill`, `incremental`, `reconcile` and `import`.
  - `started_at`.
  - `counts jsonb`.
  - `errors jsonb`.
  - `findings jsonb`.
  - `as_of timestamptz` (nullable): the extract's `as_of` for CSV runs, the run start for Jira runs.
  - `extract_id` (nullable).
  - `snapshot_id` becomes nullable: Jira and CSV runs have no synthetic snapshot.
  - Two new `sync_status` values: `paused` and `rejected`.
  - Existing rows take `mode 'seed'`, so phase 1's writer does not change.
  - A `running` row is written when a run starts, so `finished_at` becomes nullable, with a check that only a `running` row may leave it null. `record_count` and `position` default to 0. (Added 19 December 2026, after the 09.6 build.)
- **`sync.sync_cursor`:** `project_key` primary key, `last_updated timestamptz`.
- **`sync.field_map`:** `(site, logical_name)` primary key, `field_id`, `field_name`, `resolved_at`. `site` is the cloud id.
- **`sync.status_map`:** `(site, workflow, status_id)` primary key, `status_name`, `maps_to`, `resolved_at`. The workflow is part of the key because workflows share statuses: one Jira status, `Closed`, ends a PDLC run, a RAID item and a defect, and means something different in each. (Corrected 19 December 2026.)

### 3.3 `core` changes

1. **New `core.investment_request_link`** (for packet 2.4):
   - Columns: `ir_id` (FK `investment_request`), `target_type`, `target_ref`, `source`, `synced_at` and `deleted_at`.
   - A unique index on `(target_type, target_ref) WHERE deleted_at IS NULL`.
2. **New `core.reported_status`** (for packet 2.4):
   - Columns:
     - `target_type`, `target_ref`, `period_end date`.
     - `rag`, `commentary`, `forecast_end`.
     - `reported_by_id` (FK `person`, nullable) and `reported_by_email`.
     - `reported_at`, `extract_id`.
   - Primary key `(target_type, target_ref, period_end)`.
3. **`person.email`:** text, nullable, lower case, unique where not null.
4. **Nullable columns.** These become nullable, because real data can leave them empty and the cases keep invalid values as null:
   - `deliverable`: `investment_request_id`, `reported_rag`, `reported_at`, `template`, `risk_tier`, `pod_id`, `owner_id`, `planned_start`, `planned_end`.
   - `pm_node`: `investment_request_id`, `reported_rag`, `reported_at`, `owner_id`, `planned_start`, `planned_end`.
   - `investment_request`: `owner_id`, `theme`.
   - `outcome`: `due_date`, `acceptance_owner_id`.
   - `raid_item`: `severity`. `dependency`: `need_by`. A newly raised risk or request has neither yet, and leaving it out of the app would hide it. (Added 19 December 2026.)

   Every check constraint stays as it is. If the builder finds another column the cases need relaxed, it stops and asks in the build report rather than relaxing it.
5. **`deliverable.summary` and `reported_commentary`** default to `''` (Jira descriptions are often empty).
6. **`position` on entity tables is no longer unique.** Phase 1 put a non-deferrable `UNIQUE(position)` on every entity table (for example `core.ts:442`). Jira rows written next to synthetic rows would collide on it. Drop those unique constraints on entity tables. Child tables keep their `(parent, position)` keys. The normaliser sets an entity row's `position` from its index in the output's sorted order (N80), and `DbSource` orders by `(position, id)` so equal positions still read in a fixed order.
7. **Where the directory comes from** (review of 2.1, F5). The normaliser's directory maps Jira values to app records, but phase 1 has nowhere to keep two of them. Add `pod.jira_option` (text, unique where not null: the Pod select option's value) and `agent_identity.account_id` (text, unique where not null: the Jira app account). The run builds the directory from `person.account_id` and these two columns. (Corrected 20 December 2026: nothing is put in a default hub, see C4.) Packet 2.1's `directory.json` uses the same names (`accountId`, `jiraOption`).

8. **Added after the review of 09.6** (19 December 2026):
   - `deliverable.ref` is unique among live rows only, so a Deliverable ID can be used again after its first issue is deleted.
   - `raw.jira_changelog` keeps `author_account_type` (nullable), so a removed bot is never taken for a person.
   - Check constraints: the allowed `target_type` values on both feed tables, and commentary on every red or amber `reported_status`.
   - `sync_run` is indexed on `(source, finished_at DESC)` for succeeded runs, and `DbSource` reads only the newest run per source and only the columns it needs.
   - The full-replace writer also clears `sync_cursor`, `field_map` and `status_map`.

### 3.4 What the change must not break, and the `DbSource` changes it needs

- The phase 1 contract test still passes: the synthetic book has every value. One expected value changes, in "does not return soft-deleted rows": it soft-deletes evidence that a stage lists, and item 3 below now drops that id from the stage. Nothing else in that file changes. (Corrected 19 December 2026.)
- `DbSource` changes in three ways only (phase 1 review, findings M2 and M3):
  1. **Nulls.** It refuses a row that holds null in a column the app's type does not allow. The error names the table, the column and the row id, and no partial snapshot is returned. Today such nulls pass through silently. Test it with one Jira-shaped row.
  2. **No snapshot row.** A database loaded only by Jira and CSV runs has no `sync.snapshot` row. `DbSource` then builds `meta` from the latest succeeded `sync_run` per source: `sourceKind 'jira'`, `generatedAt` and `asOf` from that run, and freshness from every source's latest succeeded run. The hero and workflow deliverable ids are the first deliverable by ref, or an empty string when there are none (the type needs a string). Test both paths.
  3. **References to soft-deleted rows.** Where a column has an FK, a reference to a soft-deleted row is dropped: a stage's `evidenceIds`, a pod's `memberIds`, a milestone's `outcomeIds`. References without an FK stay as they are, because rules such as R14 report them. Test it with one soft-deleted evidence record listed on a stage.

## 4. The normaliser

- **Signature and fixtures.** It is in the case file. Its input types come from `lib/sync/jira/types.ts` (packet 2.1), and its output rows are Drizzle insert types (`typeof deliverable.$inferInsert` and so on), so the output can only hold what the schema allows.
- **Purity.** No I/O, no `Date.now()`, no randomness. The run date comes in on the input, as `runAt`.
- **Determinism.** Every output array is sorted by its key (N80, N81).
- **Wording.** Errors and findings use the codes in the case file, and their messages are full sentences naming the issue key. The gate pack will quote them.
- **Status map.** It is built at run start from `GET /status` and the config's PDLC status names, and it is written to `sync.status_map`. Domain statuses (RAID, Dependency, Milestone, Review, Criterion) map through the `mapsTo` in `WORKFLOWS`. A status with no mapping raises `DQ3` on the first issue that uses it. Names match in any case. When a status the template requires is not on the site, the run fails and names it. (Added 20 December 2026, M1.)

## 5. The upsert writer (`lib/db/upsert.ts`)

`upsertJiraRows(db, output, { runId, mode, now })`, in one transaction per run:

**Order** (corrected 19 December 2026). Soft-deletes (step 5) run before the upserts, so a Deliverable ID or Epic that moves to another row is free when the new row arrives.

**Rows the normaliser stops writing.** Every run normalises all raw rows of its projects, so a live `jira` row in those projects whose id is not in the output is soft-deleted too (a milestone whose date was cleared, a deliverable whose ID became a duplicate). A soft-deleted deliverable takes its outcomes, criteria, RAID items, dependencies, milestones, evidence and PDLC run with it, and its child rows are deleted. People and sprints are never deleted this way. `deliverable_epic` rows are deleted by `epic_key` before the insert. The reconcile guard below counts issues missing from Jira. These rows have a guard of their own, in every mode (added 20 December 2026, M1). When a run would hide more than 5 and more than 10% of the live rows of one core table in its projects, although their issues are still live in `raw`, it is `paused`: it lists the records and writes nothing to `core` or `raw`. Rows that go because their deliverable was deleted in Jira do not count. Below that limit, each deliverable retired this way is a finding that names it.

**Reference data.** Before the first person is written, the run upserts hubs, pods and portfolios from config, so a database without the sample book works. `person.email` comes from `raw.jira_user.email`, in lower case; when two accounts share one email, neither gets it, and the run records finding `email-shared`.

1. **Key changes first.** Apply `keyChanges` (N40) together, so that two issues can swap keys, by updating every column that refers to an old key. Where another issue now has a key, the old holder gives up its `work_item.key`, `raid_item.key` or `outcome.ref`. An issue in `raw` whose key came back under a new id is marked deleted. (Changed 20 December 2026, S5.)
2. **Entity rows.** Upsert by `jira_id`. Set `synced_at = now` and `deleted_at = null` (an issue can come back).
3. **Columns.** Write only the columns the normaliser owns. Never write `investment_request_id`, `reported_rag` or `reported_at` (column ownership, in the case file). Leave `reported_commentary` and `reported_forecast_end` alone when `reported_status` holds a row for the deliverable's ref; otherwise they take Jira's values. After the upsert, the reported columns are set again from the stored history of the present ref only. `reported_rag` and `reported_at` are cleared when that ref has no history. (Changed 20 December 2026, M2.)
4. **Child rows of each upserted parent** (`deliverable_epic`, `deliverable_hub`, `deliverable_core_seat`, `milestone_*`, the PDLC child tables) are deleted and re-inserted, as phase 1 does.
5. **Reconcile only.** Set `deleted_at = now` on every `jira` row of the run's projects whose `jira_id` is not in `inScopeJiraIds`. **Guard first** (added 19 December 2026): a permission taken away from the sync account looks exactly like deletion, and the client cannot tell them apart.
   - An empty list fails the run.
   - When a project would lose every issue, or more than 5 issues and more than 10% of its live ones (`maxDeletionShare` in `lib/config/jira.ts`), the run is `paused`: it lists the keys per project and writes nothing to core.
   - `--confirm-deletions <run id>` runs the same mode again and allows only the records that paused run listed. It works for the pause on hidden rows too, in every mode.
6. **Run record.** Write the `sync_run` row with counts, errors and findings, and in incremental mode advance `sync_cursor`.

Tests, against Postgres (they skip without `DATABASE_URL`, as in phase 1):

- Upserting the same output twice changes nothing: same row counts and `synced_at` moves.
- The N40 key change.
- Reconcile soft-deletes a missing issue and its child rows disappear from reads, and the issue coming back clears `deleted_at`.
- The reconcile guard: an empty list fails; a project losing 6 of 20 issues pauses and changes nothing; confirming that run deletes exactly those six; 5 of 20 goes through; a project losing all its issues pauses.
- One issue id twice in a run's input gives one row and no Postgres error.
- A synthetic row (`source 'synthetic'`) is never touched by a Jira upsert or reconcile. Use synthetic refs other than TD-1001, TD-1002 and TD-1005, which the fixtures use.
- A Deliverable ID reused after a delete, two deliverables swapping IDs, an Epic moving to another deliverable, a milestone that loses its date, and a first run on a database with no sample book.

## 6. The run (`lib/sync/jira/run.ts`)

`runJiraSync({ db, client, config, mode, projectKeys, boardIds, now })`:

1. **Start.** Take a Postgres advisory lock for the Jira sync, so two runs never overlap (one request can wait longer than the 15-minute poll). If it is taken, stop and say so; write nothing. With the lock held, any earlier Jira run still marked `running` was interrupted: mark it `failed`. Then insert a `sync_run` with status `running`.
2. **Field map.** Call `fields()` and resolve the field map. Missing or ambiguous fields fail the run: status `failed`, and the errors list every field. Absent built-in fields are recorded in `findings` with code `field-absent`, and the run goes on.
3. **Status map.** Call `statuses()` and build it.
4. **Search.**
   - **The query.** `project in ("KEY", …)`, with every key quoted, then:
     - Backfill: `ORDER BY updated ASC`.
     - Incremental: one clause for each project, `(project = "KEY" AND updated >= "-Nm")`, joined with `OR`. The date is relative, so no time zone matters. N is the minutes from the project's cursor to the start of the run, rounded up, plus `overlapMinutes`. A cursor later than the start gives the overlap only. A project without a cursor is read in full. If Jira answers so late that the relative date no longer reaches the cursor, the run fails. (Changed 20 December 2026, M3 and S8.)
     - Reconcile: `idsInScope`.
   - **Fields.** Ask for the explicit field list from the field map plus the system fields. Never `*all`.
   - **Raw rows.** Upsert `raw.jira_issue` page by page, by `jira_id`. When the `payload_hash` is unchanged, update only `fetched_at`.
5. **Changelogs.** For every Tech Deliverable, Outcome, Acceptance Criterion and PDLC Review in this run's issues, fetch changelogs, then upsert `raw.jira_changelog`.
6. **Sprints and users.** Fetch sprints for each board, then users for every account id seen. Upsert the `raw` tables. When Jira returns no users, or no sprints for a board we hold sprints for, keep what is stored and add a finding.
7. **Normalise.** Normalise the raw rows of the run's projects (all of them, not only this page) and upsert core. This holds in incremental mode too: an Epic joins its deliverable by Deliverable ID, not by parent, so a smaller set would miss joins and duplicates.
8. **Finish.**
   - On success, `sync_run` gets status `succeeded`, with counts, errors and findings.
   - Any error gives status `failed` and leaves core untouched, so the last good data stays. A `JiraError` is recorded with its class and message. Anything else is a bug: record its class and "unexpected error" only, then throw it again.
   - The cursor moves only here, after everything is written. It is never later than the start of the run. A project with no issues gets a cursor at the start of the run.

Test it with the fake-`fetch` client from 2.2 serving the 2.1 fixtures, against Postgres:

- A backfill gives the counts in the fixture README.
- An incremental run after changing one fixture issue writes one changed raw row.
- A 429 five times gives a `failed` run and leaves core unchanged. So does a `200` without an `issues` array on page 2.
- A second run started while one holds the lock writes nothing, and a run left `running` by a crash is marked `failed` by the next.

## 7. The command line (`scripts/jira-sync.mjs`)

- **`npm run sync:jira -- --mode backfill|incremental|reconcile`.** It reads the environment through `lib/sync/jira/env.ts` and `DATABASE_URL`, then prints a summary: run id, status, counts per table, error count by code, and finding count by code.
- **`--json <file>`.** Writes the full counts, errors and findings to the file named.
- **`npm run sync:jira:dry`.** Runs fetch and normalise without a database, and prints the same summary. The user can try it against the sandbox before any write.
- **No token argument.** It refuses to run if a `--token`-style argument is given: secrets come from the environment only.

## 8. Definition of done

- Every case N01 to N82 and every convention C1 to C22 has a passing test named by its id. The build report lists any case the builder believes is wrong, with the reason. Do not change a case on your own.
- `npm run db:up && npm run db:migrate && npm run test:db` passes. The phase 1 contract test still passes, with only the one expected value in section 3.4 changed.
- `npm test`, `typecheck`, `lint` and `build` pass with no database. Running `db:generate` produces no new migration.
- No file in `app/`, `components/`, `lib/store`, `lib/engine` or `lib/agents` imports `lib/sync` or `lib/db`.
- No network in any test.
- The build report is written. Do not commit or push.
