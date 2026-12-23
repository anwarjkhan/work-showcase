# Review of the designs for 12.1 to 12.3, 13.1, 15.1 and 15.2, and the threat model

Reviewed on `codex/stage-1-and-wp11` at `f8c7e7a` by an Opus agent that wrote none of the three documents. The code was read as it will be when the fixes not yet merged land: `fix/sync-2` at `3e4cab6` and `fix/normaliser` at `b497e34`. `fix/normaliser` carries `fix/sync-2` only up to `a570a14`, so the third round of the sync fixes (`retirements.ts`, `dependents` in the findings) has to be merged into it as well. No database was started and no external service was called.

**None of the three documents covers writing to Jira.** Write-back is WP25, release 3. These designs only read from Jira and write to our own database. The review therefore checks that they add no Jira write path, and judges the purge in 13.1, our only destructive write, with the same care. `JIRA_ALLOWED_REQUESTS` stays read-only in all of them. The threat model already says it must be revised before write-back (section 8).

## Verdicts

| Document | Verdict |
|---|---|
| `packet-12-13-live-sync.md` | **Not ready to build.** 12.3 is close. 12.1, 12.2 and 13.1 contradict each other on how connections and locks work, leave the budget arithmetic undefined, and in 13.1 miss several places where a restricted issue's key, title or decision survives |
| `packet-15-acceptance.md` | **Not ready to build.** The rules are sound, but a builder would have to guess how issue types map to tables, where the deliverable owner comes from, and how to filter restricted issues without importing the banned code. Its stated dependencies are incomplete |
| `threat-model.md` | **Ready for InfoSec once the should-fix items are in.** It is honest about what is built, designed and left to the firm. It does not yet cover the acceptance files, the scheduler, or injection, and its controls are not tied to tests |

## Must fix

### Packet 12 and 13

**M1. Section 2, items 4 and 5, against section 3 (backfill) and section 5 item 4 (purge). Transaction-scoped locks cannot survive the commits the design asks for.**
Item 4 says the locks are advisory locks held by the run's transaction. A transaction-scoped lock is released at commit. Yet a backfill "fetches raw pages in committed steps" (B12), and the purge "commits on its own before the rest of the run" (R05). Either commit releases the project locks in the middle of the run. The record is also written "on a separate connection" (item 5), and the design does not say which connection writes what.
*Why it matters:* two runs for one project could overlap between steps, which is the failure 12.1 exists to stop. If both connections touch the same `sync_run` row, the process can block on itself. Postgres sees one session waiting on another that is idle in a transaction, which is not a deadlock it detects, so the run hangs for ever.
*Fix:* name two connections. The **lock connection** takes session-level `pg_try_advisory_lock` locks, holds them for the whole run (all backfill steps included), and releases them with `pg_advisory_unlock_all` in `finally`. The **data connection** runs each step's transaction. Every write to the `sync_run` row (insert, point updates, final status) goes over the lock connection, outside the data transaction, and the data transaction never touches that row. If success must commit atomically with the data, as item 6 wants, then the data transaction alone writes the final status, and the design must say that nothing else updates the row after the first request. Add a test where the purge and a backfill step both commit while a second run for the same project tries and fails to start.

**M2. Section 2, item 4. The keepalive settings are on the wrong side of the connection.**
The lock lives in the Postgres server, so the server has to notice that the client has gone. Node's `socket.setKeepAlive`, and so `pg`'s `keepAlive` and `keepAliveInitialDelayMillis`, only lets the client notice a dead server. Node cannot set the probe interval or count at all. While the run waits on Jira, its data transaction is also `idle in transaction`, and many managed databases end such sessions after a few minutes (`idle_in_transaction_session_timeout`).
*Why it matters:* as written, a lost machine still holds the locks for the server's operating-system default (two hours on Linux). Alternatively the firm's database cuts the run in the middle of a 429 wait.
*Fix:* on each run connection, run `SET tcp_keepalives_idle = 30; SET tcp_keepalives_interval = 10; SET tcp_keepalives_count = 3`. These are server-side settings that any user may set. Also set `idle_in_transaction_session_timeout` above the longest wait the client allows (`maxRetryAfterMs` is 5 minutes). Record a seam for the firm: behind a pooler or proxy the server sees the pooler's connection, so these settings do nothing and session advisory locks need session pooling. Test it by reading `SHOW tcp_keepalives_idle` and the timeout on the run's connections.

**M3. Section 2, item 3. Tables shared between projects are written today before the writer lock is taken, and some without `ON CONFLICT`.**
`execute()` deletes and re-inserts `sync.field_map` and `sync.status_map` for the whole site before it fetches anything. `writeLinks` deletes every link that touches the run's projects and then inserts with a plain `insert`. `saveAccounts` upserts users and sprints. All of this happens before `pg_advisory_xact_lock(727202)`. Reconcile marks issues deleted by id with no project filter (`run.ts`, `reconcile`).
*Why it matters:* run A holds the field-map rows until it commits. Run B for project B waits on them, then fails on the primary key once A commits. A link between A and B fails the same way. L02 will fail, or the builder will move code about without guidance. An issue moved from A to B during concurrent runs can be marked deleted by A's reconcile after B has written it live.
*Fix:* list the shared tables (`field_map`, `status_map`, `jira_issue_link`, `jira_user`, `jira_sprint`, and every `core` table) and say that they are written only under 727202, after fetching, with their values computed in memory first. Scope the reconcile `update` to the run's projects (`project_key in (...)`). L02 should use a fixture with a cross-project link, a shared person, a sprint on two boards and an issue moved from A to B.

