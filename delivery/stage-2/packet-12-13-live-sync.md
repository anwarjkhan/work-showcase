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

Because the data transaction writes the run's row only as its last statement, and the lock connection keeps off that row until the commit returns, the process can never wait on itself. If `COMMIT` fails with the connection lost, the lock connection writes `failed` with `where id = $runId and status = 'running'`, so a commit that did land is not overwritten. The data connection checks before each commit that the lock connection still holds every project lock; `idle_session_timeout` is set to 0 on both connections. The check is `assertProjectLocks(db, lockPid, keys)` in `lib/sync/locks.ts`, which reads `pg_locks` for the lock connection's backend and throws when any project lock is missing, so the transaction rolls back and the run ends `failed`; 13.1's purge and 12.2's steps call it before their own commits.

**Session settings.** `openRunConnections` runs these on both connections before anything else:

```sql
-- both connections
SET tcp_keepalives_idle = 30; SET tcp_keepalives_interval = 10; SET tcp_keepalives_count = 3;
SET application_name = 'di-sync:' || $runId;
SET idle_session_timeout = 0;
-- data connection only
SET idle_in_transaction_session_timeout = 0;
-- lock connection only
SET idle_in_transaction_session_timeout = '1min';
```

The keepalives are server-side settings that any user may set: the server notices a lost client in about a minute (30 + 3 × 10 seconds) and drops its locks. The node `pg` keepalive options are not used for this, because they only let the client notice a dead server.

**Why the data connection has no idle timeout:** its transaction stays open, with no statement, for the whole of one client call, and a single call such as `client.changelogs(wanted)` can run thousands of requests over hours, so no fixed limit is safe, and a lost client is caught by the keepalives instead. The `SET … = 0` is explicit, so it overrides any default the firm's database sets. The lock connection is in a transaction only for a budget reservation, which lasts milliseconds, so one minute there catches a stuck reservation without ever cutting a healthy one.

**Seam for the firm: `SYNC_DB_CONNECTION`.** `direct` (the default) or `session-pooler`. With `transaction-pooler`, or any other value, every sync command refuses to start: "Session advisory locks need a direct connection or session pooling." Behind a pooler the server sees the pooler's connection, so the keepalives above protect only the pooler's link, and the firm must set the pooler's own client timeout. The threat model lists this.

### 2.2 Lock keys and their order

All in `lib/sync/locks.ts`, the only place a lock key is written.

| Lock | Call | Taken on | Held |
|---|---|---|---|
| Project | `pg_try_advisory_lock(727203, hashtext('jira:' \|\| $key))` | lock connection | The whole run |
| Feed | `pg_try_advisory_xact_lock(727204, hashtext('feed:' \|\| $feedKey))` | the importer's transaction | The import |
| Budget | `pg_advisory_xact_lock(727205, 0)` | lock connection, in the reservation's own transaction | Milliseconds |
| Writer | `pg_advisory_xact_lock(727202)` (unchanged) | data connection | From the start of the write phase to commit |
| Estate scan | `pg_try_advisory_lock(727206)` (single key; belongs to the estate scan, packet 08) | the scan's own connection | The whole scan |
| Estate write gate | `pg_advisory_lock(727207)` then unlock, by a new scan; `pg_advisory_xact_lock_shared(727207)` by each write of the scan and of approvals | the scan's connection, and each write's transaction | A write's transaction |

The two-integer form has its own key space in Postgres, so it can never collide with 727202. The estate scan's two locks use the single-key form with numbers of their own (727206, 727207), so they are never one of the classes above; `lib/estate/scan.ts` calls the helpers in `locks.ts` and keeps `WRITE_GATE` as a re-export. The scan's "still held" check also tests `objsubid = 1`, so a two-key lock with the same number does not count. Two project keys whose `hashtext` collides make the second run refuse, which is safe. The old 727201 is retired: nothing takes it, and test L16 checks that the string appears nowhere in `lib` or `scripts`.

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

The portfolio importer (`lib/sync/portfolio/import.ts`) takes the feed lock with `pg_try_advisory_xact_lock(727204, hashtext('feed:' || feed.kind))` as the first statement of its transaction, before 727202. Refused, it returns `status: 'refused'` and writes no record.

## 3. Run lock (12.1)

