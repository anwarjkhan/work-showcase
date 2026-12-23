# Build report: 08.4, the estate scanner

For the reviewer and whoever builds 08.5 and 08.6. Built on 20 December 2026 on branch `build/08.4`.

## What there is

| File | What it does |
|---|---|
| `lib/estate/client.ts` | Every request the scan may send, with the scopes each needs, and the checks on each reply |
| `lib/estate/scan.ts` | The scan: what is read and in what order, carrying on, the budget, the lock, a delta, projects that have gone |
| `lib/estate/raw.ts` | What is stored of each reply, by kind |
| `lib/estate/match.ts`, `aliases.ts` | Whether a name stands for a template item (packet section 5) |
| `lib/estate/project-rules.ts` | What sets a whole project aside (section 6, rule 1) |
| `lib/estate/canonical.ts` | One text and hash for a value, whatever the order of its keys |
| `lib/estate/env.ts` | The `JIRA_DISCOVERY_*` settings |
| `lib/estate/assess.ts` | A placeholder for 08.5 and 08.6 |
| `scripts/estate-scan.mjs` | `npm run estate:scan` |

`lib/sync/jira/env.ts` now shares its sign-in reading with the scan, and `lib/db/client.ts` can hand out a connection for the lock.

## For 08.5 and 08.6

- Replace `assess` in `lib/estate/assess.ts`. It gets the database and the run, after everything but usage is read. It gives back `usageOf(projectId)`, the fields to count, and `write(tx)`, which runs in the transaction that completes the scan.
- Until then every scan ends as `partial`, so a scan without classes is never the current view.
- Use `matchName` for every name and `contextsFor` for a project's field contexts. A field's global context does not count where the project has one of its own.
- A scheme with `raw` null was not read. A workflow a scheme names but Jira does not list has the id `name:<its name>` and `raw` null.
- Raise `FINGERPRINT_VERSION` in `match.ts` when matching or the fingerprint changes.

## Decisions made while building

1. **Parts, not whole replies, are stored.** The packet said raw JSON. Picking values by name means a person's name or email cannot be stored, even from a property Jira adds later. The lead's account id is kept.
2. **One odd answer is "not read".** An answer about one scheme, field or project that cannot be used is recorded and the scan goes on. Otherwise it would stop every later scan at the same place. An odd list or assignment still stops the scan as `partial`.
3. **A delta reads each field's project list again.** It is an assignment. Without it, a new project would seem to use the global context.
4. **A delta copies counts** when the project's issue count, last update and schemes are unchanged.
5. **A delta keeps a project it does not see**, says so, and asks nothing about it. Only a full scan marks it gone. The exception is a project whose key another project now has.
6. **`--dry-run` calls neither Jira nor the database.** It checks the settings and lists what may be sent.
7. **The budget is for each run, not each scan.** `request_count` adds up the runs of one scan.

## Checks

Case by case, the tests cover E17, E18, E27, E29 to E33, E35, E38 to E40 and E42 to E44, on the sample estate, through the real request code and a real database. The other cases are about comparing and scoring, and belong to 08.5 and 08.6.

- Full suite with the database: 1,807 tests in 97 files pass. Typecheck, lint and build pass, and `db:generate` finds nothing to change.
- 31 deliberate breaks, one at a time. 29 were caught at once. Two were missed: a separate edit screen not being read, and disabled options being kept. The sample estate has neither, so a test now adds them, and both breaks are caught.
- Cutting the connection that holds the lock found a fault: releasing the lock threw, and hid how the scan ended. Fixed, with a test.
- Every scan test ends by proving that no request outside the packet's list was sent.

## Not checked

- A real Jira site. The reply shapes come from Atlassian's published API description and the sample estate.
- How long a scan of a large site takes. Requests go one at a time.

## Review fixes

These fix the findings of `review-08.4-08.5.md`, Part 2. The code is in `lib/estate/client.ts`, `scan.ts`, `raw.ts`, `load.ts`, `lib/db/client.ts` and `scripts/estate-scan.mjs`.

### What changed

- **M1, S2: one odd answer no longer stops every later scan.** `client.ts` checks each item of a list on its own. An odd item is marked, with a reason, and is not thrown. The scan then records only that part as not read:
  - a workflow with a loop, an unknown transition type or an unknown status;
  - a site issue type, a link type that could be a template's, or a template field;
  - one entry of an assignment list.
  
  A transition with no `toStatusReference` is read as Jira means it: `to` is null, and the resolver reads a directed one as a loop to its own status. Items of team-managed projects are left out. An empty answer where something must exist is not read, never "absent": an issue type scheme with no types, an empty field scheme or screen scheme mapping, a screen with no tabs, and an empty issue type, link type or field list. A context that is neither global nor in the project mapping is not read. A `restrictedToWorkTypes` in an unknown shape is not read. Leaving it out still means no limit. A plain error, such as a 500, on a single scheme is not read. On a list or an assignment it still stops the scan as `partial`. `OddAnswer` is the class that tells the two apart.
