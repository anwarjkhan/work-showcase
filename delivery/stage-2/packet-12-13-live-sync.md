# Work packet 12 and 13: live sync and restricted issues

| | |
|---|---|
| Tasks | 12.1 run lock, 12.2 schedule, budget and nightly reconcile, 12.3 freshness labels, 13.1 restricted issues |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet for 12.1 to 12.3. Opus for 13.1 |
| Review | A fresh Opus instance reviews this design, then each build |
| App folder | `prototypes/delivery-intelligence` |
| Starts after | The reviews of the sync run (09.9) and the normaliser (09.8), and their fixes, are merged |
| Order | 13.1 and 12.1 both change `lib/sync/jira/run.ts`, so they run one after the other: 12.1, 13.1, 12.2, 12.3 |

## 1. What is there today

`runJiraSync` does everything in one transaction under one lock for all of Jira: it fetches, writes raw rows, normalises and writes core. A failure leaves the last good data, which is right. Three things need to change:

- The run's own record is inside that transaction. While it runs nobody can see it, and a crash erases it, along with any trace of the requests it made.
- The lock covers all of Jira, not a project.
- If the machine or network disappears without closing the connection, Postgres can hold the lock for hours.

## 2. Run lock (12.1)

1. A run takes one lock for each of its projects, in sorted order, without waiting. If any is taken, it gives up the others and ends with "Another sync is running for <project>". It records no run.
2. The portfolio feed has its own lock, by feed name.
3. Any step that writes a table shared between projects (core tables, people, sprints, field and status maps) also takes the existing writer lock (727202), waiting for it, and takes it only after all fetching is done. Project locks come before the writer lock, always, so two runs cannot deadlock.
4. Locks are Postgres advisory locks held by the run's transaction. They go when the connection goes. The run sets TCP keepalives on its connection (30 seconds idle, then 3 probes 10 seconds apart), so a lost machine is noticed in about a minute. There is no lock table and no expiry time to tune.
5. The run's record is written on a separate connection and committed **before** the first request: `running`, with its projects (new column `project_keys`) and mode.
6. Success and `paused` are recorded inside the data transaction, so data and status cannot disagree. A failure is recorded on the separate connection, after the rollback.
7. A run that holds the locks marks any older `running` record for the same projects as failed, "interrupted". It never touches one for other projects.

| Id | Given | Expect |
|---|---|---|
| L01 | Two runs for A started together, 20 times over | Exactly one runs each time; the other makes no request |
| L02 | Runs for A and for B together | Both succeed, and core equals the result of running them one after the other |
| L03 | Runs for A+B and B+A together | One runs, one is refused; no deadlock |
| L04 | A run for A while the portfolio import runs | Both succeed |
| L05 | The process is killed during fetching (a real child process) | The lock is free at once; the record says `running`; core is unchanged; the next run marks it interrupted and succeeds |
| L06 | Killed during the core write | As L05 |
| L07 | Jira fails half way | Record `failed` with its request count; last good data intact; lock free |
| L08 | An interrupted record for B; a run for A | B's record is untouched |
| L09 | Another connection reads while a run is going | It sees the `running` record and the old data |

## 3. Schedule, budget and reconcile (12.2)

**Schedule.** `npm run sync:watch` is one long-lived process. `npm run sync:due` does whatever is due once and exits, so the firm's own scheduler can call it instead. Both use one pure function, `dueRuns(now, state, config)`.

- Incremental: due **10 minutes** after the last successful start. The plan says 15, but data is called stale at 15, so a 15-minute schedule would flash "stale" on every cycle even when all is well.
- Reconcile: due once each night after 02:00 in the configured time zone. If that was missed, it is due at the next tick. A night when the clocks change still gives exactly one.
- A project that has never loaded gets a backfill first.
- After a failure: try again at 1, 2, 4 and 8 minutes, then at the normal 10. A refused sign-in is not retried for an hour, so the account is not locked out.
- When reconcile and incremental are both due, reconcile goes first.
- A paused reconcile waits for a person. The next night's still runs and pauses again. Incremental runs carry on. An incremental run can pause as well, when it would hide many records whose issues are still in Jira. The next one tries again and pauses until a person confirms or Jira is put right.
- The process stops cleanly on an interrupt: it finishes or rolls back the current run.

