# Work packet 12 and 13: live sync and restricted issues

| | |
|---|---|
| Tasks | 12.1 run lock and connections, 12.2 schedule, budget and nightly reconcile, 12.3 freshness labels, 13.1 restricted issues |
| Designed by | Opus (orchestrator). Revised 23 December 2026 after the [review](review-12-13-15-design.md) (answers in section 9) |
| Build model | Sonnet for 12.1 to 12.3. Opus for 13.1 |
| Review | A fresh Opus instance reviews each build |
| App folder | `prototypes/delivery-intelligence` |
| Starts after | `fix/sync-2` at `3e4cab6` is merged into `codex/stage-1-and-wp11`, then `fix/normaliser` at `b497e34`. The two merge cleanly (`git merge-tree` gives tree `811932b`). Before 12.1 starts, the builder rereads `run.ts`, `raw.ts`, `retirements.ts` and `pdlc-issues.ts` as merged, and stops to report any line this design names that is not there |
| Order | 12.1, then 13.1, then 12.2, then 12.3. All four change `lib/sync/jira/run.ts`, so they run one after the other. 13.1 needs the two connections of 12.1. 12.2 needs them for committed backfill steps. 12.3 needs `project_keys` (12.1) and the `budget` and paused states (12.2) |
| Jira writes | None. These packets only read from Jira. `JIRA_ALLOWED_REQUESTS` keeps exactly its six read requests, and test J01 proves it |

## 1. What is there today (after the two merges)

`runJiraSync` (`lib/sync/jira/run.ts`) opens one transaction on the pool, takes `pg_try_advisory_xact_lock(727201)` for all of Jira, inserts its `sync_run` row inside that transaction and runs `execute()` in a savepoint. So:

- Nobody can see the run while it runs, and a crash erases its record, with any trace of the requests it made.
- The lock covers all of Jira, not a project.
- Shared tables are written before the writer lock (727202) is taken: `execute()` deletes and re-inserts `sync.field_map` and `sync.status_map` for the site before fetching, `writeLinks` deletes and re-inserts links with a plain `insert`, and `saveAccounts` upserts users and sprints. Two runs for different projects would collide on those keys.
- `reconcile()` marks issues deleted by `jira_id` with no project filter.
- If the machine or network disappears without closing the connection, Postgres can hold the lock for the operating system's TCP timeout (two hours on Linux).
- Freshness (`SourceFreshness { system, lastSyncedAt, recordCount }` in `lib/types.ts`) is the **finish** time of the newest succeeded run of each source (`DbSource`, `selectDistinctOn(source)`), shown in the footer of `PortfolioView`.

## 2. Rules every task here follows

### 2.1 Two connections

Each Jira run uses two dedicated connections taken from the pool with `pool.connect()`. `runJiraSync` takes `pool: Pool` instead of `db: Database`; `createDb()` in `lib/db/client.ts` returns `{ db, pool, close }`. The new module `lib/sync/connections.ts` exports:

```ts
export interface RunConnections {
  lock: PoolClient;   lockDb: Database;   // drizzle over `lock`
  data: PoolClient;   dataDb: Database;   // drizzle over `data`
  /** Unlocks everything on `lock`, then releases both. Destroys a connection that saw an error. */
  release(error?: unknown): Promise<void>;
}
export async function openRunConnections(pool: Pool, runId: string): Promise<RunConnections>;
```

| Connection | What it does | What it never does |
|---|---|---|
| **lock** | Takes and holds the session-level project locks for the whole run, backfill steps included. Writes the `sync_run` row: the insert, the marking of interrupted runs, and the final status of a failed run. Writes `sync.budget_use` reservations, each in its own short transaction. Every statement is its own transaction except the reservation | Never touches the run's `sync_run` row between the first Jira request and the moment the data transaction has committed or rolled back. Never writes a data table |
| **data** | Runs the purge transaction (13.1), each backfill step's transaction (12.2) and the main data transaction. The main data transaction's **last** statement, before `COMMIT`, writes the run's final status, `succeeded` or `paused`, with its counts, errors and findings. So data and status commit together | Never touches `sync.budget_use`. Never touches any `sync_run` row other than its own, except the purge, which rewrites rows whose status is not `running` |

Because the data transaction writes the run's row only as its last statement, and the lock connection keeps off that row until the commit returns, the process can never wait on itself. If `COMMIT` fails with the connection lost, the lock connection writes `failed` with `where id = $runId and status = 'running'`, so a commit that did land is not overwritten.

**Session settings.** `openRunConnections` runs these on both connections before anything else:

```sql
SET tcp_keepalives_idle = 30; SET tcp_keepalives_interval = 10; SET tcp_keepalives_count = 3;
SET idle_in_transaction_session_timeout = '10min';
SET application_name = 'di-sync';
```

The keepalives are server-side settings that any user may set: the server notices a lost client in about a minute (30 + 3 × 10 seconds) and drops its locks. The node `pg` keepalive options are not used for this, because they only let the client notice a dead server. The 10 minutes are above the longest time the data transaction can sit idle while the client waits on Jira: `maxRetryAfterMs` (5 minutes) plus one request's `timeoutMs` (60 seconds), with room to spare.

**Seam for the firm: `SYNC_DB_CONNECTION`.** `direct` (the default) or `session-pooler`. With `transaction-pooler`, or any other value, every sync command refuses to start: "Session advisory locks need a direct connection or session pooling." Behind a pooler the server sees the pooler's connection, so the keepalives above protect only the pooler's link, and the firm must set the pooler's own client timeout. The threat model lists this.

### 2.2 Lock keys and their order

All in `lib/sync/locks.ts`, the only place a lock key is written.

| Lock | Call | Taken on | Held |
|---|---|---|---|
| Project | `pg_try_advisory_lock(727203, hashtext('jira:' \|\| $key))` | lock connection | The whole run |
| Feed | `pg_try_advisory_xact_lock(727204, hashtext('feed:' \|\| $feedName))` | the importer's transaction | The import |
| Budget | `pg_advisory_xact_lock(727205, 0)` | lock connection, in the reservation's own transaction | Milliseconds |
| Writer | `pg_advisory_xact_lock(727202)` (unchanged) | data connection | From the start of the write phase to commit |

The two-integer form has its own key space in Postgres, so it can never collide with 727202. Two project keys whose `hashtext` collides make the second run refuse, which is safe. The old 727201 is retired: nothing takes it, and test L16 checks that the string appears nowhere in `lib` or `scripts`.

**Order, always:** project locks in sorted key order, then (importer only) the feed lock, then the budget lock (released at once), then the writer lock. Only the budget and writer locks wait. The budget lock is never taken while the writer lock is held, because no request to Jira is made in the write phase. So no two runs can deadlock on these locks.

### 2.3 Fetch phase and write phase

The main data transaction has two phases.

