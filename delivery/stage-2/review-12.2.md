# Review 12.2: schedule, points budget, stepped backfill, nightly reconcile

| | |
|---|---|
| Branch | `build/12.2` at `b793e2d`, built on `2aa6d25` |
| Reviewer | A fresh Opus instance that did not build it |
| Read | The builders' brief; packet 12-13 in full (2.4 run steps, section 4, the B and L cases, section 9 P1, P2 and P5); threat model T18; build report 12.2 (claims, 15 deviations, break table); review 12.1 and build report 13.1; the diff `2aa6d25..b793e2d` |
| Database | `rev_122r` only (and the scratch databases the suites make on that server) |

## Verdict: not ready, one must fix

Most of 12.2 is built as the packet says, and I could break none of the guards the brief lists without a named test failing (my own nine breaks, below, were all caught). The ledger, the 70% background share, the caps, the reservation under the budget lock, the meter that stops before a try, the stepped backfill with its saved position, the single core step, the P1 pause and its confirmation from raw, the P5 rewrite, the 40P01 handling and the static build are right.

One thing is a must fix. When a run stops because **Jira's own** `X-RateLimit-Remaining` says there is no room (deviation 14), the schedule tries again at the next tick, every minute. It also counts that stop as a budget stop, so two minutes later it turns the project into a catch-up backfill, which then blocks the project's incrementals and reconcile until the catch-up finishes. I showed both on this branch (probe P-A). Combined with the open question about what the header counts (build report, "Read this first" item 1), this can keep the sync sending requests every minute to a Jira that has said no, for every project. The fix is small (M1). With M1 and the two missing tests of S3 added, I would pass this without another full review.

## Checks

Run from `/C/dev/work-showcase/_build/12.2/prototypes/delivery-intelligence` on `b793e2d`, with `DATABASE_URL=postgres://di:di@localhost:54329/rev_122r` (made fresh with `createdb`).

| Check | Result |
|---|---|
| `npx tsc --noEmit` and `npx eslint .`, side by side | both clean (exit 0) |
| `NO_COLOR=1 npx vitest run --maxWorkers=3` | 140 files passed; 2949 tests passed, 1 skipped (the gated 11-minute L17); 540 s; no 20-second timeout |
| `npm run build`, alone | clean; every page static |
| Built chunks (`out/_next`, rebuilt at 05:23) | no `pg-protocol`, `drizzle-orm`, `api.atlassian.com`, `changelog/bulkfetch`, `budget_use`, `JiraBudgetError`, `requestPoints` or `SEARCH_PAGE_SIZE` in any `.js`; `lib/data/bundle.test.ts` "holds no pg or Drizzle code" passed against the fresh `out/` |
| Second `npm run db:generate` | "No schema changes, nothing to migrate" |
| L16 | no `pg_advisory` or `727201` in `lib` or `scripts` outside `lib/sync/locks.ts`, tests included; the budget lock is `takeBudgetLock` (`locks.ts:61`) |
| `git status` after every break and probe | clean |

## Must fix

### M1. A stop caused by Jira's header is retried every minute and turns into a catch-up after two

**What happens.** `createRunMeter` stops a try when `worst > jiraLeft` (`budget.ts:204`) and throws `JiraBudgetError`, so the run ends `failed` with code `budget` (`run.ts:134-137`), the same code as a ledger stop. Then:

1. `dueRuns` excludes `budget` from the retry ladder (`schedule.ts:211`) and gates on the ledger's pools only (`schedule.ts:124-131`). The ledger has room, so the incremental is due at once: `lastIncrementalStart` is still more than 10 minutes old (`schedule.ts:145`). Each new run starts its meter with `jiraLeft` unset (`budget.ts:181`), so it sends requests again before it learns, from the next header, that there is still no room.
2. `budgetStopsInARow` counts every incremental `budget` stop (`schedule.ts:228`), so after two header stops `dueRuns` plans a catch-up backfill (`schedule.ts:141-143`). From then on the project has an unfinished backfill: its incrementals and reconcile are refused (2.4 step 3) until the catch-up completes, and the catch-up is itself stopped by the same header, with no backoff either.

**Shown on this branch** (probe P-A, a test file I added, ran and deleted). A project loaded by a backfill; the fake then answers every request with `X-RateLimit-Remaining: 0`; `readScheduleState` and `dueRuns` at minutes 11, 12 and 13, running what is planned:

