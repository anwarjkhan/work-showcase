# Review: decision 20, the sync pauses when a run would leave a table with no live records

Branch `fix/decision-20` at 3cc7ac1, diff against a90a805. Database `rev_dec20r`. Reviewed independently; I did not build it.

**Verdict: not ready.** One must fix: a reconcile that deletes every record of a table in Jira still succeeds and empties the table. Incremental, backfill and the confirmation work as decided. The 12.1 order is unchanged. Two test gaps should be closed with the fix. One operator document should be updated too.

Checks on the branch as committed: full vitest from `/C/dev/...` with `--maxWorkers=3` passed (128 files, 2688 tests, 1 skipped). `tsc --noEmit` and `eslint .` are clean. Every break and probe file was restored or removed, and `git status` is clean.

## Must fix

1. **A reconcile can empty a table without a pause when the records go because their own issues were deleted in Jira.**
   - Case A: sandbox book, backfill, then a reconcile in which DEMO-90, 91 and 92 are gone. That is 3 deletions of about 66 issues, so it is not large. Result: `succeeded`, live RAID items 3 → 0.
   - Case B: the same with both milestones (DEMO-110, 111). Result: `succeeded`, live milestones 2 → 0.
   - Control: retyping both milestones in an incremental pauses (case C). Retyping the three RAID items and running a backfill pauses (case D).
   - Cause: `reconcile()` marks the missing issues deleted in raw (`run.ts:189`) inside the savepoint, before `checkRetirements` runs. `classify` then counts `before` as `!r.deletedAt` (`retirements.ts:98`). The records deleted in this run are left out of `before`, so it is 0 and `emptied` is false (`retirements.ts:107`). The doc comment at `retirements.ts:31` ("already deleted in raw") hides this: in a reconcile, "already" includes this run.
   - The rule (decision 20; `build-report-2.3-sync-2.md`, "The empty-table rule") is about tables that had live records before the run. Those records were live before this run.
   - Fix: count in `before` the records whose issue this run deleted, for example the ids in `deletions.notices`, or `deletedAt === startedAt`. Keep leaving out records whose issue was deleted before this run.
   - I tried the simple version, dropping the `!r.deletedAt` filter. Cases A and B then pause, but it breaks the `classify` unit test and three database tests that hold earlier deletions: "loads a recreated project cleanly" in backfill and in incremental, and "does not rename references to a key when the deleted issue that once had it returns under another". So the fix has to tell this run's deletions apart from earlier ones.
   - Add case A as a test: it pauses, the `deletions` finding is the list, and the exact confirmation goes through.

## Should fix

1. **`through` accepts a run that never paused, so it no longer checks for the pause** (`run.test.ts:126-130`).
   - All eight runs that go through it pause today. I logged them; the build report says seven.
   - The helper would also pass if a run stopped pausing. Two breaks show this, and both survived the whole `run.test.ts` and `retirements.test.ts`:
     - `tables.some(emptied)` changed to `lost.some(emptied)` at `run.ts:260`. This misses a table that empties only through dependents. "names each deliverable retired below the threshold" (`run.test.ts:591`) no longer pauses, and `through` lets it pass.
     - `|| (!deletions.notices.length && tables.some(emptied))`, which excuses every reconcile with deletions. The four reconcile tests that use `through` still pass, and all three decision 20 tests are incremental.
   - Fix: make `through` expect `first.status === 'paused'` and expect the retirement or deletion listing it confirms. Add one reconcile case to the decision 20 block; must fix 1 gives one.

2. **Some assertions cannot fail once the run is confirmed.**
   - With `approved` set, `checkRetirements` skips the whole `records-retired` loop (`run.ts:267`). So `expect(listed(result)).toEqual([])` after `through` cannot fail. This affects `run.test.ts:1072`, `:1472` and `:1533`.
   - Break: `table !== 'deliverable'` changed to `'deliverableX'` at `run.ts:269`, so the deliverable table would also be reported as `records-retired`. It survived both test files.
   - Before the change, "lets one deliverable that loses its Deliverable ID through" (`run.test.ts:1464`, assertion at `:1472`) ran without a confirmation. Reading the code, it would have caught this break; I did not rerun a90a805.
   - Today no database test retires a deliverable in a run that succeeds without a confirmation. In the sandbox, DEMO-3 holds every outcome, criterion, RAID item and milestone, and DEMO-4 holds the only loaded dependency (DEMO-100). So the path the test names, letting it through and naming what goes with it, is not tested at all now.
   - Fix: run these assertions on the first, paused run's listings. Or add a deliverable to the fixture that holds nothing alone, so that one test still succeeds unconfirmed.
   - The other changed tests are justified by the decision and keep their power:
     - "knows a decided review", "follows a work product" and "reports every small loss" each remove the last record of a table, now expect the pause, and fail if it is removed (break 1).
     - The three `classify` tests only gain `before`.
     - `run.test.ts:603` still asserts no `retirements` finding, and that holds under confirmation.