**M4. Section 3, Budget. The budget arithmetic is not defined.**
The design does not say how much a run reserves ("its allowance"), or which time places a run's points in the "rolling hour" (start, finish or reservation). It does not say how a multi-hour backfill with "three allowances" is recorded in one run row, or what "released" means in B09. It does not say whether the 70% cap for backfill and reconcile covers their own total or everything used, or what a manual `sync:jira` does when `JIRA_POINTS_PER_HOUR` is unset ("counted too", but only `sync:watch` and `sync:due` refuse). The points table has no starting values. The client has no hook to check before each request, retries included, so the builder would invent one.
*Why it matters:* this is where a builder will guess, and B07 to B12 cannot be written without these answers. If the first run reserves the whole remaining hour, a run for another project starves.
*Fix:* replace the two columns with a ledger, `sync.budget_use (run_id, reserved_at, points_reserved, points_used, released_at)`, with one row for each reservation (each backfill step reserves again). Points in the window are `sum(coalesce(points_used, points_reserved))` over rows with `reserved_at > now - 1 hour`. A run reserves `min(remaining, cap for its mode)`, under `pg_advisory_xact_lock` on a budget key, in its own short transaction. Backfill and reconcile together may hold at most 70% of the hour. Every command that calls Jira, manual runs and `accept:check` included, refuses without `JIRA_POINTS_PER_HOUR`. Add a `beforeRequest(label, attempt)` option to `createJiraClient` that throws `JiraBudgetError`. Give the starting points table as placeholders marked "estimate", and name the rate-limit headers to read. The builder confirms the header names against Atlassian's documentation and records the page, as 13.1 item 1 does. Say what a `budget` stop means to `dueRuns`: wait for the window to free up, not the 1, 2, 4 and 8 minute retries.

**M5. Section 5, item 1. Adding `AND level is EMPTY` naively filters only the last project.**
The incremental search is `(project = "A" AND updated >= …) OR (project = "B" …) ORDER BY updated ASC`. In JQL, AND binds tighter than OR, so appending the clause filters only B.
*Why it matters:* restricted issues in every other project are fetched. The check on arrival (item 2) would catch them, but the first line of defence is silently gone, and it is the line that keeps the issues off the wire.
*Fix:* build every query as `(<scope>) AND level is EMPTY ORDER BY …` in one function. `searchQuery`, reconcile's `id in (…)` batches, `idsInScope` and 15.1's fetches all go through it. Unit-test the exact JQL for one, two and three projects. Also request `security` in the reconcile id search, and drop ids that carry one, so that a Jira that ignores the filter cannot make reconcile fail every night with "Scope changed during reconcile".

**M6. Section 5, items 6 and 7, and R09. The design contradicts the schema and the normaliser.**
- `core.outcome`, `evidence`, `raid_item` and `milestone` have `deliverable_id NOT NULL` with a foreign key. "An open outcome under a restricted deliverable, shown without a parent" (R09) cannot be stored. The purge cannot delete the deliverable row without first dealing with them.
- `normalise/work.ts` line 111 reads `ref.fields.issuetype.name` from a `parent` outside the run to find the Epic. Reducing every parent to id and key changes `epicKey`, and with it DQ5, for out-of-scope parents.
- `normalise/work.ts` line 317 writes the parent's key into an `out-of-scope` error. A restricted parent that is dropped there is still named.

*Why it matters:* the builder must either change the schema, change normaliser cases, or break R09, and each choice changes what the screens show.
*Fix:* decide and write it down. Suggested: children that need a parent (outcome, evidence, RAID, milestone) are left out with an error that names only the child and says "its deliverable cannot be shown". Work items, which have no foreign key, lose `deliverable_id`, `parent_key` and `epic_key`. Keep `fields.issuetype` on a reduced parent and link, and drop `summary`, `status` and `priority`. Add the matching normaliser cases to `normaliser-cases.md` first. Decide whether "n records could not be read" in 12.3 counts these children, since a jump in the count hints that a restricted deliverable exists.

**M7. Section 5, item 4. The purge misses copies of the key and title held by other issues.**
Item 6 cleans what is stored from now on. It does not reach what was stored before the level was added. Before then, other issues' raw payloads held the issue's key, title and status (`parent`, `issuelinks`), and their changelogs held Link, Parent and Epic Link items. Core columns hold the key on other rows: `work_item.parent_key`, `epic_key` and `outcome_id`, `evidence.work_item_key`, `dependency.work_item_key`, `deliverable_epic.epic_key`, `milestone_work_item.work_item_key` and `pdlc_work_product.issue_key`. Findings hold it in nested `dependents[].ofKey` and in `message` text, and the paused runs that `--confirm-deletions` compares against hold it too. Payloads already stored when 13.1 ships still hold linked issues' titles.
*Why it matters:* R04 checks "purged everywhere" without the marker search that R01 uses, so all of these could survive and the tests would still pass.
*Fix:* list every table and column the purge rewrites, including other issues' payloads and changelogs, and the nested parts of findings. Rewrite a finding's `message` from its codes rather than editing the text. Run R01's search of every column of every table in R04, R05, R06, R11 and R15. Add a one-off scrub, as a migration or a command, for payloads stored before 13.1. Add a case: a stored link and a stored child, and then the target gains a level.

**M8. Section 5, items 1 to 3. Restricted ids are known only for the run's own projects.**
Once runs are per project (12.1), a run for A asks only about A's issues with a level. A link or parent from A to a restricted issue in B, another synced project, is kept with its key, because A cannot tell that it is restricted.
*Fix:* the query for ids with a level covers every configured project (`env.projectKeys`), whatever the run's scope. Add an R case for a link between two projects synced in separate runs.

