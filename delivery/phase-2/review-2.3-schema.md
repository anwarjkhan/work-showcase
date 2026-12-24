# Review 2.3 (section 3): migration 0001 and the DbSource changes

Reviewer: Opus, independent (did not build it). Task 09.6, branch `build/09.6` at `fe9bfa5`. Reviewed against `packet-2.3-normaliser-and-sync.md`, `packet-2.4-csv-importer.md`, `normaliser-cases.md` and `build-report-2.3-schema.md`. I also read the newer case conventions C1 to C14 on `phase-2-read-sync` (`f679c7f`), which this branch does not have yet. No file changed except this one.

## Verdict: PASS WITH FIXES

The builder did what the packet asked. Every item of section 3 is there with the right type, the migration is safe on an empty database and on one with data, and `DbSource` refuses nulls as specified. Most of the findings are gaps in the packet or the cases, not build errors.

- **Before merging:** change one constraint in `0001` (F1), along with the known `status_map` key (F2), and decide one point with packet 2.4 (F3).
- **Before the normaliser and the writer are built:** correct the cases and packet text in F4 to F9. Case N37 as written makes the database refuse the fixture book.

Paths are under `prototypes/delivery-intelligence/` unless they start with `delivery/`.

## Must fix before merging (changes migration 0001)

**F1 (high). `deliverable.ref` is unique across soft-deleted rows too.** `lib/db/schema/core.ts:263`.

- **What fails:** TD-1001's issue is deleted in Jira and reconcile sets `deleted_at`. Another issue then holds TD-1001: a new one, or the duplicate from N21. Its insert is refused by `deliverable_ref_unique`. The writer uses one transaction per run, so every later run fails until someone edits the database by hand.
- **Also fails:** two live deliverables that swap their Deliverable IDs between runs.
- **Fix:** replace `.unique()` with a partial unique index, `uniqueIndex('deliverable_ref_live_uq').on(t.ref).where(live)`, as `investment_request_link` already has.
- **Checked on a scratch database:** delete and recreate is then accepted, and two live rows with one ref are still refused. The swap works if the writer marks the run's deliverables deleted before it upserts them.
- **The writer needs one change with it** (packet 2.3 section 5): do the reconcile soft-delete (step 5) before the upsert (step 2). Otherwise the old row is still live when the new one is inserted.
- `investment_request.ref` can stay as it is, because packet 2.4 upserts by it. `outcome.ref` and `raid_item.key` hold issue keys, which Jira does not reuse.

**F2 (known). `sync.status_map` is keyed `(site, status_id)`.** `lib/db/schema/sync.ts:90`. It should be `(site, workflow, status_id)`. The packet was wrong and is already corrected on `phase-2-read-sync`. Listed here so it goes in with F1.

**F3 (decision). Packet 2.4 writes two columns that `pm_node` does not have.** Step 6 sets `reported_commentary` and `reported_forecast_end` "on its `deliverable` or `pm_node`". `pm_node` (`core.ts:237`) has neither, and the app's `PmNode` type has no field for them. Suggested fix: correct the packet so that a `pm_node` takes only `reported_rag` and `reported_at`. `core.reported_status` keeps the words and the forecast. If screens will need them, add both columns now.

When `0001` is regenerated:

- The last statement, the `UPDATE` of `started_at`, is written by hand and must be added again. No test notices if it is missing (F12).
- Any database already migrated with the old `0001` must be dropped and recreated. Drizzle's migrator compares timestamps only, so it would run the new file on top of the old one.

## Must fix before the next tasks (cases and packet text, not this code)

**F4 (high, affects 09.7 and 09.8 now). Case N37 contradicts the database.** N37 wants `accepted_by_id = null` while "the criterion state still follows its status", which means `accepted`. `acceptance_criterion_state_ck` (`core.ts:436`) refuses that row. The fixture book holds exactly this case (DEMO-47), so a backfill of the fixtures would fail as a whole. Fix: write the criterion as `open` with error `agent-cannot-accept`, as N63 does. The check is right and should stay.

**F5 (high). C6 covers empty NOT NULL columns, but not the other constraints.** Each state below is possible in a real site, no case covers it, and I confirmed that the database refuses the row. One such row fails the whole run.

| State in Jira | Refused by | Suggested rule |
|---|---|---|
| Governance Mode Advice set with no changelog entry, so no person is known. **DEMO-3 in the fixtures is like this** | `deliverable_advice_ck` | Leave the advice out, with an error |
| Governance Mode Advice set, Governance Mode empty | `deliverable_governance_ck` | Same |
| Criterion Accepted with no changelog entry for the move (created or imported that way) | `acceptance_criterion_state_ck` | Write `open`, error `missing-required` |
| Criterion Rejected with no reason, or rejected by an `app` account | `acceptance_criterion_state_ck` | Same |
| Review Returned with no Return Reason | `pdlc_review_decision_reason_ck` | Use N52's constant text |
| Evidence now `pass`, old Evidence Conditions text still there | `evidence_conditions_ck` | Keep conditions only when the result is `conditional` |
| Move by a registered agent (C12). `directory.json` and its type have no `agentId` | `pdlc_move_actor_ck` | Add `agentId` to the fixture directory |
| Review decided by a role that the stage does not require (C10 writes no review row for it) | `pdlc_review_decision_review_fk` | Not written, with an error |
| Milestone `Delivers` link from an Outcome that C7 left out | `milestone_outcome` foreign key | Leave the link out |

