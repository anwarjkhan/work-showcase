# Build report 2.3 (section 3 only): migration 0001 and the DbSource changes

Builder: Sonnet (`claude-sonnet-5-5`), task 09.6. Not committed, not pushed. Worktree `_build/09.6`, branch `build/09.6`.

## What was built

All paths are under `prototypes/delivery-intelligence/`.

- `lib/db/schema/raw.ts` (new): `raw.jira_issue`, `jira_changelog`, `jira_issue_link`, `jira_sprint`, `jira_user`, `portfolio_import`, with the three indexes from the spec (`jira_issue (project_key, updated)`, `jira_changelog (issue_id, created)`, partial `portfolio_import (extract_id) WHERE error IS NOT NULL`). `schema/index.ts` exports it.
- `lib/db/schema/sync.ts`: `sync_run` gains `source`, `mode`, `started_at`, `counts`, `errors`, `findings`, `as_of`, `extract_id`; `snapshot_id` is nullable. New `sync_cursor`, `field_map`, `status_map`.
- `lib/db/schema/enums.ts`: new enum `core.sync_mode` (seed, backfill, incremental, reconcile, import, in `ALL_ENUMS`); `sync_status` gains `paused` and `rejected`.
- `lib/db/schema/core.ts`: new `investment_request_link` and `reported_status`; `person.email` (unique, check that it is lower case); `pod.jira_option` and `agent_identity.account_id` (unique); the nullable columns in 3.3 item 4; `deliverable.summary` and `reported_commentary` default `''`; the `UNIQUE(position)` constraint dropped from all 17 entity tables (child tables keep their `(parent, position)` keys).
- `lib/db/migrations/0001_warm_baron_zemo.sql` plus `meta/0001_snapshot.json` and the journal entry (generated). One hand-added line at the end: `UPDATE sync.sync_run SET started_at = finished_at`, so phase 1 rows do not get the migration time as their start. Migration 0000 is untouched.
- `lib/db/source.ts`: the three changes in 3.4 (below), plus an `id`/`key` tie-break after `position` in the ordering.
- `lib/db/source.test.ts` (new): 10 tests. `contract.test.ts` is unchanged.

### DbSource changes

1. **Nulls.** A helper throws `DbSource: core.<table>.<column> is null on row <id>, but the app needs a value there. No snapshot was returned.` It covers exactly the columns made nullable: `deliverable` (9), `pm_node` (6), `investment_request` (`owner_id`, `theme`), `outcome` (`due_date`, `acceptance_owner_id`). The throw happens during assembly, so nothing partial is returned.
2. **No snapshot row.** With a snapshot, behaviour is as before. Without one, the latest succeeded run per `sync_run.source` gives `freshness` (ordered by source name). `meta.sourceKind` is `'jira'`, `sourceId` is the source of the primary run (the Jira run, else the newest run), `generatedAt` is its `finished_at`, `asOf` is its `as_of` (else `finished_at`) as a UTC date, `seed` is null. **Hero and workflow deliverable ids:** the type needs a string, so both are the first deliverable by ref (numeric-aware compare), or `''` when there are no deliverables. With no snapshot and no succeeded run it still throws a message containing `sync.snapshot is empty`.
3. **Soft-deleted references.** Dropped for list columns that have an FK: stage `evidenceIds`, pod `memberIds` and `agentIdentityIds`, deliverable `hubIds`, milestone `outcomeIds`, and a core-team seat whose person is soft-deleted. References with no FK (for example `work_item.outcome_id`) stay; a test covers that.

## Deviations and why