3. **The operator document still states the old rule.**
   - `prototypes/delivery-intelligence/README.md:187` says "A smaller loss does not stop the run" and describes the pause as more than five records and over 10%. It should also say that a run that would leave a table with no live records pauses, whatever the count.
   - The comment above `checkRetirements` (`run.ts:204-210`) ends "Losses below the limit go through, but never in silence". It should name the exception.
   - The rule itself is in the right place: `delivery/phase-2/build-report-2.3-sync-2.md`, after "The limit".

## Minor

1. **`emptied` looks only at records already stored, so it pauses more often than the rule says.**
   - It does not count records the run adds. In decision 20 test 1, the deliverable table counts as emptied (before 3, all 3 retire) although DEMO-5 takes over TD-1001 and one deliverable stays live. Break `lost.some` showed this: test 1 still paused.
   - It counts only `source = 'jira'` records of the run's own projects (`lib/db/upsert.ts`, `storedRecords`). A run of project A that empties A's share pauses although project B, or synthetic rows, keep the table populated.
   - Each of these errs towards a pause, so no table empties silently through them. But "no live records" in the documented rule means something narrower in the code: none of this run's projects' stored Jira records stay. Say that in the rule, or count added and other-scope records.
   - A table emptied across several projects in one run is handled: the records of every project in scope are classified together.

2. **Tables `plannedRetirements` does not report:** `pdlcReviewDecision`, `pdlcRun`, `pdlcStageState` and the link tables. They empty only with the reviews or deliverables they belong to, and those tables are checked. Decisions could in theory empty while their reviews stay, for example if a review's history loses its decisions, and nothing would pause. Acceptable; note it in the rule.

3. **Two statements in the build report are wrong.** It says seven tests changed to `through`; there are eight. It says the `before >= 0` break is caught only by the unit test. Here three database tests also catch it: both "loads a recreated project cleanly" tests and "does not rename references…".

4. **For 12.2.** A catch-up whose core step pauses sets `paused_run_id` and blocks the project until a person confirms (packet P1, B36). Decision 20 makes such pauses likelier in small pilots. This is already designed for and needs no change.

## Run modes, confirmation and 12.1

- Incremental (case C, decision 20 tests), backfill (case D) and the confirmed path all go through `checkRetirements`. In every mode it is the one call at `run.ts:520`.
- Reconcile goes through the same call, but must fix 1 lets an emptying by deletion through.
- Confirmation: once `approved` is set, `pause` is `!confirmed`, and `sameListing` is exact and unchanged. Decision 20 test 2 shows that a different list pauses with `confirmation-differs` and the exact list goes through. A pause on an empty table lists the `deletions`, `retirements`, `key-reused` and `records-orphaned` findings, all of them compared, so the list always names what empties the table.
- 12.1: the diff touches only the import and the `pause` line in `run.ts`. `assertProjectLocks` (`run.ts:613`) still runs just before the final status update, which is still the last statement.

## Breaks

Each break is one line that compiles and was applied alone. I ran `run.test.ts` and `retirements.test.ts` against `rev_dec20r` and restored the file each time.

| # | Break | Result |
|---|---|---|
| 1 | `run.ts:260` remove `\|\| tables.some(emptied)` | Caught: 5 tests (the three changed N1/N2 tests, decision 20 tests 1 and 2) |
| 2 | `retirements.ts:98` `before: live` | Caught: 3 unit tests (`emptied` true case, two `classify` tests) |
| 3 | `retirements.ts:107` `=== 0` to `<= 1` | Caught: unit test and many database tests |
| 4 | `run.ts:260` `tables.some(emptied)` to `lost.some(emptied)` | **Missed** (should fix 1) |
| 5 | `run.ts:260` `\|\| (!deletions.notices.length && tables.some(emptied))` | **Missed** (should fix 1) |
| 6 | `run.ts:269` `'deliverable'` to `'deliverableX'` | **Missed** (should fix 2) |
| 7 | `retirements.ts:88` work products never dependents | Caught: 8 tests elsewhere. Not caught by `run.test.ts:1064`, whose `listed(result)` check is empty after confirmation |
| 8 | `retirements.ts:107` `before > 0` to `before >= 0` | Caught: unit test and 3 database tests (minor 3) |
| — | Candidate fix: `before` counts every stored record | Cases A and B pause, but 4 existing tests fail (must fix 1) |

Probes, in a temporary copy of `run.test.ts`, now removed:

| Case | Result |
|---|---|
| A: reconcile deletes all RAID items | `succeeded`, 3 → 0 |
| B: reconcile deletes both milestones | `succeeded`, 2 → 0 |
| C: incremental retypes both milestones | `paused` |
| D: backfill after retyping the RAID items | `paused` |