- **Fetch phase.** Jira requests, and writes to `raw.jira_issue` for the run's own projects only (`writePage`, the reconcile marking). No other table is written.
- **Write phase.** Starts with `pg_advisory_xact_lock(727202)`. Every write to a table shared between projects comes after that lock, with its values worked out in memory first: `dropReusedKeys`, `saveHistories` (`raw.jira_changelog`), `writeLinks` (`raw.jira_issue_link`), `saveAccounts` (`raw.jira_user`, `raw.jira_sprint`), `sync.field_map`, `sync.status_map`, `ensureDirectory`, every `core` table (`upsertJiraRows`, `applyPortfolioAssignments`, `refreshPeople`), `moveCursors`, and last the run's own `sync_run` row.

Three writes also change shape:

1. `sync.field_map` and `sync.status_map`: `insert … on conflict (pk) do update`, then delete the site's rows that are not in the new set. No more delete-all-then-insert.
2. `writeLinks`: `insert … on conflict (link_id) do update`.
3. `writePage`: the upsert gains `where raw.jira_issue.updated <= excluded.updated`, so a run that read an older copy of a moved issue cannot overwrite a newer one.

`reconcile()` marks deleted only within the run's projects: `.where(and(inArray(jiraId, batch), inArray(projectKey, projectKeys)))`.

### 2.4 What a run does, in order

1. Check the project keys (`/^[A-Z][A-Z0-9]{1,9}$/`) and `SYNC_DB_CONNECTION`. Open the two connections.
2. Lock connection: take each project lock in sorted order with `pg_try_advisory_lock`. If one is taken: `pg_advisory_unlock_all()`, release, and return `{ status: 'refused', reason: 'locked', project }`. **A refused run writes no record**, makes no Jira request, and is not a failure (section 4.1).
3. Lock connection: if a project has an unfinished backfill (`sync.backfill_position.completed_at is null`) and the mode is not `backfill`, refuse the same way with `reason: 'backfill-unfinished'`.
4. Lock connection: mark interrupted runs. `update sync.sync_run set status='failed', finished_at=$startedAt, errors='[{"code":"interrupted","message":"The last Jira sync was interrupted."}]' where source='jira' and status='running' and project_keys && $projectKeys`. Overlap is safe: any live run that shares a project would hold that project's lock, which this run now holds. Their `budget_use` rows keep `points_used` null, so their reservations still count.
5. Lock connection: insert the run's row: `running`, `project_keys`, `mode`, `started_at`, `as_of = started_at`.
6. Lock connection: reserve budget (12.2).
7. Data connection: the restricted-issue query and the purge transaction (13.1).
8. Data connection: the main data transaction, fetch phase then write phase, ending with the run's final status. `COMMIT`.
9. On any error: `ROLLBACK` the data connection, then the lock connection writes `failed` with the errors and `counts['jira.requests']`, and closes the open reservation (`points_used`, `released_at`).
10. `finally`: `release()` (which runs `pg_advisory_unlock_all()` first).

`JiraResult.status` gains `'refused'`, which is returned but never stored.

The portfolio importer (`lib/sync/portfolio/import.ts`) takes the feed lock with `pg_try_advisory_xact_lock(727204, hashtext('feed:' || feed.name))` as the first statement of its transaction, before 727202. Refused, it returns `status: 'refused'` and writes no record.

## 3. Run lock (12.1)

**Migration `sync_run_projects`.** `sync.sync_run.project_keys text[] not null default '{}'`, with a GIN index `sync_run_project_keys_idx`. The same migration sets every existing `running` row to `failed` with the `interrupted` error, because old rows have no projects and could never be cleaned otherwise. Portfolio runs keep `'{}'`.

| Id | Given | Expect |
|---|---|---|
| L01 | Two runs for A started together, 20 times over | Exactly one runs each time; the other returns `refused`, writes no row and makes no request |
| L02 | Runs for A and for B together, over a fixture with a link between A and B, a person in both, a sprint on two boards and an issue moved from A to B | Both succeed, no key violation, and `raw`, `core` and `sync` equal the result of running them one after the other |
| L03 | Runs for A+B and B+A together | One runs, one is refused; no deadlock |
| L04 | A run for A while the portfolio import runs | Both succeed. A second import at the same time is refused |
| L05 | The process is killed during fetching (a real child process) | The locks are free at once; the record says `running`; core is unchanged. The next run marks it `failed` with `interrupted` and succeeds, and the killed run's reservation still counts in the hour |
| L06 | Killed during the write phase | As L05 |
| L07 | Jira fails half way | Record `failed`, written on the lock connection, with its request count; last good data intact; locks free |
| L08 | An interrupted record for B; a run for A | B's record is untouched |
| L09 | Another connection reads while a run is going | It sees the `running` record and the old data |
| L10 | A run for A whose purge commits and whose first backfill step commits, while a second run for A starts between each commit | The second run is refused every time, because the session lock outlives the commits |
| L11 | Inside a run | `SHOW tcp_keepalives_idle` is `30`, `tcp_keepalives_interval` `10`, `tcp_keepalives_count` `3` and `idle_in_transaction_session_timeout` `10min` on both connections |
| L12 | `SYNC_DB_CONNECTION=transaction-pooler`, and `=foo` | Refuses to start, naming the variable; no request |
| L13 | An issue moved from A to B while a reconcile of A and an incremental of B run | B's live row stays live: A's reconcile does not mark it deleted |
| L14 | The data transaction's commit is cut (fake), after it landed | The row stays `succeeded` |
| L15 | A refused run (L01) | No `sync_run` row, and `dueRuns` treats it as not run (B17) |
| L16 | The source | No file in `lib` or `scripts` contains `727201`; every lock key is in `lib/sync/locks.ts` |

## 4. Schedule, budget and reconcile (12.2)

### 4.1 Schedule

`npm run sync:watch` is one long-lived process that ticks every 60 seconds. `npm run sync:due` does one tick and exits, so the firm's own scheduler can call it instead. Both call one pure function in `lib/sync/schedule.ts`:

```ts
export function dueRuns(now: Date, state: ScheduleState, config: ScheduleConfig): { runs: PlannedRun[]; waitUntil?: Date };
export interface PlannedRun { project: string; mode: 'backfill' | 'incremental' | 'reconcile'; reason: string } // no confirmDeletions, ever
export interface ScheduleConfig { timeZone: string; incrementalMinutes: 10; reconcileHour: 2; retryMinutes: [1, 2, 4, 8]; authWaitMinutes: 60 }
export interface ProjectState {
  key: string;
  lastIncrementalStart: Date | null;  // newest succeeded incremental or completed backfill, by started_at
  lastReconcileStart: Date | null;    // newest succeeded or paused reconcile
  backfill: 'none' | 'unfinished' | 'complete';
  lastFailure: { finishedAt: Date; code: string; mode: string } | null; // newest failed run since the newest success
  failuresInARow: number;             // failed runs of the mode since its newest success, not counting `budget`
}
export interface ScheduleState { projects: ProjectState[]; budgetFreeAt: Date | null }
```

