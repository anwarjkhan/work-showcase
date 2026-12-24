# Build report 12.2: points budget, stepped backfill, schedule

Branch `build/12.2`, built on `2aa6d25`. Packet: [packet-12-13-live-sync.md](packet-12-13-live-sync.md), section 4, the 12.2 row of section 7, the B cases and the section 9 answers P1, P2 and P5.

## Read this first

1. **The points figures are placeholder estimates.** Atlassian's page (read 2026-12-23, <https://developer.atlassian.com/cloud/jira/platform/rate-limiting/>) gives 1 point per request, 1 per core object and 2 per identity object. It gives no search or changelog cost. It also does not say whether `X-RateLimit-Remaining` counts points or requests; for burst limits it counts requests in the current second. The build follows the packet and reads it as points (B22). **If it counts requests, runs can stop with `budget` when they should not.** Check the header on the sandbox before a real site.
2. **P2 is not settled.** No Jira site was called. The position is by numeric issue id; see the sandbox command below.
3. **Projects loaded before 12.2 have no `backfill_position` row**, so `sync:watch` backfills each of them once.

## What was built

- `lib/sync/jira/budget.ts`: `JIRA_POINTS_PER_HOUR`, the `sync.budget_use` ledger (reserve, close, when a pool is free) and the meter that holds the client to its reservation. The client and transport take the meter.
- `lib/sync/jira/backfill.ts` and `run.ts`: backfill in steps with a saved position, catch-up, one core step, pause and confirmation (P1), refusal of other modes while a backfill is unfinished. Every step transaction calls `assertProjectLocks` before its commit.
- `lib/sync/schedule.ts` (`dueRuns`, `readScheduleState`), `lib/sync/watch.ts`, `scripts/sync-schedule.mjs`, `npm run sync:watch` and `sync:due`.
- `lib/sync/tick-cache.ts`, `JIRA_BOARD_PROJECTS`, `--project` and `--yes` on `sync:jira`, the dry run in the ledger.
- SQLSTATE `40P01` ends a run `failed` with the code `deadlock`, which the schedule retries (review 12.1, m3).
- Migration `0008_sync_budget` (`sync.budget_use`, `sync.backfill_position`), made by drizzle-kit. No hand-written SQL. A second `db:generate` reports no changes.
- The halves of L05, L06, L10, L15 and B17 that 12.1 left.
- `README.md` and `.env.example`.

## Finished after the usage limit

The builder (Sonnet) stopped at its usage limit before running any check; its work is the WIP commit `de97993`. An Opus instance then checked that commit against the packet case by case, ran the checks and the break list, and made these changes:

- `createRunMeter().start` refuses while a session is open ("This Jira client is already serving a run."). The meter belongs to the client, so two runs at once on one client would have charged each other's grants and closed each other's steps. `sync:watch` runs one after another and the tests use one fake per run, so nothing changed in behaviour. New test "serves one run at a time". The guard found one such case: 12.1's L02 ran its two runs at once on one fake client. `fakeJira()` now also returns `another()`, a second client over the same fake state, and L02's run for B uses it.
- B34 also checks that six hours after the fifth failure, the same night, no reconcile is planned.
- B35 also checks that `--yes` really starts the backfill again from nothing: the position's `first_run_id` is the second run's. Without that, breaking the "complete row is restarted" condition in `position()` passed B35.

Checked and found as the packet asks: every B case and the finished halves of L05, L06, L10, L15 and B17 have a test named with the case id; `40P01` is a failed run with code `deadlock` that keeps its connection and is retried by the schedule like any failure; every backfill step calls `assertProjectLocks` before its commit, and the core step goes through the same final transaction (with its check) as any run; L16 holds (no `pg_advisory` call outside `lib/sync/locks.ts`; the budget lock is `takeBudgetLock` there); the core step runs `execute`, so decision 20's empty-table pause and the 10% guard apply to it; 13.1's restricted query and purge run, and commit, before the first backfill step.

## Deviations from the packet, with reasons

Each was judged after the build. All fifteen are kept; the reason for keeping is given where it is not plain.

