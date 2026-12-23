# Build report: 08.7, suggested field and status maps

Branch `build/08.7`. Paths are under `prototypes/delivery-intelligence/`.

## What was built

Most of the machinery was already there from 08.6: `score.ts` finds near-misses and records a suggestion for each (same words, alias, similar), `suggested_map` stores them for each run and configuration, `approved_map` holds approvals, and `reassess` works the classes out again from stored rows. 08.7 adds the path a person uses, and what the screen (08.8) reads.

- `lib/estate/maps.ts` (new), the only module that writes `approved_map`:
  - `listSuggestions(db, runId)`: every suggestion of a run with its configuration short id, match kind, number of projects, and state (`suggested` or `approved`, with who and when). Ordered, so a screen does not move about.
  - `approveMap(db, {runId, fingerprint, itemKind, issueType, templateItem, candidate, approvedBy})`: one transaction. Checks the person, that the scan is complete, and that this run suggested that name for that item; records who and when; then `reassess` in the same transaction. If the classes cannot be worked out, nothing is recorded. Approving the same map twice changes nothing. An item or candidate already mapped to something else is refused with a message to withdraw it first. Takes an advisory lock for the site so two approvals take turns.
  - `withdrawMap(db, {runId, approvalId, withdrawnBy})`: lapses a live approval, records who withdrew it, and reassesses. The row stays as a lapsed one.
  - `requirePerson`: refuses blank names and names that look like automation (system, bot, scan, job, cron, and so on). Automation never approves: the scan and `assess` never write `approved_map` (a test reads every other module in `lib/estate` for an insert).
- Review item b5: `assess.ts` `persist` adds a site warning `usage-not-measured` (exported `USAGE_NOT_MEASURED`) to `scan_run.warnings`, one for each usage field that an approved map made present and that has no `usage_count` row, with the number of projects. It is written by `reassess` (so by approve and withdraw) and by every scan; the next scan counts the field and the warning goes. A field that is missing a count for another reason gets no such warning.
- Migration `0005_gray_gwen_stacy.sql`: `approved_map.withdrawn_by` (nullable) and a check that it is non-blank and only set on a lapsed row. A second `db:generate` produces nothing.

## Deviations from the packet

- The packet names no table column for who withdrew a map, and the 08.2 table only had `lapsed_at`. I added `withdrawn_by` so a withdrawal is attributable. A map that lapsed because its configuration changed has it null.
- Only a name already in `suggested_map` for that run can be approved. After a similar suggestion is approved, the other similar candidates for that item disappear from the list (the item is now absorbed), so switching to another candidate means withdrawing first.
- Suggestions are not stored with their state; the state is read by joining the live approvals. Same-words and alias suggestions are approvable too, though they apply already.

## Cases

No new case ids in section 11. E07 and E08 are covered again through the new path (tests named `E07: ...` and `E08: ...` in `lib/estate/maps.test.ts`); E36 and the b2 approval stay in `assess.test.ts` and still pass.

## Breaks (one-line change that compiles, test failed, restored)

| Break | Caught by |
|---|---|
| `requirePerson`: automation check made `if (false)` | "refuses a blank name and the names of automation" |
| `approveMap`: suggested check made `if (false)` | "refuses a name that was never suggested" |
| `approveMap`: already-mapped item check made `if (false)` | "keeps one live map for each template item and each candidate" |
| `withdrawMap`: drop `withdrawnBy` from the update | "records who withdrew it" |
| b5: missing-count condition replaced by `false` | "says the usage of a field made present by an approval is not measured" |
| b5: approval condition replaced by `true` | "says nothing for a field no approval made present" (first version of that test passed this break; the test now deletes the counts first) |
| An `insert` into `approved_map` added to `assess.ts` | "only maps.ts writes the approved maps" |

## Checks

tsc, eslint and `npm run build` (alone) clean. Full vitest with the database (`rev_087`, `--maxWorkers=3`): 121 files, 2,598 passed, 1 skipped (the skip is not new). `maps.test.ts`: 16 tests.

## For a reviewer

- `assess.ts` changed (about 25 lines, b5 only): `Plan.viaApproval`, the `unmeasured` block in `persist`, and the combined warnings.
- `lib/db/schema/estate.ts` and `lib/db/migrations/0005*`, `meta/_journal.json`, `meta/0005_snapshot.json`: the one column.
- Withdrawal of an approval does not change older runs of the site: only the run named is reassessed. Readers use the current view, which a later scan will recompute from the live approvals.
- The names that look like automation are a prefix list in `maps.ts`; it is a guard against a script calling the function, not an identity check. Real sign-in belongs to a later packet.

## Fixes after review

Review: `delivery/stage-2/review-08.7.md` (not ready, one must-fix). Fixes made on `build/08.7` from `74ed611`.

### Findings and changes

