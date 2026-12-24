# Build report 15.1: the acceptance comparison script

Branch `build/15.1`, built on `7a11ed1` (12.2 merged into `codex/stage-1-and-wp11`). Packet: [packet-15-acceptance.md](packet-15-acceptance.md), sections 1 to 5, the 15.1 part of section 7, cases A01 to A29, and the section 8 answers that name 15.1. Not built: 15.2 (the sheet) and 12.3.

## What was built

- **`npm run accept:check -- --extract <folder> --json <file> [--seed <text>] [--all]`** (`scripts/accept-check.mjs`). It refuses without `JIRA_POINTS_PER_HOUR` before anything else, then refuses a `--json` file that exists or is inside the repository, then needs `DATABASE_URL`. It writes the JSON with mode 600 and flag `wx`. The console shows the result, the seed and totals only (counts of rows and list lengths), never a field value. Exit code 0, 2 or 1.
- **`lib/acceptance/`**, the check's own code (rule 2):
  - `check.ts`: `runAcceptance(options)`. It reads `JIRA_POINTS_PER_HOUR` first. It checks the extract against its manifest, then reads the database in one `begin isolation level repeatable read read only` transaction. The extract must be the one the database loaded last, and each project's latest successful run covering it (`project_keys` contains the project) must have started less than 24 hours ago, or it stops. Jira budget: a reservation in mode `accept`, `run_id` null, on a separate connection with the budget lock (`reserve`, `createRunMeter`), finished in `finally` after a failure too. Then it reads the field list (own field map), the index of every issue type per project through `openOnly`, the full sample through `idScope` plus `openOnly`, and the histories of the deliverables. Everything that arrives restricted is dropped on arrival. Then it compares: field map, counts (section 3.1), the field rules (section 3.2), and the PTS records. Results go into the section 4 JSON.
  - `rules.ts`: the rules table (one row for each field of 3.2, with its source, the rule and "depends on"), `STATES`, `DEFERRED_REASONS` (`owner-pts`, `held-slot`) and `deferral()`, which throws for any other reason, `overallResult` and `exitCode`.
  - `book.ts`: the Jira side: issues by id, typed refs, parents, Epics, the stage from the history, the deliverable a work item leads to, its pod and assignee as the normaliser cases say. It is written again from the cases, not taken from the normaliser.
  - `read.ts`: values (text and ADF text, options, dates, instants, amounts, labels, people through the directory) and `same()`.
  - `fields.ts`: its own field map by exact name from the config, and the differences with `sync.field_map`.
  - `jira.ts`: the three Jira reads. `database.ts`: every stored value the rules need, dates as text and instants in UTC (`pg` would turn a `date` into a local-time `Date`). `extract.ts`: the manifest (one id, as-of, no unlisted file, SHA-256 and row count per file). `csv.ts`: its own RFC 4180 reader. `sample.ts`: the seed and the SHA-256 order. `paths.ts`: the `--json` rules. `types.ts`: the section 4 shape (`AcceptanceOutput`) and `AcceptanceStop`.
- **`isWithheld(kind, value, hashes)` and `withheldHash`** in `lib/sync/jira/restricted.ts` (orchestrator answer 1). They give the SHA-256 hex of the UTF-8 text `ref:` + ref (deliverables) or `key:` + key (Initiatives and nodes), and test it against the hashes the caller read from `sync.withheld_ref`. This is what `refreshWithheld` in `purge.ts` writes, what `withheld()` in `lib/db/upsert.ts` reads, and what packet 13, 6.3 step 8 says. The three agree; I checked them before writing it. Nothing else in `restricted.ts` changed.
- **`PTS_OWNER_COLUMN = 'Deliverable Owner'`** in `lib/config/portfolio-feed.ts` (orchestrator answer 2).
- `package.json` (`accept:check`), `scripts/db.mjs` (`test:db` runs the two new database test files), README (a short "Acceptance check" part with the real-data warning and the Windows permissions note), and packet 15 section 8 ("Answers at build, 24 December 2026, by the orchestrator", one line each).
- **Tests** (each named by its case id):
  - `check.db.test.ts` (39 tests, 52 with the `it.each` rows). These are A01 to A19 and A22 to A28 on the fixture book, which is loaded with the real sync (`runJiraSync`, fake Jira) and the real importer (`importExtract`) into a scratch Postgres.
  - `withheld.db.test.ts` compares `isWithheld` with Postgres and `withheld()` for 14 values (unicode, combining marks, ligatures, emoji, spaces, empty, quotes, a 5000-character key) under both kinds.
  - Unit tests: `csv.test.ts` (A18), `sample.test.ts` (A16), `paths.test.ts` (A20, the command included), `imports.test.ts` (A21), `rules.test.ts` (A29, A28, A10, the states).
  - `lib/acceptance/test-book.ts` is the database tests' helper. It holds the book (the sync's sandbox book and two Work Products under TD-1001, one Ada's and complete, one Ben's and drafted), the loader, the held slot and `copyExtract`.