1. `JiraMeter.beforeRequest` may return a promise: a new reservation is a database call.
2. The points table is `requestPoints`, because `points` already means story points in the config. A user costs 2, as Atlassian's page gives for identity objects. **Kept**: the packet asks the builder to correct the numbers from that page.
3. `client.meter` is exposed and `runJiraSync` takes `pointsPerHour`. `readScheduleState` takes the time, the limit, the config and the time zone. `ProjectState` has two extra failure times and `ScheduleConfig` has `overlapMinutes`. **Kept**: additions only; nothing the packet names is missing.
4. `poolFreeAt` drops reservations from the window one by one until enough is free. This can be later than "the oldest plus one hour", never earlier. **Kept**: the packet's time would plan runs that the ledger then refuses at once.
5. A reconcile stops after its fifth failure of a night (B34). The prose says "after a fourth failure". **Kept, because the packet's own case table says otherwise**: B34 expects retries at 1, 2, 4 **and 8** minutes, and by B05 the 8-minute retry is the one that follows the fourth failure. Stopping after the fourth would drop that retry. The README says "after its fifth failure".
6. For the schedule only, a paused incremental or reconcile counts as done, so the next is due on the usual time. **Kept**: for reconcile this is the packet (`lastReconcileStart` includes paused). For incrementals, without it a paused incremental would be due again at every tick and write a paused record every minute; with it, "the next one tries again" ten minutes later.
7. `paused_run_id` is written in the data transaction after its rollback point, together with the outcome, not afterwards on the lock connection. **Kept**: the paused status and `paused_run_id` then commit together, so a crash between two writes cannot leave a paused run whose position does not say so; and the lock connection still writes no data table.
8. A manual backfill of a paused project without `--confirm-deletions` reads from Jira again. **Kept**: the packet does not say; only a person can start it (the schedule plans nothing while `paused_run_id` is set), and its core step meets the same guard.
9. When a position is created or restarted, `fetched_at` of the project's raw issues is moved to just before the start, so the history step covers only what this backfill fetched. **Kept**: it only touches rows stamped at or after the new start, which with a real clock are none.
10. The history step collects its batches in memory and saves them after it takes the writer lock. A resumed backfill does not report again the unusable history entries an earlier run saw. **Kept**: 2.3 puts `raw.jira_changelog` after the writer lock, and no request follows the lock in that step.
11. A manual backfill of several projects steps each project and then does one core step. Positions are set to zero on completion, so no id of a purged issue stays there. **Kept**.
12. `accept:check` does not exist yet. The ledger allows the mode `accept` and `readPointsPerHour` is ready for it. **Kept**: there is no `accept:check` command in this repository; B11 covers the four commands that exist.
13. B23 raises `SIGINT` inside the child through its standard input, because Windows cannot send it from outside. **Kept**: the handler, exit code and record are the real ones.
14. A budget stop caused by Jira's header has no backoff in the schedule: the next tick may try again. **Kept, for a reviewer to confirm**: the pools are the ledger's, and the ledger may have room. The cost is one request a minute while Jira says it has no room; the meter refuses the next try in the same run, so a run never spends past Jira's figure.
15. B26 and B12 pass a limit of 4440 straight in, below the smallest value the environment accepts. **Kept**: `runJiraSync` takes the number the command has already checked; the small limit is what gives grants of about 1,000 issues.

## Break list

Each guard was broken with a one-line change, the named tests were run against the database, at least one failed, and the line was restored (`git checkout` of that file, tree checked clean after each).

| Guard | Break (one line) | Caught by |
|---|---|---|
| Reservation refused below the costliest try (`budget.ts` `reserve`) | `granted < needed` to `granted < 0` | B10, B19, B29 |
| Reservations serialised by the budget lock | `await takeBudgetLock(tx)` commented out | B10 |
| The 70% background share | `floor(0.7 × P) - background` to `P - background` | "gives the background share 70%", B19 |
| First reservation refused: no request (`run.ts`) | `if (!first.granted) throw new JiraBudgetError()` removed | B29 |
| Release: a step's row is closed when the step ends (meter `close`) | `await session.close(open, used)` to `void open` | B28 (unit), B28 (database) |
| Release: `points_used` is written | `.set({ pointsUsed: used, releasedAt })` to `.set({ releasedAt })` | B28 (database), "a dry run with a database records its points" |
| Release at the end of a run (`run.ts` `finally`) | `await meter.finish()` to `await Promise.resolve()` | B28 (database), B12 B13, B27 B38 |
| An open reservation counts in full (`readLedger`) | `pointsUsed ?? pointsReserved` to `pointsUsed ?? 0` | B09, L05, L06 |
| The grant is checked before every try | `used + worst > grant` to `> grant * 2` | B28 (unit and database), B26 |
| `X-RateLimit-Remaining` holds across new reservations | `worst > jiraLeft` to `worst > jiraLeft + 1e9` | B22 |
| One meter serves one run at a time (added in this finish) | the `if (session) throw` line to `void session` | "serves one run at a time" |
| `dueRuns` plans nothing while `paused_run_id` is set | `if (p.backfillPausedRunId)` to `=== 'never'` | "plans nothing at all for a project whose core step paused", B36 |
| Catch-up after two budget stops | `budgetStopsInARow >= 2` to `>= 3` | "plans a catch-up from the cursor after two budget stops", B27 B38 |
| Reset of `budgetStopsInARow` by a completed backfill or catch-up | `Math.max(since, completed)` to `since` | B27 B38 |
| A catch-up rewrites a completed position (P5) and `--yes` restarts one | `!row.completedAt &&` removed from `position()` | B27 B38, B35 (after B35 was strengthened; before, only B38 caught it) |
| Step 3: an unfinished backfill refuses other modes | `options.mode !== 'backfill'` to `=== 'never'` | B21, B36 |
| Every backfill step checks the project locks before its commit | `await assertProjectLocks(...)` in `backfillToCore` to `void assertProjectLocks` | "a backfill step does not commit once the lock connection is lost" |
| `40P01` is a failed run with code `deadlock` | `'40P01'` to `'40P02'` (both sides) | "a deadlock (SQLSTATE 40P01) is a failed run that is tried again" |
| `40P01` keeps the connection and does not throw | `&& !isDeadlock(e)` removed | the same test |
| Nightly reconcile: one per night key | `=== tonight` to `!== tonight` | B02, B03 (all four nights), B04, B18 |
| Night key from 02:00 local | `hour < reconcileHour` to `<=` | B02 |
| Reconcile retries end for the night | `reconcileFailuresTonight > 4` to `> 99` | B34 |

