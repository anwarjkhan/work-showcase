# Build report 13.1: restricted issue handling

Branch `build/13.1`, built on `a90a805` (12.1 merged). Packet: [packet-12-13-live-sync.md](packet-12-13-live-sync.md), section 6 in full, the 13.1 row of section 7 (migration `restricted_issues`), cases R01 to R33. Decision 21 (who may release a hold) is built as the packet says: the deliverable's product manager (the gate-role seat holder) or `SYNC_PRODUCT_OWNER` may release any role's held slot, with a named person and a reason, append-only.

## What was built

- **`lib/sync/jira/restricted.ts`** (imports only `./errors` and types, R26): `projectScope`, `idScope` (at most 100 ids), `openOnly(scope, order)` which brackets the scope and appends ` AND level is EMPTY`, `restrictedQuery(allProjectKeys)` (`project in (...) AND level is not EMPTY`), `SECURITY_FIELD`, `isRestricted`, the in-memory `Tokens`, `REFERENCE_FIELDS = ['deliverableId', 'outcomeId']`, `reduceIssue`, `keepHistory`, `scrubNotices` and `messageFor`.
- **Run (`lib/sync/jira/run.ts`)**: a new `prepare()` step. It checks the site, reads the fields (and stops with "This Jira site does not report security levels. The sync does not run without them." when there is no `security` field) and the statuses. Then it asks the restricted query over `allProjectKeys`, with only the fields `id`, `key`, `security` and the Deliverable ID. It collects the tokens, including older keys from the stored `Key` history items. After that comes the purge transaction on the data connection: writer lock, `purgeRestricted`, and `assertProjectLocks` before it commits. Then comes the main data transaction.
  - Every search goes through `openOnly`, and the reconcile id list through `idScope` plus `openOnly`.
  - Every page and id list is checked again on arrival.
  - `reduceIssue` runs on every issue before it is written, and `keepHistory` on every changelog.
  - Held slots are passed to the normaliser.
  - With `purgeDeleted`, a reconcile purges instead of marking deleted, after `checkRetirements`.
  - Findings and errors are scrubbed before the final status and on the failure path. The dry run filters and reduces the same way.
- **`LEVEL_REFUSED`**: when Jira answers 400 to a query that names `level`, the run fails with: "Jira refused a search that names the field level (400). This Jira site may have no issue security, and Jira then refuses level in a query. The sync only asks for issues with no security level and never searches without that filter, so the run stopped. Ask the Jira administrator whether issue security is enabled." No query without the filter is ever sent (R12).
- **`lib/sync/jira/purge.ts`**: `purgeRestricted` runs steps 0 to 8.
  - Step 0 runs once and is recorded by the `reduce-v1` marker.
  - Next come the held slots, then the deletes in the packet's order, then clearing the places other rows name a purged issue.
  - Step 5 is a payload scan (`LIKE`) limited to the ids and keys purged in this run, in batches of 500.
  - Past runs' findings and errors are scrubbed (except a run that is still `running`).
  - Last, `sync.withheld_ref` gets the sha256 hashes.
  - `PURGED_BY_JIRA_ID` lists every `core` table with a `jira_id` column. R27 reads the schema and checks it.