`readScheduleState(db, projectKeys)` builds the state from `sync.sync_run` (through `project_keys @> array[$key]`), `sync.backfill_position` and `sync.budget_use`. It is the only part that reads the database; `dueRuns` is tested on its own.

- **One run per project.** `sync:watch` runs the planned runs one after another, each a `runJiraSync` with `projectKeys: [project]` and `allProjectKeys: env.projectKeys`. Order: every reconcile first, then backfills, then incrementals; within a mode, by project key.
- **Backfill.** A project whose `backfill` is `none` or `unfinished` gets a backfill, and nothing else, until it is complete.
- **Incremental.** Due when `now - lastIncrementalStart >= 10 minutes`. The plan says 15, but data is called stale at 15, so a 15-minute schedule would flash "stale" on every cycle. `pollMinutes` in `lib/config/jira.ts` becomes 10.
- **Reconcile.** `SYNC_TIME_ZONE` takes an IANA name (checked with `new Intl.DateTimeFormat('en', { timeZone })`). It has no default: without it `sync:watch` and `sync:due` refuse to start. It is a seam for the firm. The night key of an instant is its local date in that zone when the local hour is 2 or later, and the day before otherwise. A reconcile is due when no reconcile of the project has a start with the same night key as `now`. A missed night is due at the next tick. A night when the clocks change still has exactly one key, so exactly one reconcile.
- **After a failure.** The next try of that mode for that project is due 1, 2, 4 and 8 minutes after the failed run's `finished_at`, by `failuresInARow`, then every 10 minutes.
- **Sign-in.** When `lastFailure.code === 'JiraAuthError'` (a 401 after the one retry, a 403, or a refused sign-in), nothing is planned for **any** project for 60 minutes from that `finished_at`. A 403 waits too: it may be a permissions problem, but retrying will not fix that, and repeated 401s can lock the account.
- **Budget.** After a stop with code `budget`, nothing that would need the same pool is planned before `budgetFreeAt` (the oldest reservation in the window plus one hour). It does not use the 1, 2, 4 and 8 minute retries.
- **Refused** (another run holds the lock): not run. No record, no backoff; it is planned again at the next tick.
- **Paused.** A paused reconcile waits for a person. The next night's reconcile still runs, and pauses again. Incremental runs carry on. An incremental run can pause too, and the next one tries again. **Automation never confirms a pause**: `PlannedRun` has no `confirmDeletions` field, and neither `sync:watch` nor `sync:due` passes one.
- **Interrupt.** On `SIGINT` or `SIGTERM` the process destroys both connections without committing and exits with code 130. That is the same as a crash: the record stays `running`, the next run marks it interrupted, and the reservation still counts.
- **Logs.** One line per run to standard output: time, project, mode, status, counts, and error codes with their number. Never a field value, a title or a message from Jira.

### 4.2 Budget

**What a request costs.** `lib/config/jira.ts` gains a points table. Every number in it is a **placeholder estimate**, until Atlassian's published costs are confirmed:

```ts
points: {
  estimate: true,
  perTry: 1,                                     // every try, retries included
  perItem: { search: 1, changelogs: 1, users: 0, sprints: 0, fields: 0, statuses: 0 },
  maxItems: { search: SEARCH_PAGE_SIZE, changelogs: CHANGELOG_BATCH_SIZE, users: USER_BATCH_SIZE, sprints: SPRINT_PAGE_SIZE, fields: 0, statuses: 0 },
}
```

The worst cost of one try is `perTry + maxItems × perItem`: 101 for a search page and 1,001 for a changelog page. The builder reads Atlassian's rate-limit page for Jira Cloud (`https://developer.atlassian.com/cloud/jira/platform/rate-limiting/`), records its address and date in the config's comment, and corrects the numbers and the header names below. A builder without web access says so, and the orchestrator checks the page.

**`JIRA_POINTS_PER_HOUR`** (call it P) has no default. It must be a whole number from 10,010 (ten times the costliest single try, so an incremental reservation can always afford one) to 100,000,000. Without it, or out of range, **every command that calls Jira refuses to start, naming the variable**: `sync:jira`, `sync:jira:dry`, `sync:watch`, `sync:due` and `accept:check`. A person agrees the number with the firm.

**The ledger.** Migration `sync_budget` adds:

```sql
create table sync.budget_use (
  id uuid primary key default gen_random_uuid(),
  run_id uuid,                 -- null for accept:check, which writes no run record
  mode text not null check (mode in ('backfill','incremental','reconcile','accept','dry-run')),
  reserved_at timestamptz not null,
  points_reserved integer not null check (points_reserved > 0),
  points_used integer check (points_used >= 0),
  released_at timestamptz
);
create index budget_use_reserved_idx on sync.budget_use (reserved_at);
```

There is one row for each reservation. The points of a reservation belong to its `reserved_at`. With `$now` from the run's clock (so tests can fix it):

- `used = sum(coalesce(points_used, points_reserved))` over rows with `reserved_at > $now - interval '1 hour'`.
- `background` is the same sum over rows whose mode is `backfill`, `reconcile`, `accept` or `dry-run`.

A reservation that never finished counts in full, so a crash can never hide spending. "Released" (B09) means it drops out of the sum once `reserved_at` is an hour old.

**Reserving.** `reserve(lockDb, { runId, mode, now })` in `lib/sync/jira/budget.ts`, in one short transaction on the lock connection:

1. `select pg_advisory_xact_lock(727205, 0)`.
2. Work out `used` and `background`. `remaining = P - used`. For a background mode, `remaining = min(remaining, floor(0.7 × P) - background)`. Incremental runs therefore always have at least 30% of the hour.
3. `grant = min(remaining, cap)`, where `cap` is `ceil(0.10 × P)` for an incremental run and `ceil(0.25 × P)` for every other mode.
4. If `grant` is below the worst cost of one try of the run's costliest request (1,001), insert nothing and return `{ granted: 0, freeAt }`, where `freeAt` is the oldest `reserved_at` in the window plus one hour. Otherwise insert the row and return its id and `grant`.

**Metering.** `createJiraClient` gains a required option `meter: JiraMeter`:

```ts
export interface JiraMeter {
  /** Before every try, retries included, before the sign-in call. Throws JiraBudgetError to stop. */
  beforeRequest(label: string, attempt: number): void;
  /** After every try that got a response: charges `perTry` and reads the rate-limit headers. */
  afterResponse(label: string, headers: Headers): void;
  /** After a page is parsed: charges `items × perItem`. */
  items(label: string, items: number): void;
}
```

