# Review 12.1: run lock and two connections

| | |
|---|---|
| Branch | `build/12.1` at `b383ae2`, built on `4f829f7` |
| Reviewer | A fresh Opus instance that did not build it |
| Read | Packet 12-13 sections 1, 2, 3, 7, 9 and the L cases (4 and 6 skimmed for what 12.2 and 13.1 need), threat model T18, build report 12.1, the diff `4f829f7..b383ae2` |
| Database | `rev_121r` only |

## Verdict: not ready

The lock design is built as the packet says, and most of it is right: per-project session locks on a connection of their own, taken in sorted order, refused without queueing, unlocked on every path, with the interrupted marking limited to overlapping `project_keys`. One gap is a must fix. A run does not notice when it loses its lock connection, and the database's own `idle_session_timeout` can end that connection in the middle of a run. I showed both cases on this branch: a second run for the same project then runs at the same time as the first, and both report `succeeded`. The fix is small (M1). With M1 fixed and its two tests added, I would pass this without another full review.

Checks on `b383ae2`, run from `/C/dev/...` with `DATABASE_URL=…/rev_121r`:

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx eslint .` | clean |
| `npx vitest run --maxWorkers=3` | 101 files, 1978 passed, 1 skipped (the gated 11-minute L17). Same as the build report |
| Scaled L17 alone | passed in 17.6 s (two `changelogs` calls of 8 s each, with a database default of 3 s). It fails when the data connection's `SET … = 0` is removed |
| Gated L17 (`DI_LONG_TESTS=1`) | not run, as instructed |
| `git status` after all breaks and probes | clean |

## Must fix

### M1. A lost lock connection is not noticed, and the database can end it

**What happens.** The lock connection runs no statement between inserting the run's row (`run.ts:585`) and the failure write or `release()` (`run.ts:621-638`). If its session ends in between, Postgres frees the project locks and the run carries on. `release()` sees the connection in `failed`, destroys it without a word (`connections.ts:84-105`), and the run returns `succeeded`.

**Two cases, both shown on this branch with a test file I added, ran and then deleted:**

1. *Terminated lock backend.* Run 1 for `DEMO` waits inside its fetch phase, and its lock backend is ended with `pg_terminate_backend`. Run 2 for `DEMO` is **not refused**: it made 3 Jira requests and marked run 1's live record `failed` with `interrupted`. Then both runs finished `succeeded`, and run 1's final statement wrote `succeeded` over the `interrupted` marking. Neither run noticed anything.
2. *`idle_session_timeout` (Postgres 14 and later; the server here is 16.16).* With `ALTER DATABASE … SET idle_session_timeout = '2s'` and a run that spends 4.5 s in its fetch phase, the lock connection was ended after 2 s while idle outside a transaction. `pg_locks` showed the project lock held at 1 s and gone at 4.5 s, and the run still returned `succeeded`. The data connection is not affected, because it sits in a transaction and the setting applies only outside one. The lock connection is idle outside a transaction for the whole run, hours in a backfill, so any database default of `idle_session_timeout` shorter than a run frees its locks. This is the same kind of firm default that the packet tells the data connection to override (2.1: "The `SET … = 0` is explicit, so it overrides any default the firm's database sets"). It applies even more to the lock connection.

**Does the packet already require this?** Yes, in effect. Section 2.1 says the lock connection "takes and holds the session-level project locks for the whole run, backfill steps included", and T18 is about the database cutting the sync off. The packet does not name a check, but the code cannot claim it holds the locks for the whole run without one. The builder flagged it in "Things a reviewer should look at". That was right.

**Is the writer lock (727202) enough to keep the data safe?** For 12.1's tables, mostly yes. The shared-table writes are serialised, the write phase reads `raw.jira_issue` again after the lock (`loadIssues` at `run.ts:485`), `moveCursors` uses `greatest`, and `writePage` has the `updated <=` guard, so the two runs in case 1 left consistent `raw` and `core`. It is not enough for the rest:

- The second run marks a live run `interrupted`. In case 1 the first run then wrote `succeeded` over it, so for a time the record said the opposite of what was true. If the first run had failed instead, its guarded failure write (`status = 'running'`) would have found nothing to write.
- Both fetch phases write the same `raw.jira_issue` rows, so the second run waits on the first's row locks for as long as the first runs, which can be hours. Two transactions that each write rows the other holds are ended by Postgres's deadlock check, which shows up as an unexpected error.
- 12.2 and 13.1 rely on the project lock, not on 727202: the backfill position and its steps, `paused_run_id`, the budget reservations of "the run", and the purge committing before the main transaction. Two backfills of one project at once would each move `after_issue_id`.

So the lock is what keeps two runs of one project apart, and the run must know whether it still holds it. **Must.**

**Fix.**

1. `connections.ts:35-37`: add `SET idle_session_timeout = 0` to both connections, or at least to the lock connection, and add `idle_session_timeout` to `RESET` (`connections.ts:38`). It needs a test like L11: `SHOW idle_session_timeout` is `0` on both connections when the database default is `2s`.
2. Check that the locks are still held before every commit on the data connection. In `run.ts`, inside `dataDb.transaction`, just before the final status update at `run.ts:613`, run a statement on the **data** connection such as:
   `select count(*) from pg_locks where locktype = 'advisory' and classid = 727203 and objsubid = 2 and granted and pid = $lockPid and objid = any(array[hashtext('jira:' || k) …]::oid[])`.
   Capture `$lockPid` with `pg_backend_pid()` in `openRunConnections`. When the count is not the number of project keys, throw a `JiraError` such as "The run lost its project lock.", so the data transaction rolls back. The final status update is still the last statement before `COMMIT`. Put the check in `locks.ts` (for example `assertProjectLocks(dataDb, lockPid, keys)`) so that L16 still holds and 13.1's purge and 12.2's steps can call it before their own commits. Also treat `failed.has(lock)` (the error listener fired) as a failure of the run, not only as a reason to destroy the connection. A check from the data connection is better than `select 1` on the lock connection, because it proves that the lock is held, not only that the socket answers. It also runs inside the transaction that is about to commit, so the gap is milliseconds.
3. Tests: L18 (new): with the lock backend terminated during the fetch phase, the run ends `failed`, its data rolls back, and its record stays `running` (the lock connection is gone) or is marked `interrupted` by the next run. The `idle_session_timeout` case above, as an L11 variant. The second test also pins down `run.ts:630` (`wrote.length || !finishing`). That branch is reachable only after a lost lock, and today no test fails when `|| !finishing` is removed (break B03).
4. One sentence in the packet's 2.1 and in T18: "The data connection checks before each commit that the lock connection still holds every project lock; `idle_session_timeout` is set to 0 on both connections."

## Should fix

### S1. The interrupted marking has no test for a run whose scope is larger than the old row's

`run.ts:584` uses `&&` (overlap), which is right. Changing it to `@>` (the old row contains the run's keys) passes every test (break B01), because L08 runs for `[A]` only. The case it misses is an old `running` row for `[A]` and a new run for `[A, B]`: with `@>` it would stay `running` for ever. Add that row to L08 (`run.locks.test.ts:334`).

### S2. The failure write on the lock connection is not tested against another project's running row

`run.ts:628` guards by `id = runId and status = 'running'`. Replacing the id with `source = 'jira'` (so a failing run marks every running Jira run `failed`) passes every test (break B02). Concrete case: run A fails while run B (another project) is in its fetch phase. B's record would read `failed` until B's commit wrote over it, and 12.3 reads those records. Add to L07 (`run.locks.test.ts:306`) a held run for B that is still `running` after A fails.

### S3. `writeLinks` deletes stale links on both ends, but only one end is tested

Deleting the `or outward_issue_id in (scoped)` clause at `raw.ts:213` passes every test (break B05). The `raw.write.test.ts:45` case removes a link whose run-side end is the inward one only. Add the mirror case: a link from an issue of the other project to the run's issue, which the run's issue no longer lists.

### S4. The importer's lock order is not tested

2.2 says the feed lock comes first, then the writer lock. Taking `takeWriterLock(tx)` before `tryFeedLock` (`import.ts:55`) passes every test (break B06). With that order, a second import would wait behind any Jira write phase before being refused, and the order rule that rules out deadlock would be broken. Add to L04 a case where the writer lock is held by another transaction and a second import of a held feed returns `refused` at once, without waiting.

### S5. One setting is not checked before a connection goes back to the pool

Taking `idle_in_transaction_session_timeout` out of `RESET` (`connections.ts:38`) passes every test (break B07). The "puts the session settings back" test (`connections.test.ts:69`) does not check that setting. A data connection would then go back to the pool with no idle limit, or a lock connection with `1min`, and the next app transaction on it would get that limit in place of the database's. Assert all five settings, plus `idle_session_timeout` once M1 adds it.

## Minor

- **m1. A lost lock connection hides the run's own error.** When the lock connection is gone, the failure write at `run.ts:625` throws, and that database error replaces the Jira error (the script prints "failed unexpectedly"). M1's check gives a clear message on the commit path. On the failure path, catch the failed write and rethrow the original error, with the record left `running` for the next run to mark.
- **m2. A cut `COMMIT` can stall the failure write.** If the data backend is still alive and inside its transaction when the client gives up on `COMMIT`, the lock connection's guarded update on the run's row waits for that row lock until the keepalives end the backend (about a minute). The result is correct, only slow. No change needed. It is worth one line in the build report.
- **m3. Fetch-phase rows are held for the whole run.** As the builder says: a moved issue makes the other project's run wait inside its fetch phase, and a crossed pair ends with `40P01`. 12.2's retry should treat `40P01` as retryable.
- **m4. The interrupted marking's `source = 'jira'` filter can never decide anything.** Portfolio rows carry `'{}'`, which overlaps nothing (break B11 survives, an equivalent mutant). Keep it, as it says what is meant.
- **m5. `openRunConnections(pool, _runId)` does not use the run id.** M1 needs the lock connection's pid there anyway. Putting the run id in `application_name` (`di-sync:<id>`) would also make `pg_stat_activity` readable during an incident.
- **m6. Edge cases of `writeLinks`.** It builds the kept set from every stored live issue of the run's projects, after the writer lock, so a link between A and B listed by a B issue is deleted by a run for A when A's issue is marked deleted or replaced. The next B run puts it back. The code before 12.1 deleted and re-inserted the same set, so this is not new.

## The builder's deviations

| # | Deviation | Decision |
|---|---|---|
| 1 | Feed lock keyed on `feed.kind` (`'csv-folder'`, `'pts-mcp'`) | **Accept.** It is safe: it errs towards refusing. Every import of one kind shares a key, so two imports of the same feed can never run together. Two different folders of the same kind refuse each other, which is harmless for a monthly feed. Two kinds can run together, which is what the packet intends, and their writes are serialised by 727202. Rename the parameter of `tryFeedLock` from `feedName` to `feedKey`, and change the packet's 2.4 line to `feed.kind` so the two agree. |
| 2 | Steps 3, 6 and 7 are seams only | **Accept.** The comments sit where 2.4 puts them (`run.ts:579`, `run.ts:595`), and `lockDb` and `dataDb` are what 12.2 and 13.1 need. Nothing of 12.2 or 13.1 is half-built: no `backfill_position`, no `budget_use`, no purge, and nothing returns `backfill-unfinished` yet. |
| 3 | L10 tests the primitive | **Accept.** It proves what the purge and the steps rely on. 13.1 and 12.2 must each redo L10 with the real commit, and also call M1's lock check before their commits. |
| 4 | L05 and L06 without the reservation | **Accept.** The ledger is 12.2. The test has a comment marking the place. |
| 5 | L15 without the `dueRuns` half | **Accept.** That is B17 in 12.2. |
| 6 | L17 scaled, with the real one gated | **Accept.** The scaled test means something: the data connection waits 8 s twice inside one transaction while the database default is 3 s. It passed in 17.6 s, and it fails when the `SET … = 0` is removed. It does not show an hours-long socket or the client's own timeout, which is what the gated run covers. The builder ran that one once (664 s). The `timeoutMs` option on the fake client is test-only. |
| 7 | Invalid keys write no record | **Accept.** Nothing ran, the result is `failed` with the reason, and the command exits 1. 12.2's `dueRuns` only plans keys that `readJiraEnv` has checked, so no scheduled run can land here. |
| 8 | `writeLinks` deletes links Jira no longer lists | **Accept.** It is scoped to links with an end in the run's projects, and the kept set is built from every stored live issue of those projects (`loadIssues` after the writer lock, `run.ts:485`), not only the issues fetched. So an incremental run that fetched one page keeps every other link. A page that fails to fetch throws, and the whole data transaction rolls back, so a fetch failure cannot delete anything. It cannot delete a link that lies wholly in another project. The only cross-project effect is m6, which the old code had too. One end of the delete is untested (S3). |
| 9 | `takeTestSuiteLock` (727209) | **Accept.** It is in `locks.ts`, where L16 wants every key, it is used only by test files, and its key cannot collide with the two-integer classes or with 727202. |
| 10 | A non-Jira error is rethrown after the record is written, and both connections are destroyed | **Accept.** That is the behaviour from before 12.1, and destroying both is right after an unknown error. |

Also checked, with no finding:

- **Lock key order.** Keys are sorted before locking (`run.ts:574`), so L03 has no deadlock.
- **Refusal.** It does not queue: `pg_try_advisory_lock` is used, and changing it to the transaction form fails 10 tests (B10). It unlocks on the refusal path and again in `release`.
- **Killed process.** L05 and L06 use a real child process and `SIGKILL`.
- **The migration.** It marks every `running` row, Jira and portfolio alike, as 3 says. Changing its `WHERE` fails the migration test (B08). The README tells people to stop the sync first.
- **The two connections.**
  - Settings: keepalives 30/10/3 and `application_name` are set on both, `idle_in_transaction_session_timeout` is `0` on data and `1min` on lock, set as session settings so they override a database default.
  - Error listeners: one is attached on both connections before the first query and removed on release, with a no-op left on a destroyed connection.
  - Release: a connection that saw an error, or every connection when `release` gets an error, is destroyed and not reset.
- **The final status.** It is the last statement before `COMMIT` (tested by spying on the connection), and the lock connection runs no statement between the first request and the commit.
- **`SYNC_DB_CONNECTION`.** Empty, `direct` and `session-pooler` pass. `transaction-pooler` and any other value throw before a connection is opened or a request is made, naming the variable (L12). Both commands check it. The dry run does not, which is fine, because it opens no database.
- **The write phase.** No Jira request comes after `takeWriterLock` (`run.ts:483`). The accounts to ask for come from reads (`previewHistories`, `findReusedKeys`), and the test checks the order of the logged statements.

## Break table

These are my own breaks, beyond the builder's list. Each is a one-line change that compiles. Each was run against `run.locks`, `run`, `raw.write`, `connections`, `import` and `migration-0004` (195 tests), then restored. `git status` is clean.

| Id | File:line | Break | Result |
|---|---|---|---|
| B01 | `run.ts:584` | Interrupted marking `&&` changed to `@>` | **Survives** (S1) |
| B02 | `run.ts:628` | The failure write marks every running Jira row, not only its own | **Survives** (S2) |
| B03 | `run.ts:630` | `wrote.length \|\| !finishing` changed to `wrote.length` | **Survives** (reachable only after a lost lock; M1's test covers it) |
| B04 | `raw.ts:100` | `writePage` guard `<=` changed to `<` | Caught: 3 tests in `run.test.ts` (reconcile restores, ref reuse, confirmation) |
| B05 | `raw.ts:213` | The stale-link delete drops its `outward_issue_id` clause | **Survives** (S3) |
| B06 | `import.ts:55` | Writer lock taken before the feed lock | **Survives** (S4) |
| B07 | `connections.ts:38` | `idle_in_transaction_session_timeout` taken out of `RESET` | **Survives** (S5) |
| B08 | `0004_sync_run_projects.sql:3` | Migration marks `paused` rows in place of `running` | Caught: both migration tests |
| B09 | `run.ts:622` | A failed run keeps its findings | Caught: "clears the counts and findings of a failed run" |
| B10 | `locks.ts:25` | `pg_try_advisory_lock` changed to `pg_try_advisory_xact_lock` | Caught: 10 tests (L01, L03, L05, L06, L10, L15, three in `connections.test.ts`, one in `run.test.ts`) |
| B11 | `run.ts:584` | `source = 'jira'` dropped from the interrupted marking | Survives, and cannot matter (m4) |
| B12 | `connections.ts:35` | `DATA_ONLY` emptied | Caught: scaled L17 |

| Probe | What | Result |
|---|---|---|
| P1 | Lock backend terminated during run 1's fetch phase, then run 2 for the same project | Run 2 not refused, 3 requests, marked run 1 `interrupted`. Both `succeeded` (M1) |
| P2 | `idle_session_timeout = '2s'` as the database default, with a run idle on its lock connection for 4.5 s | Lock gone from `pg_locks` after 2 s. The run returned `succeeded` (M1) |