## The fixture book with no planted fault

`pass with exceptions`, exit code 2: 68 records, 574 fields compared, 0 different, every count `match`. Every exception was put there on purpose by the fixtures:

- Left out on purpose (each one named by an error of the latest covering run):
  - DEMO-5 (`duplicate-ref`)
  - DEMO-6 (`invalid-pattern`)
  - DEMO-7 (`missing-required` Deliverable ID)
  - DEMO-83 (`unresolved-deliverable`)
  - DEMO-101 (`missing-link` Needs)
- Deferred:
  - the owners of DEMO-3, DEMO-4 and DEMO-8 (`owner-pts`)
  - the book's held UX Design Lead review of TD-1001's Design stage (`held-slot`)

No real difference showed up between the check and the sync.

## Deviations from the packet, with reasons

1. **`isWithheld` is added by 15.1** in `lib/sync/jira/restricted.ts`. 13.1 did not build it, and the orchestrator chose this (answer 1). Its signature is `isWithheld(kind, value, hashes)`, not `isWithheld(ref)`. It takes the kind, because deliverables are hashed as `ref:` and Initiatives as `key:`, and it takes the hashes, so it reads no database itself. Because `restricted.ts` now imports `node:crypto`, the existing test R26 (which lists what `restricted.ts` may import) now allows `node:crypto` as well.
2. **`PTS_OWNER_COLUMN` lives in `lib/config/portfolio-feed.ts`**, not `lib/config/pts.ts`, which does not exist (answer 2). The packet says the column is looked for in "the manifest's deliverable file". The manifest lists files, not columns, and the extract has no deliverable file, so the check looks at the header of every file of the extract. The owner is compared, through the directory's emails, when any file has the column. A28's passing book puts it on the links file.
3. **A21's scope** (answer 3): it fails when any file reached through the import graph is on the forbidden list, or when the check's own direct import from `lib/` outside `lib/acceptance/` is not on the allowed list. `lib/sync/jira/types.ts` must be imported with `import type`. Section 2 says A21 walks "every file in `lib/acceptance/`". The walk leaves out the test files (`*.test.ts`) and the test helper `test-book.ts`, because the database tests must load the book with the real sync and importer. A second A21 test walks from `test-book.ts` and shows that the walker does find `run.ts`, `lib/sync/portfolio/import.ts` and `upsert.ts` there.
4. **From `restricted.ts` the check also uses `idScope`, `MAX_IDS` and `SECURITY_FIELD`**, beside `openOnly`, `isRestricted` and `isWithheld`. They are the rest of the JQL builder and the field the arrival check needs. Rule 2 names only `openOnly` and `isRestricted`.
5. **The failing result is the string `fail`**. The packet says "a failure" and does not name it. The JSON contract gives `pass` only as an example.
6. **`changed since the sync` alone gives `pass with exceptions`**, not `pass`, as being left out on purpose does. Rule 3 lists only deferred and left out.
7. **How A01 deletes a row:** it plants `deleted_at` on the core row rather than deleting it, because the foreign keys would cascade. For the two slot tables it plants what a deletion means there: the work product slot loses its issue key, and the review slot goes back to `not-requested`. A02 adds a copy of a row with a new Jira id. For `pdlc_run` the copy comes with its deliverable.
8. **A09 is two tests.** An edited story gives `changed since the sync` and `pass with exceptions`. An edited Epic marks its ten stories `changed since the sync` (with "DEMO-11, which it depends on, changed in Jira after the sync started.") and no difference. That is 11 of the 56 sampled Jira records, so the result is `run the sync and try again`, as rule 5 says.
9. **A16's "printed" seed** is tested on `runAcceptance` (a 32-character hex seed in the JSON). The script prints `output.seed`. No test runs the script against a database.
10. **A19's "console"**: the test asserts the JSON. The console prints only numbers, so it cannot name an issue.
11. **A23** plants a stored owner unlike any assignee and finds it deferred with no difference. Changing the deliverable's Jira assignee as well would make a real difference on its `core.work_item` row, which is compared like any other work item.

## Break list (each broken on purpose with one line, a test failed, then restored)

Run with `b151-break.mjs`, which writes one line, runs the tests that cover it, puts the file back and prints what failed. Every break failed at least one test, and the file was restored each time.