**M9. Section 5, item 4, and the gate rules. A purge can turn a refused review into a passed one.**
A Core Four review is an issue. When the issue that carries a refusal gains a level, the purge deletes it. The slot then falls back to "pending" or, through DQ11 (`normalise/pdlc.ts` line 208), to another review of the same stage and role, which may be approved. The product owner's rule is that a refusal stands until a person changes it, and that automation never decides a gate.
*Fix:* a purged review or work-product issue must never make a stage or gate look better. Its slot shows "withheld", which counts as neither approved nor complete and names no issue. Alternatively the run pauses for a person. Either way, write the rule in 13.1 and add a test: a refused review, then that review restricted, and the stage must not pass.

**M10. Section 4. 12.3 does not name the code it changes, and that code works differently.**
Freshness exists today as `SourceFreshness { system, lastSyncedAt, recordCount }`. `DbSource` fills it with the **finish** time of the newest succeeded run of each **source** (`selectDistinctOn(source)`), and it is shown in `PortfolioView`'s footer. Item 1 wants the start, per project. Items 7 and 8 need failed runs and errors, which `DbSource` does not read. The static build fixes the data at build time.
*Fix:* name the change: `SourceFreshness` gains `asOf`, per-project entries, `lastFailedAt` and `unreadable: { key, reason }[]`. `DbSource` reads them through `project_keys` (12.1). The label computes age in the browser from the built `asOf`. The label is an always-on part in the packet 32 section list, so that no switch can hide it. Change `pollMinutes: 15` in `lib/config/jira.ts` to the new 10.

### Packet 15

**M11. Rules 2 and 6. Restricted issues must be filtered without importing the banned code.**
The filter and the check on arrival will live wherever 13.1 puts them, probably `run.ts` or `raw.ts`. Rule 2 forbids importing those, A21 enforces the ban, and A19 still requires the filter.
*Fix:* 13.1 puts the JQL builder (M5) and the drop on arrival (`security` has a value) in a small module, for example `lib/sync/jira/restricted.ts`, which imports nothing from the normaliser, the run or the writer. Packet 15 adds it to the list in rule 2. Name `fields.ts` (`resolveFieldMap`) in that list too, or say it must not be used.

**M12. Section 3, Counts. The type-to-table mapping is not given, and two tables are slots, not issues.**
"Live core rows of the matching table" fails for Work Products and PDLC reviews. `pdlc_work_product` and `pdlc_review` hold one row for every slot, filled or not, and have no `jira_id`. An Initiative is written to both `pm_node` and `work_item`, and a Theme to `pm_node`.
*Why it matters:* the baseline cannot reach `pass with exceptions`, and the builder will adjust the rules until it does, which section 5 forbids.
*Fix:* add the table, issue type id to core table to how it is counted. Example rows: Work Product goes to `pdlc_work_product` rows with `issue_key` set, and a review goes to `pdlc_review` rows backed by an issue. Work Products have their own issue type, so they get their own count row.

**M13. Section 3, Fields, Deliverable owner. The source is not said, and the product owner's rule says PTS.**
Today the owner is the Jira assignee, as a stand-in (convention C3, decision 18). The product owner has said the deliverable owner will come from PTS data.
*Fix:* the rules table names the source of each field. For the deliverable owner it is the PTS once the extract carries it. Until then it is `not checked`, with the reason "owner moves to the PTS (decision 18)". It is never compared with the assignee as if that were the answer. The same goes for the PTS-owned columns that `applyPortfolioAssignments` sets (`reported_*`). Their rules come from packet 2.4 and `upsert.ts`'s precedence, not from `normaliser-cases.md`.

**M14. Starts after. The dependencies are incomplete.**
Rule 5 and `syncRunIds` need the latest successful run **per project**, which needs `project_keys` (12.1). Every Jira request must go through the budget (12.2, M4). The restricted filter needs M11.
*Fix:* starts after 12.1, 12.2 (budget) and 13.1, and the merges of `fix/sync-2` and `fix/normaliser`.

## Should fix

### Packet 12 and 13