1. **`contract.test.ts` conflicts with change 3 and now fails.** "does not return soft-deleted rows, and nothing else changes" soft-deletes evidence `ev-1007-tr-04`, which is listed on a stage, and expects that stage's `evidenceIds` to be unchanged. 3.4 item 3 requires the id to be dropped. I did not touch the file. Its expected value needs to filter that id out of the stage `evidenceIds`. This is the only failure.
2. **`write.ts`:** `reportedStatus` and `investmentRequestLink` added to the front of `DELETE_ORDER`. Reason: both have foreign keys to `person` and `investment_request`, so the full-replace writer would fail once packet 2.4 has written rows to them. No other change to `write.ts`.
3. **No other existing test or file needed an edit.** `constraints.test.ts` asserts no position constraint, so it passed unchanged.
4. **`investment_request_link` has no `id` column.** The primary key is `(ir_id, target_type, target_ref)`, and the packet's partial unique index on `(target_type, target_ref) WHERE deleted_at IS NULL` is separate. `target_type` and `target_ref` are plain text (no enum, no check).
5. **`reported_status`:** `rag` is not null and uses `core.rag_status`; `commentary`, `forecast_end` and `reported_by_id` are nullable; `reported_by_email`, `reported_at` and `extract_id` are not null. These are my choices from the 2.1 record type; the packet did not give nullability.
6. **`raw.portfolio_import.sync_run_id`** is `uuid NOT NULL` with no foreign key, so `writePortfolio` (which deletes all `sync_run` rows) cannot be blocked by imported rows. `raw.jira_changelog.author_account_id` and `raw.jira_sprint.start/end` are nullable (system users, future sprints).
7. **New `sync_run` columns:** `source` defaults `'synthetic'`, `mode` defaults `'seed'`, `started_at` defaults `now()`, `counts` defaults `{}`, `errors` and `findings` default `[]`, all not null, so `write.ts` and the contract test needed no change. `sync_mode` lives in the `core` schema like every other enum.
8. **Entity ordering** now `(position, id)`, and `(position, key)` for `work_item`.

## Columns I think also need relaxing (not changed)

On `sync.sync_run`, a `running` row is inserted at run start (packet 2.3 section 6, step 1), but these are still not null:

- `finished_at` (no value until the run ends),
- `record_count`,
- `position` (also part of `unique(snapshot_id, position)`; with a null snapshot the unique never fires, but Jira and CSV runs have no meaningful position).

Suggest: `finished_at` and `record_count` nullable (or give `record_count` a default of 0), and `position` nullable or defaulted. The DbSource query for the no-snapshot path only reads succeeded runs, so it is unaffected. Also: a deliverable's `pod_id`, `owner_id` and similar scalar FKs that point at a soft-deleted row are still returned (the packet limits change 3 to references where dropping is possible; a scalar cannot be dropped).

## Open questions

1. Confirm the `contract.test.ts` fix in deviation 1 (or accept that `evidenceIds` keeps soft-deleted ids; then change 3 is dropped for that column).
2. Confirm `investment_request_link` needs no surrogate key.
3. Hero and workflow ids of `''` for an empty Jira-only book: acceptable, or should `DbSource` throw?

## Commands and results

Run from `prototypes/delivery-intelligence`. Database: Postgres 16 on port 54329 (`DI_DB_PORT=54329`, `DATABASE_URL=postgres://di:di@localhost:54329/delivery_intel_dev`). `db:migrate` was not used (Node 26 loader bug, per the orchestrator).

| Command | Result |
|---|---|
| `npm run test:db` | 4 files; 65 passed, 1 failed (66). The failure is the `contract.test.ts` case in deviation 1. `source.test.ts` 10/10, `constraints.test.ts` and `enums.test.ts` pass |
| `npm test` (no `DATABASE_URL`) | 48 files passed, 3 skipped; 758 tests passed, 30 skipped (788) |
| `npm run typecheck` | passed |
| `npm run lint` | passed, no output |
| `npm run build` (no database) | passed |
| `npm run db:generate` | "No schema changes, nothing to migrate" (after 0001 was generated) |
| `npx tsc --noEmit --erasableSyntaxOnly` | only the three known files: `random.ts`, `source.ts(79)` (DbSource constructor, left alone), `canvas.ts` |

