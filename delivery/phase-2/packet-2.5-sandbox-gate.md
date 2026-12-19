# Work packet 2.5: the sandbox book and the gate run

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet (`claude-sonnet-5-5`) |
| Review | A fresh Opus instance that did not build it. Every line that writes to Jira is read by the reviewer |
| App folder | `prototypes/delivery-intelligence` |
| Depends on | 2.2, 2.3 and 2.4 reviewed. The user's sandbox, set up as listed in `/delivery/phase-2/plan.md` section 4 |

## 1. Goal

The phase gate says that "a sandbox load gives the expected counts and findings". That needs a sandbox holding a known book, and a file saying what the load should produce. This packet builds both. **The user runs every command that touches the sandbox.** No agent calls Jira.

## 2. Files you may touch

Create:

- `scripts/jira-sandbox-seed.mjs`
- `lib/sync/jira/sandbox-book.ts`: the book as data, made from the 2.1 fixture book so the two stay the same
- `lib/sync/jira/sandbox-book.expected.json`
- `lib/sync/jira/sandbox-book.test.ts`
- `/delivery/phase-2/build-report-2.5.md`

Edit:

- `package.json`, to add `jira:sandbox-seed`.

## 3. The seed script

`npm run jira:sandbox-seed -- --project <KEY> --confirm-sandbox <cloud-id>` creates the fixture book's issues, links, field values and status history in one empty project. Status history is built by walking each issue through its workflow transitions in the order the fixtures need.

It is the only code in phase 2 that writes to Jira, so it is fenced:

- **A separate client.** It uses its own small client in the script. It does not use 2.2's client, so the read-only client stays read-only: it gets no write methods.
- **Confirmation.** It refuses to run unless `--confirm-sandbox` equals `JIRA_CLOUD_ID` and the environment also sets `JIRA_SITE_KIND=sandbox`.
- **An empty project.** It refuses if the project already holds any issue. It never edits or deletes an issue it did not create in this run.
- **What it can call.** Only create issue, create issue link, transition issue and edit issue, on issues it created. A test lists the endpoints and fails if another one appears.
- **Dry run.** `--dry-run` prints every request it would send, with no network.
- **Edge cases Jira's own validators would block.** These include a lower-case Deliverable ID and an out-of-range point value, for cases N02 and N08. The script prints them as a short list for the admin, who sets them by hand or with the validator off, and it does not try to force them. The expected file marks which counts depend on them.

## 4. The expected file

`sandbox-book.expected.json` is worked out from the 2.1 fixture book. Running the normaliser on the fixtures gives it, so the test checks the file equals `normaliseJira(fixtures)`'s counts, error codes and finding codes:

```json
{ "counts": { "deliverable": 2, "work_item": 0, "...": 0 },
  "errors": { "invalid-pattern": 2, "...": 0 },
  "findings": { "DQ1": 1, "...": 0 },
  "manualCases": ["N02", "N08"] }
```

(Numbers are illustrative; the test sets them.)

## 5. The gate run (done by the user, recorded in the gate pack)

1. `npm run jira:sandbox-seed -- --dry-run …`. Read the plan.
2. `npm run jira:sandbox-seed -- --project <KEY> --confirm-sandbox <cloud-id>`. Then set the manual cases.
3. `npm run sync:jira:dry`. Check that the summary matches the expected file.
4. `npm run db:up && npm run db:migrate && npm run sync:jira -- --mode backfill --json backfill.json`.
5. `npm run import:portfolio -- lib/sync/portfolio/fixtures/pts-20261126-1730 --json import.json`.
6. Change one issue in Jira, then `npm run sync:jira -- --mode incremental`. One raw row changes.
7. Delete one issue in Jira, then `npm run sync:jira -- --mode reconcile`. One row is soft-deleted.

The gate pack compares 3, 4 and 5 against the expected file, and records 6 and 7.

## 6. Definition of done

- `sandbox-book.test.ts` passes, and the dry run works with no network.
- The checks pass as in the other packets.
- The build report is written.
- Do not commit or push.