- **Held slots**: `lib/sync/jira/normalise/held.ts` lowers a held review (no reviewer, no decision above the shown state) and a held work product (no owner, no link). `pdlc.ts` and `work-products.ts` call it last. Normaliser cases N83 to N87 were added to `delivery/phase-2/normaliser-cases.md`, section H.
- **Release**: `lib/sync/jira/held.ts` (`listHolds`, `releaseHold`) and `scripts/sync-held.mjs` (`npm run sync:held`, and `-- --release <ref> <stage> <slot> --by <person> --reason "<text>"`). A reason must have at least 10 characters. Only the gate-role seat holder or `SYNC_PRODUCT_OWNER` may release. Each release is one transaction under the writer lock.
- **Migration `0006_restricted_issues`** (drizzle-kit, snapshot included, on top of the merged journal): `sync.held_slot`, `sync.held_release`, `sync.withheld_ref`, `sync.scrub_marker`. A function and a trigger (`held_release_append_only`, `BEFORE UPDATE OR DELETE`) refuse changes to `held_release` (R33). A second `db:generate` says "No schema changes". `lib/db/migration-0006.test.ts` applies it on a database at 0005 and on an empty one.
- **Screens**: `HeldMark` ("Held: ask the product owner", lock icon) on held reviews and work products in the review panel and the stage drawer. A held returned slot with no visible decision says "Returned. Decision recorded earlier: ask the product owner." `held-slot` is a decision entry that cannot be switched off. `DbSource` reads `sync.held_slot` and sets `held: true`.
- **PTS rows** naming a withheld ref or key stay in the PTS tables and are not applied (`applyPortfolioAssignments`, via `withheld()`).
- README (restricted issues, held slots, `sync:held`, `purgeDeleted`), `.env.example` (`SYNC_PRODUCT_OWNER`), and `scripts/jira-sync.mjs` passes `allProjectKeys`.
- Tests:
  - `restricted.test.ts` (18, no database): R16, R26, R30, the dry-run R03, R12, R13 and R14, and the reducers.
  - `normalise.held.test.ts` (6): N83 to N87.
  - `restricted.db.test.tsx` (26, Postgres): R01 to R13, R15, R17 to R25, R27 to R29, R31 to R33.
  - `run.locks.test.ts`: L10 redone with the real purge, and an L18 for the purge transaction.
  - `migration-0006.test.ts`.
  - `scripts/db.mjs test` runs the new database file.

## Files shared with other tasks that this task changed

`lib/sync/jira/run.ts`, `client.ts` (`idsInScope` returns `{ id, restricted }`), `errors.ts` (`JiraBadRequestError`), `transport.ts` (a 400 raises `JiraBadRequestError`, same message; shared with the estate client), `raw.ts` (`payloadHash` exported), `pdlc-issues.ts` (`slotOf`), `normalise/types.ts`, `normalise/pdlc.ts`, `normalise/work-products.ts`, `test-fake.ts`, `run.test.ts`, `client.test.ts`, `run.locks.test.ts`, `lib/db/schema/sync.ts`, `lib/db/upsert.ts`, `lib/db/source.ts`, `lib/db/migration-0005.test.ts` (the last tag check became "contains"), `lib/types.ts`, `components/workflow/bits.tsx`, `ReviewPanel.tsx`, `StageDrawer.tsx`, `lib/config/sections.ts`, `lib/config/jira.ts`, the fixtures `fields.json`, `fields-site-b.json` and their README, `scripts/db.mjs`, `scripts/jira-sync.mjs`, `package.json`, `README.md`, `.env.example`, `delivery/phase-2/normaliser-cases.md`. **`lib/sync/jira/retirements.ts` is unchanged.**

## Deviations from the packet, with reasons

1. **`DbSource` reads neither PTS table**, so the withheld drop sits in `applyPortfolioAssignments` (the only place PTS rows reach `core.deliverable` and `core.pm_node`). `DbSource` adds only the held marks. R28 checks that `DbSource`'s output and `computeAll` hold no trace of the ref. Its screen part is covered only to the extent that every screen reads that output; no screen was rendered for R28.
2. **`withheld_ref` hashes every token key** (older keys included), not only Initiative keys. This means the restricted query needs no `issuetype` field.
3. **`holdSlots` does not go through `storedPdlcIssues`**: in R23 the duplicate claims leave `issue_key` null, so the slot cannot be found from the work product row. It reads the slot from the purged issue's stored payload (`slotOf`), from the decision rows joined to the history, and from the work product rows by `issue_key`.
4. **`JiraBadRequestError` is in `transport.ts`**, which the estate client shares. Its message is the same as before.
5. Type names are `PdlcReviewState` and `PdlcWorkProductState`; the packet says `PdlcReview` and `PdlcWorkProduct`.
6. **`core.investment_request`** has a `jira_id` column, so R27 requires it in the purge list. It is the portfolio tool's row, kept like every PTS row (R28), so the purge clears only its `jira_id` and does not delete it. The generic "any other table" loop I had first was removed, so R27 is a real check: a new table with `jira_id` fails it until it is added by hand.
7. **R10 keeps the history entry but not the mention.** `keepHistory` keeps only the items the normaliser reads, with token values nulled (6.2 item 5). An entry whose items all go is stored with no items. The test checks that no stored item is a Link or summary item and that nothing names the restricted issues.
8. **History is fetched only for Tech Deliverables, Outcomes, Acceptance Criteria and PDLC Reviews** (as before 13.1). So R10, R11 and R15 use an Outcome, not a Story.
9. **R32** changes the Deliverable ID with an incremental run, then runs a reconcile. A reconcile alone only fetches added ids and rebuilds from raw, so it does not see a changed field.
10. **The 12.1 tests counted one data transaction.** Three were adjusted, because the purge transaction (2.4 step 7) is a second commit on the data connection and takes the writer lock before the fetch:
    - "the writer lock is taken before…" now checks that no request runs while either writer lock is held.
    - "the final status is the last statement…" uses the last COMMIT.
    - L14 cuts the COMMIT that follows the final status.