**Migration `sync_run_projects`.** `sync.sync_run.project_keys text[] not null default '{}'`, with a GIN index `sync_run_project_keys_idx`. The same migration sets every existing `running` row to `failed` with the `interrupted` error, because old rows have no projects and could never be cleaned otherwise. Portfolio runs keep `'{}'`. Because this would also mark a run that is live during the deploy, **the sync is stopped before migrating** (stop `sync:watch`, or the firm's scheduler calling `sync:due`), and the README's deploy steps say so.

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
| L11 | Inside a run | `SHOW tcp_keepalives_idle` is `30`, `tcp_keepalives_interval` `10` and `tcp_keepalives_count` `3` on both connections; `SHOW idle_in_transaction_session_timeout` is `0` on the data connection and `1min` on the lock connection, also when the database's own default is `5min` |
| L18 | The lock connection's backend is terminated while the run is fetching, and a second run for the same project then starts | The second run is refused or succeeds. The first run does not commit, does not write `succeeded` over the `interrupted` record, and ends `failed` with the lost-lock message. A variant sets the database's `idle_session_timeout` to `2s` with a longer fetch: `SHOW idle_session_timeout` is `0` on both connections and the run succeeds with its lock held |
| L17 | A fake Jira that keeps one `changelogs` call going for longer than 10 minutes of real time (a slow fake, in the database suite) | The run succeeds; the data session is not ended |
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
export interface PlannedRun {
  project: string;
  mode: 'backfill' | 'incremental' | 'reconcile';
  /** Only for `backfill`: start a catch-up from the project's cursor instead of a full backfill (N4). */
  catchUpFrom?: Date;
  reason: string;
} // no confirmDeletions, ever
export interface ScheduleConfig { timeZone: string; incrementalMinutes: 10; reconcileHour: 2; retryMinutes: [1, 2, 4, 8]; authWaitMinutes: 60 }
export interface ProjectState {
  key: string;
  lastIncrementalStart: Date | null;  // newest succeeded incremental or completed backfill, by started_at
  lastReconcileStart: Date | null;    // newest succeeded or paused reconcile
  backfill: 'none' | 'unfinished' | 'complete';
  backfillPausedRunId: string | null; // sync.backfill_position.paused_run_id: its core step paused for a person (P1)
  cursor: Date | null;                // sync.sync_cursor.last_updated
  lastFailure: { finishedAt: Date; code: string; mode: string } | null; // newest failed run since the newest success
  failuresInARow: number;             // failed runs of the mode since its newest success, not counting `budget`
  budgetStopsInARow: number;          // incremental runs ended with `budget` since its newest success or completed backfill (P5)
  reconcileFailuresTonight: number;   // failed reconciles with tonight's night key
}
export interface ScheduleState {
  projects: ProjectState[];
  /** When the background share (backfill, reconcile, accept, dry-run) can grant again; null when it can now. */
  backgroundFreeAt: Date | null;
  /** When the whole hour can grant an incremental again; null when it can now. */
  hourFreeAt: Date | null;
}
```

`readScheduleState(db, projectKeys)` builds the state from `sync.sync_run` (through `project_keys @> array[$key]`), `sync.sync_cursor`, `sync.backfill_position` and `sync.budget_use`. It is the only part that reads the database; `dueRuns` is tested on its own.

- **One run per project.** `sync:watch` runs the planned runs one after another, each a `runJiraSync` with `projectKeys: [project]` and `allProjectKeys: env.projectKeys`. Order: every reconcile first, then backfills, then incrementals; within a mode, by project key.
- **What a tick shares.** The runs of one tick share one `TickCache` (`lib/sync/tick-cache.ts`), passed to `runJiraSync` as `options.tick`: the field list (`GET /field`), the statuses (`GET /status`) and the answer to the restricted query, each fetched by the first run of the tick that needs it and reused by the others. It lives for one tick only and is never stored. Each issue is still checked on arrival (6.2 item 2), so a level added during the tick is caught at the latest by the next tick's query. A run without `options.tick` (a manual `sync:jira`) fetches its own.
- **Boards belong to projects.** `JIRA_BOARD_PROJECTS` maps boards to projects: `12:PAY,13:PAY,20:CARD`, each a board id from `JIRA_BOARD_IDS` and a key from `JIRA_PROJECT_KEYS`, checked by `readJiraEnv`. A run reads the sprints only of its own project's boards. A board in `JIRA_BOARD_IDS` that is not in the map, or a board or key in the map that is not configured, is a startup error naming the variable. It is a seam for the firm. **Default: unset**, in which case every board belongs to every project, which is today's behaviour, and `sync:watch` and `sync:due` print once at start: "JIRA_BOARD_PROJECTS is not set, so every run reads every board's sprints." `readSprints` then keeps its rule that a board returning no sprints keeps the stored sprints no other board returned. With the map set, that rule applies within the project's boards.
- **Backfill.** A project whose `backfill` is `none` or `unfinished` gets a backfill, and nothing else, until it is complete. While `backfillPausedRunId` is set, **nothing** is planned for that project, not even the backfill: it waits for a person (4.3, core step). `readScheduleState` takes it from `sync.backfill_position.paused_run_id`.
- **Catch-up after budget stops.** When `budgetStopsInARow` reaches 2 for an incremental of a project, `dueRuns` plans a backfill with `catchUpFrom = cursor - overlapMinutes`. That is the stepped pass of 4.3 started at phase `catch-up`, which commits raw in steps and writes core once at the end, so an incremental too big for one run's grants still finishes. While it runs, the project counts as having an unfinished backfill. A backfill or catch-up that completes (its core step commits) resets `budgetStopsInARow` to 0: `readScheduleState` counts budget stops only after the newest of the newest success and `completed_at`. A catch-up planned for a project whose `backfill_position` row is complete rewrites that row in place: phase `catch-up`, `completed_at = null`, `paused_run_id = null`, `first_run_id` = the catch-up's run (P5).
- **Incremental.** Due when `now - lastIncrementalStart >= 10 minutes`. The plan says 15, but data is called stale at 15, so a 15-minute schedule would flash "stale" on every cycle. `pollMinutes` in `lib/config/jira.ts` becomes 10.
- **Reconcile.** `SYNC_TIME_ZONE` takes an IANA name (checked with `new Intl.DateTimeFormat('en', { timeZone })`). It has no default: without it `sync:watch` and `sync:due` refuse to start. It is a seam for the firm. The night key of an instant is its local date in that zone when the local hour is 2 or later, and the day before otherwise. A reconcile is due when no reconcile of the project has a start with the same night key as `now`. A missed night is due at the next tick. A night when the clocks change still has exactly one key, so exactly one reconcile.
- **After a failure.** The next try of an incremental or backfill for that project is due 1, 2, 4 and 8 minutes after the failed run's `finished_at`, by `failuresInARow`, then every 10 minutes. A reconcile is retried only at the 1, 2, 4 and 8 minute steps: after a fourth failure with tonight's night key (`reconcileFailuresTonight`), it waits for the next night, so a lasting fault does not retry it all day.
- **Sign-in.** When `lastFailure.code === 'JiraAuthError'` (a 401 after the one retry, a 403, or a refused sign-in), nothing is planned for **any** project for 60 minutes from that `finished_at`. A 403 waits too: it may be a permissions problem, but retrying will not fix that, and repeated 401s can lock the account.
- **Budget.** After a stop with code `budget`, nothing that would need the same pool is planned before that pool is free. The pool of a backfill, reconcile, accept or dry run is the background share, free at `backgroundFreeAt`. The pool of an incremental is the whole hour, free at `hourFreeAt`. Each is the oldest `reserved_at` in the window, among the rows that count for that pool, plus one hour. A budget stop does not use the 1, 2, 4 and 8 minute retries. A stop by Jira's own `X-RateLimit-Remaining` is not a budget stop (review 12.2, M1): it ends with code `jira-limit`, nothing is planned for any project until Jira's `X-RateLimit-Reset` (at most an hour), or by the 1, 2, 4 and 8 minute steps and then 10 when there is none, and it never counts in `budgetStopsInARow`.
- **Refused** (another run holds the lock): not run. No record, no backoff; it is planned again at the next tick.
- **Paused.** A paused reconcile waits for a person. The next night's reconcile still runs, and pauses again. Incremental runs carry on. An incremental run can pause too, and the next one tries again. **Automation never confirms a pause**: `PlannedRun` has no `confirmDeletions` field, and neither `sync:watch` nor `sync:due` passes one.
- **Interrupt.** On `SIGINT` or `SIGTERM` the process destroys both connections without committing and exits with code 130. That is the same as a crash: the record stays `running`, the next run marks it interrupted, and the reservation still counts.
- **Logs.** One line per run to standard output: time, project, mode, status, counts, and error codes with their number. Never a field value, a title or a message from Jira.

### 4.2 Budget

**What a request costs.** `lib/config/jira.ts` gains a points table. Every number in it is a **placeholder estimate**, until Atlassian's published costs are confirmed:

```ts
points: {
  estimate: true,
  perTry: 1,                                     // every try, retries included: field, status and sprint calls cost this too
  perItem: { search: 1, changelogs: 1, users: 0, sprints: 0, fields: 0, statuses: 0 },
  maxItems: { search: SEARCH_PAGE_SIZE, changelogs: CHANGELOG_BATCH_SIZE, users: USER_BATCH_SIZE, sprints: SPRINT_PAGE_SIZE, fields: 0, statuses: 0 },
}
```

An item of `changelogs` is one **issue**: one entry of `issueChangeLogs` in the response, however many history entries it holds. An item of `search` is one issue in `issues`, the restricted query and id lists included. The worst cost of one try is `perTry + maxItems × perItem`: 101 for a search page and 1,001 for a changelog page. The fixed requests of a run are the field list, the statuses, the restricted query (one try plus one point per restricted issue) and one sprint request per page per board. With the tick cache and the board map, a tick of 10 projects with one board each spends `2 + (1 + restricted issues) + 10` points on them, not ten times the first three. The builder reads Atlassian's rate-limit page for Jira Cloud (`https://developer.atlassian.com/cloud/jira/platform/rate-limiting/`), records its address and date in the config's comment, and corrects the numbers and the header names below. A builder without web access says so, and the orchestrator checks the page.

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

`beforeRequest` is called at the top of each loop in `attempt()`, after `assertAllowedRequest` and outside every `try`, so a `JiraBudgetError` (new, in `errors.ts`, a subclass of `JiraError`) is never retried or turned into another error. A try that got no response (a network error) is charged `perTry` in the `catch`. `createMeter(reservation, reserveAgain)` in `budget.ts` checks `usedInStep + worst(label) > grant` before each try. **Every** time that is true, it closes the step's row and calls `reserveAgain()`, which opens a new reservation, a new step, for the same run. There is no limit on how many steps a run may take. Only when a reservation is refused (grant 0) does the meter throw `JiraBudgetError`.

**The first reservation.** When the run's first reservation (2.4 step 6) is refused, the run makes no Jira request at all. The lock connection writes it `failed` with `budget`, and it releases its locks. A test-only `testMeter()` lives in `lib/sync/jira/test-meter.ts`, and test J02 fails if a file that is not a test imports it.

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
  phase text not null check (phase in ('issues','catch-up','histories','core')),
  after_issue_id bigint not null default 0,    -- highest issue id committed in phase `issues`, then in phase `catch-up`
  catch_up_from timestamptz,                   -- phase `catch-up` reads issues updated since this instant
  catch_up_started_at timestamptz,             -- start of the run in which phase `catch-up` began
  after_history_id bigint not null default 0,  -- highest issue id whose history is committed in phase `histories`
  pages integer not null default 0,
  paused_run_id uuid,                          -- the run whose core step paused for a person (P1); null otherwise
  completed_at timestamptz
);
```

A backfill of one project runs in steps. Each step is one transaction on the data connection, and it commits. A step ends when the meter would pass the grant: it stops **before** the next request, saves the position, and commits. The next step asks for a new reservation. The position is an issue id, because a Jira id is exact and only grows, while `updated` stops at the minute and a bulk edit can give thousands of issues the same minute.

1. **Issues, by id.** `openOnly('project = "A" AND id > <after_issue_id>', 'id')`, which is `(project = "A" AND id > N) AND level is EMPTY ORDER BY id ASC`. `openOnly`'s order argument becomes `'updated' | 'id'`. Pages are written as they arrive, and `after_issue_id` is the highest id written when the step commits. The builder confirms that Jira accepts `ORDER BY id`, and records the page, as for `level is EMPTY`. **In JQL `id` may be an alias of the issue key (P2)**, so `ORDER BY id` may sort by key while `id > N` compares the numeric id. An issue moved into the project keeps its low id and gets a high key, and would then be skipped. The builder checks both on the sandbox (the user runs the command) and records them. If both use the numeric id, keep this design. If `ORDER BY id` sorts by key, the position becomes the key's number: `after_issue_id` holds the highest key number written, and the query is `key > "A-<n>" ORDER BY key ASC`. A moved-in issue is then caught by the catch-up pass, which reads every issue updated since the backfill began, and the move updates it. Test B37 covers a moved-in issue either way. When the search returns its last page, the phase moves to `catch-up`, with `catch_up_from = started_at - overlapMinutes`, `catch_up_started_at` = this run's start and `after_issue_id = 0`, in the same commit.
2. **Catch-up, by id.** `openOnly('project = "A" AND updated >= "-<m>m" AND id > <after_issue_id>', 'id')`, with m = `ceil((now - catch_up_from) / 60000)` and the same "answered too late" check as `searchQuery`. Relative minutes avoid the Jira account's time zone. This reads again every issue edited since the backfill began, so an issue edited after it was first read ends up in its newer version (B13). Then the phase moves to `histories`.
3. **Histories.** The live raw issues of the project, of the history types, by id above `after_history_id`, in batches of `CHANGELOG_BATCH_SIZE`. Each completed batch is saved (`saveHistories`) and `after_history_id` moves, in the same commit.
4. **Core.** Sprints (of the project's boards), users, then the write phase of 2.3 for the whole project. The project's cursor is set to `catch_up_started_at`, the start of the run in which the catch-up phase began, so the next incremental reads anything edited during the catch-up, even when it spanned several runs. This replaces `moveCursors` for a backfill. `completed_at = $now` is set in the same transaction. Screens never see half a project, because core is written only here.

   **When the core step pauses (P1).** The write phase runs the retirement guard in every mode, so a catch-up or a repeated backfill of a loaded project can pause here. Then the data transaction rolls back as for any pause, and the lock connection, after the rollback, sets `paused_run_id` = this run's id on the `backfill_position` row, which stays at phase `core`. The run is `paused` as usual, with its `retirements` findings. While `paused_run_id` is set, `dueRuns` plans nothing for the project (4.1), so no tick rebuilds it or writes another paused record. Other modes stay refused with "A backfill of A is waiting for a person: run --mode backfill --confirm-deletions <run id>." A person resumes with `npm run sync:jira -- --mode backfill --project A --confirm-deletions <run id>`, which accepts exactly what that run listed, as in any confirmation, and needs no `--yes`. It does the core step again from the saved raw rows, with no Jira search, and clears `paused_run_id` in the commit that sets `completed_at`. A confirmation that no longer matches pauses again with `confirmation-differs` and a new `paused_run_id`. The freshness label (5) of such a project reads "Waiting for a person" instead of an age.

**A catch-up** (`PlannedRun.catchUpFrom`, from 4.1) creates the row directly in phase `catch-up`, with `catch_up_from` = the given instant, `catch_up_started_at` = the run's start and `after_issue_id = 0`, and goes on through steps 2 to 4.

Steps follow each other inside one run while reservations are granted. When a reservation is refused, the run ends `failed` with `budget` and the position stays. `dueRuns` plans the backfill again once the background share is free, and the resumed backfill opens **a new run record**. `first_run_id` keeps the first. While a backfill is unfinished, every other mode, manual runs included, refuses that project (2.4 step 3) with "A backfill of A is not finished. Run --mode backfill to resume it."

**A manual full backfill of a loaded project.** `npm run sync:jira -- --mode backfill` on a project whose backfill is complete starts again from nothing: it resets the row to phase `issues`. Because that stops the project's incremental and reconcile runs until it ends, the command first prints "A backfill of <keys> stops their other syncs until it finishes, which may take hours." and refuses unless `--yes` is given. A resume of an unfinished backfill needs no `--yes`.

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
| B14 | `purgeDeleted` off: an issue deleted in Jira, then back (unarchived) without a new `updated` | Marked deleted in raw and core; live again with its history after the next reconcile |
| B15 | `purgeDeleted` off: a deleted deliverable back at reconcile | Its outcomes, evidence and PTS assignment are back |
| B16 | The id list comes back cut short | Error; nothing is marked deleted |
| B17 | A refused run (lock taken) | Planned again at the next tick, with no backoff |
| B18 | A paused reconcile, then every later tick | `sync:watch` and `sync:due` never pass `confirmDeletions`; the next night pauses again |
| B19 | Background use at 70% of P | A reconcile reservation is refused; an incremental one is granted |
| B20 | A run stopped with `budget` | Nothing in that pool is planned before that pool is free (`backgroundFreeAt` or `hourFreeAt`); then due |
| B21 | An unfinished backfill of A; a manual incremental and a reconcile of A | Both refused with the backfill message, no record |
| B22 | `X-RateLimit-Remaining: 3` on a response | The next try worth more than 3 is not sent |
| B23 | `SIGINT` during a run (a real child process) | Exit code 130; record stays `running`; next run marks it interrupted |
| B24 | `SYNC_TIME_ZONE` missing, and `Mars/Base` | `sync:watch` and `sync:due` refuse, naming it |
| B25 | `sync:jira:dry` without `DATABASE_URL` | Stops after one step of `ceil(0.25 × P)` and prints that it is not recorded |
| B26 | A backfill of 3,000 issues that all have the same `updated` minute, with grants for 1,000 issues each | Three issue steps move `after_issue_id` forward each time; the backfill ends and core is written once |
| B27 | An incremental that needs about three hours' points (a bulk edit of the project) | Two runs stop with `budget`; `dueRuns` then plans a catch-up from the cursor; it finishes over steps and writes core once; the next incremental is ordinary |
| B28 | A run whose grant runs out four times | `reserveAgain` is called each time; four `budget_use` rows for one run, all closed |
| B29 | The first reservation is refused | No Jira request; the run is `failed` with `budget`; locks free |
| B30 | A changelog page with 3 issues holding 40 history entries | 3 items charged, plus the try |
| B31 | A background run stopped with `budget` while the hour has room for incrementals | Incrementals still planned; the next background run waits for `backgroundFreeAt` |
| B32 | Ten projects with one board each, `JIRA_BOARD_PROJECTS` set, one tick | One field list, one status list and one restricted query for the tick; each run reads only its own board |
| B33 | `JIRA_BOARD_PROJECTS` unset; set with a board not in `JIRA_BOARD_IDS`; set with an unknown project | Every run reads every board, with the warning printed once; refuses; refuses |
| B34 | A reconcile failing for a lasting reason | Retried at 1, 2, 4 and 8 minutes, then not again until the next night |
| B35 | `--mode backfill` on a project already loaded, without and with `--yes` | Refuses with the warning; then runs |
| B36 | A catch-up whose core step pauses (the guard); then three ticks; then `--confirm-deletions` with that run id; then with another run's id | `paused_run_id` set; no run planned on any tick and no new record; other modes refused naming the run; the confirmation completes it from raw with no Jira search and clears `paused_run_id`; the wrong id pauses again with `confirmation-differs` |
| B37 | A backfill in which one issue was moved into the project (low id, high key), with grants that split the issues over two steps | The moved-in issue is in core when the backfill completes |
| B38 | Two budget stops, a catch-up that completes, then the next tick | `budgetStopsInARow` is 0 and an ordinary incremental is planned, not another catch-up; the catch-up rewrote the completed `backfill_position` row and completed it again |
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
4. Words: "Jira, as of 09:04" and "Jira, stale: as of 08:37 (PAY)": the data's time in the browser's local time, with the date when it is not today ("as of 23 Dec 09:04"), never a count of minutes, so the words stay true on a page left open with the one timer. The age can go in the tooltip, worked out when it is shown. Words plus an icon, never colour alone. A change to stale is announced once through an `aria-live="polite"` region. (Changed at build, see section 9, "Answer at build".)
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
export function openOnly(scope: string, order?: 'updated' | 'id'): string; // `(<scope>) AND level is EMPTY` [+ ` ORDER BY updated ASC` or ` ORDER BY id ASC`]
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
   - **Fields that hold a reference to an issue.** These are listed by name in `restricted.ts` as `REFERENCE_FIELDS = ['deliverableId', 'outcomeId']`, the template's only such fields today. `deliverableId` is short text; `outcomeId` is an issue picker. For each, a value is cleared to `null` when it is a string equal, after trimming, to a token key or ref, or an object whose `id` is a token id or whose `key` is a token key. An array is filtered element by element in the same way, and becomes `null` when nothing is left. Test R30 fails when `lib/jira/template.ts` gains a field of kind `issue-picker`, or a `short-text` field whose pattern is an issue key or a Deliverable ID, that is not in `REFERENCE_FIELDS`.
   - Any other top-level field value that is a string equal, after trimming, to a token key or ref becomes `null` as well. This is a second net for a field the list misses.
   - Summary, status and priority of a linked or parent issue are never stored.
5. **Store only the history the normaliser reads.** `keepHistory` keeps an item only when `(item.fieldId ?? item.field)` is `status`, or is one of the site's field ids in the field map, or `item.field === 'Key'`. In what it keeps, a `from`, `to`, `fromString` or `toString` equal to a token becomes `null`. Link, Parent, Epic Link and every other item are never stored. `changelog/bulkfetch` has a `fieldIds` filter, but the field map has more fields than it takes, so the filter is applied on arrival and not left to Jira.
6. **The normaliser sees no restricted issue.** A child whose deliverable was restricted therefore finds no deliverable, which is convention C7: outcomes, evidence, RAID items, milestones and dependencies under it are not written, each with the existing error `unresolved-deliverable`, which names only the child. Their `NOT NULL` foreign keys are never broken. Work items have no foreign key: they lose `deliverable_id`, `parent_key` and `epic_key`, and a story may get the existing finding `DQ5`. No new error code is added, so these children look like any child whose deliverable the sync cannot read. They **are** counted in 12.3's "records could not be read". A sudden rise in that count can hint that a deliverable became restricted, and section 6.6 tells InfoSec so.
7. **Purge** (6.3), in its own transaction, committed before the main data transaction starts, so a later failure or pause cannot undo it.
8. Purged issues do not count towards the deletion threshold, and no deletion finding names them. They are gone before reconcile compares.
9. The dry run and the `--json` report follow the same rules (the dry run purges nothing, because it has no database, but filters and reduces the same way).
10. **`purgeDeleted`.** `JIRA_CONFIG.purgeDeleted`, default `false`. InfoSec's answer to the question in threat model section 6 sets it. When it is `true`, a reconcile that would mark issues deleted purges them instead, once the deletion threshold check has passed or a person has confirmed. That is for a service account that cannot see restricted issues, where a newly restricted issue looks deleted. **The cost:** with the setting on, an issue that was only deleted or archived is purged too. If it is unarchived later it comes back at reconcile as if it were new: its records are rebuilt only from what Jira sends then, and the database keeps no trace that it was deleted and came back. Anything Jira no longer returns for it (for example history that the account can no longer see) is gone for good. B14 and B15 hold only with the setting off; R31 covers it on. The threat model, section 6, says the same.

### 6.3 The purge

`purgeRestricted(dataDb, ids, tokens, names, at)` in `lib/sync/jira/purge.ts`, in one transaction on the data connection. Its first statement is `pg_advisory_xact_lock(727202)`. **It runs on every run that has a database**: when there are no ids to purge it still does step 0 (until the marker exists) and step 8, and nothing else. It does these in order:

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
5. **Other issues' payloads and history:** `reduceIssue` and `keepHistory` on every stored row that mentions an id **purged in this run**, or one of those issues' keys, found with `payload::text like '%"<id>"%'` and `like '%<key>%'` for each, in batches of 500. Changed rows get a new `payload_hash`. Tokens that were purged in earlier runs are not searched again: everything written since then was reduced on arrival. So a run with nothing to purge scans nothing.
6. **Past runs' findings and errors:** `scrubNotices` on `findings` and `errors` of every `sync_run` row whose status is not `running`. For each notice it drops the id and key pairs that are tokens from `issueIds` and `issueKeys`. It drops a `dependents[]` entry whose `ofId` or `ofKey` is a token, and the token pairs inside the rest. It drops a normaliser error whose `issueKey` is a token, and sets to `null` a `value` that contains one. A notice that named issues and now names none is dropped. A changed notice gets a new message from its codes, never by editing the text: `messageFor(n) = keys.join(', ') + ' (' + n.code + (n.table ? ', ' + n.table : '') + ').'`. Paused runs are scrubbed too, so a confirmation made against an old list no longer matches, and the run pauses again for a person (`confirmation-differs`).
7. **Kept on purpose.** Counts of past runs are numbers and name nothing. `core.person` rows stay, because a person is not issue data. The three PTS tables, `raw.portfolio_import`, `core.investment_request_link` and `core.reported_status`, are kept as the PTS sent them, even when a row names a restricted deliverable's ref. That is a gap InfoSec must accept or close (threat model T4, question 6). Until InfoSec answers, **the ref is kept off every screen** by step 8.
8. **Withheld refs.** The run replaces the contents of `sync.withheld_ref` with the current set of restricted Deliverable IDs (from `Tokens.refs`, which covers every configured project) **and restricted Initiative keys** (P3): PTS rows also target an Initiative by its Jira key, so the keys of restricted Initiatives in `Tokens.keys` are hashed too, as `'key:' || key`. The run deletes rows not in the set and inserts the new ones. Each row holds `ref_hash = encode(sha256(convert_to('ref:' || ref, 'UTF8')), 'hex')` and `since`, never the ref itself. Deliverable IDs follow `^TD-\d+$`, so the hash can be reversed by trying every number. It does not keep the ref from someone who can read the database. It is there so that the sync adds no table that holds the ref as text, and so that the app can recognise the ref without being told it. `DbSource` drops, before anything else sees them, every `investment_request_link` and `reported_status` row of `target_type = 'deliverable'` whose `target_ref` hashes to a row of `sync.withheld_ref`, and every row of `target_type = 'initiative'` whose target key hashes (as `'key:' || key`) to one. So the screens, the slides and the engine (rule R8 included, which can otherwise say an Epic or deliverable "does not exist") never see those rows. The screens read no `raw` table. A ref that stops being restricted leaves the set at the next run, and its rows show again.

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
-- Every release of a hold, never updated or deleted: a trigger refuses update and delete (test R33).
-- The firm's database permissions can enforce the same; until then the trigger does.
create table sync.held_release (
  id uuid primary key default gen_random_uuid(),
  pdlc_run_id text not null, stage_id text not null, slot_kind text not null, slot text not null,
  ceiling text not null, held_at timestamptz not null,
  released_by text not null,     -- a core.person id
  reason text not null check (length(btrim(reason)) >= 10),
  released_at timestamptz not null
);
create table sync.withheld_ref (ref_hash text primary key, since timestamptz not null);
create table sync.scrub_marker (name text primary key, applied_at timestamptz not null);
```