| # | Section | What is missing or wrong | Suggested fix |
|---|---|---|---|
| S1 | 2, item 1 and 2 | How a project key or feed name becomes an advisory lock key. A single-integer hash can collide with 727201 or 727202 | Use the two-integer form: `pg_try_advisory_lock(727203, hashtext('jira:' \|\| key))`, and a separate class for feeds. The order is project locks, then feed lock, then budget key (held briefly), then 727202 |
| S2 | 2, item 7 | "Same projects" is not defined. What the interrupted record gets for `points_used`, and on which connection it is marked, are not said | Overlap (`project_keys && $1`) is safe, because the run holds every lock it overlaps. Leave `points_used` null so the reservation counts (B09). Write it on the lock connection |
| S3 | 2, item 1 | A refused run writes no record, and `dueRuns` must not treat it as a failure for backoff | Say that a refusal is "not run": no record, no backoff, try at the next tick |
| S4 | 3, Backfill | The saved position's table and shape are not given. A Jira page token cannot outlive an hour. Nothing stops a reconcile or incremental run, manual ones included, from writing core over a half-loaded project | Position as (`updated`, id) in a named table. Any other mode refuses a project with an unfinished backfill. Say whether a resumed backfill reuses its run record or opens a new one |
| S5 | 3, Schedule | Not said: whether `dueRuns` plans one run for each project or one for all, how projects run inside `sync:watch` (one after another?), the name and format of the time zone setting, and whether retries count from the failure or from the start | One run per project, one after another. `SYNC_TIME_ZONE` takes an IANA name and has no default (a firm seam). The night key is the local date. Retries count from the failure's finish |
| S6 | 3, Schedule | Not said that automation never confirms a pause | State it: `dueRuns` and `sync:watch` never pass `--confirm-deletions`. Test it |
| S7 | 3, Schedule | "A refused sign-in" has no definition. `JiraAuthError` covers 401, 403 and a sign-in failure, and a 403 can be a permissions problem | The hour's wait applies to `errors[0].code === 'JiraAuthError'`. Say that a 403 waits the hour too, or split the error class |
| S8 | 3, Deletions, B14 | Jira Cloud cannot restore a deleted issue. A "restore" is an unarchive, a move back into scope, or a level removed, and none of these may change `updated`, so incremental will not see it | Say that a restored issue comes back at reconcile (through `added`), and write B14 as a reconcile test |
| S9 | 5, item 2 | Only search results are checked. The id-only queries (reconcile and the level query) are not | Covered by M5. Also check that `security` appears in `fields.json` and `fields-site-b.json` |
| S10 | 5, Limits; threat model 6 | The threat model offers "extend the purge to every deleted issue" for an account that cannot see restricted issues. Packet 13 does not design it, and InfoSec's choice has no switch | Add a config switch, `purgeDeleted`, off by default, that turns a reconcile deletion into a purge. InfoSec's answer sets it |
| S11 | 5, item 6 | "The changelog items the normaliser reads" is left for the builder to find | List them: `status`, `Key`, and the field-map fields read through `c.change`. Consider `fieldIds` on `changelog/bulkfetch` so that the other items never arrive |
| S12 | 6 | Migration number. `fix/normaliser` takes `0003_jira_missing_values`, and the estate scanner also uses `0003_estate_discovery` | Take the next free number at build time, after the merges. Regenerate, and check the journal |
| S13 | Whole packet | No statement that the Jira allow-list is unchanged | State it, and add a test that `JIRA_ALLOWED_REQUESTS` holds exactly the six read requests |
| S14 | Starts after | `fix/normaliser` has only the second round of `fix/sync-2`. The third round changes `checkRetirements` and the shape of findings, which M7 must scrub | Merge `fix/sync-2` at `3e4cab6` and then `fix/normaliser`, and recheck this design against the merged `run.ts` before 12.1 starts |

### Packet 15

| # | Section | What is missing or wrong | Suggested fix |
|---|---|---|---|
| S15 | 2, rule 5 | "Changed since the sync" looks only at the issue's own `updated`. A work item's deliverable comes from its Epic and parent chain, and an evidence item's from its links. A change to the parent leaves the child's `updated` alone, so the check reports a false difference | Count a record as changed since the sync when any issue its expected value is derived from changed. Report an issue deleted in Jira since the run as `changed since the sync` when its raw `fetched_at` is the run's, and otherwise as a difference |
| S16 | 2, rule 4 | "The latest run" is ambiguous once runs are per project | The latest successful run that covered the issue's project |
| S17 | 3, rule 3 and A15 | A field a site leaves out by design (`field-absent` for built-in fields) makes `pass` impossible for ever | Allow `not applicable` for fields the config marks optional, listed on the sheet. Anything else stays `not checked` |
| S18 | 6 | There is no spreadsheet library (only `pptxgenjs`), so the sheet will be HTML. HTML cannot hold the pilot user's "Matches?", "Comment" and "Agreed action" entries. Excel opens HTML tables and evaluates cells that start with `=` | Say it is HTML, printed and signed on paper, or decide on a format the user can fill in. Keep H04: give text cells `mso-number-format:"\@"` or a leading apostrophe. Escape all text (H06) and add a restrictive CSP `meta` |
| S19 | 6, item 5 | "Where to look in Jira" needs the site's browse URL. The client knows only the cloud id | Add a seam, `JIRA_SITE_URL` (https, validated). Build links only from keys that match the key pattern |
| S20 | 4 | "Inside the repository" is not defined. Mode 600 does nothing on Windows | Compare real paths, ignoring case on Windows, against the git root, or the app folder when there is none. Say that permissions on Windows are the firm's job |
| S21 | 3, Sample | The seed's default and the hash's input encoding are not given | Default to a random 16-byte hex seed that is printed. Hash UTF-8 `seed + ':' + id` and sort on the hex digest |

### Threat model

| # | Section | What is missing or wrong | Suggested fix |
|---|---|---|---|
| S22 | 2, 3 | The acceptance JSON and the sheet hold real data, owners' names included, on a person's computer. The scheduler (`sync:due`, `sync:watch`) and its logs are not in the flows | Add both to the flows and to "What is stored", with retention, and link them to T14 |
| S23 | 5 | No row covers injection into JQL (keys and ids), CSV cells, the sheet's HTML and formulas, or link URLs | Add a row with the controls: the key pattern, numeric ids, one JQL builder (M5), escaping, and text cells (H04, H06) |
| S24 | 5 | No control names its test, so InfoSec cannot see what proves it | Add a "Tested by" column, for example T2 the allow-list test, T4 R01 to R15, T7 F01 to F10 and A01 to A22, T12 B07 to B11 |
| S25 | 5, T4 | It says "purged when a level is added" as if complete. The gaps in M7 to M9, and the case of a restricted deliverable's PTS rows (its ref in `investment_request_link` and `reported_status`), are not mentioned | List them as remaining gaps until 13.1 is fixed. Decide whether PTS rows that name a restricted deliverable are kept, since they are PTS data, and say so |
| S26 | 7 | Retention of 30 days is proposed, but no task builds the deletion, and "deletion is tested" has no owner | Name the task, or mark it as firm |