11. **Real bug found by the database tests and fixed**: the `withheld()` subquery aliased `sync.withheld_ref` as `w`, which shadowed the work item alias `w` in the Initiative branch of `applyPortfolioAssignments`. Every run failed at that statement. The alias is now `withheld_row`.
12. **R26's import check missed a bare `import 'x'` and `export … from`.** Found by the break list and fixed: the test now reads every import and re-export.
13. R14's `--json` half is covered by the dry-run test (the report is the dry run's result). The command itself was not run.
14. R17's "no screen shows X's name" renders the workflow screen (static markup) from `DbSource` data. It checks the held mark, that the Tech Lead review block does not name X, and that there is no "Approved by X". Other screens were not rendered.

## Limits found while building (for 6.6)

- An issue that was never stored, and later becomes restricted, is not searched for in older stored payloads beyond step 5. Step 5 finds it by id or key only in this run's purge.
- The number of requests can hint that there are more than 100 restricted issues (extra pages of the restricted query).
- The estate client's JQL (`lib/estate/client.ts`, packet 08) does not go through `openOnly`. Out of scope here; packet 08 should decide.

## The JQL pages (6.2 item 1)

Recorded by the orchestrator, since the builder has no web access:

- https://support.atlassian.com/jira/kb/how-to-filter-issues-based-on-security-level/ (`Level is EMPTY`)
- https://support.atlassian.com/jira-work-management/docs/jql-fields/ (`level` supports `=, !=, IS, IS NOT, IN, NOT IN`)

## Open question for the owner and the sandbox check

**A site with no issue security.** Jira may then refuse any query that names `level`. The rule stands: the run fails with `LEVEL_REFUSED`, and it never falls back to a query without the filter. A test uses a fake Jira that refuses `level` (R12, with and without a database). Confirm on the sandbox:

- Does a site with no issue security scheme refuse `level is EMPTY`, or accept it?
- If it refuses, is a failing sync the wanted answer for such a site, or should the owner set up a security scheme (even an empty one) first?

## Break list (each broken on purpose with one line, a test failed, then restored)

| Guard | Break | Test that failed |
|---|---|---|
| Filter on every query | `openOnly` returns the scope without ` AND level is EMPTY` | R16 |
| Check on arrival | the page filter in `execute` keeps everything (`.filter(() => true)`) | R03 |
| Purge | `deleteRows` skipped (`const keys: string[] = []`) | R04 |
| Scrub of past runs | `scrubRuns` call removed | R04 |
| Withheld refs | `refreshWithheld` call removed | R28 |
| Held slots | `holdSlots` call removed | R17, R23, R25 |
| Lowering | `lowerHeldReviews` call removed | R17, R25, R32 |
| Release rule | the seat holder and product owner check reduced to `if (!person)` | R24 (both tests) |
| Trigger on `held_release` | `CREATE TRIGGER` commented out in the migration | R33 |
| R26 import rule | `import '../locks';` added to `restricted.ts` (and, separately, `export { takeWriterLock } from '../locks'`) | R26 (after the test fix in deviation 12; before it, the bare import passed) |
| Purge list complete | `'investment_request'` removed from `PURGED_BY_JIRA_ID` | R27 |
| Parent removed | the `delete fields.parent` for a token made unreachable | R09, R20 |
| Links removed | a link to a token kept | R08, R19 |
| History reduced | the "only items the normaliser reads" line removed | R10 |
| Lock check before the purge commits | `assertProjectLocks` in the purge transaction removed | L18 (purge) |