**Recording a hold.** The row names no issue. In step 1 of the purge, for each purged issue that backs a review or work-product slot of a deliverable that is **not** purged, found with `storedPdlcIssues` and an exported `slotOf(issue, names)` from `pdlc-issues.ts`, it inserts a row with `ceiling` set to the slot's state in core. That happens only when the ceiling is not already the best: not `approved` for a review, not `complete` for a work product. An existing row stays.

**The key stays stable.** `pdlc_run_id` is `'jira-' || <the deliverable issue's Jira id>` (convention: a Jira-sourced id is built from the issue id). It does not change when the Deliverable ID, the key or the project of the deliverable changes, so a hold survives all three (R32). It goes only when the deliverable itself is purged, which deletes its held rows in the same transaction.

**Lowering.** The normaliser takes `heldSlots` as a new input. A new step at the end of `reviewHistory` and of `workProducts` lowers each held slot to its ceiling: shown state = the lower of the computed state and the ceiling. The order for reviews is returned < not-requested = pending < approved. For work products it is missing < drafted < complete. So a refused review stays `returned`, and a pending one does not become `approved` through DQ11.

**A lowered slot names no one.** When the shown state is below the computed state:

- For a review: `reviewer_id` is set to `null`, and every `pdlc_review_decision` row of that slot whose decision ranks above the shown state is left out (for a `returned` slot, the `approved` rows; for a `pending` slot, the `approved` rows too). A `returned` decision row from a visible issue, made by a person, stays, because it is true.
- For a work product: `owner_id` and `document_link` are set to `null`. The visible claim's `issue_key` stays.