**Budget.**

- The client counts points as well as requests, using a table in config: points for each request and each returned item. These are estimates until Atlassian confirms how the quota applies, and the config says so.
- `JIRA_POINTS_PER_HOUR` has no default. Without it, `sync:watch` and `sync:due` refuse to start. A person must agree the number.
- Before its first request a run reserves its allowance in its record (new columns `points_reserved`, `points_used`). The points counted for a rolling hour are `points_used`, or the reservation where a run never finished. So a crash can never hide spending.
- Reserving is one atomic step under its own lock, so two runs cannot both take the last of the budget.
- The check happens before each request, retries included. A run that would pass its allowance stops with `budget` and rolls back.
- Incremental runs have first call: backfill and reconcile may use at most 70% of the hour. Manual commands are counted too.
- If Jira's own headers say less is left than we think, the smaller number wins.
- A backfill too big for one hour's allowance must still finish. It fetches raw pages in committed steps with a saved position, and writes core only once all pages are in. Screens never show half a project.

**Deletions.** Kept as built: ids missing from a complete id list are marked deleted, and above the threshold the run pauses. Add the return journey.

| Id | Given | Expect |
|---|---|---|
| B01 | Last start 9:59 ago, then 10:00 | Not due, then due |
| B02 | 01:59, 02:00, and 02:00 already done | Not due, due, not due |
| B03 | The night the clocks go forward, and back | Exactly one reconcile each |
| B04 | The process was down from 01:00 to 09:00 | One reconcile and one incremental, in that order |
| B05 | Failures in a row | 1, 2, 4, 8, 10, 10 minutes |
| B06 | Sign-in refused | Nothing for an hour |
| B07 | Allowance for 50 points, 51 needed | Request 51 is never sent; run failed with `budget`; last good data intact |
| B08 | A 429 retried twice | All 3 requests counted |
| B09 | A run killed after reserving 500 | 500 counted for the hour, then released |
| B10 | Two runs reserve the last 100 points together | One gets them |
| B11 | `JIRA_POINTS_PER_HOUR` missing, 0, negative or not a number | Refuses to start, naming the variable |
| B12 | A backfill needing three allowances | Three steps, then core is written once; nothing partial is visible before that |
| B13 | As B12, with an issue edited between steps | The newer version is in core |
| B14 | An issue deleted in Jira, then restored | Marked deleted in raw and core, then live again with its history |
| B15 | A deleted deliverable restored | Its outcomes, evidence and PTS assignment are back |
| B16 | The id list comes back cut short | Error; nothing is marked deleted |

## 4. Freshness and "stale" labels (12.3)

1. A source's data is **as of the start** of its last successful run. Anything changed in Jira after that may be missing, so the finish time would flatter it.
2. With several projects, the oldest counts, and the label names that project.
3. Age under 15 minutes is fresh. At exactly 15:00.000 it is stale. The portfolio feed has its own limit in its config, because it comes daily.
4. One pure function, `freshness(asOf, now, limit)`. A time in the future by more than a minute is "clock problem", not fresh.
5. The label is in the top bar on every screen: "Jira, 4 min ago" or "Jira, stale: 27 min old". It is words plus an icon, never colour alone, and a change to stale is announced to screen readers once.
6. An open page changes its label at the moment of the limit, without a reload.
7. A source that never loaded says "not loaded". A failed newer run adds "last sync failed".
8. When the last good run left records out, the label adds "n records could not be read" and opens the list of issue keys and reasons. Missing records must not look like a clean load.
9. Sample data keeps its "Sample data" mark and is never called stale.