## Minor

1. Packet 12 and 13, section 4: F10 comes before F09. Renumber them.
2. Section 4, item 7: no wording is given for a paused run or a `budget` stop. Suggested: "Jira, waiting for a person" and "Jira, over the hourly limit".
3. Section 4, item 8: show only each unreadable record's key and error code. Normaliser messages can carry field values.
4. Section 5, item 1: "open issues" reads as a status. Say "issues with no security level".
5. Section 5, item 1: a Sonnet or Opus builder may have no web access. Let the orchestrator check the JQL page if the builder cannot.
6. Section 2, L05: also assert that the killed run's record ends `failed` with `interrupted` after the next run, and that its reservation still counts.
7. Section 3, Schedule: say whether an interrupt rolls the run back or lets it finish. Pick rollback, which is the same as a crash, and test it.
8. Packet 15, section 4: say what happens when the `--json` file already exists (refuse, as H07 does).
9. Packet 15, A22: also assert that no `sync_run` row is written.
10. Threat model, section 7: add "the acceptance check has been run and signed by a person (15.2)" as a precondition. No script can sign it.

## Order and dependencies

The order 12.1, 13.1, 12.2, 12.3 is right, because all four change `run.ts`. Two adjustments:

- Before 12.1: merge `fix/sync-2` at `3e4cab6`, then `fix/normaliser` (S14).
- 13.1 needs M1 (two connections) from 12.1 for its separate purge commit, and M8 needs the configured project list rather than the run's. Its restricted module (M11) comes before 15.1.
- 12.2 needs M1 for committed backfill steps. 12.3 needs `project_keys` from 12.1 and the `budget` and paused states from 12.2.
- 15.1 goes after 12.1, 12.2 and 13.1 (M14). 15.2 goes after 15.1 and after the format decision (S18).

---

# Second review: the revision at `73b7d4d`

The same reviewer reread the three revised documents against the code on `fix/normaliser` and `fix/sync-2`, checked each earlier finding again, and looked for new gaps in what the revision adds. No database was started and no external service was called.

## Verdicts

| Document | Verdict |
|---|---|
| `packet-12-13-live-sync.md` | **Not ready to build yet, but close.** Every earlier must-fix is answered, and most answers are good. Two new must-fixes remain: the idle timeout does not fit how the run talks to Jira, and the backfill position can stop moving. A held slot also needs a rule for whose name it shows. 12.1 and 12.3 can start once N1 is fixed. 12.2 needs N2 and N4. 13.1 needs N3 |
| `packet-15-acceptance.md` | **Not ready to build.** One new must-fix: as written, the check can never pass (N5). The rest is ready |
| `threat-model.md` | **Ready for InfoSec**, with two should-fix items (N13, N14) |

## The earlier findings, checked again

| Finding | Status |
|---|---|
| M1 two connections | Fixed (2.1, 2.4, L10, L14). New gap: N1 |
| M2 keepalives | Fixed for the keepalives and the pooler seam. The timeout's arithmetic is wrong: N1 |
| M3 shared tables | Fixed (2.3, L02, L13) |
| M4 budget | Fixed: ledger, window, caps, meter, headers, dry run. New gaps: N4, N9 |
| M5 JQL brackets | Fixed (`openOnly`, R16, R03) |
| M6 children of a restricted deliverable | Fixed through C7 and N83 to N86 |
| M7 purge scope | Fixed (6.3, R20, R21, R27). Minor gap: N12 |
| M8 all projects | Fixed (R19) |
| M9 refusal | Decided by the owner, through `sync.held_slot`. New gaps: N3, N6 |
| M10 freshness code | Fixed. The names it cites (`NOT_SWITCHABLE`, `FRESHNESS`, `TopBar`, `pollMinutes`) exist |
| M11 to M14 | Fixed. M13 creates N5 |
| S1 to S3, S5 to S10, S12 to S26 | Fixed. S5 has a follow-on, N8. S10 has a follow-on, N10 |
| S4, S11, minor 9 | The designer differed from this review. Judged below |
| Minors 1 to 8 and 10 | Fixed |

## The three places the designer differed

**S4, backfill position by `updated` alone. Not accepted: see N2.** The reasoning holds only while one grant can read more issues than fall inside one overlap window. Bulk changes and migrations give thousands of issues the same `updated` minute. A resume then re-reads the same window, spends its whole grant there, and never moves on.

**S11, `fieldIds` on bulkfetch not used. Accepted.** Filtering on arrival in `keepHistory` is the safer place, because it does not depend on Jira's limit on the filter. It costs some bandwidth, and the points estimate covers that.

**Minor 9, A22 allows the script's own `sync.budget_use` rows. Accepted**, because every Jira command is now counted. Add to A22 that the script's reservations are closed (`points_used` and `released_at` set) when it ends, after a failure too, and that `accept` counts in the background share.

## The owner's and designer's decisions

- **PTS rows that name a restricted deliverable are kept.** Acceptable as an explicit question for InfoSec (question 6). Two effects are not written down, so see N11: R01's "every column of every table" will find the marker in those PTS rows, and the engine's rule R8 ("the Epic does not exist", `rules-records.ts`) can show the restricted ref on screen.
- **`purgeDeleted` off by default.** Acceptable as a seam, since InfoSec decides. Its side effect on ordinary deletions is not stated: N10.
- **Retention left to the firm.** Acceptable. Threat model 7.9 says plainly that no task builds the deletion, and names its owner.
- **Migration numbering.** Acceptable: fixed names, the next free number at build time, and an unbroken journal. When packet 08 renumbers, its `meta` snapshot must be regenerated too, not only the SQL file renamed.