No screen then shows the person who approved under a refusal. The engine and the screens must accept a `returned` review with no reviewer and no decision row. They already meet that case when a return stands after an account that is not a person changed the review; R17 asserts it again.

**A held slot is marked on screen.** `DbSource` reads `sync.held_slot` and sets `held: true` on the matching `PdlcReview` and `PdlcWorkProduct` objects (both types in `lib/types.ts` gain `held?: true`). The review panel and the stage drawer show, beside the state, "Held: ask the product owner" (`data-testid="held-slot"`). A lowered review with no decision row reads "Returned. Decision recorded earlier: ask the product owner." Neither names an issue or a person. `held-slot` joins `NOT_SWITCHABLE` under the `DECISION` reason, so no switch hides it.

**Releasing a hold changes a gate**, so only a person with the right to decide that gate may do it: the holder of the gate role (`GATE_ROLE` in `lib/config/pdlc.ts`) on that deliverable's Core Four, or the product owner. `npm run sync:held` lists the holds (deliverable ref, stage, slot, ceiling, since). `npm run sync:held -- --release <deliverable ref> <stage id> <slot> --by <person id> --reason "<text>"` releases one, and all three options are required. In one transaction it:

1. checks that `--by` names a live `core.person` who is the deliverable's gate-role seat holder (`core.deliverable_core_seat`), or the person id in `SYNC_PRODUCT_OWNER`, and refuses otherwise;
2. checks that the reason is at least 10 characters after trimming;
3. inserts the `sync.held_release` row and deletes the `sync.held_slot` row;
4. prints "Released. The next sync shows this slot as Jira shows it."