A second PDLC Review issue for the same stage and role is also normal, because automation A1 opens a new one each time a stage is re-entered. `pdlc_review` holds one row per stage and role, so the normaliser must merge the decisions.

**F6 (high, for 09.9). A row the normaliser stops writing stays live for ever.** Packet 2.3 section 5 soft-deletes only rows whose `jira_id` left the project. C6, C7, N02, N21, N68 and N71 say "not written" for issues that are still there.

- **Example:** a milestone's due date is cleared. The issue is in scope and the row is not in the output, so the old row stays live with the old date.
- **`pdlc_run` has no `jira_id`,** so the reconcile rule never reaches it. The same goes for `sprint` and `person`.
- **Fix in the packet:** in a run that normalises everything, soft-delete each `jira` row whose id is not in the output. When a deliverable is soft-deleted, do the same to the rows under it.

**F7 (medium, for 09.9). `deliverable_epic.epic_key` is unique, but child rows outlive their deliverable.** `core.ts:315`. Soft-delete TD-1001 and point its Epic at TD-1002: the insert is refused, because the old child row is still there. The constraint is right. The writer should also delete `deliverable_epic` rows by `epic_key` before inserting, and delete the child rows of a deliverable it soft-deletes.

**F8 (medium, for 09.10). The incremental set is too small for the joins.** Section 6 step 7 normalises the fetched issues "plus their parents and children". An Epic joins its Tech Deliverable by Deliverable ID, not by parent, so neither brings in the other. A fetched duplicate of TD-1001 would not see the original, would be written as the first, and would hit the unique index. Simplest fix: always normalise all raw rows of the project. N82 shows that 10,000 stories must take under 2 seconds.

**F9 (medium, for 09.10 and 09.12). Nothing fills the reference tables in a database without the synthetic book.**

- `person.hub_id` needs a `hub` row, and `investment_request.portfolio_id` needs a `portfolio` row. Only `writePortfolio` creates either. The first person of a Jira-only backfill is refused (`person_hub_id_hub_id_fk`).
- `person.email` is what packet 2.4 matches on, and no packet says who writes it. Until that is settled, every PTS email logs `unknown-email`. If it is copied from `raw.jira_user.email`, it must be lower-cased, and two accounts with one email must not fail the run. Both are refused today.

## Can wait (code and tests)

- **F10 (medium). The no-snapshot path reads every succeeded run in full.** `lib/db/source.ts:112` selects all columns, including `errors` and `findings`, to keep one row per source. With 10,000 runs of 100 errors each (about 100 days at one run every 15 minutes), a load went from 96 ms to 1.7 s and used about 148 MB more. Fix: `selectDistinctOn` by `source` with only the needed columns, and the spec's index `sync_run (source, finished_at DESC)`. The current index is on `system`.
- **F11 (medium). The full-replace writer leaves `sync_cursor` behind.** `lib/db/write.ts:23`. The comment says "every table of `core` and `sync`", but `sync_cursor`, `field_map` and `status_map` are not in the list. After `db:seed` on a database with Jira data, `core` has no Jira rows but the cursor stands, so the next incremental run fetches only recent changes. Fix: add the three tables.
- **F12 (medium). Four groups of changes have no test.** The deliberate breaks below show it:
  - 16 of the 19 null checks. Tests reach only `reported_rag`, `due_date` and a deliverable's `investment_request_id`. One table-driven test would cover all 19.
  - Dropping soft-deleted agents, hubs and core-team seats.
  - The five new constraints: one request per target, email unique, email lower case, pod option, agent account. The spec says each rule the database enforces has a test.
  - The migration on a 0000 database that holds data. The builder's proof was a temporary file.
- **F13 (low). Two rules are missing from the feed tables.** `target_type` (`core.ts:361` and `378`) is free text, so `deliverables` is accepted and then never matches anything. The spec also lists "a red or amber reported status carries commentary" among the rules the database enforces, and the table accepts a red status without any. The row checkers catch both today. Two check constraints would be cheap while `0001` is open.
- **F14 (low). `raw.jira_changelog` does not keep the author's account type.** `lib/db/schema/raw.ts:36`. The normaliser needs it to tell a bot from a person (N54, N63). It can come from `raw.jira_user`, except for an account Jira no longer returns. Then a removed app would be read as a former person and could be recorded as accepting a criterion. Suggest a nullable `author_account_type`.

## To confirm (no change needed if intended)