| Id | Given | Expect |
|---|---|---|
| F01 | 14:59.999 | Fresh |
| F02 | 15:00.000 | Stale |
| F03 | An open page with a fixed clock moved from 14:59 to 15:00 | The label changes, and is announced once |
| F04 | A started 5 minutes ago, B 20 | Stale, naming B |
| F05 | A run that started 16 minutes ago and finished 10 minutes ago | Stale |
| F06 | A failed run after a good one 3 minutes ago | Fresh, with "last sync failed" |
| F07 | No successful run | "Not loaded" |
| F08 | Sample book | No stale label; every existing screen unchanged |
| F10 | A good run with 3 errors | "3 records could not be read", and the list names them |
| F09 | `as of` 5 minutes in the future | "Clock problem" |

## 5. Issues with a Jira security level (13.1)

**Rule.** An issue with a security level is in no table, total, finding, log, export or error message. That includes the fact that it exists: nothing reports how many were left out.

1. **Ask only for open issues.** Every issue search adds `AND level is EMPTY`. The builder checks this JQL against Atlassian's public documentation and records the page. If Jira rejects the query, the run fails. It never falls back to asking without it.
2. **Check again on arrival.** The sync also requests the `security` field and drops any issue where it has a value, before anything is written. If the site's field list has no `security` field, the run stops.
3. **Notice a level added later.** Every run, incremental ones too, first asks for the ids (ids only) of issues in scope with a level. Any that are stored are **purged**.
4. **Purge** means delete, not mark as deleted: the raw issue, its changelog and links, its core rows and their children, and any mention of its id or key in past runs' findings and errors. It commits on its own before the rest of the run, so a later failure or pause cannot undo it.
5. Purged issues do not count towards the deletion threshold, and no deletion finding names them.
6. **Mentions in other issues.** Jira puts the key, title and status of a linked or parent issue inside the issue that points to it. Before storing, reduce each to id and key, and drop it entirely when that id is restricted. Store only the changelog items the normaliser reads, because link history carries keys and titles too.
7. An open child of a restricted parent is treated as having no parent. The finding must not name the parent.
8. If the level is removed, the issue comes back through the normal sync.
9. The dry run and the `--json` report follow the same rules.

**Limits to tell InfoSec**

- People can write about a restricted issue in the text of an open one. The sync cannot detect that.
- A linked issue outside the synced projects is stored as id and key only. We cannot tell whether it is restricted.
- Database backups keep purged rows until they expire.
- If the service account cannot see restricted issues at all, Jira leaves them out itself. An issue that gains a level then looks deleted: it goes at the nightly reconcile, not within minutes, and is marked deleted rather than purged. Being able to see ids is therefore quicker. Which to use is for InfoSec.

| Id | Given | Expect |
|---|---|---|
| R01 | A restricted issue of each issue type, with a unique marker in its key, title and text | A search of **every column of every table**, the console output and the report finds no marker |
| R02 | As R01 | Every count and total equals the same book without those issues |
| R03 | Jira ignores the filter and returns a restricted issue | Dropped before writing; R01 holds |
| R04 | A stored issue gains a level; incremental run | Purged everywhere, past findings included |
| R05 | As R04, and the run then fails | Still purged |
| R06 | As R04, with a reconcile that pauses | Still purged, and not in the pause list |
| R07 | 20% of a project gains a level | Purged; reconcile does not pause because of them |
| R08 | An open issue linked to a restricted one, in both directions | The link is gone; no key, title or status is left |
| R09 | An open outcome under a restricted deliverable | Shown without a parent; the finding does not name it |
| R10 | History of an open issue that mentions a restricted one | Not stored |
| R11 | The level is removed | The issue is back with its history |
| R12 | Jira answers 400 to the filter | The run fails, and no request without the filter is sent |
| R13 | No `security` field on the site | The run fails with a clear message |
| R14 | Dry run and `--json` | R01 holds |
| R15 | A restricted issue whose key changed before | No old key is left either |

## 6. Done when

Every case has a passing test named by its id, and the existing sync tests still pass. Migrations apply to a fresh database and to one at the previous migration, and regenerating them changes nothing. Tests use a fake Jira and a fixed clock, never the network. Nothing from `lib/sync` reaches the static build.
