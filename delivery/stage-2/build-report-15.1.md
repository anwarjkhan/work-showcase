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
- **Counts for issues that Jira no longer returns.** An issue Jira no longer returns is `changed since the sync` when its raw `fetched_at` is at or after the run's start. Otherwise it is extra, labelled `Jira id <n>`, because the check never shows text from the database for an issue Jira no longer returns. (This was not true at `b99e780`: the label fell back to the raw row's key, and `changedSince` used the key. Review S1; fixed, see "After the review".)
- **Held slots** are left out of both sides of the slot counts and of the field comparison, and listed once each under `deferred` as "Review slot of DEMO-3: <stage>, <role>" or "Work product slot of ...". The wording does not say why the slot is held.
- **A22** checks the whole database: an md5 of every row of every `raw`, `core` and `sync` table except `sync.budget_use`, before and after, on success and on a failure half way. So "no `sync_run` row" is covered too. The read-only test wraps the pool and checks the first statement of the read connection. The allowed request kinds are `field`, `search` and `changelog`.
- **A11** passes `now` to the check. The 24 hours are measured from the run's `started_at`.
- **Not done:** no run against a real Jira or PTS, by the brief. The script's own error paths after `runAcceptance` (writing the file, printing) are covered only by reading them.
- Scratch work is only under the orchestrator scratch folder (`b151-*`). Each database test uses its own scratch database (`openScratch`), created from `rev_151` and dropped afterwards.

## After the review

The review is [review-15.1.md](review-15.1.md) (four must-fixes, seven should-fixes, six nits). Every finding is fixed on `build/15.1`. The reviewer's probe cases are now tests.

### Must fix

| # | Finding | Fix | Tests |
|---|---|---|---|
| M1 | A restricted parent key or Deliverable ID reached the JSON | `Book` takes the hashes from `sync.withheld_ref`. `book.token(v)` is true for a string that `isWithheld('key', …)` or `isWithheld('ref', …)` marks. `get()`, `summary()` and the parent reference treat a token as empty. `ends()` drops a link whose other end is a token, as `reduceIssue` does. A last scrub nulls any token string in `fields` and `forReview`. | A19 "an open issue under a restricted parent…": the reviewer's DEMO-9881 (restricted Epic, open story under it) and TD-987654 (restricted Tech Deliverable, open Epic carrying its id), plus a restricted Initiative with link, status and node rows. It runs on a Jira that filters and one that ignores the filter. No key, id, ref or summary of them appears in the JSON. |
| M2 | A row for an issue the sync rightly leaves out passed | `countIds` now compares row identities. A row for an issue that has a row-dropping error, or that the book says gives no row for that table (`gives`: written deliverable or run; outcome, RAID item, milestone resolving to a deliverable; criterion whose outcome resolves; dependency with both Needs ends written and not the same; evidence with a deliverable), is `extra`, unless changed since the sync. The issue stays in "left out on purpose" when an error names it. | A02 "a row for an issue the sync rightly leaves out…": the reviewer's DEMO-5 deliverable and DEMO-101 dependency copies are each `extra` and give `fail`, and DEMO-5 stays left out. A third part removes DEMO-5's errors from the run: the row is still extra, by the book alone. |
| M3 | Any error explained a missing row | `rules.ts` has `ROW_DROPPING`, the explicit list per core table of the error codes (and fields) that leave a row out, and `dropsRow(table, error)`. `explain` uses only those. | A12 "an error that does not leave the row out…": DEMO-3's deleted `core.work_item` row is `missing` and `fail`. `rules.sync.test.ts` ties the list to the sync: it runs `normaliseJira` over the book plus planted issues for every listed code, and asserts for every error and every table that the row is there exactly when no listed error names it, and that every entry but `unreadable` is exercised. |
| M4 | A21's regex scanner missed import forms | `specifiers` uses the TypeScript AST (`ts.createSourceFile`), not `ts.preProcessFile`, which misses `export * as ns from`. It reads imports (type-only when the clause or every named element is), re-exports, `import x = require()`, `import('x').T` types, `import()` and `require()`. An `import()` or `require()` whose argument is not a literal throws. | A21 `it.each` over the reviewer's evasions: `from"x"`, `import{x}from'x'`, a backtick dynamic import, `require`, an import after a string holding `/*`, one after a string holding `//`, plus `export * as` and `import = require`. Also a `.mjs` file, `import()` types, and the refusal of a non-literal. All of these fail on the old scanner (break M4 below). |

### Should fix