| # | Guard | One-line break | Tests that failed |
|---|---|---|---|
| 1 | Comparison state `different` (fields) | check.ts: the field push behind `false &&` | A04, A05, A06, A07, A08 |
| 2 | Comparison state `different` (counts) | check.ts `push()`: state always `match` | A01 (12), A02 (9), A03 |
| 3 | State `not checked` | check.ts: the not-checked push for a missing field made a no-op | A15, A28 (not checked gives exit 1) |
| 4 | State `not applicable` | check.ts: the not-applicable push made a no-op | A15 |
| 5 | State `deferred` (held slot) | check.ts: the held-slot deferral not pushed | A25, A28 (baseline) |
| 6 | Skipped is not equal | rules.ts `overallResult`: `notChecked` dropped from the failure test | A15, A28 (database), A28 (unit) |
| 7 | 24-hour rule | check.ts: `24 * HOUR` to `25 * HOUR` | A11 |
| 8 | 10% rule | rules.ts: `> 0.1` to `> 0.2` | A10 (database and unit) |
| 9 | Explained only by the latest covering run | check.ts: the run for a project is the first succeeded run of any project | A12 |
| 10 | Restricted filtering (Jira) | jira.ts: `!isRestricted(i)` removed from the arrival filter | A19 |
| 11 | Restricted filtering (PTS, withheld) | check.ts: the withheld test behind `false &&` | A19 |
| 12 | `--json` refused inside the repository | paths.ts: the inside test behind `false &&` | A20 (root, link, letter case, the command) |
| 13 | `--json` refused over an existing file | paths.ts: the exists test behind `false &&` | A20 (unit, the command) |
| 14 | Read-only transaction | check.ts: `read only` taken out of the `begin` | A22 (read-only transaction) |
| 15 | Reservation closed on failure | check.ts: the `meter.finish()` in `finally` removed | A22 (failing half way) |
| 16 | Import rule (forbidden file reached) | check.ts: `import '@/lib/db/upsert'` added | A21 |
| 17 | Import rule (direct import off the allowed list) | check.ts: `import '@/lib/sync/test-db'` added | A21 |
| 18 | `DEFERRED_REASONS` | rules.ts `deferral`: the unknown-reason throw behind `if (false)` | A29 |

## Checks

- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npm run build`: clean, with nothing from `lib/acceptance` in the pages.
- `lib/acceptance` on its own with `DATABASE_URL=postgres://di:di@localhost:54329/rev_151`: every test passes (with `restricted.test.ts`, 104 tests in 8 files).
- The full suite after committing: see the commit's hand-off.

## Sample JSON from the fixture book (for 15.2)

This is the book with no planted fault, seed `seed-one`, shortened: 3 of the 80 count rows, the last one, and 1 of the 20 `forReview` records. All values are fixture data.

