# Review of 09.6, 09.9, 09.10 and 09.12, and the fixes needed

Reviewed at `f3b0b99` by an Opus agent that did not build them, with a fake Jira and a real Postgres. The migration passes. The sync run, the writer and the importer pass once the fixes below are in. Clean: every table rolls back after a failure, locks, reruns, and SQL injection.

## Must fix

| # | Where | Problem | Required result |
|---|---|---|---|
| M1 | `lib/sync/jira/run.ts` after `client.statuses()`; `lib/db/upsert.ts` `retireScope` | An empty or short status list, or a renamed issue type, hides live deliverables and the run says succeeded | (a) The run fails, naming them, when a status the template requires is not on the site. Names match in any case. (b) In **every** mode, the run pauses when it would retire more than 5 and over 10% of the live rows of a core table in the projects it covers, although their issues are still live in raw. `--confirm-deletions` with that run's id accepts exactly the listed records, as it does for reconcile. (c) Below that threshold, each deliverable retired this way is a finding that names it |
| M2 | `lib/db/upsert.ts` `applyPortfolioAssignments`, deliverables and nodes | After a Deliverable ID changes, the record keeps the previous one's reported status | Status, date, commentary and forecast come only from the PTS history of the present ref, and are cleared when it has none. The history itself is never changed |
| M3 | `run.ts` `searchQuery` | When the account's time zone is west of `JIRA_TIME_ZONE`, updates are lost for good | Use a relative date, `updated >= "-Nm"`, with N worked out from the cursor and the run start, rounded up, plus the overlap. Remove `JIRA_TIME_ZONE` from the code, `.env.example` and the README |

## Should fix

| # | Where | Required result |
|---|---|---|
| S4 | `lib/sync/portfolio/import.ts` | A ref on a row that failed a check counts as **present**: its loaded record stays as it was and nothing is deleted because of it. The run lists it as rejected. When a row's ref itself cannot be read, the run deletes nothing from that file and says why |
| S5 | Writer | Issues that come back under the same keys with new ids (a project deleted and recreated) load cleanly, as do two issues that swap keys. The same for `raid_item.key` and `outcome.ref` |
| S6 | `run.ts` cursor | Never later than the run's start |
| S7 | `run.ts` JQL | Project keys are quoted |
| S8 | `run.ts` | One `updated` clause for each project. A project with no issues gets a cursor, set to the run's start |
| S9 | `import.ts` | `--confirm-deletions` accepts only deletions listed on the paused run. Anything new pauses again |
| S10 | `import.ts` | A ref already used by the synthetic book is refused with a clear message. A database error rolls back the data and leaves a `failed` run record, as in the Jira run |
| S11 | `run.ts` reconcile | A project that would lose **every** issue pauses, however small |
| S13 | `run.ts` | An empty user list, or a board list that was asked for and came back empty while we hold some, keeps what is stored and adds a finding |
| S18 | `raw.ts`, normaliser input | An issue without `issuelinks` is treated as having none |

Left as they are: a confirmed run id does not expire (12); request owners wait for the next extract when the PTS is loaded before Jira (14); an initiative's link waits for the PTS to send its new key (15); node overlap until the next import (16). Task 12.1 deals with the missing record of a killed run (17).

## Tests that were missing

Each could be broken without a test failing. Add one for each, and check it fails when the line is broken.

- **Jira run:** earliest cursor of several; cursor never goes back; full search when a cursor is missing; confirming needs a *paused* run; scope changed during reconcile; project key check; an issue outside the scope is refused; the lock shared with the importer
- **Writer:** PTS values are applied again after a Jira run; only `jira` rows are overwritten; a moved Epic is released; key renames
- **Importer:** the later `reported_at` wins; a Jira node wins over a PTS one; size limit; anything but a plain file is refused; manifest row count; folder name matches the extract
