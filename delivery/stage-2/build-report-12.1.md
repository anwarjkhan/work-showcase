# Build report 12.1: run lock and two connections

Branch `build/12.1`, built on `4f829f7`. Packet: [packet-12-13-live-sync.md](packet-12-13-live-sync.md), sections 1, 2, 3 and the 12.1 row of section 7.

## What was built

- `lib/sync/locks.ts`: the only file that writes a lock key (project 727203, feed 727204, budget 727205, writer 727202, all in the two-integer form except the writer). Also `takeTestSuiteLock` for the database test files that share one database (see deviations).
- `lib/sync/connections.ts`: `openRunConnections(pool, runId)` and `readDbConnection()` (`SYNC_DB_CONNECTION`). Two dedicated connections, session settings set on both, error listeners on both, `release(error?)` that unlocks, resets the settings and destroys a connection that saw an error.
- `createDb()` now returns `{ db, pool, close }`. `runJiraSync` takes `pool` instead of `db`.
- `runJiraSync` (2.4): project keys and `SYNC_DB_CONNECTION` checked, project locks taken in sorted order on the lock connection (`refused` result, no record, no request, if one is taken), overlapping `running` rows marked `interrupted`, run row inserted on the lock connection, main data transaction on the data connection with the final status as its last statement, failure written on the lock connection with `where status = 'running'`, `release()` in `finally`.
- Fetch phase and write phase (2.3): every request to Jira is made before `takeWriterLock`; `dropReusedKeys`, `saveHistories`, `writeLinks`, `saveAccounts`, field and status maps, `ensureDirectory`, all core writes and `moveCursors` come after it. The accounts to ask Jira for are worked out from reads (`previewHistories`, `findReusedKeys`), so no request follows the lock. Field and status maps are upserted (`saveMaps`); links are upserted; `writePage` has the `updated <=` guard; `reconcile()` marks only inside the run's projects.
- Portfolio importer: feed lock as the first statement of its transaction, `refused` and no record when taken.
- Migration `0004_sync_run_projects` (drizzle-kit, snapshot included): `sync_run.project_keys text[] not null default '{}'`, GIN index `sync_run_project_keys_idx`, all `running` rows set to `failed` with `interrupted`. **Number used: 0004.** The coordinator will regenerate it as `0005_sync_run_projects` on top of the merged packet 08 journal.
- Scripts: `jira-sync.mjs` passes the pool and reports a refused run; `portfolio-import.mjs` checks `SYNC_DB_CONNECTION`. README: one run per project, `SYNC_DB_CONNECTION`, and the "stop the sync before migrating" deploy step. `.env.example` has `SYNC_DB_CONNECTION`.
- `scripts/db.mjs test` runs the new database test files.

## Deviations from the packet, with reasons