- **S1.** An issue Jira no longer returns is labelled only by the index key or `Jira id <n>`, in `changedSince` and in `extra`. The raw row's key is never used. Test: A19 "an issue restricted since the sync leaves no key" (DEMO-23 secured: `changedSince` names `Jira id 20023`; with an old `fetched_at`, `extra` does). The wrong claim in the notes above is marked.
- **S2 (orchestrator's decision).** A reported status that the latest extract leaves out keeps its last reported value. `database.ts` reads `statusHistory`: the raw `reported_status` rows of earlier succeeded portfolio loads, without errors. `check.ts` keeps, per deliverable and period, the row with the latest `reported_at`, the stored history first, then this extract. The count is renamed "PTS status rows, this extract and those before: core.reported_status". Links follow the latest extract, because the importer soft-deletes a link the extract leaves out, so that is the app's rule for links. Recorded in packet section 8. Test: A13 "a later extract that leaves out a status row…".
- **S3.** Evidence follows C25 and C26 as the sync does. `ends()` reads both link directions. `linked()` gives each open issue once, sorted by key. `evidence()` lets the parent decide, else work items (every work item type) then outcomes, and drops links into another deliverable. `resolve()` is the sync's ancestry (parent, its parent, the Epic's Deliverable ID). Test: A04 "evidence joins follow C25 and C26", over three planted Evidence issues (`evidenceCaseIssues()`: an inward link, an outward link, and links into two deliverables).
- **S4 (orchestrator's decision).** The sync's present behaviour stands. `normaliser-cases.md` gains section I with N88 (an app account, no Assignee Type, an Epic: human, no assignee, no error) and N89 (a valid unregistered Agent ID with a registered agent's account: agent, no assignee, `unknown-agent`), each marked "Added 24 December 2026 at 15.1 review, by the orchestrator". `book.assignee()` now follows the sync's rule. `read.ts` `person()` also excludes registered agent accounts. Tests: `lib/sync/jira/normalise.review-15-1.test.ts` (the sync) and A04 "the assignee follows N88 and N89" (the check), both on `assigneeCaseIssues()`.
- **S5.** `paths.ts` uses `fs.realpathSync.native` for the folder and the root. Test: A20 with the 8.3 short name `cmd` gives for the app folder. It skips with "This volume gives no 8.3 short names." where there is none. It ran, not skipped, on this machine.
- **S6.** Packet section 4 now names the four result strings and says that `changed since the sync` alone gives `pass with exceptions`. Section 8 records it.
- **S7.** Portfolio nodes are filtered with `isWithheld('key', …)` on both sides, as are links and status rows with target type `initiative` or `node`. Test: the restricted Initiative in the M1 test above, with a link, a status row and a node row.

Also found while fixing: the index request lacked `issuelinks`, so the dependency rule for M2 could not see DEMO-100's link, and the row showed as a false extra. `jira.ts` now asks for it.

### Nits

Taken:
- A22 also runs a write on the read connection, inside a savepoint, and expects SQLSTATE `25006`.
- `resolveOwnFieldMap`: a built-in field whose name two site fields share is now `missing` (not checked), not silently absent. Test: `fields.test.ts`.
- `dependsOn` for a deliverable names the rival Tech Deliverables that carry the same ref (N21).
- The RAID and milestone status values are read from the template workflows (`statusValues` in `rules.ts`: the quoted value of each status's `mapsTo`), not typed out. Test: `rules.test.ts`, which also pins them to C14.
- The A19 needles: the new M1 test fails when the token handling is broken (breaks M1a, M1b, S7), not only on counts.

Not taken:
- A per-file row count of the extract against `raw.portfolio_import`. The checksums in the manifest and the `extract_id` match stay the guard. This is left for a later packet.

### Breaks after the review

Run with `b151-break2.mjs` (as before, with any test name matched, and a replacement read from a file for M4). Every break was restored; the tree showed only the intended edits afterwards.

| # | Guard | One-line break | Tests that failed |
|---|---|---|---|
| M1a | Token values read as empty | book.ts `clean()`: `return value;` | A19 (restricted parent) |
| M1b | Token parent is no parent | book.ts `parentRef()`: `return ref;` | A19 (restricted parent) |
| M1c | Last scrub of the output | check.ts `scrub`: strings pass through | none: a second guard, unreachable while M1a holds, because stored values are already cleaned by the sync. Kept as defence in depth |
| M2 | Present row for a left-out issue is extra | check.ts: the extra test behind `false &&` | A02 (row the sync leaves out) |
| M2b | The book alone makes it extra | check.ts: `why \|\| !gives(...)` to `why` | A02 (the part with no error in the run) |
| M3 | Only row-dropping errors explain | check.ts `explain`: `&& dropsRow(table, e)` removed | A12 (error that does not drop the row) |
| M3b | `ROW_DROPPING` tied to the sync | rules.ts: the `self-dependency` entry removed | `rules.sync.test.ts` |
| M4 | AST scanner | imports.test.ts: the old regex scanner put back in place of the AST walk | 10 of 13: every evasion, every form, `.mjs`, the refusal |
| M4b | `require()` read | imports.test.ts: `'require'` to `'requireX'` | A21 require, A21 refusal |
| M4c | Re-exports read | imports.test.ts: the export branch behind `false &&` | A21 every form, A21 `export * as` |
| S1 | No raw key in labels | check.ts `label`: falls back to the raw key | A19 (restricted since the sync) |
| S2 | Status history | check.ts: the stored history left out of the merge | A13 (later extract) |
| S3 | Both link directions | book.ts `ends()`: outward only | A04 (C25 and C26), A04 (N88 and N89) |
| S5 | Native real path | paths.ts: `realpathSync.native` to `realpathSync` for the folder | A20 (8.3 short name) |
| S7 | Initiatives and nodes withheld | check.ts `withheld`: the `key:` branch off | A19 (restricted parent and Initiative) |

### Checks after the review

- `npx tsc --noEmit` and `npx eslint .`: clean.
- `npm run build`, alone: clean.
- `lib/acceptance` with `restricted.test.ts` and `normalise.review-15-1.test.ts` on `rev_151`: 127 tests in 11 files pass.
- The fixture book with nothing planted: still `pass with exceptions`, 68 records, 574 fields compared, 0 different, every count `match`, nothing not checked or changed since. Left out: DEMO-5, DEMO-6, DEMO-7, DEMO-83, DEMO-101. Deferred: the three owners and the held review slot. All on purpose, as before.
- The full suite after committing: see the hand-off.