`beforeRequest` is called at the top of each loop in `attempt()`, after `assertAllowedRequest` and outside every `try`, so a `JiraBudgetError` (new, in `errors.ts`, a subclass of `JiraError`) is never retried or turned into another error. A try that got no response (a network error) is charged `perTry` in the `catch`. `createMeter(reservation, reserveAgain)` in `budget.ts` throws when `usedInStep + worst(label) > grant`. Before throwing, it calls `reserveAgain()` once. That opens a new reservation, a new step, for the same run. Only when that is refused does it throw. A test-only `testMeter()` lives in `lib/sync/jira/test-meter.ts`, and test J02 fails if a file that is not a test imports it.

**Jira's own headers.** After each response the meter reads `X-RateLimit-Remaining`. When it is a whole number r of 0 or more, the step's grant becomes `min(grant, usedInStep + r)`, so the smaller number wins. `Retry-After` is handled by the client as today. `X-RateLimit-Limit`, `X-RateLimit-Reset`, `X-RateLimit-NearLimit` and `RateLimit-Reason` are counted in `counts['jira.nearLimit']` when present, and not acted on. Whether `Remaining` is in points or requests is part of what the builder confirms.

**Closing a step.** When a step ends (a new reservation, the end of the run, or a failure), the lock connection sets its row's `points_used = usedInStep` and `released_at = $now`.

**A budget stop.** In an incremental or reconcile run, `JiraBudgetError` rolls the data transaction back, and the run ends `failed` with the error `{ code: 'budget', message: 'Jira, over the hourly limit.' }`. In a backfill, the current step commits first (4.3), then the run ends the same way.

**The dry run** (`sync:jira:dry`) also needs `JIRA_POINTS_PER_HOUR`. With `DATABASE_URL` set it reserves in the ledger as mode `dry-run`. Without it, it allows itself one step of `ceil(0.25 × P)` in memory, and prints "This dry run's use of Jira is not recorded."

### 4.3 Backfill in steps

The same migration adds:

```sql
create table sync.backfill_position (
  project_key text primary key,
  first_run_id uuid not null,
  started_at timestamptz not null,
  phase text not null check (phase in ('issues','histories','core')),
  after_updated timestamptz,   -- newest `updated` committed in phase `issues`
  after_issue_id bigint,       -- last issue id whose history is committed in phase `histories`
  pages integer not null default 0,
  completed_at timestamptz
);
```

A backfill of one project runs in steps, and each step is one transaction on the data connection that commits:

1. **Issues.** First step: `(project = "A") AND level is EMPTY ORDER BY updated ASC`. Later steps: `(project = "A" AND updated >= "-<m>m") AND level is EMPTY ORDER BY updated ASC`, with m = `ceil((now - after_updated) / 60000) + overlapMinutes`, and the same "answered too late" check as `searchQuery`. Relative minutes avoid the Jira account's time zone. JQL dates stop at the minute, so the overlap reads some issues again. Writes are idempotent (the payload hash), so no id is needed in the position. Pages are written as they arrive. When the meter would pass the grant, the step stops **before** the next request, sets `after_updated` to the newest `updated` written, and commits.
2. **Histories.** The live raw issues of the project, of the history types, by id above `after_issue_id`, in batches of `CHANGELOG_BATCH_SIZE`. Each completed batch is saved (`saveHistories`) and `after_issue_id` moves, in the same commit.
3. **Core.** Sprints, users, then the write phase of 2.3 for the whole project, with `completed_at = $now` in the same transaction. Screens never see half a project, because core is written only here.

Steps follow each other inside one run while reservations are granted. When a reservation is refused, the run ends `failed` with `budget` and the position stays. `dueRuns` plans the backfill again once the budget is free, and the resumed backfill opens **a new run record**. `first_run_id` keeps the first. `--mode backfill` on a project whose backfill is complete starts again from nothing (it resets the row). While a backfill is unfinished, every other mode, manual runs included, refuses that project (2.4 step 3) with "A backfill of A is not finished. Run --mode backfill to resume it."

### 4.4 Deletions and their return

Kept as built: ids missing from a complete id list are marked deleted, and above the threshold the run pauses. Jira Cloud cannot restore a deleted issue. What looks like a return is an unarchive, a move back into scope, or a removed security level, and none of these needs to change `updated`, so an incremental run may not see it. **A returned issue comes back at the nightly reconcile**, through `added`: it is fetched, written live again (`deletedAt: null`), and its core rows and history are rebuilt.

### 4.5 Cases

| Id | Given | Expect |
|---|---|---|
| B01 | Last incremental start 9:59 ago, then 10:00 | Not due, then due |
| B02 | Local 01:59, 02:00, and 02:00 with tonight's reconcile done | Not due, due, not due |
| B03 | The nights the clocks go forward and back, in `Europe/London` and `America/New_York` | Exactly one reconcile each night |
| B04 | The process was down from 01:00 to 09:00 | One reconcile, then one incremental, in that order |
| B05 | Failures in a row | Retries at 1, 2, 4, 8, 10, 10 minutes after each failure's finish |
| B06 | `JiraAuthError` from a 401, and from a 403 | Nothing for any project for an hour |
| B07 | Grant of 50 points, the next try needs 51 | That try is never sent; run `failed` with `budget`; last good data intact |
| B08 | A 429 retried twice | All 3 tries charged |
| B09 | A run killed after reserving 500 | 500 counted until `reserved_at` is an hour old, then not |
| B10 | Two runs reserve the last 100 points together | One gets them |
| B11 | `JIRA_POINTS_PER_HOUR` missing, 0, negative, 10,009, not a number | Every Jira command refuses, naming the variable |
| B12 | A backfill needing three grants | Three steps in two runs; core is written once, in the last; nothing partial visible before that |
| B13 | As B12, with an issue edited between steps | The newer version is in core |
| B14 | An issue deleted in Jira, then back (unarchived) without a new `updated` | Marked deleted in raw and core; live again with its history after the next reconcile |
| B15 | A deleted deliverable back at reconcile | Its outcomes, evidence and PTS assignment are back |
| B16 | The id list comes back cut short | Error; nothing is marked deleted |
| B17 | A refused run (lock taken) | Planned again at the next tick, with no backoff |
| B18 | A paused reconcile, then every later tick | `sync:watch` and `sync:due` never pass `confirmDeletions`; the next night pauses again |
| B19 | Background use at 70% of P | A reconcile reservation is refused; an incremental one is granted |
| B20 | A run stopped with `budget` | Nothing in that pool is planned before `budgetFreeAt`; then due |
| B21 | An unfinished backfill of A; a manual incremental and a reconcile of A | Both refused with the backfill message, no record |
| B22 | `X-RateLimit-Remaining: 3` on a response | The next try worth more than 3 is not sent |
| B23 | `SIGINT` during a run (a real child process) | Exit code 130; record stays `running`; next run marks it interrupted |
| B24 | `SYNC_TIME_ZONE` missing, and `Mars/Base` | `sync:watch` and `sync:due` refuse, naming it |
| B25 | `sync:jira:dry` without `DATABASE_URL` | Stops after one step of `ceil(0.25 × P)` and prints that it is not recorded |
| J01 | `JIRA_ALLOWED_REQUESTS` | Exactly the six requests listed in `client.ts` today (two `GET` for field and status, `POST` search/jql, `POST` changelog/bulkfetch, `GET` board sprints, `GET` user/bulk), and `assertAllowedRequest` refuses `PUT`, `PATCH`, `DELETE` and any other path |
| J02 | The source | No file outside tests imports `test-meter.ts`; `fetch(` appears in `lib/sync` and `lib/acceptance` only in `client.ts` and `auth.ts` |