One break passed and shows a redundant line, not a gap: `grant = min(grant, usedInStep + r)` removed still passes B22, because the session-wide check `worst > jiraLeft` stops the try first. The line is the packet's rule and is kept.

## P2: the sandbox check (the user runs it)

Question: on a real Jira, do `ORDER BY id` and `id > N` use the numeric issue id, or the key?

1. **A manual write to the sandbox, by hand in Jira.** Pick an issue in another sandbox project that was **created before every issue of the test project**, note its id, and move it into the test project. It keeps its low id and gets the highest key number there. This changes the seeded sandbox book (`npm run jira:sandbox-seed`): move the issue back when the check is done.
2. From `prototypes/delivery-intelligence`, with `.env` filled for the sandbox (API token sign-in: `JIRA_CLOUD_ID`, `JIRA_EMAIL`, `JIRA_API_TOKEN`):

```bash
node scripts/jira-p2-check.mjs --project <KEY>            --after 0    # first run: only to read the ids
node scripts/jira-p2-check.mjs --project <KEY> --after <N>             # N: an id from the middle of the first list
```

The script (`scripts/jira-p2-check.mjs`) reads `.env` with `process.loadEnvFile`, so the token is never on a command line or run as shell code. It sends only `POST /rest/api/3/search/jql`, three times, 100 issues at most each, and prints only each issue's id and key. It writes nothing, to Jira or to disk. A test runs it over a fake fetch and checks exactly that.

What to look for:

- First list ("Ordered by id"): if the ids (left) go up and the moved issue, with its low id, comes **first**, the order is by numeric id. If the key numbers (right) go up and the moved issue comes **last**, the order is by key. (This reading holds because the moved issue was created before the project's own issues; with a later one, both orders could put it in the same place.)
- Second list: every issue has an id above `<N>`; the moved one appears only if its id is above `<N>`.
- Third list ("Ids above 9"): it holds the same issues as the first. An empty or short list means ids are compared as text.
- With more than 100 issues only the first page shows, and the script says so; use a small project.

If the order is by key, set `backfillPosition: 'key-number'` in `lib/config/jira.ts` (B37 passes with either). Record the result here.

## For a reviewer

- The header question in "Read this first".
- The history step reads in batches of 1000 issues; with a very small grant at the end of an hour it is refused until the window frees.
- The test database container was stopped when this build began; it was started with `docker start delivery-intelligence-postgres-1`.
- Deviation 14 (no backoff after a stop caused by Jira's header) and deviation 5 (five reconcile tries a night, read from B34).
- `lib/config/jira.ts` now imports the page sizes from `lib/sync/jira/client.ts` for `requestPoints.maxItems`. Only `lib/sync` and `scripts` import the config, so nothing of `lib/sync` reaches the static build (`npm run build` is clean), but a screen that later imports `JIRA_CONFIG` would pull the client in.
- `budgetStopsInARow` counts budget stops after the newest success or completion, not strictly "in a row": a real failure between two budget stops does not reset it. The packet's definition in `ProjectState` reads the same way.
- The 40P01 handling is a failed run with the code `deadlock`, retried by the schedule at 1, 2, 4 and 8 minutes like any failure, without destroying the connection. There is no retry inside the run.
- History: the brief asked for the commit line to name Sonnet; this finish was done by Opus, so the commits after `de97993` name Opus.

## Checks

Run on the last code commit of `build/12.2`, after committing, with `DATABASE_URL=postgres://di:di@localhost:54329/rev_122` (the tests make and drop scratch databases on that server, as before).

- `npx tsc --noEmit`: clean. `npx eslint .`: clean (the two run side by side, never with the build).
- `npm run build`, run alone: clean.
- `npm run db:generate` a second time: "No schema changes, nothing to migrate". Migration `0008_sync_budget` is drizzle-kit's, with no hand-written SQL.
- Full vitest, `--maxWorkers=3`: 140 files passed, 2948 tests passed, 2 skipped. A first full run failed only L02, which the new one-run-per-meter guard caught (see "Finished after the usage limit"); fixed, committed, and the whole suite run again for the numbers above. No 20-second timeout occurred.
- The new suites on their own: `lib/sync/jira/schedule.db.test.ts` 31 passed; `lib/sync/schedule.test.ts`, `lib/sync/jira/budget.test.ts` and `lib/sync/locks.test.ts` passed.
- No test calls a network: the fakes answer every request, and the command tests replace `fetch` before the script loads.