1. **`feed.name` does not exist.** `PortfolioFeed` has `kind` only. The feed lock key uses `feed.kind` (`'feed:' || kind`). One portfolio feed per kind, so this is the same thing. Reviewer: confirm, or add a `name`.
2. **2.4 steps 3, 6 and 7 are seams only.** Step 3 (`backfill-unfinished`) needs `sync.backfill_position`, created by 12.2's migration; steps 6 and 7 are 12.2 and 13.1. Comments mark the places; `JiraResult.reason` already allows `'backfill-unfinished'` but nothing returns it.
3. **L10 tests the primitive.** The purge (13.1) and backfill steps (12.2) do not exist, so the test commits transactions on the data connection of a held run and shows a second run is refused after each. Redo it with the real purge and step when they land.
4. **L05 and L06 do not check the reservation** ("still counts in the hour"): the ledger is 12.2. They check the rest. L06 stops the child in its write phase with a table lock on `raw.jira_issue_link`, after it holds the writer lock.
5. **L15** checks no row and no request; the `dueRuns` half (B17) is 12.2.
6. **L17 is scaled** in the always-on suite: the database default is set to 3 seconds and a Jira call takes 8 seconds. The real form (an 11 minute call, database default 5 minutes) runs with `DI_LONG_TESTS=1`; see the results below. The client's own 60 second per-request timeout had to be raised for it (`timeoutMs`), since one request is what the fake holds open.
7. **Invalid project scope** now returns `failed` without opening connections and without a record (before it wrote a failed record). Nothing ran.
8. **`writeLinks`** also deletes links that Jira no longer lists (scoped to the run's projects, `link_id not in` the new set). The packet names only the upsert; without the delete, removed links would stay for ever. `saveMaps` likewise deletes the site's rows not in the new set, as the packet says for the maps.
9. **Retired key in old tests.** Six database test files took session lock 727201 to take turns on the shared database. L16 forbids that number, so they call `takeTestSuiteLock` (key 727209, in `locks.ts`). `run.test.ts` was updated for `pool`, the refused result and the project-keyed interrupted marking.
10. If the run's error is not a Jira error (a database error, say), the record is written and the error is rethrown, as before; both connections are then destroyed.

## Break list (each broken on purpose, a test failed, then restored)

| Guard | Break | Test that failed |
|---|---|---|
| Lock taken | ignore the result of `tryProjectLock` | L01, L15 |
| Lock order | stop sorting the project keys | L03 |
| Locks freed on refusal and on release | remove `unlockAll` in the refusal path and in `release` | L15 (either alone is covered by the other, so the break needs both); `release frees the project locks` in `connections.test.ts` for `release` alone |
| Lock lost | (a lost lock connection frees its locks; the run record stays `running`) a child process killed | L05, L06 (fail when the interrupted marking is removed) |
| Keepalives | remove `tcp_keepalives_idle` | L11 (connections) |
| Data idle timeout | remove `SET idle_in_transaction_session_timeout = 0` | L11 (in a run), L17 |
| Lock idle timeout | remove the `1min` setting | L11 (connections) |
| Settings reset | remove the `RESET`s before return to the pool | `puts the session settings back` |
| Error listeners | remove `client.on('error', …)` | `keeps the process alive when a connection of a run is lost` (asserts a listener on both connections, and the process survives) |
| Destroy on error | `release(error)` stops destroying both | `release destroys both connections when it is given an error` |
| Interrupted rows | remove the `project_keys &&` overlap | L08 |
| Interrupted rows | remove the marking | L05, L06, L08 |
| Failed status guard | remove `status = 'running'` from the lock connection's failure write | L14 (a commit that landed) |
| Writer lock | remove `takeWriterLock` | `the writer lock is taken before any shared table is written` |
| Final status last | add a statement after the status update | `the final status is the last statement … before COMMIT` |
| Reconcile scope | remove the project filter on the marking | L13 |
| `writePage` guard | remove `setWhere` | `writePage: a run that read an older copy …` |
| Stale links, stale maps | skip the deletes | `writeLinks`, `saveMaps` tests |
| Feed lock | bypass `tryFeedLock` | L04 |
| `SYNC_DB_CONNECTION` | remove the check | L12 |
| Retired key | add the number in a comment | L16 |

## Things a reviewer should look at

- **A lost lock connection is not noticed by the run.** The server drops the locks, and a second run for the same project could start while the first goes on. The packet does not ask for a check. A cheap one: run a statement on the lock connection just before the final status write, and fail if it errors.
- **Pool size.** A run takes two connections. A pool of N allows N/2 runs at once; with more waiting, runs can each hold a lock connection and wait for a data connection. 12.2 runs one project after another, so it does not arise there.
- A `drizzle` transaction cannot say whether a failed `COMMIT` landed; the lock connection settles it with the `status = 'running'` guard, and a landed commit is returned as it was (no error raised).
- `raw.jira_issue` rows written in the fetch phase are held until commit while a run waits for the writer lock. L13 covers the case that matters (the moved issue). Two runs that each wait on a row of the other would be ended by Postgres's deadlock check, not by us.
- Windows: `SIGKILL` in L05 and L06 is `TerminateProcess`; Postgres frees the locks when the socket closes, which was immediate here.

## Checks

See the end of this file (filled in when the last run finished).

- `npx tsc --noEmit`, `npx eslint .` and `npm run build`: clean.
- Full vitest with the database (`rev_121`, `--maxWorkers=3`): 101 files passed, 1978 tests passed, 1 skipped (the 11 minute L17, which needs `DI_LONG_TESTS=1`).
- The 11 minute L17 on its own (`DI_LONG_TESTS=1`, one `changelogs` call held 11 minutes, database default `5min`): passed, 664 s. (Two earlier attempts timed out because the fake held both pages of the call, and the client's 60 s per-request timeout applied; the test was corrected, not the code.)
- `import.test.ts` "serialises competing loads" changed: the second of two simultaneous imports is now `refused` (or `rejected` as a duplicate if it starts just after).
- `npm run db:generate` after the migration: "No schema changes".

## Fixes after review

Review: `review-12.1.md` (commit 41d5e67). Migration number is unchanged: 0004 (`0004_sync_run_projects`); the coordinator regenerates it as 0005 after packet 08 merges.

### M1, a lost lock connection went unnoticed
- `idle_session_timeout = 0` is now set on both connections and is in the reset list (`lib/sync/connections.ts`).
- `assertProjectLocks(db, lockPid, keys)` is exported from `lib/sync/locks.ts`. It reads `pg_locks` from the data connection and throws when the lock connection's backend no longer holds every project lock. `openRunConnections` returns `lockPid`. `runJiraSync` calls it just before the final status statement, which is still the last statement before `COMMIT`. The transaction rolls back and the run ends `failed` with "The run lost its project lock ... Nothing was saved." 13.1's purge and 12.2's steps call the same function before their commits.
- The failure write on a dead lock connection no longer replaces the run's own error (m1): the write error is swallowed, the record stays `running` for the next run to mark, and the run's own error is returned or thrown. A write error while `finishing` is still rethrown (the commit may have landed).
- Tests: L18 (lock backend killed during fetch; run 2 gets in; run 1 ends `failed`, saves nothing, the `interrupted` record is not overwritten) and an L11 variant (`idle_session_timeout='2s'` on the database, a 4.5 s fetch: both connections show `0`, the run succeeds with the lock held). L11 in `connections.test.ts` also asserts `idle_session_timeout` is `0` on both. L18 was added to the packet's L table, to 2.1 (the sentence, and `application_name`/`idle_session_timeout` in the settings SQL), and to T18 in the threat model.
- Packet 2.2 and 2.4 now say `feed.kind` (parameter renamed `feedKey` in `tryFeedLock`).

### S1 to S5
- S1: L08 has an old `running` row for `[A]` and for `[B]` and a run for `[A,B]`; the `[A]` and `[A,B]` rows are marked `interrupted`, `[B]` too (it shares B), and an unrelated `[]` row stays.
- S2: L07 has a held `running` record of another project that stays `running` after A fails.
- S3: `writeLinks` mirror case, a link whose end in the run's project is the outward one and which is no longer listed, is deleted.
- S4: L04 holds the writer lock in another transaction and the feed lock in a third; a second import returns `refused` at once.
- S5: the settings-reset test takes two clients after release and checks all of `application_name`, the three keepalives, `idle_session_timeout` and `idle_in_transaction_session_timeout` (the database default of `idle_session_timeout` is set to `1h` so the reset is visible).

### Minors
- m5: `runId` is used: `application_name` is `di-sync:<runId>` on both connections.
- m2 (for the reader): a cut `COMMIT` can stall the failure write until the keepalives notice (about a minute).
- m3 (for 12.2): its retry should treat SQLSTATE `40P01` (deadlock detected) as retryable.
- m4, m6: no change, as the review said.

### Breaks for the fixes (each applied alone, the named test failed, file restored)
| Break | Failing test |
|---|---|
| remove `SET idle_session_timeout = 0` from the session settings | L11 idle_session_timeout variant |
| remove the `assertProjectLocks` call | L18 |
| failure write rethrows instead of keeping the run's error | L18 |
| remove `|| !finishing` | L18 |
| `&&` to `@>` in the interrupted marking (B01) | L08 |
| failure write marks every running Jira row (B02) | L07 |
| drop `or outward_issue_id in (scoped)` (B05) | writeLinks |
| writer lock before feed lock in `import.ts` (B06) | L04 |
| drop `idle_in_transaction_session_timeout` from RESET (B07) | settings reset |
| drop `idle_session_timeout` from RESET | settings reset |

### After the merge of packet 08 (estate scanner)
- The migration is `0005_sync_run_projects` after the merge (the coordinator regenerated it); `migration-0005.test.ts`.
- L16 failed because `lib/estate/scan.ts` took its own advisory locks with literal keys. All estate scan keys now live in `lib/sync/locks.ts`: the scan lock is 727206 and the write gate 727207, both single-key, so neither is one of the sync's two-key classes 727203 and 727204. Helpers: `tryEstateScanLock`, `releaseEstateScanLock`, `waitEstateWriteGate`, `takeEstateGateShared`, `estateScanStillHeld` (which also checks `objsubid = 1`), plus test helpers (`estateScanHolders`, `takeEstateScanLockOn`, `takeEstateGateSharedOn`, `estateGateHeldShared`, `unlockAllOn`, `takeEstateLookalikeLockOn`). `scan.ts`, `scan.test.ts`, `scan.odd.test.ts` and `scan-harness.ts` use them. Behaviour is unchanged. `scan.ts` still exports `WRITE_GATE`, now `= ESTATE_WRITE_GATE` from `locks.ts`; the retired-key comment is gone. The packet's 2.2 table lists both keys as the estate scan's. Note for build/08.7: it imports `WRITE_GATE` for approvals, but any direct `pg_advisory_xact_lock_shared` call there will trip L16; it should call `takeEstateGateShared` from `locks.ts`.
- New test file `lib/sync/estate-locks.test.ts` (in `scripts/db.mjs`): a two-key lock with the scan lock's number held by the holder's own backend does not count as held.
- Breaks (restored): a literal 727207 in `scan.ts` fails L16; a direct `pg_advisory_unlock_all` call in `scan.ts` fails L16; dropping `objsubid = 1` from `estateScanStillHeld` fails the new estate-locks test.