## 5. Freshness and "stale" labels (12.3)

**What changes in code.**

- `SourceFreshness` in `lib/types.ts` becomes:

  ```ts
  export interface SourceFreshness {
    system: SourceSystemId;
    /** Jira: start of the oldest of the projects' latest successful runs. Portfolio: the extract's as-of. */
    asOf: IsoDateTime;
    lastSyncedAt: IsoDateTime;     // finish time, kept for the footer
    recordCount: number;
    projects: { key: string; asOf: IsoDateTime }[];  // empty for the portfolio feed
    lastFailure: { at: IsoDateTime; kind: 'failed' | 'budget' | 'paused' } | null; // newer than asOf
    unreadable: { key: string; code: string }[];      // key and error code only, never the message or value
    limitMinutes: number;
  }
  ```

- `DbSource` (`lib/db/source.ts`), on the no-snapshot path, reads the latest succeeded Jira run **per project** with `select distinct on (k) k, r.* from sync.sync_run r, unnest(r.project_keys) k where source='jira' and status='succeeded' order by k, started_at desc`. It reads the newest `failed` or `paused` run per project that started after that, and the errors that carry an `issueKey` of each project's latest successful run. A snapshot build keeps today's behaviour, with `asOf = lastSyncedAt`.
- `limitMinutes` is `staleAfterMinutes: 15` in `lib/config/jira.ts`, and a new `staleAfterMinutes: 1560` (26 hours: a daily feed with two hours' grace) in `lib/config/portfolio-feed.ts`.
- `freshness(asOf, now, limitMinutes)` in `lib/data/freshness.ts` is pure and returns `'fresh' | 'stale' | 'clock-problem' | 'not-loaded'`. `asOf` more than 60,000 ms after `now` is `clock-problem`.
- `components/shell/FreshnessLabel.tsx` (`data-testid="freshness-label"`) sits in the top bar on every screen. It works out the age in the browser from the built `asOf`, so a static build ages correctly. It sets one `setTimeout` for the exact moment the limit is reached, not a polling interval.
- **The label is always on.** `freshness-label` joins `data-freshness` in `NOT_SWITCHABLE` in `lib/config/sections.ts`, under the `FRESHNESS` reason, reworded to name the top bar too. No section switch can hide it.

**Rules.**

1. A source's data is as of the **start** of its last successful run. Anything changed in Jira after that may be missing, so the finish time would flatter it.
2. With several projects, the oldest counts, and the label names that project.
3. Under 15 minutes is fresh. At exactly 15:00.000 it is stale.
4. Words: "Jira, 4 min ago" and "Jira, stale: 27 min old (PAY)". Words plus an icon, never colour alone. A change to stale is announced once through an `aria-live="polite"` region.
5. A source that never loaded says "Jira, not loaded". A newer failure adds "last sync failed". A newer `budget` stop adds "over the hourly limit". A newer pause adds "waiting for a person".
6. When the last good run left records out, the label adds "3 records could not be read" and opens the list of issue keys and error codes, nothing more. Missing records must not look like a clean load.
7. Sample data keeps its "Sample data" mark and is never called stale.

| Id | Given | Expect |
|---|---|---|
| F01 | 14:59.999 | Fresh |
| F02 | 15:00.000 | Stale |
| F03 | An open page with a fixed clock moved from 14:59 to 15:00 | The label changes and is announced once |
| F04 | A started 5 minutes ago, B 20 | Stale, naming B |
| F05 | A run that started 16 minutes ago and finished 10 minutes ago | Stale |
| F06 | A failed run after a good one 3 minutes ago | Fresh, with "last sync failed" |
| F07 | No successful run | "Not loaded" |
| F08 | Sample book | No stale label; every existing screen unchanged |
| F09 | `asOf` 5 minutes in the future | "Clock problem" |
| F10 | A good run with 3 errors | "3 records could not be read"; the list shows keys and codes and no message or value |
| F11 | Profile `production` with every switch off | The label still shows; `freshness-label` is in `NOT_SWITCHABLE` |
| F12 | A newer `budget` stop, and a newer pause | "over the hourly limit", and "waiting for a person" |
| F13 | The config | `pollMinutes` is 10 and `staleAfterMinutes` 15 (the old assertion of 15 in `fields.test.ts` changes) |
| F14 | A portfolio extract with an as-of 25 hours old, then 26 | Fresh, then stale |

## 6. Issues with a Jira security level (13.1)

**Rule.** An issue with a security level is in no table, total, finding, log, export or error message. That includes the fact that it exists: nothing reports how many were left out.

### 6.1 One module for the filter

`lib/sync/jira/restricted.ts` holds the filter. It imports only `./errors` and types from `./types`: nothing from the normaliser, the run, `raw.ts`, `fields.ts` or the database. Packet 15 uses it as well. Test R26 checks its imports.

```ts
export function projectScope(keys: string[]): string;          // `project in ("A", "B")`, keys checked against the key pattern
export function idScope(ids: number[]): string;                 // `id in (1,2)`, safe positive integers, at most 100
export function openOnly(scope: string, order?: 'updated'): string; // `(<scope>) AND level is EMPTY` [+ ` ORDER BY updated ASC`]
export function restrictedQuery(allProjectKeys: string[]): string;  // `project in (…) AND level is not EMPTY`
export function isRestricted(issue: { fields?: { security?: unknown } }): boolean; // security present and not null
export interface Tokens { ids: Set<number>; keys: Set<string>; refs: Set<string> }
export function reduceIssue(issue: JiraIssue, t: Tokens, fieldIds: FieldIds): JiraIssue;
export function keepHistory(h: JiraChangelogHistory, t: Tokens, fieldIds: FieldIds): JiraChangelogHistory;
export function scrubNotices<N extends Notice>(list: N[], t: Tokens): N[];
```

**Every** JQL the sync sends is built by `openOnly`, except the one restricted query: `searchQuery` (the OR of project clauses goes inside the brackets), reconcile's `id in (…)` batches, `idsInScope`, the backfill queries and packet 15's queries. Appending `AND level is EMPTY` to an OR of clauses would filter only the last one, because AND binds tighter than OR.

### 6.2 What a run does

1. **Ask only for issues with no security level.** Through `openOnly`. The builder checks `level is EMPTY` and `level is not EMPTY` against Atlassian's JQL documentation and records the page, or the orchestrator does when the builder has no web access. If Jira rejects the query, the run fails. It never falls back to asking without the filter.
2. **Check again on arrival.** Every search asks for `security` as well. `idsInScope` asks for `['id', 'security']` and returns `{ id, restricted }`. Any issue with a value in `security` is dropped before anything is written, in search results and in id lists alike, so a Jira that ignores the filter cannot make reconcile fail with "Scope changed during reconcile". If `GET /field` has no field with id `security`, the run stops: "This Jira site does not report security levels." The fixtures `fields.json` and `fields-site-b.json` gain that field.
3. **Notice a level added later.** After the field list, and before any other search, every run asks `restrictedQuery(allProjectKeys)`, with fields `id`, `key`, `security` and the site's field id for `deliverableId`. `allProjectKeys` is every configured project (`env.projectKeys`), whatever the run's own scope, so that a run for A also knows about restricted issues in B. The answer is kept **in memory only**, as `Tokens`: their ids, their keys, their Deliverable IDs, and any older keys of theirs that stored history holds (`Key` items in `raw.jira_changelog`). Any id that is stored is purged.
4. **Reduce what is stored.** Before a page is written, `reduceIssue` runs on every issue:
   - `fields.parent`: removed when its id is a token. Otherwise reduced to `{ id, key, fields: { issuetype: { name } } }`. The issue type stays, because `normalise/work.ts` reads `ref.fields.issuetype.name` to find an Epic outside the run.
   - `fields.issuelinks[]`: an element whose other end is a token is removed. Otherwise the other end is reduced the same way.
   - Any top-level field value that is a string equal, after trimming, to a token key or ref (a typed Outcome ID or Deliverable ID) becomes `null`.
   - Summary, status and priority of a linked or parent issue are never stored.
5. **Store only the history the normaliser reads.** `keepHistory` keeps an item only when `(item.fieldId ?? item.field)` is `status`, or is one of the site's field ids in the field map, or `item.field === 'Key'`. In what it keeps, a `from`, `to`, `fromString` or `toString` equal to a token becomes `null`. Link, Parent, Epic Link and every other item are never stored. `changelog/bulkfetch` has a `fieldIds` filter, but the field map has more fields than it takes, so the filter is applied on arrival and not left to Jira.
6. **The normaliser sees no restricted issue.** A child whose deliverable was restricted therefore finds no deliverable, which is convention C7: outcomes, evidence, RAID items, milestones and dependencies under it are not written, each with the existing error `unresolved-deliverable`, which names only the child. Their `NOT NULL` foreign keys are never broken. Work items have no foreign key: they lose `deliverable_id`, `parent_key` and `epic_key`, and a story may get the existing finding `DQ5`. No new error code is added, so these children look like any child whose deliverable the sync cannot read. They **are** counted in 12.3's "records could not be read". A sudden rise in that count can hint that a deliverable became restricted, and section 6.6 tells InfoSec so.
7. **Purge** (6.3), in its own transaction, committed before the main data transaction starts, so a later failure or pause cannot undo it.
8. Purged issues do not count towards the deletion threshold, and no deletion finding names them. They are gone before reconcile compares.
9. The dry run and the `--json` report follow the same rules (the dry run purges nothing, because it has no database, but filters and reduces the same way).
10. **`purgeDeleted`.** `JIRA_CONFIG.purgeDeleted`, default `false`. InfoSec's answer to the question in threat model section 6 sets it. When it is `true`, a reconcile that would mark issues deleted purges them instead, once the deletion threshold check has passed or a person has confirmed. That is for a service account that cannot see restricted issues, where a newly restricted issue looks deleted.

### 6.3 The purge

`purgeRestricted(dataDb, ids, tokens, names, at)` in `lib/sync/jira/purge.ts`, in one transaction on the data connection. Its first statement is `pg_advisory_xact_lock(727202)`. It does these in order:

0. **Once only, reduce what was stored before 13.1.** If `sync.scrub_marker` has no row named `reduce-v1`, apply `reduceIssue` and `keepHistory` (with the current tokens) to every row of `raw.jira_issue` and `raw.jira_changelog`, write back the rows that changed with a new `payload_hash`, and insert the marker. This removes the titles and statuses of linked issues that older payloads hold.
1. **Hold slots** (6.4), before anything is deleted.
2. **Collect** the purged issues' changelog history ids, their keys, and the record ids `'jira-' || id`.
3. **Delete their own rows**, children before parents:

   | Table | Rows deleted |
   |---|---|
   | `core.pdlc_review_decision` | `run_id` of a purged deliverable, or `id = 'jira-decision-' \|\| history_id` of a purged issue's history |
   | `core.pdlc_review`, `pdlc_work_product`, `pdlc_move`, `pdlc_stage_evidence`, `pdlc_stage_state`, then `pdlc_run` | `run_id` (or `id`) of a purged deliverable; `pdlc_stage_evidence` also where `evidence_id` is purged |
   | `core.deliverable_core_seat`, `deliverable_hub`, `deliverable_epic` | `deliverable_id` purged; `deliverable_epic` also where `epic_key` is a token |
   | `core.acceptance_criterion` | `jira_id` purged, or `outcome_id` of a purged outcome |
   | `core.milestone_outcome`, `milestone_work_item` | `milestone_id` or `outcome_id` purged; `work_item_key` a token |
   | `core.evidence`, `raid_item`, `milestone`, `outcome` | `jira_id` purged, or `deliverable_id` of a purged deliverable |
   | `core.dependency` | `jira_id` purged, or either deliverable purged |
   | `core.work_item` | `jira_id` purged |
   | `core.pm_node` | `jira_id` purged (first `pm_node.parent_id` and `deliverable.pm_node_id` pointing at it become null) |
   | `core.deliverable` | `jira_id` purged |
   | Any other `core` table with a `jira_id` column | `jira_id` purged. Test R27 lists the columns from the schema, so a new table cannot be missed |
   | `raw.jira_changelog`, `raw.jira_issue_link`, `raw.jira_issue` | `issue_id`, either end, `jira_id` purged |

4. **Clear mentions in other rows:** `work_item.parent_key`, `epic_key` and `outcome_id` (a token key), `work_item.deliverable_id` (a token ref); `evidence.work_item_key` and `outcome_id`; `dependency.raid_key` and `work_item_key`; `pdlc_work_product.issue_key`, with its `owner_id` and `document_link`, and `state = 'missing'` (after 6.4 has recorded the ceiling).
5. **Other issues' payloads and history:** `reduceIssue` and `keepHistory`, with the tokens, on every stored row that mentions a token id or key (found with `payload::text like` on each, in batches of 500). Changed rows get a new `payload_hash`.
6. **Past runs' findings and errors:** `scrubNotices` on `findings` and `errors` of every `sync_run` row whose status is not `running`. For each notice it drops the id and key pairs that are tokens from `issueIds` and `issueKeys`. It drops a `dependents[]` entry whose `ofId` or `ofKey` is a token, and the token pairs inside the rest. It drops a normaliser error whose `issueKey` is a token, and sets to `null` a `value` that contains one. A notice that named issues and now names none is dropped. A changed notice gets a new message from its codes, never by editing the text: `messageFor(n) = keys.join(', ') + ' (' + n.code + (n.table ? ', ' + n.table : '') + ').'`. Paused runs are scrubbed too, so a confirmation made against an old list no longer matches, and the run pauses again for a person (`confirmation-differs`).
7. **Kept on purpose.** Counts of past runs are numbers and name nothing. `core.investment_request_link`, `core.reported_status` and `raw.portfolio_import` are PTS data and are kept as the PTS sent them, even when a row names a restricted deliverable's ref. That is a gap InfoSec must accept or close (threat model T4). `core.person` rows stay, because a person is not issue data.

### 6.4 A purge never makes a gate look better

A person's refusal stands until a person changes it. Automation never decides a gate. **The design keeps the refusal**, and more generally never lets a slot look better than it did before the purge. It does not show the slot as "not knowable". The reasons: this is the product owner's rule as written; it needs no new review state in the enum, the types or the screens; and a "withheld" state would announce that a restricted issue exists, which section 6 forbids.

Migration `restricted_issues` adds:

```sql
create table sync.held_slot (
  pdlc_run_id text not null, stage_id text not null,
  slot_kind text not null check (slot_kind in ('review','work-product')),
  slot text not null,            -- the role id, or the work product id
  ceiling text not null,         -- the slot's state just before the purge
  held_at timestamptz not null,
  primary key (pdlc_run_id, stage_id, slot_kind, slot)
);
create table sync.scrub_marker (name text primary key, applied_at timestamptz not null);
```

The row names no issue. In step 1 of the purge, for each purged issue that backs a review or work-product slot of a deliverable that is **not** purged, found with `storedPdlcIssues` and an exported `slotOf(issue, names)` from `pdlc-issues.ts`, it inserts a row with `ceiling` set to the slot's state in core. That happens only when the ceiling is not already the best: not `approved` for a review, not `complete` for a work product. An existing row stays.

The normaliser takes `heldSlots` as a new input, and a new step at the end of `reviewHistory` and of `workProducts` lowers each held slot to its ceiling: shown state = the lower of the computed state and the ceiling. The order for reviews is returned < not-requested = pending < approved. For work products it is missing < drafted < complete. So a refused review stays `returned`, and a pending one does not become `approved` through DQ11. A held row is removed only by a person: `npm run sync:held` lists them (deliverable ref, stage, slot, ceiling, since), and `npm run sync:held -- --release <deliverable ref> <stage id> <slot>` deletes one. The sync cannot see a later decision on a restricted issue, so it cannot release the slot itself. When the deliverable itself is purged, its held rows go with it.

Before writing code, the builder adds cases N83 to N86 to `delivery/phase-2/normaliser-cases.md`: N83 a held returned review with an approved newer round; N84 a held pending review with an approved older one; N85 a held drafted work product with a complete claim; N86 a deliverable whose parent was removed as restricted, which has no `pm_node_id` and no error.

### 6.5 Cases

R01's markers are put in the restricted issues' key, title, description and Deliverable ID, never in an open issue's text (that is the limit in 6.6). "Searched everywhere" means: every text and JSON column of every table in `raw`, `core` and `sync`, read with `information_schema.columns`, plus the console output and the `--json` file. R04, R05, R06, R11, R15, R19 and R20 run the same search.

| Id | Given | Expect |
|---|---|---|
| R01 | A restricted issue of each issue type, with a unique marker | The search finds no marker |
| R02 | As R01 | Every count and total equals the same book without those issues |
| R03 | Jira ignores the filter and returns a restricted issue, in a search and in an id list | Dropped before writing; reconcile does not fail; R01 holds |
| R04 | A stored issue gains a level; incremental run | Purged everywhere, past findings and nested `dependents` included |
| R05 | As R04, and the run then fails | Still purged |
| R06 | As R04, with a reconcile that pauses | Still purged, and not in the pause list |
| R07 | 20% of a project gains a level | Purged; reconcile does not pause because of them |
| R08 | An open issue linked to a restricted one, in both directions | The link is gone; no key, title or status is left |
| R09 | An open outcome, RAID item and milestone under a restricted deliverable | Not written, each with `unresolved-deliverable` naming only itself; a work item under it has no deliverable, parent or Epic |
| R10 | History of an open issue that mentions a restricted one | Not stored |
| R11 | The level is removed | The issue is back with its history at the next run |
| R12 | Jira answers 400 to the filter | The run fails, and no request without the filter is sent |
| R13 | No `security` field on the site | The run fails with a clear message |
| R14 | Dry run and `--json` | R01 holds |
| R15 | A restricted issue whose key changed before | No old key is left either |
| R16 | `openOnly` for one, two and three projects, an id batch, `idsInScope` and a backfill resume | The exact JQL strings, with the scope in brackets |
| R17 | A refused review, then that review issue restricted, with an approved review of the same slot visible | The slot stays `returned`, the stage's readiness does not count it as approved, and `sync.held_slot` names no issue |
| R18 | `purgeDeleted: true`, and an issue that disappears at reconcile | Purged, not marked deleted; R01's search finds it nowhere |
| R19 | A link from A to a restricted issue in B, with A and B synced in separate runs | A's run drops the link and the key |
| R20 | A stored link to, and a stored child of, an issue that then gains a level | Both cleaned: the child's payload has no parent, the link is gone |
| R21 | A database with payloads stored before 13.1 | The first run reduces them once, and writes `reduce-v1` |
| R22 | An open work item whose Outcome ID field holds a restricted outcome's key | The value is null in raw; no error names the key |
| R23 | A work product slot claimed twice, one claim then restricted | The slot does not become `complete` |
| R24 | `sync:held -- --release` | The slot shows what Jira shows at the next run |
| R25 | A pending review with an older approved round, the pending one restricted | Stays `pending` (DQ11 path) |
| R26 | `restricted.ts` | Imports only `./errors` and types |
| R27 | Every `core` table with a `jira_id` column, read from the schema | Each is in the purge's list |

### 6.6 Limits to tell InfoSec

- People can write about a restricted issue in the text of an open one. The sync cannot detect that.
- A linked issue outside the configured projects is stored as id, key and type only. We cannot tell whether it is restricted.
- A key the restricted issue had before, typed into an open issue after the first purge, is not recognised, because the old key is no longer stored anywhere.
- `sync.held_slot` shows that a slot of an open deliverable lost its issue. It names no issue.
- A sudden rise in "records could not be read" can hint that a deliverable became restricted.
- PTS rows that name a restricted deliverable's ref are kept (6.3, step 7).
- Database backups keep purged rows until they expire.
- If the service account cannot see restricted issues at all, Jira leaves them out itself. An issue that gains a level then looks deleted: it goes at the nightly reconcile, not within minutes, and is marked deleted rather than purged unless `purgeDeleted` is on.

## 7. Migrations

Three migrations, with fixed names, generated with `npm run db:generate -- --name <name>`:

| Task | Name | What |
|---|---|---|
| 12.1 | `sync_run_projects` | `sync_run.project_keys`, its GIN index, old `running` rows marked interrupted |
| 13.1 | `restricted_issues` | `sync.held_slot`, `sync.scrub_marker` |
| 12.2 | `sync_budget` | `sync.budget_use`, `sync.backfill_position` |

Numbers: after the two merges the journal ends at `0003_jira_missing_values`. Packet 08's `0003_estate_discovery` (on the `build/08.x` branches) also uses 0003, so it must be regenerated as the next free number when it merges. Each task takes the next free number in the journal at the time it is built. If packet 08 has merged by then, that is `0005_sync_run_projects`, `0006_restricted_issues` and `0007_sync_budget`. If not, it is 0004, 0005 and 0006, and packet 08 renumbers when it merges. Either way the journal's `idx` runs without gaps, a second `db:generate` produces nothing, and the migration test applies the chain to a fresh database and to one at the previous migration.

## 8. Done when

Every case has a passing test named by its id, and the existing sync tests still pass. Tests use a fake Jira and a fixed clock, never the network. Tests that need Postgres run under `npm run test:db`; the child-process tests (L05, L06, B23) are in that suite too. Nothing from `lib/sync` reaches the static build. `JIRA_ALLOWED_REQUESTS` is unchanged (J01).

## 9. Answer to the review

| Finding | What changed, or why not |
|---|---|
| M1 | Section 2.1 names the lock and data connections and what each writes. The locks are session-level on the lock connection, held for the whole run and freed with `pg_advisory_unlock_all()`. The data transaction alone writes `succeeded` or `paused`, as its last statement; the lock connection keeps off the row until it commits. L10 tests the purge and a backfill step committing while a second run is refused |
| M2 | Server-side `tcp_keepalives_*` and `idle_in_transaction_session_timeout = 10min`, set on both connections (2.1), with the arithmetic. Pooler seam `SYNC_DB_CONNECTION`, default `direct`, transaction pooling refused. Tests L11 and L12 |
| M3 | Section 2.3 lists the shared tables. All are written in the write phase, after 727202, with upserts instead of delete-and-insert. Reconcile is scoped to the run's projects. L02's fixture has the cross-project link, the shared person, the sprint on two boards and the moved issue; L13 covers the moved issue during reconcile |
| M4 | Section 4.2: the `sync.budget_use` ledger, the window sum, `min(remaining, cap)` with caps of 10% and 25%, the 70% background limit, reservation under 727205 in its own transaction, the `JiraMeter` hook with `JiraBudgetError`, the placeholder points table, the headers to read, and what a `budget` stop means to `dueRuns`. Every Jira command refuses without `JIRA_POINTS_PER_HOUR` |
| M5 | One builder, `openOnly`, in `restricted.ts`, puts the scope in brackets. `idsInScope` asks for `security` and the ids that carry one are dropped. R16 tests the exact JQL, and R03 covers id lists |
| M6 | Decided in 6.2 item 6: C7 applies, and children that need a deliverable are left out with the existing `unresolved-deliverable` error, which names only the child. Work items lose their deliverable, parent and Epic. A reduced parent keeps `issuetype`. A restricted parent is removed, so `work.ts` line 317 cannot name it. Cases N83 to N86 go into `normaliser-cases.md` first. Those children are counted in 12.3, and the hint this gives is listed for InfoSec |
| M7 | Section 6.3 lists every table and column the purge deletes or rewrites, other issues' payloads and history, and nested `dependents`. Messages are rebuilt from codes. A one-off reduction of older payloads (`reduce-v1`) runs once. R01's search runs in R04, R05, R06, R11, R15, R19 and R20. R20 is the stored link and child case, and R27 makes sure a new `core` table cannot be missed |
| M8 | The restricted query covers `allProjectKeys` (every configured project) whatever the run's scope. R19 tests it |
| M9 | Decided: the refusal is kept. `sync.held_slot` holds a ceiling, so a purge can never make a review or work product look better, and only a person releases the hold (`sync:held --release`). R17, R23, R24 and R25 test it |
| M10 | Section 5 names the code: the new `SourceFreshness` fields, the per-project read in `DbSource`, the label computing age in the browser, `freshness-label` in `NOT_SWITCHABLE`, and `pollMinutes` changed to 10 |
| S1 | Two-integer keys in `lib/sync/locks.ts`, a separate class for feeds, and the stated order (2.2) |
| S2 | Overlap through `project_keys && $1`, `points_used` left null, written on the lock connection (2.4 step 4) |
| S3 | A refused run writes no record and gets no backoff (2.4, 4.1, B17, L15) |
| S4 | `sync.backfill_position` with phase and position. The position is `after_updated` alone, read again with an overlap: JQL dates stop at the minute, and writes are idempotent, so an id would add nothing. Other modes refuse an unfinished backfill. A resumed backfill opens a new run record (4.3) |
| S5 | One run per project, one after another; `SYNC_TIME_ZONE` as an IANA name with no default; the night key; retries counted from the failure's finish (4.1) |
| S6 | Stated, and `PlannedRun` has no field for it (B18) |
| S7 | The hour applies when `code === 'JiraAuthError'`, a 403 included (B06) |
| S8 | A returned issue comes back at reconcile; B14 is a reconcile test (4.4) |
| S9 | Id lists are checked too, and the two fixtures gain the `security` field (6.2 item 2) |
| S10 | `JIRA_CONFIG.purgeDeleted`, off by default (6.2 item 10, R18) |
| S11 | The kept items are listed (6.2 item 5). `fieldIds` on bulkfetch is not used, because the field map has more fields than the filter takes |
| S12 | Section 7: fixed names, the next free number at build time, and the expected numbers either way |
| S13 | Stated in the header and section 8; J01 tests it |
| S14 | Starts after both merges, with a reread of the merged `run.ts` before 12.1 |
| Minor 1 | F09 and F10 are in order |
| Minor 2 | "waiting for a person" and "over the hourly limit" (5, rule 5) |
| Minor 3 | Key and error code only (5, rule 6; F10) |
| Minor 4 | "issues with no security level" |
| Minor 5 | The orchestrator checks the JQL and rate-limit pages when the builder cannot |
| Minor 6 | L05 asserts `interrupted` and the reservation still counting |
| Minor 7 | An interrupt rolls back, like a crash; B23 |