- **M1 (must).** `approveMap` and `withdrawMap` now go through one function, `shownRun` in `maps.ts`. It takes `WRITE_GATE` exclusively first (a scan's write holds it shared, so an approval waits for a write in flight and a later write sees the approval; approvals also take turns), then refuses a run that is not complete, a `project` run, and any run that is not `currentScan(site)`, with "not the scan shown: a newer scan has finished. Reload the page and ... again." The old per-site approval lock is removed: the gate covers it. `listSuggestions` shows `approved` only for the scan shown, because an approval reassesses that scan alone; an older run lists everything as `suggested`.
- **S1.** The guard splits a name into words (on non-letters and at a lower-to-upper step) and refuses a whole word in the list, not a prefix. The comment says it is a seam until sign-in (packet 32), checks a string and not who sent the request, and does not check account ids (that claim is gone).
- **S2.** A unique-index error (code 23505, also inside a wrapped cause) becomes "Another approval of this map was recorded at the same moment. Reload the page and look again."
- **S3.** Test: an approval on another site is not lapsed by a withdrawal on this site.
- **m1.** The b5 warning counts only `similar` approved field maps (`assess.ts`).
- **m2.** Not done, on purpose: an approved issue-type map makes usage fields present only through the issue types a field applies to, and the sample has no such case, so there is no data to prove the warning against. Left as a known gap for a later task.
- **m3.** Test with a project made Not assessed: the warning counts 1 project, not 2.
- **m4.** The guard test now forbids insert and delete of `approved_map` outside `maps.ts`, allows only `set({ lapsedAt: sql`now()` })` as an update (the lapse on a changed configuration in `assess.ts`), and forbids raw SQL that writes the table.
- **m6.** Tests store and compare the trimmed names for approval and withdrawal.
- **m7.** `now` is removed from `approveMap` and `withdrawMap`; tests check times against a before/after range. tsc refuses a caller that passes it.
- **m8.** `0005_gray_gwen_stacy.sql` and its snapshot deleted; regenerated with `npx drizzle-kit generate --name estate_map_withdrawn_by`. The SQL is identical to the old file. A second generate says "No schema changes". The scratch database `rev_087` had the old migration applied, so I removed its last migrations row and the column before the full run.

### Tests added (in `maps.test.ts`, 26 tests, was 16)

M1 stale run (scans A then B, approve and withdraw against A refused, listing on A not "approved"); M1 project run refused; M1 race (an approval waits while a write holds the gate, then is refused because that scan became the one shown); M1 a scan write waits for an open approval, and the next scan's classes include approvals; S1 both name lists; S2 three concurrent approvals give one id and one row, concurrent withdrawals give one success; S2 unique error message; S3; m1; m3; m4; m6.

### Breaks (one line each, test failed, restored)

| Break | Caught by |
|---|---|
| Drop the exclusive gate line in `shownRun` | M1 race, M1 write-waits, S2 concurrent approvals (and later tests of that group) |
| `if (shown?.id !== run.id)` made `if (false)` | M1 stale run; M1 race |
| `run.kind === 'project'` check made `if (false)` | M1 one-project scan |
| `listSuggestions` shown flag forced true | M1 stale run (listing) |
| Guard back to prefix match | S1 name lists |
| `23505` check made never match | S2 unique-index message |
| Withdrawal ignores the site | S3 |
| b5 takes any approved field, not only `similar` | m1 |
| b5 counts Not assessed projects | m3 (my first attempt hit the other, similar line in `assess.ts` and was not caught; the second, on the right line, was) |
| `set({ lapsedAt: null })` in `assess.ts` | m4 guard |
| Raw `delete from estate.approved_map` in `assess.ts` | m4 guard |
| Stores the untrimmed `approvedBy` | m6 (name test) |

### Checks

`tsc --noEmit` clean; `eslint .` clean; `npm run build` (alone) clean; full vitest with `rev_087`, `--maxWorkers=3`: 121 files, 2,609 tests, all passed (the first full run showed 6 failing suites, all from the stale migrations row in my scratch database described under m8; none after the fix). Second `drizzle-kit generate`: nothing.

### For a reviewer

- `maps.ts` now imports `WRITE_GATE` from `scan.ts` and `currentScan` from `current.ts`.
- The gate is global, not per site: approvals and scan writes are short, and the scan lock is a different lock, so there is no deadlock with a running scan.
- 08.8's screen should handle the "not the scan shown" message by reloading.
- **Merge of codex/stage-1-and-wp11 (a90a805), `--no-ff`.** The journal clashed: took codex's journal and snapshots, deleted my 0005 and regenerated with `--name estate_map_withdrawn_by`; it is now `0006_estate_map_withdrawn_by.sql`, identical SQL to before, and a second generate produces nothing. `migration-0005.test.ts` now checks `0005_sync_run_projects` is at idx 5, not last. Rule L16: the exclusive gate in `maps.ts` now calls the new `takeEstateGateExclusive` in `lib/sync/locks.ts` (also `takeEstateGateExclusiveOn` for tests); `maps.test.ts` uses the locks.ts helpers, with no pg_advisory call or literal key left. Breaks: a direct `pg_advisory_xact_lock(727207)` in `maps.ts` fails L16 (`locks.test.ts`); dropping the exclusive gate fails the M1 race and write-waits tests and the S2 concurrency test. Checks: tsc, eslint, `npm run build` clean; full vitest on `rev_087m`: 129 files, 2,709 passed, 1 skipped. (An earlier full run had 7 timeouts in assess, scan.odd and maps tests while the machine was loaded; those three files passed alone and the next full run passed.)