## Checks

Run one at a time, from the capital-drive path, on database `rev_131` (each database test file makes and drops its own scratch database):

- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npm run build` (alone): compiled, 74 of 74 static pages.
- `npx vitest run --maxWorkers=3` with `DATABASE_URL`: 132 files passed, 2738 tests passed, 1 skipped (the 11-minute L17, `DI_LONG_TESTS`).
- `npm run db:generate` a second time: "No schema changes, nothing to migrate".

## After the review (review-13.1.md)

Fixed on `build/13.1`. Tests now run on a fresh database, `rev_131b`: `rev_131` holds the first form of migration 0006, which was regenerated (see S6).

### Must fix

- **M1.** `purgeRestricted` lowers core itself, in the purge transaction, for every slot `holdSlots` holds. This is step 4b, `lowerHeld` in `purge.ts`: the rule of `normalise/held.ts` in SQL.
  - A held review gets no `reviewer_id`, and its decision rows that rank above the ceiling are deleted.
  - A held work product gets no `owner_id` and no `document_link`.
  - Either one's state is brought down to the ceiling if it is above it.
  - A main run that then fails or pauses leaves nothing on screen that names a person. The test is `M1 R17 with the restricting run failing after the purge`. It checks the core rows, and renders the workflow screen to check for no "Approved by X", no "Returned by X" and no "Returned by Fay", with the held mark shown.

### Should fix

- **S1.** The fake Jira now returns only the fields a search asks for (`id` and `key` always). It still ignores the `updated` cursor, so instead the guards that a refetch hid each have a test whose main run fails after the purge:
  - `R04 R20 with the main run failing after the purge` covers step 4 (a single drafted work-product claim), step 5 (a child's `parent` and a link in another payload) and the `deliverable_epic` Epic-key delete.
  - R01 asserts the restricted query's fields (`id`, `key`, `security`, the Deliverable ID field).
  - R15 adds a past finding that names only the old key.
- **S2.** New test `R03b`: a level added after the restricted query, for the main search and for the reconcile id list. Removing `!isRestricted(i)` from `open()` fails it, and so does removing `!v.restricted` from the reconcile list: the run fails with "Scope changed".
- **S3.**
  - A statement trigger `held_release_no_truncate BEFORE TRUNCATE` uses the same function.
  - R33 also checks that `TRUNCATE` is refused.
  - The suite empties the table with `alter table … disable trigger user`, then `truncate`, then `enable trigger user`, in the test only. No other append-only table exists to copy from.
  - Minor item taken: `held_slot_delete_guard`. A hold row can only be deleted when a matching `held_release` row exists, or when its deliverable's PDLC run is gone (the purge of the deliverable itself).
  - The threat model (T9) says that the table owner can still drop these triggers.
  - **Hand-written lines in `0006_restricted_issues.sql`:** from the `--> statement-breakpoint` before `-- Every release of a hold stays as written` to the end of the file. That is two functions and three triggers. Keep them when renumbering to 0007.
- **S4.**
  - `JiraBadRequestError` now has `namesLevel`. The transport reads a 400 body only to set it (from `errorMessages`, or the keys of `errors`, naming `level` quoted or as "field level"), and never keeps the body.
  - When `namesLevel` is set the run says `LEVEL_REFUSED`; any other 400 gets `SEARCH_REFUSED` ("Jira refused a search (400). A configured project may not exist or may not be visible to the sync account…").
  - Both fail closed, and nothing ever searches without the filter. There are tests for both messages and for `bodyNamesLevel`.
- **S5.**
  - When `purgeDeleted` is off (the default), a reconcile now holds the slots of the issues it marks deleted (`holdSlots`, under the writer lock, before the held slots are read). So a refused review that the account can no longer see keeps its gate. A real deletion is held too, and a person releases it with `sync:held`. This changes behaviour: say if a real deletion should not hold.
  - The `purgeDeleted` path's lowering now has a test as well.
  - Test: `S5 a refused review gone at reconcile holds its slot`, run with the setting on and with it off.
- **S6.**
  - `sync.held_release.basis` records `gate-seat` or `product-owner`, with a check constraint. `releaseHold` returns the basis, and `sync:held` prints it. Who released was already in `released_by`.
  - The README and T9 now say plainly that until stage 3 sign-in, `--by` is taken on trust and the product owner is whoever `SYNC_PRODUCT_OWNER` names for that one command.
  - Migration 0006 was regenerated for the column (snapshot and journal too) and the hand-written lines put back. A second `db:generate` says no changes.
- **S7.** The estate client's approximate-count JQL ends with `AND level is EMPTY`, with a test. The sample site's JQL parser accepts the clause. Nothing else in the estate path was changed.

### Minor items

Taken:
- The failure path scrubs the run's own last error too.
- The purge transaction's first statement is its writer lock: the stored-id select moved into `purgeRestricted`, after the lock. The 12.1 writer-lock test asserts this.
- The hold lookup takes an optional `slotKind` and refuses an ambiguous name.
- The `held_slot` delete guard (above).
- Tests for the `mentions(message)` net of `scrubNotices` and for the live-person check of `releaseHold` (a seat holder who has left is refused).
- R28 made to bite: a new test calls `applyPortfolioAssignments` with an open Jira deliverable given the restricted ref, and checks that no PTS row is applied.
  - `withheld()` is defensive today. From Jira, `reduceIssue` clears the ref on any open issue, so only a row changed in core can carry it. Its real consumer is packet 15 (P6).

Left:
- The possible deadlock between a purge and another project's fetch phase. One run fails and nothing leaks; there is no cheap fix inside 13.1.
- A reason of ten spaces and one letter still passes. It meets the packet's rule, as T9 admits.
- The slot-kind change has no test, because no role id equals a work product id today.
- The side channels (run duration, `held_slot.held_at`, page counts with a Jira that ignores the filter) are written into T4 and listed here. Packet 6.6 itself was not edited.

### Break table after the review

Each break is one line, run against the named tests, then restored. `D` is `restricted.db.test.tsx`.

| # | Break | Tests | Result |
|---|---|---|---|
| M1 | `lowerHeld` call removed from the purge | D | M1 failed |
| b07 | step 4 `pdlc_work_product` update removed | D | R04 R20 (failing main run) failed |
| b08 | `or epic_key in K` dropped from the `deliverable_epic` delete | D | R04 R20 (failing main run) failed |
| b09 | older keys not added to `Tokens` in `prepare` | D | R15 failed |
| b11 | step 5 loop never entered | D | R04 R20 (failing main run) failed |
| b25 | restricted query without the Deliverable ID field | D | R01, R28 (both tests) failed |
| b19 | `!isRestricted(i)` removed from `open()` | D | R03b failed |
| b03 | `!v.restricted` removed from the reconcile list | D | R03b failed |
| b18 | `lowerHeldReviews` removed on the `purgeDeleted` path | D | S5 failed |
| S5 | `holdSlots` for deleted ids removed (default path) | D | S5 failed |
| S3 | `held_release_no_truncate` trigger commented out | D | R33 failed (truncate resolved) |
| guard | `held_slot_delete_guard` trigger commented out | D | R33 failed |
| S6 | the product-owner right recorded as `gate-seat` | D | R24 (product owner) failed |
| b04 | the live-person check removed | D | R24 (product owner) failed |
| b05 | `withheld()` removed from the deliverable targets | D | R28 (assignments) failed |
| S4 | every 400 reported as `LEVEL_REFUSED` | restricted.test | R12 (not about level) failed |
| S7 | `level is EMPTY` removed from the estate count | estate client.test | both count tests failed |
| b01 | `mentions(t, n.message)` net removed | restricted.test | "rebuilds a message that names a restricted key" failed |

### Checks after the review

On `rev_131b`, from the capital-drive path:
- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- Full `npx vitest run --maxWorkers=3` with `DATABASE_URL`: 132 files passed; 2747 tests passed, 1 skipped (the 11-minute L17).
- A second `npm run db:generate`: "No schema changes, nothing to migrate".

## At merge

The migration was renumbered from 0006 to `0007_restricted_issues` when the main branch was merged in, because 08.7 had taken 0006 (`0006_estate_map_withdrawn_by`). The SQL, including the hand-written functions and triggers, is unchanged. The test is now `lib/db/migration-0007.test.ts`. Earlier sections of this report and the review still say 0006.