**Seam for the firm: who is at the keyboard.** Until sign-in exists, the command cannot check that the person typing is the person named in `--by`. It checks only that the name is someone with the right. `SYNC_PRODUCT_OWNER` (a `core.person` id) has no default: without it, only the gate-role seat holder can be named. When the firm's sign-in arrives, `--by` is replaced by the signed-in person, and this is the place to change. The threat model lists it under T9.

The sync cannot see a later decision on a restricted issue, so it never releases a hold itself.

Before writing code, the builder adds cases N83 to N87 to `delivery/phase-2/normaliser-cases.md`: N83 a held returned review with an approved newer round, shown returned with no reviewer and no approved decision row; N84 a held pending review with an approved older one, shown pending with no reviewer; N85 a held drafted work product with a complete claim, shown drafted with no owner or link; N86 a deliverable whose parent was removed as restricted, which has no `pm_node_id` and no error; N87 a held slot whose computed state is not above the ceiling, which keeps its reviewer and decisions.

### 6.5 Cases

R01's markers are put in the restricted issues' key, title, description and Deliverable ID, never in an open issue's text (that is the limit in 6.6). A Deliverable ID must match `^TD-\d+$`, so its marker is a unique number such as `TD-987654321`. "Searched everywhere" means: every text and JSON column of every table in `raw`, `core` and `sync`, read with `information_schema.columns`, plus the console output and the `--json` file. **Three tables are left out of the search by name**, because they are PTS data kept on purpose (6.3, step 7): `raw.portfolio_import`, `core.investment_request_link` and `core.reported_status`. R28 checks instead that their rows never reach a screen. R04, R05, R06, R11, R15, R19 and R20 run the same search.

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
| R17 | A refused review, then that review issue restricted, with an approved review of the same slot by person X visible | The slot stays `returned`, with `reviewer_id` null and no `approved` decision row; no screen shows X's name on the slot; the screen shows "Held: ask the product owner"; the stage's readiness does not count it as approved; the engine raises no error on a returned review with no reviewer; `sync.held_slot` names no issue |
| R18 | `purgeDeleted: true`, and an issue that disappears at reconcile | Purged, not marked deleted; R01's search finds it nowhere |
| R19 | A link from A to a restricted issue in B, with A and B synced in separate runs | A's run drops the link and the key |
| R20 | A stored link to, and a stored child of, an issue that then gains a level | Both cleaned: the child's payload has no parent, the link is gone |
| R21 | A database with payloads stored before 13.1, and **no** restricted issue in Jira | The first run still runs the purge transaction, reduces them once and writes `reduce-v1`; the second run reduces nothing |
| R22 | An open work item whose Outcome ID field holds a restricted outcome's key, as a string, as an object `{ id, key }` and as an array | The value is null in raw; no error names the key |
| R23 | A work product slot claimed twice, one claim then restricted | The slot does not become `complete`; when lowered, its `owner_id` and `document_link` are null |
| R24 | `sync:held -- --release` with `--by` the gate-role seat holder and a reason; then with someone else; then with no reason; then with a 5-character reason | Released, one `sync.held_release` row, and at the next run the slot shows what Jira shows; refused; refused; refused |
| R25 | A pending review with an older approved round by X, the pending one restricted | Stays `pending` (DQ11 path), with `reviewer_id` null and no approved decision row |
| R26 | `restricted.ts` | Imports only `./errors` and types |
| R27 | Every `core` table with a `jira_id` column, read from the schema | Each is in the purge's list |
| R28 | PTS rows (a link and a status row) naming a restricted deliverable's ref | Kept in the three PTS tables; `sync.withheld_ref` holds its hash and not the ref; `DbSource`'s output, every screen and every engine finding (R8 included) hold no trace of the ref; after the level is removed, the rows show again. The same for a PTS link and status row targeting a restricted Initiative by its key (P3) |
| R29 | A run with nothing to purge | Once `reduce-v1` exists, the purge transaction scans no payload (step 5 runs no query) and only refreshes `sync.withheld_ref` |
| R30 | `lib/jira/template.ts` gains a field of kind `issue-picker` not in `REFERENCE_FIELDS` | The test fails, naming the field |
| R31 | `purgeDeleted: true`: an issue archived, purged at reconcile, then unarchived | It comes back at the next reconcile, rebuilt only from what Jira sends then, with no `deleted_at` trace of the purge; before it comes back, R01's search finds nothing of it |
| R32 | A held slot, then the deliverable's Deliverable ID changes, then a reconcile | The hold is still there and still lowers the slot |
| R33 | An `update` and a `delete` on `sync.held_release` | Both refused by the trigger |

