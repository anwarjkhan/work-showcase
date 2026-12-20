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