```json
{
  "format": 1,
  "result": "pass with exceptions",
  "checkedAt": "2026-12-24T06:54:59.817Z",
  "seed": "seed-one",
  "projects": [
    "DEMO"
  ],
  "extractId": "pts-20261127-0900",
  "syncRunIds": [
    {
      "project": "DEMO",
      "runId": "71351511-e3f0-4204-9ed7-afa9d4cf5ebf",
      "startedAt": "2026-12-24T06:53:59.097Z"
    }
  ],
  "counts": [
    {
      "what": "Theme issues: core.pm_node",
      "source": 1,
      "database": 1,
      "missing": [],
      "extra": [],
      "state": "match"
    },
    {
      "what": "Theme issues: core.work_item",
      "source": 1,
      "database": 1,
      "missing": [],
      "extra": [],
      "state": "match"
    },
    {
      "what": "Initiative issues: core.pm_node",
      "source": 1,
      "database": 1,
      "missing": [],
      "extra": [],
      "state": "match"
    },
    {
      "what": "... 74 more count rows, all match ..."
    },
    {
      "what": "PTS status rows with RAG red: core.reported_status",
      "source": 1,
      "database": 1,
      "missing": [],
      "extra": [],
      "state": "match"
    }
  ],
  "fields": [],
  "leftOut": [
    {
      "key": "DEMO-101",
      "reason": "the sync left it out: missing-link on Needs"
    },
    {
      "key": "DEMO-5",
      "reason": "the sync left it out: duplicate-ref on deliverableId"
    },
    {
      "key": "DEMO-6",
      "reason": "the sync left it out: invalid-pattern on deliverableId"
    },
    {
      "key": "DEMO-7",
      "reason": "the sync left it out: missing-required on deliverableId"
    },
    {
      "key": "DEMO-83",
      "reason": "the sync left it out: unresolved-deliverable on deliverableId"
    }
  ],
  "changedSince": [],
  "notChecked": [],
  "notApplicable": [],
  "deferred": [
    {
      "what": "Review slot of DEMO-3: Design & Specifications, UX Design Lead",
      "reason": "held-slot",
      "why": "The sync holds this slot.",
      "until": "A person releases the hold (npm run sync:held -- --release)."
    },
    {
      "what": "Owner of deliverable DEMO-8",
      "reason": "owner-pts",
      "why": "The deliverable owner moves to the PTS (decision 18). The Jira assignee is not the answer.",
      "until": "The PTS extract carries the deliverable owner: a file of the extract has the column named in PTS_OWNER_COLUMN."
    },
    {
      "what": "Owner of deliverable DEMO-4",
      "reason": "owner-pts",
      "why": "The deliverable owner moves to the PTS (decision 18). The Jira assignee is not the answer.",
      "until": "The PTS extract carries the deliverable owner: a file of the extract has the column named in PTS_OWNER_COLUMN."
    },
    {
      "what": "Owner of deliverable DEMO-3",
      "reason": "owner-pts",
      "why": "The deliverable owner moves to the PTS (decision 18). The Jira assignee is not the answer.",
      "until": "The PTS extract carries the deliverable owner: a file of the extract has the column named in PTS_OWNER_COLUMN."
    }
  ],
  "forReview": [
    {
      "record": "deliverable",
      "key": "DEMO-3",
      "values": [
        {
          "field": "ref",
          "value": "TD-1001"
        },
        {
          "field": "title",
          "value": "Ledger export service"
        },
        {
          "field": "parentNode",
          "value": "jira-20002"
        },
        {
          "field": "riskTier",
          "value": "T3"
        },
        {
          "field": "pod",
          "value": "pod-alpha"
        },
        {
          "field": "stage",
          "value": "build-test-validate"
        },
        {
          "field": "plannedStart",
          "value": "2026-01-12"
        },
        {
          "field": "plannedEnd",
          "value": null
        },
        {
          "field": "governanceMode",
          "value": "light"
        },
        {
          "field": "coreFourSeats",
          "value": [
            "product-manager=person-ada",
            "tech-lead=person-fay",
            "risk-lead=person-cleo",
            "ux-lead=person-dev"
          ]
        },
        {
          "field": "request",
          "value": "IR-1042"
        },
        {
          "field": "reportedRag",
          "value": "red"
        },
        {
          "field": "reportedOn",
          "value": "2026-11-27"
        },
        {
          "field": "reportedCommentary",
          "value": "Vendor window slipped again; escalated to the programme board"
        },
        {
          "field": "forecastEnd",
          "value": "2027-05-12"
        }
      ]
    },
    {
      "record": "... 19 more records"
    }
  ],
  "totals": {
    "records": 68,
    "fieldsCompared": 574,
    "different": 0
  }
}
```

## Notes for the reviewer

- **Rule 2.** Every expected value is worked out in `book.ts`, `read.ts` and `rules.ts`, from the normaliser cases, not from the normaliser.
  - Look most at the stage rule: the last status that moved the deliverable to a stage, else its present status, and Closed is the last stage.
  - Also look at the work item assignee and pod (N30 to N36), and at the PTS precedence for `request` and the reported status.
  - The 574 fields on the book agree with the sync. A shared misreading of a case would still pass, so the rules table is worth reading against `normaliser-cases.md`.
- **Counting for the 10% rule.** The share is the records changed since the sync over the sampled Jira records plus those changed. PTS rows do not count, because they cannot change in Jira.
- **Counts for issues that Jira no longer returns.** An issue Jira no longer returns is `changed since the sync` when its raw `fetched_at` is at or after the run's start. Otherwise it is extra, labelled `Jira id <n>`, because the check never shows text from the database for an issue Jira no longer returns.
- **Held slots** are left out of both sides of the slot counts and of the field comparison, and listed once each under `deferred` as "Review slot of DEMO-3: <stage>, <role>" or "Work product slot of ...". The wording does not say why the slot is held.
- **A22** checks the whole database: an md5 of every row of every `raw`, `core` and `sync` table except `sync.budget_use`, before and after, on success and on a failure half way. So "no `sync_run` row" is covered too. The read-only test wraps the pool and checks the first statement of the read connection. The allowed request kinds are `field`, `search` and `changelog`.
- **A11** passes `now` to the check. The 24 hours are measured from the run's `started_at`.
- **Not done:** no run against a real Jira or PTS, by the brief. The script's own error paths after `runAcceptance` (writing the file, printing) are covered only by reading them.
- Scratch work is only under the orchestrator scratch folder (`b151-*`). Each database test uses its own scratch database (`openScratch`), created from `rev_151` and dropped afterwards.
