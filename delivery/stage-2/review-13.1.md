# Review 13.1: restricted issue handling

Independent review of `build/13.1` at `02d6775` (built on `a90a805`), against packet 12-13 section 6 (with 2.1 to 2.4, 7 and 9), threat model T4, T9 and section 6, the design review's P3 and P4, decision 21 and the build report. Paths below are under `prototypes/delivery-intelligence/` unless they start with `delivery/`.

## Verdict

**Not ready.** One must fix. It is small, but it breaks the packet's own rule on the path the packet built the separate purge transaction for: a purge whose main run then fails leaves a refused review showing an approval under it. Everything else holds up well:

- The filter: every query goes through `openOnly`, and the arrival check is there.
- The purge order, the writer lock and `assertProjectLocks` before commit.
- The `reduce-v1` scrub, the scrub of past runs, `LEVEL_REFUSED` failing closed, the release rule and the migration.

Several guards pass their tests only because the fake Jira refetches every issue on every run. They are listed under should fix.

Checks run on `rev_131r`, from the capital-drive path:

- `npx vitest run --maxWorkers=3` with `DATABASE_URL`: 132 files and 2738 tests passed, 1 skipped (L17, not run).
- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npm run db:generate` a second time: "No schema changes, nothing to migrate".
- `git status` is clean after every break.

## Must fix

**M1. A purge whose main run then fails or pauses leaves a held review that names people and shows an approval under a refusal.**

The packet's design puts the purge in its own transaction "so a later failure or pause cannot undo it". So the purge alone must leave core in a state that meets 6.4. It does not.

- Step 1 (`holdSlots`, `lib/sync/jira/purge.ts:85-118`) records the ceiling. Step 3 deletes the restricted issue's own decision row.
- But `core.pdlc_review.reviewer_id`, and the visible decision rows that rank above the ceiling, are lowered only by the normaliser in the **next** main transaction (`lowerHeldReviews`, called from `normalise/pdlc.ts`).
- For work products, step 4 (`purge.ts:172`) does clear the owner and the link in the purge itself. Reviews have no such step.

Concrete case (R17's set-up, with the restricting run's changelog request failing: a temporary edit, reverted):

- Before: the newest Tech Lead round was returned by person-fay, then that issue was restricted; the older round was approved by X (person-eli), and that issue is visible.
- After the failed run, core holds `pdlc_review = { state: 'returned', reviewer_id: 'person-fay' }`, `pdlc_review_decision = [{ decision: 'approved', reviewer_id: 'person-eli' }]`, and one `held_slot`.
- `DbSource` marks the slot held. `ReviewPanel.tsx:186-188` then renders **"Returned by <X>, <date of X's approval>"**: `lastDecision` is X's approval and the state is returned. `StageDrawer.tsx:91` renders "Approved by <X>".
- So the screen names the person who approved under a refusal, which 6.4 forbids ("No screen then shows the person who approved under a refusal"), and it gets the refusal's author wrong.
- This lasts until the next successful run. A persistent failure, such as the "Previously available Jira history is missing" stop or an outage after the restricted query, keeps it there.

Fix: in `purgeRestricted`, after `holdSlots`, apply the lowering to core directly for every held slot that `holdSlots` recorded. For a review, set `reviewer_id = null` and delete that slot's `pdlc_review_decision` rows whose decision ranks above the ceiling. For a work product, set `owner_id = null` and `document_link = null`. That is the same rule as `normalise/held.ts`, in SQL. Add a test: R17 and R23 with the restricting run made to fail, as R05 does, that asserts the core rows and the rendered panel.

## Should fix

**S1. The fake Jira ignores the incremental cursor and the requested fields, so several purge and filter guards are never exercised alone.** `lib/sync/jira/test-fake.ts:68` returns every issue of the named projects on every search, whatever `updated >= "-Nm"` and `fields` say. Every incremental run in the tests therefore refetches every issue, and `reduceIssue` on arrival cleans what the purge was meant to clean. The breaks below each passed the whole of `restricted.db.test.tsx`:

- Step 5, the scan of other payloads (`purge.ts:216`, loop skipped): **R20 still passes**, though R20 is the case for exactly this. With R20's second run made to fail, as R05 does, the same break fails R20 (the child keeps `parent`). So the code is right, but the named test does not test it.
- Step 4, `pdlc_work_product.issue_key` (`purge.ts:172`), and `deliverable_epic … or epic_key in K` (`purge.ts:146`): both are removable. No test restricts a single work-product claim, or an Epic under an open deliverable, with the main run failing.
- The Deliverable ID in the restricted query's fields (`run.ts:190`, `refField` dropped): the fake sends full issues anyway, so R28's hash check still passes. On a real site `Tokens.refs` would be empty. `sync.withheld_ref` would then miss the ref, and an open Epic carrying that ref would keep it, so rule R14 would print "carries Deliverable ID TD-…, which does not exist".
- The older keys read in `prepare` (`run.ts:205`): R15 passes without them, because `deleteRows` collects the old keys again (`purge.ts:125-127`). Nothing tests a past finding that names the old key, which only `Tokens` (and so `scrubRuns`) covers.

Fix: make the fake honour `fields` (return only the fields asked for), and make it honour the `updated >=` clause, or give R20 and R04 a main run that fails. Assert `requests[0].fields` in R01. Add a past finding naming the old key to R15.

**S2. The arrival check is not tested on its own.**

- In R03, the fake ignores `level is EMPTY` but still answers `level is not EMPTY` correctly. So every restricted issue is also in `Tokens`, and the token filter hides the security check.
- Removing `!isRestricted(i)` from `open()` (`run.ts:507`) passes 151 tests, as does removing `!v.restricted` from the reconcile list (`run.ts:285`).
- The case these lines exist for is a level added after the restricted query and before the main search or the id list. No test covers it.
- Add R03b: a hook that restricts an issue after the restricted query, for the search and for `idsInScope`.

**S3. `held_release` can be emptied with `TRUNCATE`.**

- The trigger is `BEFORE UPDATE OR DELETE … FOR EACH ROW` (`lib/db/migrations/0006_restricted_issues.sql:43`), and row triggers do not fire on `TRUNCATE`. The test suite itself relies on this (`restricted.db.test.tsx:103`).
- T9 calls the table append-only. Add `CREATE TRIGGER … BEFORE TRUNCATE ON "sync"."held_release" FOR EACH STATEMENT EXECUTE FUNCTION …` and a TRUNCATE assertion in R33. For the test reset, use a fresh scratch database or `alter table … disable trigger` in the test only.
- Say in T9 that the table owner can still drop the trigger. Only the firm's database permissions close that.

**S4. Every 400 from a search is reported as "this site may have no issue security".**

- `refusedLevel` (`run.ts:127-133`) maps any `JiraBadRequestError` from a search to `LEVEL_REFUSED`.
- Jira also answers 400 to JQL that names a project that does not exist, or that the account cannot see. The restricted query is the first search and names every configured project, so a mistyped project key would be reported as missing issue security.
- It still fails closed, which is right. Only the diagnosis is wrong. Word it as "Jira refused the search (400): a configured project may not exist or be visible, or the site may have no issue security", or check the project keys before the first search.

**S5. In the recommended set-up, a refused review that becomes invisible makes the gate look better.**

- With an account that cannot see restricted issues (P4) and `purgeDeleted` off (the default), a restricted review issue looks deleted.
- Reconcile marks it deleted. The normaliser drops it, and the slot can show the older approved round with its approver: the R17 situation, with no hold.
- 6.6 says such an issue "is marked deleted rather than purged", but not that 6.4 then does not hold. Either hold slots when a review or work-product issue is marked deleted, or say plainly in 6.6 and T4 that with that account 6.4 holds only with `purgeDeleted` on.
- Related: nothing tests the `purgeDeleted` path's hold. Removing `lowerHeldReviews(output.rows, held)` at `run.ts:637` passes every test.

**S6. `SYNC_PRODUCT_OWNER` comes from the environment of whoever runs the command** (`scripts/sync-held.mjs:50`). So `SYNC_PRODUCT_OWNER=<any live person id> npm run sync:held -- --release … --by <same id>` releases any hold.

- T9 says "anyone who can run it can name a person with the right". In fact anyone can name **any** live person.
- `held_release` also does not record which right was used (seat holder or product owner).
- Fix: record the basis in `held_release`, for example a `right` column with the value `gate-seat` or `product-owner`. And say in T9 that the product owner setting is per invocation until sign-in exists.

**S7. The estate scanner counts restricted issues** (cross-packet: for packet 08, not 13.1).

- `lib/estate/client.ts:288-293` sends `project = N [AND issuetype in (…)] [AND cf[N] is not EMPTY]` to `search/approximate-count`, with no `level is EMPTY`. The counts it stores include restricted issues whenever the scan account can see them.
- It reads configuration otherwise (fields, contexts, options, schemes, workflows, boards), and stores no issue data. So the exposure is a total only: approximate, per project and type, and comparable with the synced book.
- Packet 08 should append `AND level is EMPTY`, and decide how a refused `level` behaves there.

## Minor

- `run.ts:769-770`: on the failure path, `scrubResult` runs before `failure(e)` is appended, so the last error is never scrubbed. Today `failure` gives a fixed text for anything that is not a `JiraError`, and no `JiraError` message names a restricted key. Scrub after appending anyway: it is the last net.
- `run.ts:730-732`: the purge transaction selects the stored ids before `purgeRestricted` takes the writer lock, so its first statement is not `pg_advisory_xact_lock(727202)` as 6.3 says. This is harmless, since a concurrent run filters the same tokens, but it differs from the packet.
- The purge writes `raw` rows of projects whose project locks this run does not hold (by design, under the writer lock). A purge that deletes or reduces a row which another project's run is upserting in its fetch phase can deadlock with that run, because that run waits for the writer lock. One of the two runs then fails; nothing leaks.
- `restricted.ts:236`: the `mentions(t, n.message)` net is untested. Changing the line to `if (changed)` passes all 44 tests of the two restricted files.
- `lib/sync/jira/held.ts:76`: the `!person` check (the named person must be live) is untested. Removing it passes R24, so a seat holder who has left could still be named.
- `held.ts:62-65`: the hold lookup ignores `slot_kind`. No role id equals a work product id today.
- A `sync.held_slot` row can be deleted directly, which releases a hold with no `held_release` row. The packet leaves that to database permissions; note it beside S3.
- A reason of ten spaces and one letter passes. It meets the packet's rule but is trivial to fake, as T9 already admits.
- Side channels beyond the one the build report lists:
  - The run's duration (`started_at` and `finished_at`) grows with a purge.
  - `held_slot.held_at` dates the restriction.
  - With a Jira that ignores the filter, the main search's page count includes restricted issues.

  Add these to 6.6.
- R28's screen half passes vacuously. Removing `withheld()` from the `targets` CTE in `applyPortfolioAssignments` (`lib/db/upsert.ts:189`) passes R28. The purge removes the restricted deliverable and Initiative from core first, and `DbSource` reads no PTS table, so the filter can only matter when an open row has the same ref or key. That does not make deviation 1 wrong. But say in the report that `withheld()` is defensive today, and that the real consumer is packet 15 (P6).

## The twelve deviations (and 13, 14)

| # | Verdict | Note |
|---|---|---|
| 1 | Accept | Checked: no file outside `lib/sync` and `lib/db/upsert.ts` reads `reported_status`, `investment_request_link` or `portfolio_import`, so `applyPortfolioAssignments` is the only place PTS rows reach the screens and the engine. See the last minor item: R28's screen assertion cannot fail today |
| 2 | Accept | Hashing old keys too gives more coverage, at no cost |
| 3 | Accept | Reading the slot from the payload, the decision rows and `issue_key` covers R23's null `issue_key` |
| 4 | Accept | `JiraBadRequestError` is a `JiraError`, and the estate client's handling is unchanged. See S4 for the wording |
| 5 | Accept | — |
| 6 | Accept | Clearing only the `jira_id` of a PTS row is consistent with step 7. R27 now really fails on a new table |
| 7 | Accept | Stricter than the packet, and safe |
| 8 | Accept | This was the behaviour before 13.1 |
| 9 | Accept | Correct: a reconcile rebuilds from raw |
| 10 | Accept | All three tests still test what 12.1 meant. Writer lock: both locks are found, no request falls between a lock and its commit, and none comes after the last lock. Final status: it is the last statement before the last commit. L14: only the commit that follows the final status is cut. L10 and L18 against the real purge are good additions |
| 11 | Accept | A real bug, and well found |
| 12 | Accept | — |
| 13 | Accept | `--json` writes `JSON.stringify(result)` (`scripts/jira-sync.mjs:92`), the same object the dry-run test checks |
| 14 | Accept | Only the workflow screen is rendered. M1's test should render the panel after a failed run |

## Other questions from the brief

- **Every JQL goes through `openOnly`.** I searched all query building in `lib` and `scripts`:
  - `searchQuery` (`run.ts:234` and `run.ts:242`), the reconcile id batches (`run.ts:521`) and `idsInScope` (`run.ts:284`) use `openOnly`.
  - The only other query is `restrictedQuery`.
  - No backfill query exists yet (12.2).
  - `run.test.ts:738-767` pins the exact strings the run sends, the OR of cursor clauses in brackets included.
  - The estate client is separate (S7).
- **`LEVEL_REFUSED`.** It fails closed, and no query without `level` is ever sent (R12 checks every request). The 400 surfaces on the first search, before any write.
- **The purge transaction.** It takes the writer lock first, then:
  - runs `reduce-v1` once;
  - holds slots before any delete;
  - deletes children before parents;
  - clears mentions;
  - runs the step 5 scan with batches of 500, limited to this run's ids and keys;
  - scrubs the runs that are not `running`;
  - refreshes `withheld_ref`;
  - calls `assertProjectLocks` before commit (`run.ts:741`, and L18).

  The purge reports nothing, and R02 shows counts, errors and findings equal to those of the book without the restricted issues. A purge never raises a ceiling (`BEST` is skipped, `onConflictDoNothing` keeps an existing row), except in the failure window of M1.
- **Release.** No code path but `scripts/sync-held.mjs` calls `releaseHold`, and the sync never releases a hold itself.
  - The person must be live and must be the gate-role seat holder or `SYNC_PRODUCT_OWNER` (but see S6).
  - The reason is checked in code and by a check constraint.
  - The release is one transaction under the writer lock.
  - The trigger refuses update and delete, but not truncate (S3).
- **Migration.** `0006_restricted_issues` is generated by drizzle-kit, has its snapshot and journal entry (idx 6), and includes the function and trigger. A second generate finds nothing, and the migration test covers 0005 to 0006 and an empty database. It must be regenerated as the next free number at merge, because `0006_estate_map_withdrawn_by` is taken. I did not renumber it.

## Break table

Each break was one line that compiles, run against the named tests and then restored. `D` is `lib/sync/jira/restricted.db.test.tsx`.

| # | Break | Tests run | Result |
|---|---|---|---|
| b01 | `restricted.ts:236` `if (changed \|\| mentions(…))` → `if (changed)` | restricted.test, D | **Passed** (minor) |
| b02 | `keepHistory` never nulls a token value | restricted.test, D | R10 (unit) failed |
| b03 | reconcile keeps ids that Jira marks restricted (`run.ts:285`) | D, run.test | **Passed** (S2) |
| b04 | `releaseHold` drops the live-person check (`held.ts:76`) | D | **Passed** (minor) |
| b05 | `withheld()` removed from the deliverable targets (`upsert.ts:189`) | D | **Passed** (minor: R28 vacuous) |
| b06 | the final `scrubResult` in the main transaction removed (`run.ts:753`) | D | Passed: a last net behind filters that are tested, so acceptable |
| b07 | purge step 4 for `pdlc_work_product` skipped (`purge.ts:172`) | D | **Passed** (S1) |
| b08 | `deliverable_epic … or epic_key in K` dropped (`purge.ts:146`) | D | **Passed** (S1) |
| b09 | older keys not added to `Tokens` (`run.ts:205`) | D | **Passed** (S1) |
| b11 | purge step 5 loop skipped (`purge.ts:216`) | D | **Passed** (S1). With R20's second run made to fail (temporary edit), R20 failed |
| b12 | restricted query over `projectKeys` only (`run.ts:189`) | D | R19 failed |
| b13 | a lowered review keeps its reviewer (`normalise/held.ts:24`) | D, normalise.held | N83, N84, R17, R25 and R32 failed |
| b17 | `withheld_ref` never loses a hash (`purge.ts:191`) | D | R28 failed |
| b18 | `purgeDeleted` path does not lower held reviews (`run.ts:637`) | D | **Passed** (S5) |
| b19 | `open()` drops only token ids, not `isRestricted` (`run.ts:507`) | D, restricted.test, run.test | **Passed** (S2) |
| b22 | `idsInScope` asks only for `id` (`client.ts:277`) | D, client.test, run.test | client.test failed |
| b25 | restricted query does not ask for the Deliverable ID (`run.ts:190`) | D, restricted.test | **Passed** (S1: the fake ignores `fields`) |
| b26 | `security` removed from the search fields (`run.ts:108`) | D, restricted.test, run.test | run.test "explicit fields" failed |
| — | M1 probe: R17 with the restricting run failing at the changelog (temporary edit) | D -t R17 | Core held `reviewer_id 'person-fay'` and X's `approved` row under a held `returned` slot |

The builder's fifteen breaks were not repeated.