- **M2, S1, S4: gone and empty lists.**
  - The project list must be whole: its last page must give `total` equal to what was read, and a `total` below what was read is refused.
  - A full scan that was carried on reads the project list again just before it completes. Only a project missing from that list is marked gone. A project that list has but this run never read is kept as it was, with a `late-project` not-read unit, so it is shown as Not assessed. If the list read again is empty, the scan fails.
  - When there are company projects but no assigned scheme of any of the four kinds was read, the scan fails. The message says that the last complete scan stays in view.
- **M3, S5: lock and database faults.** Every write runs in a transaction that first checks that our connection still holds the lock: the same backend pid and the same `backend_start`. If the lock was lost, the run writes nothing more, to its own row or to any other. It returns `partial` with the reason `lock-lost`. The run that another scan took over keeps its own state, and the next scan carries it on.
- **M4.** `lib/db/client.ts` has the exact lines from fix/sync-2. A lost connection no longer ends the process. `estate:scan` prints a fixed message for a database fault, never the driver's own. Tests check that no message contains the user, password, host, port or database name, for both an unreachable address and a refused sign-in.
- **S3.** A delta keeps a project it does not see exactly as it was, field contexts included. The project is removed from the fresh contexts, and its base contexts are given back. A global context is never written into. A delta also copies a workflow it already has instead of naming it not read.
- **Minor, fixed:**
  - When the budget ends before any part was finished, the message says so and asks for a larger budget.
  - A 403 on the workflow search now writes `name:` rows with the reason.
  - `--dry-run --json` is refused.
  - `settle` is an upsert. A unit is read without a transaction, and a done unit is not asked again.

### Decisions

1. **A lost lock ends `partial`, and its run is left untouched.** The run is not ours any more, so the scan writes nothing. The next run carries on from what was saved.
2. **A database fault ends `partial`.** That is SQLSTATE class 08, 40 or 57, a socket error, or a closed connection. The run is closed if it can be, so a later run carries on. A fault in our own code stays `failed`, as the packet says. That includes any other SQLSTATE, such as 23505. This is `isDatabaseFault` in `scan.ts`.
3. **A 401 when carrying on still fails.** The packet gives that rule. The review only suggested `partial`.
4. **A field scheme refused alone (404) still completes.** S4 fails a scan only when none of the assigned schemes was read.
5. **Not fixed:**
   - Two site issue types with one name in different cases. Names stay exact, and the ambiguity is for 08.6.
   - The dimensions of not-read parts. That is 08.6's work.
6. **The packet was not edited.** I suggest that section 8 gains these rules:
   - an empty answer where something must exist is not read;
   - an odd item is not read;
   - a late project is kept;
   - a database fault ends the scan `partial`.

### Breaks

87 deliberate one-line breaks were applied one at a time, each to a line this fix changed, for 08.4 and 08.5 together. Each break was then restored, and `git diff` shows none left. 76 were caught, 7 were missed, and 4 are not settled. The 7 missed:

- `statusOf(undefined)` is null anyway, so that break gives an equal program.
- Checking the pid and checking `backend_start`: each covers the other. Only a reused pid would separate them.
- Not filtering unlisted projects first: the filter is a defensive one.
- `same` ignoring the context id: this gives an equal fingerprint.
- `close` throwing in the CLI: no test.
- Not raising `FINGERPRINT_VERSION`: no test can see it.

Five breaks that were missed at first now have tests. One of them (C11, a client test) was caught on a re-run. The other four (S21, S46, S50 and S54) are not settled. Their re-runs were made after the test database had stopped, so the failure they reported proves nothing. Their tests were written and passed before the stop. They have not been run against these breaks.

### Checks

- Typecheck, lint and build pass. `db:generate` finds nothing to change.
- The whole suite without a database: 1,706 passed and 207 skipped, in 101 files.
- With the database, before it stopped:
  - the estate tests and the pool test: 262 tests in 10 files passed;
  - then, after the last tests were added, `scan.delta`, `scan.odd` and `client`: 69 passed.
- On the HEAD code, the new tests fail: 6 resolver, 6 client, 19 scan, and 2 env tests. The pool test there prints the database user, password, host, port and name.
- A full scan of the sample takes about 3.1 s. It took 2.75 s before the fixes.

### Not checked

- The whole suite with the database after the last test edits, because the database is down. Run it again before merging.
- A real Jira site.