### 6.6 Limits to tell InfoSec

- People can write about a restricted issue in the text of an open one. The sync cannot detect that.
- A linked issue outside the configured projects is stored as id, key and type only. We cannot tell whether it is restricted.
- A key the restricted issue had before, typed into an open issue after the first purge, is not recognised, because the old key is no longer stored anywhere.
- `sync.held_slot` shows that a slot of an open deliverable lost its issue, and the screen marks the slot "Held: ask the product owner". Neither names an issue. Until sign-in exists, whoever can run `sync:held --release` can release a hold by typing the name of someone with the right (T9).
- A sudden rise in "records could not be read" can hint that a deliverable became restricted.
- PTS rows that name a restricted deliverable's ref are kept in the database (6.3, step 7) and kept off every screen. `sync.withheld_ref` holds a hash of each restricted Deliverable ID, which anyone who can read the database can reverse by trying the `TD-` numbers.
- Database backups keep purged rows until they expire.
- **`sync.withheld_ref` does nothing in the recommended set-up (P4).** If the service account cannot see restricted issues, the restricted query always returns nothing, so the set is empty. PTS rows for a deliverable that has become invisible are then shown, and engine rule R8 says its Epic or deliverable "does not exist". Only a sync account that can see restricted issues lets the app recognise and withhold their refs. This is part of the choice InfoSec makes on the account (threat model T4, section 6).
- If the service account cannot see restricted issues at all, Jira leaves them out itself. An issue that gains a level then looks deleted: it goes at the nightly reconcile, not within minutes, and is marked deleted rather than purged unless `purgeDeleted` is on.