One `npm run test:db` run made without `DATABASE_URL` and `DI_DB_PORT` in that shell failed all 4 files with "Cannot read properties of undefined (reading 'config')" and 0 tests; rerun alone with the environment set, it ran normally. A direct `npx vitest` call also failed once with "failed to find the current suite"; `node node_modules/vitest/vitest.mjs` worked.

### Migration proof (method: drizzle's migrator from a throwaway vitest file, not psql)

A temporary test (deleted after) used a scratch database `delivery_intel_scratch` in the container, dropped afterwards:

- **At 0000 with data:** migrated with only 0000, inserted 2 hubs, a snapshot and a phase 1 `sync_run`, then applied the full folder. The old run came out as `mode 'seed'`, `source 'synthetic'`, `started_at = finished_at`, `counts {}`; both hubs survived and could then share a position; a `sync_run` with a null snapshot and status `paused` inserted; `writePortfolio` of the default synthetic book followed by `DbSource.load()` was strictly equal to the source.
- **Empty database straight to 0001:** 6 `raw` tables present, `sync_status` labels in the right order, `writePortfolio` of the default book succeeded.

Both passed (2 tests). The dev database was left migrated to 0001 with the synthetic book loaded.

## Round 2 (after the coordinator's decisions)

This section replaces the earlier statements that conflict with it (the one failing test, the open `sync_run` columns, the migration file name and the test counts).

1. **Contract test.** In `lib/db/contract.test.ts`, only the case "does not return soft-deleted rows, and nothing else changes" changed: it first asserts the soft-deleted evidence id is listed on a stage, and its expected `pdlcRuns` has that id filtered out of every stage's `evidenceIds`. It passes.
2. **`sync_run`.** `finished_at` is nullable with check `sync_run_finished_ck` (`finished_at IS NOT NULL OR status = 'running'`); `record_count` and `position` default to 0. Migration 0001 was regenerated (not a 0002): the journal entry and snapshot were rebuilt, and the file is now `lib/db/migrations/0001_parallel_tenebrous.sql`. The `UPDATE sync.sync_run SET started_at = finished_at` is still its last statement and ran in the 0000-with-data proof. `DbSource` reads the finish time through `need('sync.sync_run', 'finished_at', ...)`, no cast.
3. **New tests in `source.test.ts`** (now 13): a running run with no `finished_at` inserts with `record_count` and `position` 0; succeeded, failed, paused and rejected runs without it are refused with `sync_run_finished_ck`; a newer running run (null `finished_at`) and a newer failed run are ignored by the no-snapshot path; the full-replace writer clears `investment_request_link` and `reported_status` rows (this covers the `DELETE_ORDER` change).
4. Accepted as built: no surrogate key on `investment_request_link`, `''` hero and workflow ids for an empty book, `reported_status` nullability, no foreign key on `portfolio_import.sync_run_id`, the `DELETE_ORDER` change.

### Round 2 results

Database on port 54329. `delivery_intel_dev` was dropped and recreated inside the container (container and volume kept), then `npm run db:migrate` and `npm run db:seed` ran (857 work items, 26 deliverables).

| Command | Result |
|---|---|
| `npm run test:db` | 4 files passed; 69 tests passed, 0 failed |
| `npm test` (no `DATABASE_URL`) | 48 files passed, 3 skipped; 759 tests passed, 32 skipped (791) |
| `npm run typecheck` | passed |
| `npm run lint` | passed |
| `npm run build` (no database) | passed |
| `npm run db:generate` | "No schema changes, nothing to migrate" |

Migration proof repeated with drizzle's migrator in a temporary vitest file (deleted afterwards) on the scratch database `delivery_intel_scratch` (dropped afterwards): 0000 with data (2 hubs, a snapshot, a phase 1 run) then the regenerated 0001, with the old run reading `mode 'seed'`, `source 'synthetic'`, `started_at = finished_at`, a running run with no finish time inserting, and a full seed plus `DbSource` round trip strictly equal; and an empty database straight to 0001. Both passed (2 tests).

## Round 3 (after the Opus review, `review-2.3-schema.md`)