## Must fix

**N1. Packet 12, 2.1: ten minutes of `idle_in_transaction_session_timeout` is below the run's real idle time.**
The data transaction sits idle for the whole of one client call, not one request.
- A single request can take `maxTries` (5) × (`maxRetryAfterMs` 5 min + `timeoutMs` 60 s), plus backoff: about half an hour.
- `client.changelogs(wanted)` is one call over every history-type issue. It runs page after page, which can be thousands of requests and hours on a large project, with no database statement in between.
- `readSprints` loops over all boards, and `client.users` over all accounts, in the same way.

*Why it matters:* on a real project, Postgres ends the data session in the middle of the fetch, so every incremental and reconcile run fails. This is exactly the failure M2 was meant to prevent.
*Fix:* on the data connection, set `idle_in_transaction_session_timeout = 0` explicitly. This overrides any value the firm's database sets. A lost client is still detected by the keepalives, and the lock connection is not in a transaction. If the firm forbids 0, make it a setting (`SYNC_IDLE_TIMEOUT`) that must be larger than a stated bound, and write the bound down. L11 then expects `0`, or that setting.

**N2. Packet 12, 4.3: the backfill position can stop moving.**
A resume reads `updated >= "-m minutes"` with `overlapMinutes` added. That is minute precision plus 5 minutes. When more issues than one step's grant fall in that window, each step re-reads the same issues, sets `after_updated` to the same minute, and commits. B12 then never ends. On a migrated or bulk-edited project this is the common case, not an edge.
*Fix:* do the bulk pass in id order, `openOnly('project = "A" AND id > N', …) ORDER BY id ASC`, and save `after_issue_id`. A Jira id is exact and only grows. Before the core step, run one catch-up pass from the backfill's `started_at`, in the same way as `searchQuery`. That keeps B13 true: an issue edited after it was read is read again. Add a case: 3,000 issues with one `updated` minute and a grant for 1,000.

**N3. Packet 13, 6.4: when a held slot lowers a review, whose name does it show?**
The ceiling lowers only `state`. The rest of the row comes from the visible review. A slot held at `returned`, whose visible issue is an approved round by person X, would keep `reviewer_id = X` and X's `approved` row in `pdlc_review_decision`. The screen would then say the stage was returned by X, who approved it.
*Why it matters:* the screen shows a refusal under the name of the person who approved. That is wrong attribution of a gate decision (T9, T16).
*Fix:* for a slot lowered below its computed state, set `reviewer_id` to null and write no decision row of the higher state. The screens show "returned (decision recorded before; see the product owner)", or wording the owner picks, which names no issue. For a work product held below `complete`, set `owner_id` and `document_link` to null. Add cases to R17, R23 and R25: no person's name is shown on a lowered slot, and the engine and screens accept a `returned` review that has no reviewer and no decision row.

**N4. Packet 12, 4.2: a budget stop on an incremental throws away its progress.**
An incremental or reconcile that stops with `budget` rolls back. It asks for one more reservation ("calls `reserveAgain()` once"), with a cap of 10% of P a time. After a long outage, or a bulk edit, an incremental that needs more than the points it can get in one go fails again at the next free window, from the same cursor. The project stays stale for good, and keeps spending.
*Fix:* (a) Say that `reserveAgain` is called every time a step's grant runs out, until a reservation is refused, not once per run. (b) When an incremental of a project has failed with `budget` twice in a row, `dueRuns` plans a **catch-up**: the stepped pass of 4.3 from the project's cursor, committing raw in steps and writing core once at the end. Add a B case for an incremental that needs three hours' points.

### Packet 15

**N5. Packet 15, rules 3 and 7 and A23: as written, the check can never pass.**
Rule 3 allows `pass` or `pass with exceptions` only when nothing is `not checked`. Yet A23 makes every deliverable's owner `not checked` until the PTS carries owners, and rule 7 makes every held slot `not checked`. So today every run ends `1` (anything else). Section 5's baseline ("`pass with exceptions` before any planted fault") cannot be met. A builder would have to break a rule to get the baseline.
*Fix:* add a state `deferred`, with a reason, for checks that are known in advance not to be possible. It is listed on the sheet's Not checked page under its own heading, makes the result `pass with exceptions` at best (never `pass`), and is allowed only for the reasons named in `rules.ts`: decision 18 for owners, and a held slot. Add a case that a run whose only gaps are deferred ends `pass with exceptions`, exit code 2.

## Should fix

