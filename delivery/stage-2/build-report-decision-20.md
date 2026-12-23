# Build report: decision 20, the sync pauses when a run would leave a table with no live records

## What changed

- `lib/sync/jira/retirements.ts`: `TableLoss` has a new `before` (records of the table before the run, not counting those whose issue raw already holds as deleted). New `emptied(loss)`: `before > 0` and nothing left (`live - retired.length === 0`; `live` still includes the records that leave on their own). Records that leave only with their deliverable are not in `live`, so they count.
- `lib/sync/jira/run.ts` (shared with 13.1, two lines): `emptied` imported, and `|| tables.some(emptied)` added to the `pause` expression in `checkRetirements`. Nothing else in `run.ts` moved. 12.1 order is untouched: the final status is still the last statement and `assertProjectLocks` runs before it.
- Pause, findings and confirmation use the existing path: the pause lists all retirements (the deliverable listing carries the dependents), and `--confirm-deletions <run id>` with exactly that list lets the run through; any other list pauses again with `confirmation-differs`.
- Rule written into `delivery/phase-2/build-report-2.3-sync-2.md`, after "The limit".

Shared files changed: `lib/sync/jira/run.ts` (the two lines above), `lib/sync/jira/run.test.ts`, `lib/sync/jira/retirements.ts`, `lib/sync/jira/retirements.test.ts`, `delivery/phase-2/build-report-2.3-sync-2.md`.

## Existing tests that had to change

The rule is stricter than before, and the sandbox book is small, so existing tests now pause where they used to succeed:

- Eight in `run.test.ts` retire or delete DEMO-3, which holds every outcome, criterion, RAID item and so on: they now go through a `through` helper (run, and if paused, confirm with the run's own id). Their other assertions are unchanged.
- Three ("knows a decided review by its decisions", "follows a work product whose key changed", "reports every small loss") remove the last record of a table. They now expect the pause and its `retirements` listing; the last one confirms the final batch.
- Three `classify` tests got `before` in their expected `TableLoss`.

## New tests (all in `run.test.ts` under "Decision 20", and `retirements.test.ts` under "emptied")

1. Three valid deliverables retyped (DEMO-3, 4, 8): paused, one `retirements` finding for deliverable naming the three with dependents including outcome, nothing written.
2. A confirmation with a different list (two of the three) pauses with `confirmation-differs`; the exact list succeeds and outcome, RAID item and milestone end empty.
3. A table already empty: the next run (nothing changed) succeeds.
4. Unit: `emptied` true when records leave on their own or with their deliverable; false when one record stays, or the table was already empty.

## Breaks (one-line changes that compile, each restored)

| Break | Caught by |
|---|---|
| Remove `|| tables.some(emptied)` from `pause` | Decision 20 tests 1 and 2 |
| `before > 0` to `before >= 0` | `emptied` unit test "is false ... already empty" |
| `live - retired.length === 0` to `live === 0` | `emptied` unit test "is true ..." |

The `before >= 0` break is caught by the unit test and, as the review found, by three database tests ("loads a recreated project cleanly" in backfill and incremental, "does not rename references to a key when the deleted issue that once had it returns under another"). The earlier statement here was wrong.

## Checks

- tsc clean, eslint clean, `npm run build` clean (run alone).
- Full vitest with `rev_dec20`, `--maxWorkers=3`: 128 files passed, 2688 tests passed, 1 skipped.

## Fixes after review (review-decision-20.md)

**Must: a reconcile that deletes every record of a table in Jira now pauses.** A reconcile marks the missing issues deleted in raw before `checkRetirements` runs, so `before` (which left out records whose issue is deleted) was 0 and `emptied` false. Now `plannedRetirements` takes `deletedNow` (the issue ids of this run's `deletions` notices, passed from `checkRetirements`) and `classify` counts those in `before`, while records whose issue was deleted by an earlier run stay out. Changed files: `lib/db/upsert.ts` (option and pass-through), `lib/sync/jira/retirements.ts` (`classify` fourth parameter), `lib/sync/jira/run.ts` (one argument in `checkRetirements`; shared with 13.1).

Why the reviewer's simple version (drop the `!r.deletedAt` filter) broke four tests, and why this one does not: the classify unit test "leaves out records whose own issue is deleted" and the database tests "loads a recreated project cleanly" (backfill and incremental) and "does not rename references..." all hold issues deleted by an earlier run, so counting every deleted record made `before` too large and tables that only lost such records looked emptied. With `deletedNow` empty or naming only this run's deletions, they are unchanged and pass for the right reason: their earlier deletions are not this run's.

Tests: both reviewer cases (three RAID items; both milestones) pause, the `deletions` finding lists the keys, a shorter list pauses again, and the exact list succeeds. A unit test for `before`. A test that an earlier deletion is not counted.

**Should.**
- `through` now expects the first run to pause and to list a `retirements`, `deletions` or `key-reused` finding, and returns the paused run as `paused`.
- The three assertions that could not fail after a confirmation now check the paused run's `retirements` listing: `[]` for the deleted-deliverable cases, `[['deliverable', ['DEMO-3']]]` for the retyped one.
- New database test: a deliverable added to the book (DEMO-701, holding nothing) is retired in a run that succeeds without a confirmation; no `records-retired` or `retirements`, one `deliverable-retired`.
- README and the comment above `checkRetirements` state the new rule. The rule's documentation says what "no live records" means in the code and that the differences err towards a pause, and names the tables not checked on their own.

**Minor.** The two numbers in this report are corrected (eight tests use `through`; the `before >= 0` break is also caught by three database tests).

**Breaks, each one line, caught, restored** (Decision 20, "names each deliverable retired", "lets one deliverable that loses", "does not report records that went" and unit tests):

| Break | Caught by |
|---|---|
| `tables.some(emptied)` to `lost.some(emptied)` | 5 tests, among them "names each deliverable retired below the threshold" (through now asserts the pause) and both reconcile cases |
| `|| (!deletions.notices.length && tables.some(emptied))` | both reconcile cases, and "does not report records that went..." |
| `table !== 'deliverable'` to `'deliverableX'` | the new unconfirmed-deliverable test |
| `deletedNow.has(r.id)` to `false` | both reconcile cases |