Migration 0001 was regenerated again (still not a 0002) as `0001_dazzling_blue_shield.sql`, with the hand-written `UPDATE sync.sync_run SET started_at = finished_at` added back as its last statement. `delivery_intel_dev` was dropped and recreated in the container, then migrated and seeded with `npm run db:migrate` and `npm run db:seed`.

### Changes

1. **F1.** `deliverable.ref` is unique among live rows only (`deliverable_ref_live_uq`, partial index) instead of a plain unique constraint.
2. **F2.** `sync.status_map` key is `(site, workflow, status_id)`.
3. **Packet 3.3 item 4.** `raid_item.severity` and `dependency.need_by` are nullable; `DbSource` refuses a null in either with `need()`.
4. **Packet 3.3 item 8.**
   - `raw.jira_changelog.author_account_type` (nullable).
   - `investment_request_link_target_type_ck`, `reported_status_target_type_ck` and `reported_status_commentary_ck` (red or amber needs non-blank commentary).
   - Index `sync_run_source_finished_idx` on `(source, finished_at DESC)` for succeeded runs (the older `system` index stays).
   - F10: the no-snapshot path uses `SELECT DISTINCT ON (source)` with only `id, source, system, finished_at, record_count, as_of`; the snapshot path reads the same columns.
5. **F11.** The full-replace writer also deletes `sync_cursor`, `field_map` and `status_map`.

### Tests (all new or extended; `contract.test.ts` untouched this round)

- `source.test.ts` (now 14 tests): one table-driven test over all 21 null checks (each column is nulled on the first row, the error text is checked, the value is restored, and the book then reads back equal); soft-deleted agent identities, hubs and core-team seats are dropped.
- `schema.test.ts` (new, 10 tests): one live request per target and the target types; reported-status target types, commentary on red and amber, one row per period; email unique and lower case; pod option and agent account unique; `deliverable.ref` unique among live rows only; `position` no longer unique on entity tables (and only three child-table position keys remain); null `severity` and `need_by` accepted; `status_map` key; `author_account_type` optional; the new `sync_run` index; the writer clearing the three sync tables.
- `migration.test.ts` (new, 2 tests): takes a database at 0000 holding data (hubs, a snapshot, two runs) to 0001 on its own scratch database (named from the process id, dropped afterwards, skipped without `DATABASE_URL`), checking rows kept, `mode 'seed'`, `source 'synthetic'`, `started_at = finished_at`, defaults, a second run doing nothing and a full load plus `DbSource` round trip; and an empty database straight to 0001.
- The advisory-lock wait in my two locked test files has a 300 s timeout (the other files keep 60 s).

### The reviewer's breaks, redone

Each ran all of `lib/db`; the file was restored and compared byte for byte afterwards. Migration breaks ran against a fresh scratch database `di_break` (dropped).

| Break | Caught by |
|---|---|
| `theme` and `acceptance_owner_id` nulls turned into `''`; `planned_end` reported under the wrong name | the 21-column null test |
| Agents, hubs and core seats not filtered | "drops a pod agent identity, a deliverable hub and a core-team seat" |
| The `UPDATE` removed from the migration | `migration.test.ts` (0000 with data) |
| The five unique and check constraints removed | three tests in `schema.test.ts` |
| `deliverable.owner_id` left NOT NULL, and `work_item` keeping its unique `position` (half-caught before) | the 21-column test, the Jira-shaped null test, and "position is no longer unique" |

### Results

| Command | Result |
|---|---|
| `npm run test:db` | 6 files passed; 84 tests passed |
| `npm test` (no `DATABASE_URL`) | 51 files passed, 5 skipped; 971 tests passed, 47 skipped (1018) |
| `npm run typecheck` | passed |
| `npm run lint` | passed |
| `npm run build` (no database) | passed |
| `npm run db:generate` | "No schema changes, nothing to migrate" |

### Open

- The reviewer's F3 to F9 (packet and case text, writer behaviour for later tasks) are not part of this task and were not touched.
- A scalar reference to a soft-deleted row is still returned by `DbSource` (accepted in review).