| # | Where | What is missing or wrong | Suggested fix |
|---|---|---|---|
| N6 | 13, 6.4 | Releasing a hold changes a gate, but `sync:held --release` records no one, needs no right, and nothing tells anyone that a hold exists, so an approval made later in Jira has no visible effect | `--release` takes a required `--by <name>` and `--reason`, and appends to a `sync.held_release` table (who, when, slot, ceiling). Say who may run it: the product owner, until access control exists. Show "held: ask the product owner" on the slot, with no issue named. Add both to T9 |
| N7 | 13, 6.4 | Held rows are keyed by `pdlc_run_id` (`'jira-' \|\| deliverable id`). If that id ever changes, the hold is lost in silence | State that the run id is the deliverable's issue id and never changes. Add a test that a hold survives a Deliverable ID change and a reconcile |
| N8 | 12, 4.1 | One run per project, yet every run reads the sprints of **all** `env.boardIds`, along with the field list, statuses and the restricted query. With N projects that is N times the same fixed requests every 10 minutes, and fixed requests are what fill the 30% of the hour kept for incrementals | Add a `JIRA_BOARD_PROJECTS` map (board to project), a firm seam, and read only the project's boards, or read sprints once per tick. Give the fixed requests a cost in the points estimate, and add a case for 10 projects |
| N9 | 12, 4.2 | Unstated: whether `perItem.changelogs` counts issues or history entries; what "nothing that would need the same pool" means for a `budget` stop (background pool or whole hour); and what a run does when its first reservation (2.4 step 6) gets 0 | Count issues (`issueChangeLogs` entries). The "pool" is the background share for background modes and the whole hour for incrementals. A first grant of 0 ends the run `failed` with `budget` and makes no request. Add a B case for each |
| N10 | 13, 6.2 item 10 | With `purgeDeleted: true`, an issue that is only deleted or archived is purged too. B14 and B15 ("back with its history", "its outcomes, evidence and PTS assignment are back") then no longer hold, and the deletion's history goes | State it beside the setting and in threat model section 6. Run B14 and B15 with the setting off, and add a case: on, an unarchived issue comes back without its old history |
| N11 | 13, 6.3 step 7; R01 | The kept PTS rows contradict R01's search of every column of every table. Engine rule R8 can show the restricted ref on screen as "the Epic does not exist" | Leave `raw.portfolio_import`, `core.investment_request_link` and `core.reported_status` out of R01's search, by name, and say so. Until InfoSec answers question 6, rule R8 drops a finding whose ref is a token (the token list must then be stored as refs only, or recomputed). Add a case |
| N12 | 13, 6.3 step 5 | It does not say whether the scan of other rows (`payload::text like`) covers only the ids purged in this run or every token on every run. Every token every run is a full scan of `raw` every 10 minutes per project | Only the ids purged in this run. Payloads written later are already reduced on arrival |
| N13 | 15, 6.1 and H10 | "page n of m" through `@page` with `counter(pages)` needs CSS page-margin boxes, which not every browser prints. H10 can check only the HTML, not the printed page | Name the browser the firm prints from as a seam. Alternatively, put the result, run ids and hash in a `tfoot` that repeats on each printed page, and drop the page count. H10 checks the `tfoot` |
| N14 | Threat model T9 | Not covered: releasing a held slot is a gate-affecting act by whoever can run a command | Add it as a gap under T9, tested by the N6 case |

## Minor

1. 15, 6: `renderSheet(output)` "with no input or output of its own" cannot print the JSON file's SHA-256. Pass it in: `renderSheet(output, { jsonSha256 })`.
2. 13, 6.3 step 0: say that the purge transaction runs on every run, even with no ids to purge, until `reduce-v1` is written. Otherwise R21 depends on a restricted issue existing.
3. 13, 6.2 item 4: only top-level **string** values that equal a token are nulled. A field whose value is an array or object of keys (an issue picker) is not. Say that no template field is of that kind, and add a test that fails if one is added.
4. 12, 4.1: a reconcile that fails for a lasting reason is retried every 10 minutes all day. Cap reconcile retries at the 1, 2, 4 and 8 minute steps, then wait for the next night.
5. 12, 3: the migration that marks old `running` rows interrupted will also mark a run that is live during the deploy. Say that the sync is stopped before migrating.
6. 12, 4.3: `--mode backfill` on a loaded project freezes its other modes until it ends. Print that warning and ask for `--yes`.

---

# Third review: the revision at `53bd37d`

The same reviewer checked N1 to N14 and the six minor items against the revised documents. The revision's additions were read with the question: could a Sonnet builder build this task without guessing? Those additions are `held_release`, `withheld_ref`, the new `backfill_position`, the catch-up pass and its cursor rule, the stepped catch-up after budget stops, `deferred`, and the hash of restricted refs. Names the revision relies on were checked in the code: `GATE_ROLE` (`'product-manager'` in `lib/config/pdlc.ts`), the `DECISION` reason and `NOT_SWITCHABLE` in `lib/config/sections.ts`, `TopBar`, and `pollMinutes`. All exist. No database was started and no external service was called.

## Verdicts

| Document or task | Verdict |
|---|---|
| **12.1** run lock and connections | **Ready to build** |
| **13.1** restricted issues | **Ready to build.** Fold in should-fix P3 and P4 at the start: each is a few lines of the design |
| **12.2** schedule, budget and backfill | **Not ready until P1 is fixed.** That is one paragraph and one test. Fix P2 and P5 at the same time |
| **12.3** freshness labels | **Ready to build** |
| `packet-15-acceptance.md` (15.1 and 15.2) | **Ready to build**, with should-fix P6 added to 15.1 |
| `threat-model.md` | **Ready for InfoSec.** Add one line for P4 |

## N1 to N14, checked again

