# Build report: decision 20, the sync pauses when a run would leave a table with no live records

## What changed

- `lib/sync/jira/retirements.ts`: `TableLoss` has a new `before` (records of the table before the run, not counting those whose issue raw already holds as deleted). New `emptied(loss)`: `before > 0` and nothing left (`live - retired.length === 0`; `live` still includes the records that leave on their own). Records that leave only with their deliverable are not in `live`, so they count.
- `lib/sync/jira/run.ts` (shared with 13.1, two lines): `emptied` imported, and `|| tables.some(emptied)` added to the `pause` expression in `checkRetirements`. Nothing else in `run.ts` moved. 12.1 order is untouched: the final status is still the last statement and `assertProjectLocks` runs before it.
- Pause, findings and confirmation use the existing path: the pause lists all retirements (the deliverable listing carries the dependents), and `--confirm-deletions <run id>` with exactly that list lets the run through; any other list pauses again with `confirmation-differs`.
- Rule written into `delivery/phase-2/build-report-2.3-sync-2.md`, after "The limit".

Shared files changed: `lib/sync/jira/run.ts` (the two lines above), `lib/sync/jira/run.test.ts`, `lib/sync/jira/retirements.ts`, `lib/sync/jira/retirements.test.ts`, `delivery/phase-2/build-report-2.3-sync-2.md`.

## Existing tests that had to change

The rule is stricter than before, and the sandbox book is small, so eleven existing tests now pause where they used to succeed:

- Seven in `run.test.ts` retire or delete DEMO-3, which holds every outcome, criterion, RAID item and so on: they now go through a `through` helper (run, and if paused, confirm with the run's own id). Their other assertions are unchanged.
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

The `before >= 0` break is not caught by the database test for an already-empty table: `plannedRetirements` only reports tables that hold records, so that case is covered by the unit test alone.

## Checks

- tsc clean, eslint clean, `npm run build` clean (run alone).
- Full vitest with `rev_dec20`, `--maxWorkers=3`: 128 files passed, 2688 tests passed, 1 skipped.
