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

## Deviations from the packet, with reasons

1. `JiraMeter.beforeRequest` may return a promise: a new reservation is a database call.
2. The points table is `requestPoints`, because `points` already means story points in the config. A user costs 2, as Atlassian's page gives for identity objects.
3. `client.meter` is exposed and `runJiraSync` takes `pointsPerHour`. `readScheduleState` takes the time, the limit, the config and the time zone. `ProjectState` has two extra failure times and `ScheduleConfig` has `overlapMinutes`.
4. `poolFreeAt` drops reservations from the window one by one until enough is free. This can be later than "the oldest plus one hour", never earlier.
5. A reconcile stops after its fifth failure of a night (B34). The prose says "after a fourth failure".
6. For the schedule only, a paused incremental or reconcile counts as done, so the next is due on the usual time.
7. `paused_run_id` is written in the data transaction after its rollback point, together with the outcome, not afterwards on the lock connection.
8. A manual backfill of a paused project without `--confirm-deletions` reads from Jira again.
9. When a position is created or restarted, `fetched_at` of the project's raw issues is moved to just before the start, so the history step covers only what this backfill fetched.
10. The history step collects its batches in memory and saves them after it takes the writer lock. A resumed backfill does not report again the unusable history entries an earlier run saw.
11. A manual backfill of several projects steps each project and then does one core step. Positions are set to zero on completion, so no id of a purged issue stays there.
12. `accept:check` does not exist yet. The ledger allows the mode `accept` and `readPointsPerHour` is ready for it.
13. B23 raises `SIGINT` inside the child through its standard input, because Windows cannot send it from outside.
14. A budget stop caused by Jira's header has no backoff in the schedule: the next tick may try again.
15. B26 and B12 pass a limit of 4440 straight in, below the smallest value the environment accepts.

## Break list

Each guard was broken with a one-line change, a test failed, and the line was restored.

BREAKS

## P2: the sandbox command (the user runs it)

Question: on a real Jira, do `ORDER BY id` and `id > N` use the numeric issue id, or the key?

1. In the sandbox, move an old issue from another project into the test project. It keeps its low id and gets the highest key number.
2. From `prototypes/delivery-intelligence`, in Git Bash, with `.env` filled for the sandbox (API token sign-in):

```bash
set -a; . ./.env; set +a
search() {
  curl -s -u "$JIRA_EMAIL:$JIRA_API_TOKEN" -H 'Content-Type: application/json' \
    "https://api.atlassian.com/ex/jira/$JIRA_CLOUD_ID/rest/api/3/search/jql" \
    -d "{\"jql\":\"$1\",\"fields\":[\"created\"],\"maxResults\":100}" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.issues?r.issues.map(i=>i.id+" "+i.key).join("\n"):s)})'
}
search 'project = <KEY> ORDER BY id ASC'
search 'project = <KEY> AND id > <N> ORDER BY id ASC'   # N: an id in the middle of the first list
search 'project = <KEY> AND id > 9 ORDER BY id ASC'
```

What to look for:

- First list: the ids (left) go up and **the moved issue is at or near the top**. If instead the key numbers (right) go up and the moved issue is last, the order is by key.
- Second list: every issue has an id above `<N>`, the moved one included only if its id is above `<N>`.
- Third list: it starts with the same issues as the first. An empty or short list means ids are compared as text.
- With more than 100 issues only the first page shows; use a small project.

If the order is by key, set `backfillPosition: 'key-number'` in `lib/config/jira.ts` (B37 passes with either). Record the result here.

## For a reviewer

- The header question in "Read this first".
- The history step reads in batches of 1000 issues; with a very small grant at the end of an hour it is refused until the window frees.
- The test database container was stopped when this build began; it was started with `docker start delivery-intelligence-postgres-1`.

## Checks

CHECKS