| Finding | Status |
|---|---|
| N1 idle timeout | Fixed: 0 on the data connection, 1 minute on the lock connection, L11 and L17. The lock connection is in a transaction only while it reserves, so 1 minute is safe |
| N2 backfill position | Fixed: an id-ordered pass, then a catch-up by `updated` from the backfill's start, with the cursor at the start of the run in which the catch-up began (B26). That cursor rule is correct: anything edited after an id was passed is read again by the next incremental. See P2 for what `ORDER BY id` means in JQL |
| N3 lowered slot names no one | Fixed (6.4, N83 to N87, R17, R23, R25) |
| N4 budget stops | Fixed: reserve again each time (B28), stepped catch-up after two stops (B27). See P5 |
| N5 deferred | Fixed. A closed list of reasons (`DEFERRED_REASONS`, A29), `pass with exceptions` at most, and A28 for the exit codes. The baseline can now be met. Note only: say how the script knows that "the PTS extract carries the deliverable owner": the column name, or a flag in `portfolio-feed.ts` |
| N6 releasing a hold | Fixed: `--by` with the right, a reason, append-only `held_release`, an on-screen mark, and who is typing as a stated seam. Note for the owner: the right goes to the **gate-role** holder (`product-manager`) or `SYNC_PRODUCT_OWNER`, not to the holder of the role that refused. So a product manager can release a hold on another role's refusal. That is the owner's call, but it should be confirmed as intended |
| N7 stable key | Fixed (R32) |
| N8 boards and repeated requests | Fixed: the board map as a seam, a tick cache, and fixed requests costed (B32, B33) |
| N9 budget details | Fixed (B29 to B31) |
| N10 cost of `purgeDeleted` | Fixed and stated in both documents (R31) |
| N11 PTS rows and rule R8 | Fixed for Deliverable IDs (`withheld_ref`, R28). See P3, P4 and P6 |
| N12 purge scan | Fixed (R29) |
| N13 printed footer | Fixed: a repeated `tfoot`, numbered rows, no page count (H10) |
| N14 T9 | Fixed |
| Minors 1 to 6 | Fixed |

## Must fix

**P1. Packet 12, 4.3 step 4, and 4.1. A backfill or catch-up whose core step pauses has no defined path.**
`execute()` runs `checkRetirements` in every mode, not only in reconcile. So the core step of a catch-up (N4), or of a re-backfill of a loaded project, pauses when it would retire many records. The design does not say what happens then. The position stays at phase `core` with `completed_at` null, so every other mode is refused for that project. `dueRuns` sees `backfill: 'unfinished'` and plans the backfill again at **every tick**, one minute later. That rebuilds the whole project and writes a new paused record each time. Nothing says how a person confirms. A builder will guess, and the likely guess loops.
*Fix:* add `ProjectState.backfillPausedRunId` (the newest paused backfill run, when the position is at phase `core`). While it is set, `dueRuns` plans nothing for the project. A person confirms with `npm run sync:jira -- --mode backfill --confirm-deletions <run id>`, which resumes at phase `core`. `readApproval` already accepts a paused run of the same mode. The label shows "waiting for a person" (12.3). Add a B case: a catch-up whose core step would retire 20% of a table pauses once, is not replanned, and finishes after the confirmation.

## Should fix

| # | Where | What is wrong or missing | Suggested fix |
|---|---|---|---|
| P2 | 12, 4.3 steps 1 and 2 | In JQL, `id` is an alias of the issue key field. So `ORDER BY id` may sort by **key**, while `id > N` compares the numeric id. A moved-in issue has a low id and a high key. If a step stops before it, the next step's `id > max id written` skips it until the first reconcile. "The builder confirms that Jira accepts `ORDER BY id`" does not ask what it sorts by | Ask the builder to confirm both what `ORDER BY id` sorts by and how `id > N` compares, and record the page. If it sorts by key, keep the position as the key number (`key > "A-123" ORDER BY key ASC`), so that the order and the position use one field. Add to B26 an issue moved into the project with a low id and a high key |
| P3 | 13, 6.3 step 8 | `withheld_ref` and the `DbSource` filter cover only `target_type = 'deliverable'`. PTS rows also target Initiatives by their **Jira key** (`target_type = 'initiative'` in `applyPortfolioAssignments`). A restricted Initiative's key in a PTS link is kept and shown, and can reach rule R8 | Hash restricted Initiative keys as well (`'key:' \|\| key`), and filter `target_type in ('deliverable','initiative')`. Extend R28 to an Initiative |
| P4 | 13, 6.3 step 8 and 6.6; threat model T4 and section 6 | `withheld_ref` is filled from the restricted query. With the account the threat model **recommends** (one that cannot see restricted issues), that query always returns nothing. The table stays empty, and PTS rows that name a deliverable that has become invisible are shown, with R8 saying it "does not exist" | Say so in 6.6 and in T4: in the recommended set-up the PTS rows are not withheld, and InfoSec's answer to question 6 must allow for that. Optionally, with `purgeDeleted` on, add the Deliverable ID of each issue purged as deleted to `withheld_ref` |
| P5 | 12, 4.1 | `budgetStopsInARow` counts "since its newest success", meaning an incremental success. A completed catch-up is a backfill, so the counter stays at 2, and the next tick plans another catch-up instead of the ordinary incremental that B27 expects | State that a completed backfill or catch-up resets `budgetStopsInARow` to 0. Also state that a catch-up on a project whose `backfill_position` row is already complete **resets** that row (upsert), setting `first_run_id`, `started_at` and `phase = 'catch-up'` |
| P6 | 15, rules 2 and 6 | 15.1 reads the PTS extract and the three PTS tables. A PTS row naming a restricted Deliverable ID, or a restricted Initiative key (P3), would appear in the acceptance JSON and on the sheet, in counts, differences or `forReview`. A19 checks only the Jira marker | 15.1 reads `sync.withheld_ref` and drops matching rows from **both** sides before comparing, without counting them, as `DbSource` does. Allow it in rule 2 (it is in `lib/db/schema`). Extend A19 with a PTS row naming the restricted ref |

## Minor

1. 13, 6.4: `sync.held_release` is described as "never updated or deleted", but nothing enforces it. Add a trigger that raises on `update` and `delete`, or say that the firm's database permissions enforce it (T8).
2. 15, 3.2: state whether a lowered work product slot is deferred under `held-slot` as a whole. Its `issue_key` is still shown while the owner and link are null, so it is not plain from the rule.