```
plans    ["reconcile,incremental", "reconcile,incremental", "reconcile,backfill(catch-up)"]
records  [backfill succeeded, incremental failed (budget), incremental failed (budget)]
requests sent while Jira said 0 left: 6
```

**Why it is a must.** The point of 4.2 is that the app never spends past what the firm and Jira allow. Inside one run that holds (B22). Across runs, the schedule ignores Jira's word and plans by the ledger alone, which the packet's own rule forbids in spirit: "nothing that would need the same pool is planned before that pool is free". The catch-up was designed for an incremental too big for one run's grants (N4, B27), not for Jira saying no. And because it is not yet known whether `X-RateLimit-Remaining` counts points or requests (build report, item 1), a small figure on every response is a real possibility on the first real site: every incremental would then stop at its first changelog page (worst 1,001), every project would be pushed into a catch-up within two minutes, and every tick would send requests to a Jira that has said no. Deviation 14 asked a reviewer to confirm this choice; I do not.

**Fix.**

1. Give a stop that Jira's header caused its own code, for example `jira-limit` (message "Jira says its hourly limit is used up."), or keep `budget` and add a marker. Read `X-RateLimit-Reset` when present and keep it with the stop.
2. In `readScheduleState`, keep the newest such stop per project (or for the site: Jira's limit is per site, not per project). In `dueRuns`, plan nothing that calls Jira before its reset time, or, when there is none, use the 1, 2, 4 and 8 minute ladder and then 10 minutes, as for any failure.
3. Do not count it in `budgetStopsInARow`: two header stops must not start a catch-up.
4. Tests: P-A as a case (a header stop; the next tick plans nothing before the reset or the ladder; no catch-up after two), and a break of each of 2 and 3 caught.
5. One line in the README's points paragraph and in the packet's 4.1 "Budget" bullet.

## Should fix

### S1. A confirmation on a loaded project restarts its backfill from nothing, without `--yes`

`scripts/jira-sync.mjs:79` skips the `--yes` check whenever `--confirm-deletions` is given, and `position()` (`backfill.ts:81`) restarts a **complete** row whether or not a confirmation is given. `readApproval` (`run.ts:281`) only runs in the core step, after every issue and history step has re-read the project from Jira.

Probe P-C: a loaded project, then `runJiraSync` in mode `backfill` with `confirmDeletions` set to an id that is no paused run. The run read the whole project from Jira again (3 searches), reset the position (`firstRunId` = the new run), then failed at the core step with "The confirmation does not identify a paused Jira backfill run." The row is left at phase `core`, unfinished, so the project's incrementals and reconcile are refused until someone runs a backfill.

The likely way to hit this is a person who runs the confirmation command a second time after it succeeded: that id is still a paused backfill run, so the check passes, and the project gets a full backfill it did not ask for, possibly ending in a new `confirmation-differs` pause. Fix: check the confirmation (`readApproval`) before the first step, and let `position()` restart a complete row only when no confirmation is given; or keep the `--yes` check for a loaded project whatever the other options. Add the case to B35 or B36.

### S2. A history batch that needs more than one grant never completes

`historyStep` (`backfill.ts:197-215`) fetches one batch of up to 1,000 issues with one `client.changelogs` call under `policy = 'stop'`. When the batch's pages do not fit in one grant, the meter throws `JiraStepFull` before the next page, the whole batch is dropped (the client returns nothing), the step commits with `after_history_id` unchanged, and the next step fetches the same first pages again.

Probe P-B: five history issues, a changelog call answered over four pages of 600 issue entries each (an issue's history can span pages, so entries repeat), `JIRA_POINTS_PER_HOUR = 10010` (backfill grants of 2,503). Three runs, two hours apart:

```
runs    [failed/budget/histories/0, failed/budget/histories/0, failed/budget/histories/0]
ledger  12 reservations, 18,051 points used
```

It never leaves phase `histories` and spends the background share every hour. It needs a small `P` or long histories, so it is not a must, but nothing stops it once it starts. Fix: inside one `changelogs` call let the meter reserve again (`policy = 'again'` around the call; no writer lock is held at that point, so the lock order of 2.2 still holds), or size the backfill's batches to the grant, or save the issues of the completed pages. Add P-B as a case.

### S3. Two rules of 4.3 have no test

Both breaks below compile and pass every test in `schedule.db.test.ts` and `run.test.ts`:

| Break | Rule it removes | Result |
|---|---|---|
| `run.ts:766` `row.catchUpStartedAt ?? startedAt` to `startedAt` | The cursor of a finished backfill is the start of the run **in which the catch-up began**, so the next incremental reads what was edited during a catch-up that spanned several runs | **Survives** (31 passed). B12's catch-up begins in the same run as its core step, so both values are equal there |
| `backfill.ts:138` `> answerBy` to `> Infinity` | The catch-up's "answered too late" check, as for `searchQuery` | **Survives** (145 passed) |

The first one guards against silently missed edits. Add a case where the catch-up's first step and the core step are in different runs (a refused reservation between them) and assert the cursor; and a case where the fake's clock passes `answerBy` before the first catch-up page.

### S4. `lib/config/jira.ts` imports the Jira client

`lib/config/jira.ts:12` imports the four page sizes from `lib/sync/jira/client.ts` for `requestPoints.maxItems`. Today only `lib/sync`, `scripts` and tests import the config (I found no importer under `app`, `components` or a `'use client'` file, and the built chunks hold none of the client), so the static build is clean. But the config file is the one a screen would naturally import (12.3's freshness label needs `pollMinutes`), and that would pull the client and its transport into the bundle. Move the four constants to a module with no imports (for example `lib/sync/jira/page-sizes.ts`) that both files import, so the config stays a leaf.

### S5. The P2 sandbox command

It is read-only toward Jira (one `POST /rest/api/3/search/jql`, which is in `JIRA_ALLOWED_REQUESTS`), echoes no secret, and writes no file. Three things to change before the user runs it:

1. `curl -u "$JIRA_EMAIL:$JIRA_API_TOKEN"` puts the token on the command line, where any process listing on that machine can read it for the life of the call. Use a small Node script instead that reads `.env` with `process.loadEnvFile` and sends the header from inside the process; it also avoids `set -a; . ./.env`, which runs `.env` as shell code.
2. Step 1 (move an old issue into the test project) is a write to the sandbox, done by hand. Say so, and say that it changes the seeded sandbox book (`jira:sandbox-seed`) and should be undone after.
3. "The moved issue is at or near the top" holds only when that issue was created before the test project's issues. Say to pick one created earlier and to note its id before the move.

## Nits

- `backfill.ts:124`: `let scope = projectScope([project])` is overwritten on both branches below it; the `projectScope` call is dead.
- `backfill.ts:187`: the history step's `fetched_at >= started_at` filter can be removed without a test failing (break S03, 145 passed). It only saves requests, so a nit, but a case would pin deviation 9.
- `test-fake.ts`: with `pageSize` unset the fake returns every issue in one search page, whatever `maxResults` says, so a test can charge a page far above the worst cost the meter planned for (101). Real Jira caps the page. Default `pageSize` to 100 or assert `maxResults` in the fake.
- `budget.ts:216`: `grant = min(grant, used + jiraLeft)` is redundant with the check at `budget.ts:204` (the builder found the same). It is the packet's rule; keep it, with a one-line comment that line 204 is what stops the try.
- `budget.ts:113`: `and(eq(...))` with one condition.
- `budgetStopsInARow` counts budget stops since the newest success or completion, not strictly in a row (build report, "For a reviewer"). It matches the packet's `ProjectState` comment. Fine as it is once M1 takes header stops out of the count.

## The builder's deviations

| # | Deviation | Decision |
|---|---|---|
| 1 | `beforeRequest` may return a promise | **Accept.** A new reservation is a database call; the transport awaits it outside every `try` (`transport.ts:166`) |
| 2 | `requestPoints`; a user costs 2 | **Accept.** The packet asks for the numbers to be corrected from Atlassian's page |
| 3 | Extra fields and options | **Accept.** Additions only |
| 4 | `poolFreeAt` drops reservations one by one | **Accept.** Never earlier than the packet's time, and never plans a run the ledger then refuses |
| 5 | A reconcile stops after its fifth failure of a night | **Accept.** The packet's prose ("after a fourth failure") contradicts its own B34 (retries at 1, 2, 4 **and 8**). Five tries is the only reading that gives four retries. B34 also checks six hours later the same night |
| 6 | A paused incremental counts as done for the schedule | **Accept.** For reconcile it is the packet. For incrementals the packet's literal definition would plan a paused incremental at every tick, writing a paused record a minute; ten minutes is what "the next one tries again" means |
| 7 | `paused_run_id` written in the data transaction after the savepoint rolls back | **Accept.** Status and position commit together (`run.ts:780` in `finish`), and the lock connection still writes no data table. K03 shows B36 catches its loss |
| 8 | A manual backfill of a paused project without `--confirm-deletions` reads from Jira again | **Accept.** Only a person can start it, the schedule plans nothing while paused (K01), and its core step meets the same guard. S1 is the opposite case (a confirmation on a complete row) and is a should fix |
| 9 | `fetched_at` moved back when a position is made | **Accept.** It touches only rows stamped at or after the new start. It has no test (nit) |
| 10 | History batches saved after the writer lock in the step | **Accept.** No request follows the lock in that step. See S2 for what happens to a batch that does not fit |
| 11 | Several projects stepped, then one core step | **Accept** |
| 12 | `accept:check` does not exist | **Accept.** Nothing to refuse; the ledger already allows mode `accept` |
| 13 | B23 raises `SIGINT` from inside the child | **Accept.** The handler and exit code are the real ones |
| 14 | No backoff after a stop caused by Jira's header | **Reject.** M1 |
| 15 | B12 and B26 pass a limit below the minimum | **Accept.** Test-only, through `runJiraSync`, which takes the number the command has checked |

## Verified

| What | Where | How |
|---|---|---|
| Every B case has a test named with its id | `schedule.test.ts`, `schedule.db.test.ts`, `budget.test.ts` | grep of test titles: B01 to B38 all present; B03 over both zones and both changes, B06 for 401 and 403, B37 for both position choices |
| L05, L06: the killed run's reservation still counts | `run.locks.test.ts:317-320` | K09: `pointsUsed ?? pointsReserved` to `?? 0` fails L05, L06 and B09 |
| L10 with a real committed backfill step | `schedule.db.test.ts:210` | the second run starts inside a search hook after the first step committed (`afterIssueId > 0`) and is refused |
| L15 and B17 | `schedule.db.test.ts:365` | two ticks with the lock held: both plan the incremental, both refused, no record |
| Reservation refused below the costliest try; serialised by the budget lock | `budget.ts:94-106` | B10 (20 rounds, two connections), B19, B29; builder's breaks, and the code takes `takeBudgetLock` first in the transaction |
| 70% background share, 10% and 25% caps | `budget.ts:53-62`, `budget.ts:97` | B19 (reconcile refused at 7,007 of 10,010, incremental granted 1,001); "gives the background share 70%" |
| No try sent beyond a grant | `budget.ts:200-209`, `transport.ts:164-166` | B07 (no request), B26 and B28; the check is before the sign-in call and outside every `try`, so a `JiraBudgetError` is never retried |
| Release: every step's row closed with `points_used`; the run's last step closed in `finally` | `budget.ts:158-164`, `run.ts:1002` | K08: removing `meter.finish()` fails B28 and B12 |
| One run per meter | `budget.ts:175` | "serves one run at a time"; L02 now takes a second client (`test-fake.ts`, `another()`) |
| `X-RateLimit-Remaining` | `budget.ts:204`, `budget.ts:213-217` | B22: one request sent, no new reservation gets round it, a cheaper request still goes. M1 is about what happens after |
| First reservation refused: no request | `run.ts:916-917` | B29: `requestCount` 0, record `failed` with `budget`, lock free |
| Saved position, three issue steps, core once | `backfill.ts:119-171`, `backfill.ts:232-254` | B26: searches go out at positions 0, 41000, 42000; core empty until the second run |
| Catch-up | `backfill.ts:126-131`, `backfill.ts:154-169` | K04: skipping the catch-up phase fails B12 B13 and B37 |
| B37 moved-in issue, either position choice | `schedule.db.test.ts:241` | K04 fails it; the fake honours `id >`, `key >`, `ORDER BY id`, `ORDER BY key` and `updated >= "-Nm"` |
| Every step commit checks the project locks | `backfill.ts:243`, core in `finish` (`run.ts`, before the status write) | K02: `void assertProjectLocks` fails "a backfill step does not commit once the lock connection is lost" |
| Restricted issues never enter raw or core through the steps | `run.ts:744-745` (`open`), every backfill JQL through `openOnly` | K05: dropping the filter in the backfill's `open` fails R03 and R03b (restricted runs default to mode `backfill`) |
| Purge order kept | `run.ts`: restricted query and purge transaction, committed, before `backfill(...)` (`run.ts:749`) | read; the purge transaction still ends with `assertProjectLocks` |
| P1: pause sets `paused_run_id`; dueRuns plans nothing; other modes refused naming the run; confirmation from raw with no search; wrong id pauses again | `schedule.ts:135`, `run.ts:780`, `backfill.ts:44-47`, `run.ts:754-761` | B36; K01 (dueRuns guard) fails B36 and "plans nothing at all"; K03 fails B36; B36 asserts the only search of the confirming run is the restricted query |
| Automation never confirms | `watch.ts:53-68`, `PlannedRun` | B18 wraps `runJiraSync` and sees `confirmDeletions` undefined on every call; "never plans a confirmation" |
| Decision 20's empty-table pause applies to the core step | `run.ts`, `execute` with `saved` runs `checkRetirements` | B36 pauses on `retirements` when every deliverable is retyped |
| P5: a catch-up rewrites a complete row; completion resets the count | `backfill.ts:79-107`, `schedule.ts:226-228` | B27 B38: `firstRunId` changes, `budgetStopsInARow` 0, an ordinary incremental next; builder's break of the restart condition |
| Step 3 refusal | `run.ts:877-883` | K07 fails B21 and B36 |
| 40P01 | `run.ts:130-137`, `run.ts:995` | K06: removing `!isDeadlock(e)` fails the deadlock test; the run is `failed` with `deadlock`, the connection is not destroyed, and `failuresInARow` 1 gives a one-minute retry |
| Night key, DST, missed night | `schedule.ts:83-92` | B02, B03 (four nights), B04 |
| Tick cache and board map | `run.ts` `prepare`, `tick-cache.ts`, `env.ts` | B32 (one field list, one status list, one restricted query for ten runs; each run its own board), B33 |
| Logs hold no Jira text | `watch.ts:35-39`, `watch.ts:71-74` | "a log line holds counts and error codes" with a thrown message as a marker |
| SIGINT | `watch.ts:83-85` | B23: exit 130, record `running`, next run marks it `interrupted` |
| Migration | `0008_sync_budget.sql` | matches the packet's two tables, checks and index; second `db:generate` reports nothing |

## Break table

Mine, beyond the builder's. Each is a one-line change, run against the named tests with `rev_122r`, then restored with `git checkout`.

| Id | File:line | Break | Result |
|---|---|---|---|
| K01 | `schedule.ts:135` | paused guard never true | Caught: "plans nothing at all…", B36 |
| K02 | `backfill.ts:243` | `void assertProjectLocks` | Caught: "a backfill step does not commit once the lock connection is lost" |
| K03 | `run.ts:780` | pause writes `pausedRunId: null` | Caught: B36 |
| K04 | `backfill.ts:162` | issues phase goes straight to `histories` | Caught: B12 B13, B37 |
| K05 | `run.ts:745` | backfill `open` keeps restricted issues | Caught: R03, R03b |
| K06 | `run.ts:995` | `&& !isDeadlock(e)` removed | Caught: the 40P01 test |
| K07 | `run.ts:877` | step 3 never refuses | Caught: B21, B36 |
| K08 | `run.ts:1002` | `meter.finish()` removed | Caught: B28, B12 B13 |
| K09 | `budget.ts:84` | open reservation counts 0 | Caught: L05, L06, B09 |
| S01 | `run.ts:766` | cursor = this run's start | **Survives** (S3) |
| S02 | `backfill.ts:138` | catch-up "too late" check off | **Survives** (S3) |
| S03 | `backfill.ts:187` | history step reads every live issue | **Survives** (nit) |

| Probe | What | Result |
|---|---|---|
| P-A | `X-RateLimit-Remaining: 0` on every response; three ticks a minute apart | incremental planned and run at minutes 11 and 12 (6 requests), catch-up planned at 13 (M1) |
| P-B | a changelog batch over four pages of 600 entries, `P = 10010` | three runs stuck at `histories`, 12 reservations, 18,051 points (S2) |
| P-C | `--confirm-deletions` with an unknown id on a loaded project | full re-read from Jira, then `failed` at core; row left unfinished at `core` (S1) |

The probes and break scripts are kept outside the repository; no file of them is in the tree.