## 7. Migrations

Three migrations, with fixed names, generated with `npm run db:generate -- --name <name>`:

| Task | Name | What |
|---|---|---|
| 12.1 | `sync_run_projects` | `sync_run.project_keys`, its GIN index, old `running` rows marked interrupted |
| 13.1 | `restricted_issues` | `sync.held_slot`, `sync.held_release`, `sync.withheld_ref`, `sync.scrub_marker` |
| 12.2 | `sync_budget` | `sync.budget_use`, `sync.backfill_position` |

Numbers: after the two merges the journal ends at `0003_jira_missing_values`. Packet 08's `0003_estate_discovery` (on the `build/08.x` branches) also uses 0003, so it must be regenerated as the next free number when it merges. Each task takes the next free number in the journal at the time it is built. If packet 08 has merged by then, that is `0005_sync_run_projects`, `0006_restricted_issues` and `0007_sync_budget`. If not, it is 0004, 0005 and 0006, and packet 08 renumbers when it merges. Renumbering means regenerating: delete the branch's migration and its `meta` snapshot, and run `db:generate` again on top of the merged journal, so that the snapshot chain is right, not only the file name. Either way the journal's `idx` runs without gaps, a second `db:generate` produces nothing, and the migration test applies the chain to a fresh database and to one at the previous migration.

## 8. Done when

Every case has a passing test named by its id, and the existing sync tests still pass. Tests use a fake Jira and a fixed clock, never the network. Tests that need Postgres run under `npm run test:db`; the child-process tests (L05, L06, B23) are in that suite too. Nothing from `lib/sync` reaches the static build. `JIRA_ALLOWED_REQUESTS` is unchanged (J01).

## 9. Answer to the review