- **C6 hides normal states.** The template lets a RAID item be `Identified` without a severity, and a Dependency be `Requested` without a Need By date. Under C6 a newly raised risk is missing from the app until someone assesses it, and logs an error on each run. If that is not wanted, make `raid_item.severity` and `dependency.need_by` nullable now.
- **A deliverable with no known stage** (created in an unmapped status, or created as Closed with no history) has no `pdlc_stage`. Under C6 and C7 the deliverable and everything under it is left out.
- **Fixture refs clash with the synthetic book.** Both have TD-1001, TD-1002 and TD-1005. The section 5 test "a synthetic row is never touched" needs synthetic rows with other refs, or it fails on the unique index, with or without F1.

## What I checked

**1. Schema against section 3.** Nothing is missing or wrongly typed in 3.1, 3.2 and 3.3, apart from F2, where the code follows the old packet. All 17 entity tables lost their unique `position`, and child tables kept theirs. Bigint ids are exact up to 2^53 − 1. Above that Drizzle's `mode: 'number'` rounds (9007199254740993 read back as …992). Jira ids are far below that, so I accept it.

**2. Migration.** On scratch databases, through Drizzle's migrator:

- 0000 holding the whole synthetic book (857 work items, 6 runs), then 0001: 449 ms, no rows lost, old runs read `seed` and `synthetic` with `started_at = finished_at`, and `DbSource` returned exactly the book.
- Empty to 0001 in one go: works. `paused` and `rejected` are usable afterwards and in the right order.
- Both routes give the same columns, constraints and indexes. A second run does nothing.
- Adding enum values inside the transaction is safe here, because 0001 does not use them. A later migration that uses `paused` must not run in the same batch on a database still at 0000.
- 0000 and its snapshot are unchanged, and `db:generate` finds nothing to do.

**3. DbSource.**

- **Nulls.** All 19 relaxed columns go through `need()` with the right table, column and row id. No nullable column passes through silently. The compiler guards this: I made `raid_item.severity` nullable without adding a `need()`, and typecheck failed at `source.ts:397`.
- **Meta.** Both paths are right, including ignored running, failed and rejected runs.
- **Ordering** is `(position, id)`, or `(position, key)` for work items.
- **Scalar references to soft-deleted rows are still returned. I accept that in `DbSource`.** The contract test requires it, and a scalar cannot be dropped. I ran the engine over 11 books, each with one referenced row missing: none threw. With a deliverable missing, though, it still raised 4 findings (R4, R6, R11) against it, so the rows under it must go too. That belongs in the writer (F6).

**4. Cases and packet 2.4.** I inserted about 50 rows, one per case or likely real state, into a scratch database. The refusals are in F1, F3 to F5, F7 and F9, or are covered by C6 and C8. The rest fit, including N51, N66, N70, a link moving between requests, and a paused run followed by its confirmed run. The importer must write `''`, not null, for an empty objective (IR-1077 in the sample has one) and for a green status without commentary.

**5. Contract test.** Only "does not return soft-deleted rows, and nothing else changes" changed. Its new first assertion stops it passing emptily. The round-trip cases are untouched.

## Deliberate breaks

Each ran all of `lib/db` against its own scratch database, and the file was restored and compared byte for byte afterwards.

| Break | Result |
|---|---|
| `need()` no longer throws | Caught: the two null tests |
| `theme` and `acceptance_owner_id` nulls turned into `''`; `planned_end` reported under the wrong name | **Not caught** (69 pass) |
| Stage `evidenceIds` not filtered | Caught: contract test and the stage evidence test |
| Pod members and milestone outcomes not filtered | Caught: "drops a pod member and a milestone outcome" |
| Agents, hubs and core seats not filtered | **Not caught** (69 pass) |
| No tie-break after `position` | Caught: "equal positions" |
| Any run status counts on the no-snapshot path | Caught: both no-snapshot tests |
| Newest run speaks for the book instead of the Jira run | Caught: "builds meta from the latest succeeded run" |
| `as_of` ignored | Caught: "uses the newest run when no Jira run has succeeded" |
| The two feed tables left out of `DELETE_ORDER` | Caught: 5 tests, and `constraints.test.ts` fails to start |
| `sync_run_finished_ck` removed from the migration | Caught: "refuses a run that is not running" |
| The `UPDATE` removed from the migration | **Not caught** (69 pass) |
| The five new unique and check constraints removed | **Not caught** (69 pass) |
| `deliverable.owner_id` left NOT NULL, and `work_item` keeps its unique `position` | Caught for `owner_id` only |

## Commands and results

Run from the app folder. Database on port 54329.

| Command | Result |
|---|---|
| `npm run test:db` | 4 files, 69 tests passed. Run twice, at the start and at the end, with the same result |
| `npm test` (no `DATABASE_URL`) | 48 files passed, 3 skipped; 759 tests passed, 32 skipped (791) |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run build` (no database) | Passed |
| `npm run db:generate` | "No schema changes, nothing to migrate" |

No test failed on the unmodified code. The numbers match the build report. The scratch databases are dropped, and `delivery_intel_dev` is migrated and freshly seeded (857 work items, 26 deliverables).