| Finding | What changed, or why not |
|---|---|
| M1 | Section 2.1 names the lock and data connections and what each writes. The locks are session-level on the lock connection, held for the whole run and freed with `pg_advisory_unlock_all()`. The data transaction alone writes `succeeded` or `paused`, as its last statement; the lock connection keeps off the row until it commits. L10 tests the purge and a backfill step committing while a second run is refused |
| M2 | Server-side `tcp_keepalives_*` and `idle_in_transaction_session_timeout` (first 10 minutes on both connections; changed after the second review, see N1), with the arithmetic. Pooler seam `SYNC_DB_CONNECTION`, default `direct`, transaction pooling refused. Tests L11 and L12 |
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
| S4 | `sync.backfill_position` with phase and position. (First answer, replaced after the second review by N2.) The position was `after_updated` alone, read again with an overlap: JQL dates stop at the minute, and writes are idempotent, so an id would add nothing. Other modes refuse an unfinished backfill. A resumed backfill opens a new run record (4.3) |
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

### Second review (b64bb0c)

| Finding | What changed, or why not |
|---|---|
| N1 | The data connection sets `idle_in_transaction_session_timeout = 0`, explicitly, so it overrides the database's default. One sentence in 2.1 says why: its transaction waits through whole client calls that can last hours, so no fixed limit is safe, and the keepalives catch a lost client. The lock connection keeps a stated `1min`, because it is in a transaction only for a reservation. L11 expects `0` and `1min`; L17 runs a call longer than 10 minutes |
| N2 | Taken as proposed. 4.3: the bulk pass is in id order (`openOnly(…, 'id')`, `after_issue_id`), then one catch-up pass by `updated` from the backfill's start, also stepped by id, before histories and core. The cursor is set to the start of the run in which the catch-up began. B26 has 3,000 issues in one minute with grants of 1,000 |
| N3 | A lowered slot names no one: `reviewer_id` null and no decision row above the shown state for a review; `owner_id` and `document_link` null for a work product. The screen wording names no issue or person. N83 to N85 and R17, R23 and R25 assert it, and that the engine accepts a returned review with no reviewer and no decision row |
| N4 | Taken as proposed. `reserveAgain` is called every time a step's grant runs out, until a reservation is refused (B28). After two `budget` stops of an incremental in a row, `dueRuns` plans a catch-up from the cursor, the stepped pass of 4.3 (B27) |
| N6 | Releasing a hold needs `--by` (a person with the right: the gate-role seat holder of that deliverable, or `SYNC_PRODUCT_OWNER`) and a `--reason` of at least 10 characters, and is recorded in the append-only `sync.held_release`. A held slot is marked "Held: ask the product owner" on screen and cannot be switched off. Until sign-in exists, who is at the keyboard is a stated seam (6.4, T9). R24 tests it |
| N7 | 6.4 states that `pdlc_run_id` is built from the deliverable issue's Jira id and never changes. R32 tests a Deliverable ID change and a reconcile |
| N8 | `JIRA_BOARD_PROJECTS` maps boards to projects, a firm seam whose default (unset) is today's behaviour, every board for every project, with a printed warning. A tick cache shares the field list, statuses and restricted query between the runs of one tick, and the fixed requests are costed. B32 and B33 |
| N9 | An item of `changelogs` is one issue. The pool is the background share for background modes and the whole hour for incrementals (`backgroundFreeAt`, `hourFreeAt`). A refused first reservation ends the run `failed` with `budget` and no request. B29, B30, B31 |
| N10 | The cost of `purgeDeleted` is stated beside the setting and in threat model section 6. B14 and B15 run with it off; R31 runs with it on |
| N11 | Both contradictions resolved, and the restricted ref stays off every screen. R01's search leaves out the three PTS tables by name. `sync.withheld_ref` holds a hash of each restricted Deliverable ID (never the ref), refreshed every run, and `DbSource` drops the PTS link and status rows whose ref matches, so neither the screens nor rule R8 see them. R28 |
| N12 | Only ids purged in this run are searched in other rows (6.3, step 5). R29 |
| Minor 2 | The purge transaction runs on every run with a database until `reduce-v1` exists (6.3; R21 has no restricted issue) |
| Minor 3 | `REFERENCE_FIELDS` names the two reference fields; the issue picker's string, object and array forms are all cleared; R30 fails when a new reference-like field is added |
| Minor 4 | A reconcile is retried at 1, 2, 4 and 8 minutes, then waits for the next night (B34) |
| Minor 5 | The sync is stopped before migrating (3) |
| Minor 6 | `--mode backfill` on a loaded project prints the warning and needs `--yes` (4.3, B35) |
| Also | Migration renumbering regenerates the `meta` snapshot, not only the file name (7). S4, where I differed, is now done the reviewer's way (N2) |

### Third review (20a1772)

| Finding | What changed, or why not |
|---|---|
| P1 | `backfill_position.paused_run_id` and `ProjectState.backfillPausedRunId`. A core step that pauses sets it; `dueRuns` plans nothing for the project while it is set; a person resumes with `--mode backfill --confirm-deletions <run id>`, which redoes core from raw; the label reads "Waiting for a person" (4.1, 4.3, B36) |
| P2 | The builder confirms on the sandbox whether `ORDER BY id` and `id > N` use the numeric id. If the order is by key, the position is the key's number. A moved-in issue is also read by the catch-up pass (4.3, B37) |
| P3 | Restricted Initiative keys are hashed into `sync.withheld_ref` as `'key:' || key`, and `DbSource` drops PTS rows targeting them (6.3 step 8, R28) |
| P4 | 6.6 states that `withheld_ref` is empty when the account cannot see restricted issues, with its effect on PTS rows and rule R8. Threat model T4 says the same |
| P5 | A completed backfill or catch-up resets `budgetStopsInARow`; a catch-up rewrites a completed `backfill_position` row (4.1, B38) |
| Minor: `held_release` | A trigger refuses update and delete (R33); the firm's permissions can enforce it too |

### Answer at build, 24 December 2026, by the orchestrator (review 12.3, S1)

| Finding | What changed, or why not |
|---|---|
| S1 (review 12.3) | The label read once at mount and again only when its one timer fired, so "Jira, 4 min ago" stayed on an open page while the data aged (up to 14 minutes for Jira, 25 hours for the feed). The one `setTimeout` is kept, and the words now give the data's time instead of an age: "Jira, as of 09:04", "Jira, stale: as of 08:37 (PAY)", in the browser's local time, with the date when it is not today. The age is in the tooltip, worked out when it is shown. Section 5, rule 4, says so |
