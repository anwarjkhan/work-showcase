# Work packet 15: acceptance check and sheet

| | |
|---|---|
| Tasks | 15.1 the comparison script, 15.2 the acceptance sheet |
| Designed by | Opus (orchestrator). Revised 23 December 2026 after the [review](review-12-13-15-design.md) (answers in section 8) |
| Build model | Sonnet, a different instance for each |
| Review | A fresh Opus instance reviews each build |
| App folder | `prototypes/delivery-intelligence` |
| Starts after | The merges of `fix/sync-2` (`3e4cab6`) and `fix/normaliser` (`b497e34`), then 12.1 (`project_keys`), 12.2 (the budget: every Jira request goes through it) and 13.1 (`lib/sync/jira/restricted.ts`). 15.2 starts after 15.1 |
| Jira writes | None. The script reads Jira through the read-only client. `JIRA_ALLOWED_REQUESTS` is unchanged (test J01 in packet 12 and 13) |
| Sheet format | **HTML, decided by the product owner on 23 December 2026.** A spreadsheet file written with a new library was considered and not chosen |

## 1. Goal

Before pilot users trust the screens, show that the database holds what Jira and the PTS hold. The script reads both sources again, compares them with the database and lists every difference. The sheet turns its output into a page a pilot user can check, fill in by hand and sign.

## 2. Rules

1. **It only reads.** Jira goes through the existing client (`createJiraClient`), with a budget meter (packet 12.2, mode `accept`). The database is read in one `repeatable read, read only` transaction. The only row it writes is its own budget reservations in `sync.budget_use`, on a separate connection. It fixes nothing and writes no `sync_run` row.
2. **It does not trust the code it checks.** The script lives in `lib/acceptance/` and `scripts/accept-check.mjs`. It may import only:
   - `lib/sync/jira/client.ts`, `auth.ts`, `env.ts`, `errors.ts`, `types.ts` (types only);
   - `lib/sync/jira/restricted.ts`: the JQL builder `openOnly` and `isRestricted`;
   - `lib/sync/jira/budget.ts` and `lib/sync/locks.ts`: the meter and the reservation;
   - `lib/config/jira.ts`, `lib/config/pdlc.ts`, `lib/config/portfolio-feed.ts`, `lib/jira/template.ts`: names, issue types, projects;
   - `lib/db/schema` and `lib/db/client.ts`.

   It may **not** import, directly or through another file: `lib/sync/jira/normalise*` and `normalise/`, `run.ts`, `raw.ts`, `fields.ts` (`resolveFieldMap`), `directory.ts`, `pdlc-issues.ts`, `retirements.ts`, `purge.ts`, `lib/db/upsert.ts`, `lib/db/write.ts`, or anything in `lib/sync/portfolio/`. A fault there would hide itself. It resolves field ids itself (`lib/acceptance/fields.ts`: exact name match on `GET /rest/api/3/field`, from the config's names) and **compares its own map with `sync.field_map`**. A field that maps differently is a `different` row. It reads the CSV files with its own small reader (`lib/acceptance/csv.ts`), tested against quotes, commas and line breaks inside quotes. Test A21 walks the import graph from every file in `lib/acceptance/`.
3. **Skipped is not equal.** Everything in section 3 ends as `match`, `different`, `not checked`, `deferred` or `not applicable`, with a reason.
   - `not applicable` is allowed only for a built-in field that the config lists as read-when-present (`JIRA_CONFIG.systemFields`) and the site does not have. It does not block a pass.
   - `deferred` is for a check that is known in advance not to be possible yet. It is allowed only for the reasons listed in `DEFERRED_REASONS` in `lib/acceptance/rules.ts`, each with why it is deferred and what must happen before it can be checked:

     | Reason id | Why | Until |
     |---|---|---|
     | `owner-pts` | The deliverable owner moves to the PTS (decision 18) | The PTS extract carries the deliverable owner. The script knows by the extract's manifest: `owner-pts` applies while the manifest's deliverable file lists no column named in `PTS_OWNER_COLUMN` (`lib/config/pts.ts`, default `Deliverable Owner`, a seam set when the firm's extract adds it). When the column is there, the owner is compared like any other PTS field |
     | `held-slot` | The sync holds this review or work product slot | A person releases the hold (`sync:held --release`, packet 13, 6.4) |

     Any other reason is a fault in the script: test A29 fails when `deferred` is used with a reason not in the list.
   - The overall result is **`pass`** only when nothing is `different`, `not checked` or `deferred`, and nothing is left out on purpose. It is **`pass with exceptions`** when nothing is `different` or `not checked`, and something is `deferred` or left out on purpose. A `deferred` item can therefore never give `pass`. Otherwise the result is a failure. An empty source is never a pass.
4. **Explained differences stay visible.** The app leaves some records out on purpose, for example a deliverable with a bad id. Such a record counts as explained only if the latest successful run **that covered its project** (`project_keys @> array[$project]`) has an error naming that exact issue, or the stored import rows of the extract reject that exact row. It is listed under "left out on purpose" with the reason, and a person reads that list. The overall result is then `pass with exceptions`.
5. **Timing.** For each project, compare only with its latest successful run, and only if that run started less than 24 hours ago. Otherwise stop: "Run the sync for <project> and try again." A record is `changed since the sync` when **any** issue its expected value is worked out from has an `updated` later than that run's **start**: the issue itself, its parent, its Epic, the deliverable its Epic or parent leads to, and the issues at the other end of the links its rule reads. Each rule in the rules table names these (column "Depends on"). An issue that Jira no longer returns is `changed since the sync` when its raw row's `fetched_at` is at or after that run's start, and otherwise a difference. If more than 10% of the sample is changed since the sync, the result is `run the sync and try again`.
6. **Restricted issues** never appear, in the same way as packet 13. Every query is built with `openOnly`, every issue returned is checked with `isRestricted` and dropped, and nothing counts them. **PTS rows too (P6):** the script reads the PTS extract and the PTS tables directly, so before comparing it drops, on both sides, every row whose target ref or key hashes to a row of `sync.withheld_ref` (the same hashes as packet 13, 6.3 step 8, through the same exported function `isWithheld(ref)` in `lib/sync/jira/restricted.ts`). Such rows are neither compared, counted nor named, and the sheet and the JSON hold no trace of them.
7. **Held slots.** A review or work product slot in `sync.held_slot` (packet 13, 6.4) is `deferred` with the reason `held-slot`. Its wording does not say why the slot is held.

## 3. What is compared

### 3.1 Counts: issue type to table

Every count compares **sets** of ids (or keys or refs), not just totals, so one missing and one extra do not cancel out. The Jira side is a fresh search for each project and type, built with `openOnly`. "Live" means `deleted_at is null`.

| Issue type id (`JIRA_CONFIG.issueTypes`) | Raw set | Core set, and how it is counted |
|---|---|---|
| `theme` | `raw.jira_issue` live, by `jira_id` | `core.pm_node` live, `jira_id`. Also `core.work_item` live, `jira_id`, `type = 'theme'` (C1) |
| `initiative` | as above | `core.pm_node` live, `jira_id`, `level = 'initiative'`, and `core.work_item` live, `type = 'initiative'` |
| `tech-deliverable` | as above | `core.deliverable` live, `jira_id`; `core.pdlc_run` with `id = 'jira-' \|\| jira_id`; `core.work_item` live, `type = 'tech-deliverable'` |
| `epic` and the story-level types (`story`, `new-feature`, `task`, `bug`, `improvement`, `spike`, `production-issue`, `sub-task`) | as above | `core.work_item` live, `jira_id`, `type` equal to the type id |
| `raid` | as above | `core.raid_item` live, `jira_id`, and `core.work_item` live, `type = 'raid'` |
| `outcome` | as above | `core.outcome` live, `jira_id` |
| `acceptance-criterion` | as above | `core.acceptance_criterion` live, `jira_id` |
| `dependency` | as above | `core.dependency` live, `jira_id` |
| `milestone` | as above | `core.milestone` live, `jira_id` |
| `evidence` | as above | `core.evidence` live, `jira_id` |
| `work-product` | as above | **Its own row.** The set of keys of Work Product issues whose parent is a written deliverable and whose Work Product Type names a slot of that deliverable's stages, against `core.pdlc_work_product.issue_key` where it is not null. The table has a row for every slot, filled or not, so only rows with an issue key count |
| `pdlc-review` | as above | **Slots, not issues.** The set of (deliverable, stage, role) named by PDLC Review issues whose parent is a written deliverable, against `core.pdlc_review` rows with `state <> 'not-requested'`. Several review rounds can share one slot, and the table holds no issue id. Held slots are left out of both sides, and listed as `deferred` (`held-slot`) |

Also counted:

| What | Source | Database |
|---|---|---|
| Issues in each status of each type | Fresh search | Raw status, and core status where core keeps it |
| PTS requests, links, portfolio nodes, status rows | The extract folder | Core rows from the PTS, as sets of refs. Status history holds earlier extracts too, so compare only the periods in this extract |
| PTS totals by RAG and by activity risk | The extract folder | Core |

### 3.2 Fields

The rules live in one file, `lib/acceptance/rules.ts`, as a table a reviewer can read beside `delivery/phase-2/normaliser-cases.md`. Each rule has: record, field, **source** (Jira field, PTS column, or not checked), the rule in a line, the case or packet it comes from, and "depends on". Dates compare as dates, times as instants, text exactly after trimming the ends. An empty source and a null match. An empty source and a **value** do not, because that would be an invented default.

| Record | Field | Source and rule |
|---|---|---|
| Deliverable | Ref, title, parent node, risk tier, pod, stage, planned start and end, governance mode, Core Four seats | Jira, by `normaliser-cases.md` (C2, C4 and the deliverable cases) |
| Deliverable | **Owner** | **PTS, once the extract carries it. Until then `deferred` with the reason `owner-pts`.** Never compared with the Jira assignee as if that were the answer |
| Deliverable | Request (`investment_request_id`), reported RAG, reported on | PTS: the live link and the latest status row of the deliverable's ref, as packet 2.4 and `applyPortfolioAssignments` in `upsert.ts` set them. Not from `normaliser-cases.md` |
| Deliverable | Reported commentary, forecast end | PTS when the extract has a status row for the ref, otherwise the Jira fields (the precedence in `applyPortfolioAssignments`) |
| Outcome | Ref, title, deliverable, weight, due date, acceptance owner | Jira (C3: the acceptance owner is the assignee) |
| Work item | Type, summary, status, deliverable, parent, assignee, pod, points, due date, labels | Jira. Depends on the parent chain and the Epic |
| Evidence | Kind, deliverable, outcome or work item, result, observed at | Jira. Depends on the parent and the linked issues |
| RAID item | Kind, title, deliverable, owner, severity, status, mitigation due | Jira |
| Milestone | Title, deliverable, date, status | Jira |
| Work Product | Issue key, stage, state, owner, document link | Jira (the owner is the Work Product issue's assignee) |
| PTS request | Ref, title, owner, activity risk, status, approved on | PTS |
| Reported status | Target, period, RAG, commentary, forecast end | PTS |

A field you cannot write a rule for is `not checked`, and says why.

### 3.3 Sample

All deliverables, outcomes, milestones and PTS requests. Of every other type, 50 for each project, or all if fewer. They are chosen by sorting on the hex SHA-256 digest of the UTF-8 text `seed + ':' + id` (the Jira issue id, or the PTS ref), smallest first. The seed defaults to 16 random bytes as hex (`randomBytes(16)`). It is printed, and it can be set with `--seed`. `--all` takes everything. Sampled issues are fetched by id, 100 at a time, through `openOnly(idScope(ids))`.

## 4. The command and its output

`npm run accept:check -- --extract <folder> --json <file> [--seed <text>] [--all]`

- It refuses without `JIRA_POINTS_PER_HOUR`, as every Jira command does.
- `--json` is required. It refuses when the file already exists, and when it is inside the repository. "Inside" means: the real path of the file's folder (`fs.realpathSync`), compared, ignoring case on Windows, with the git root from `git rev-parse --show-toplevel` (run once, without a shell), or with the app folder when there is no git. A path that equals the root or starts with the root plus a separator is inside. The file is written with mode 600. Windows ignores the mode, so file permissions there are the firm's job, and the README says so.
- The console shows totals only, never field values.
- Exit code 0 for `pass`, 2 for `pass with exceptions`, 1 for anything else.
- `result` is one of exactly four strings: `pass`, `pass with exceptions`, `fail` and `run the sync and try again` (fixed at the 15.1 review; 15.2 builds on them). A record `changed since the sync`, with nothing else, gives `pass with exceptions`, as being left out on purpose does: it was not compared, so it cannot give `pass`.
- The extract is checked against its manifest's checksums, and must be the one the database loaded last. Otherwise it stops.

```json
{ "format": 1, "result": "pass", "checkedAt": "", "seed": "", "projects": [], "extractId": "",
  "syncRunIds": [{ "project": "", "runId": "", "startedAt": "" }],
  "counts": [{ "what": "", "source": 0, "database": 0, "missing": [], "extra": [], "state": "match" }],
  "fields": [{ "record": "", "key": "", "field": "", "source": null, "database": null, "state": "different" }],
  "leftOut": [{ "key": "", "reason": "" }], "changedSince": [{ "key": "", "because": "" }],
  "notChecked": [{ "what": "", "reason": "" }], "notApplicable": [{ "what": "", "reason": "" }],
  "deferred": [{ "what": "", "reason": "owner-pts", "why": "", "until": "" }],
  "forReview": [{ "record": "", "key": "", "values": [{ "field": "", "value": null }] }],
  "totals": { "records": 0, "fieldsCompared": 0, "different": 0 } }
```

`fields` lists only what is not a match. `totals` is worked out from the same lists that are printed, not counted twice. `forReview` holds 20 sampled records chosen by the same seed, deliverables first, with the app's values (section 6).

## 5. Cases for 15.1

Start from the fixture book, loaded with the real sync and importer into a real Postgres, with a fake Jira. **Before any planted fault, the result must be `pass with exceptions`, and every exception must be one the fixtures put there on purpose.** If a real difference shows up, do not change the rule to hide it. Report it: it may be a fault in the sync.

Then plant each fault directly in the database or the fake Jira, one at a time:

| Id | Planted | Expect |
|---|---|---|
| A01 | One core row deleted, for each table in 3.1 in turn | A difference naming it |
| A02 | One extra core row, for each table in turn | A difference naming it |
| A03 | One missing and one extra of the same type | Both, although the totals are equal |
| A04 | **Every** field in 3.2 changed, one at a time, by looping over the rules table | Exactly that field of that record |
| A05 | An outcome with no weight in Jira, stored as 0 | Different |
| A06 | A deliverable with no pod in Jira, stored with one | Different |
| A07 | Two Work Products' owners swapped | Two differences |
| A08 | A raw row and its core row wrong in the same way | Still a difference, because Jira is read again |
| A09 | An issue edited in Jira after the run started; and an Epic edited, with its story untouched | `changed since the sync` for both, not a difference |
| A10 | 11% of the sample edited since, then 10% | `run the sync and try again`, then not |
| A11 | A project's last success 24 hours ago, then one minute less | Refuses, then runs |
| A12 | An error for an issue only in an **older** run, or only in another project's run | Not explained: a difference |
| A13 | A rejected PTS row, then the same ref missing with no rejection | Left out on purpose, then a difference |
| A14 | Jira returns no issues at all | Not a pass |
| A15 | A required custom field the site does not have; then a read-when-present built-in field it does not have | `not checked` (not a pass); then `not applicable` (can pass) |
| A16 | Same seed twice, then another seed; no seed | Same sample, then another; a printed 32-character hex seed |
| A17 | A different extract from the one loaded; a changed byte | Both stop |
| A18 | A CSV cell with a comma, a quote and a line break | Compared correctly |
| A19 | A restricted issue with a marker, also returned by a fake Jira that ignores the filter; and a PTS link and status row naming that restricted deliverable's ref, in the extract and in the PTS tables | No trace in the console, the JSON or the sheet, and no count includes either |
| A20 | `--json` inside the repository (also through a link, and in other letter case on Windows), and a file that already exists | Refuses |
| A21 | The script's imports, followed through every file | None of the code rule 2 forbids |
| A22 | The run itself, once succeeding and once failing half way | No row in any table changes except its own new rows in `sync.budget_use`. Each of those is closed when the script ends (`points_used` and `released_at` set), after the failure too, and has mode `accept`, so it counts in the background share. No `sync_run` row; only allowed Jira requests are sent |
| A23 | A deliverable's owner | `deferred` with reason `owner-pts`, whatever the assignee is |
| A24 | `sync.field_map` maps a field to another id than the script's own map | A `different` row for the field map |
| A25 | A refused review slot, and a lowered work product slot, held in `sync.held_slot` | Each `deferred` with reason `held-slot` |
| A26 | Work products and reviews | Counted as in 3.1: only slots with an issue key, and review slots, not issues |
| A27 | `JIRA_POINTS_PER_HOUR` missing | Refuses; no request |
| A28 | The fixture book with no planted fault, whose only gaps are the deferred owners, a held slot and the records left out on purpose | `pass with exceptions`, exit code 2. Then the same book with one `not checked` field: a failure, exit code 1. A book with nothing deferred and nothing left out: `pass`, exit code 0 |
| A29 | `deferred` used with a reason not in `DEFERRED_REASONS` | The test fails |

## 6. The sheet (15.2)

**Owner's decision, 23 December 2026: the sheet is a self-contained HTML page, with formula-safe cells and no new library.** A spreadsheet file written with a new library was considered and not chosen.

`npm run accept:sheet -- --from <json file> --out <folder>` writes `acceptance-<extractId>-<checkedAt as yyyyMMddTHHmmssZ>.html` into the folder. The code lives in `lib/acceptance/sheet.ts`: one pure function `renderSheet(output: AcceptanceOutput, meta: { jsonSha256: string }): string`, which reads no file and writes none, and the command around it. The command reads the JSON file, computes the SHA-256 of its bytes as hex, and passes it in.

### 6.1 How it is filled in and returned

The sheet is read in a browser and **printed**, on paper or to PDF. It has no script and no form fields, because a browser does not save what is typed into a page. The steps, which are printed at the top of the Summary:

1. The person who ran the check prints the sheet and gives it to the pilot user.
2. The pilot user works through "For you to check". For each record they open the issue in Jira, compare, and write "Yes" or "No" in the **Matches?** box, and anything they noticed in **Comment**.
3. For each row under "Differences", the pilot user and the product owner agree an action and write it in **Agreed action**.
4. On the Summary, the pilot user and the product owner each write their name, the date, and their decision ("accept", "accept with the actions listed" or "do not accept"), and sign.
5. The signed sheet goes back to the product owner. On paper it is scanned; a PDF is signed with the firm's signing tool. The product owner keeps it with the `--json` file it came from. Where these are filed is the firm's records policy (a seam: until the firm names a place, the product owner keeps them, outside the repository).

No script fills in a name, a date, a decision or an answer.

**Matching a printed page to its output.** Everything on the sheet, the Summary included, is inside a `<table>`. Every table has the same `<tfoot>`, which holds one row: the result in words, the run ids, and the first 12 characters of the JSON file's SHA-256. With `thead { display: table-header-group }` and `tfoot { display: table-footer-group }`, browsers repeat the header and this footer on every printed page of a table, so every printed page carries it. There is no page count, because a page count needs CSS page-margin boxes that not every browser prints. Instead every row has a number in its first column ("Row 14"), each section starts on a new page (`break-before: page`), and the Summary states how many rows each section has. Rows are not split across pages (`tr { break-inside: avoid }`). The boxes to fill in are empty cells at least 12 mm high.

### 6.2 What it holds

1. **Summary:** the result in words, when it was checked, which projects, runs and extract, the totals, the steps of 6.1, and the blank lines for each person's name, date, decision and signature.
2. **Counts:** one row for each count, with both figures and the state.
3. **Differences:** each one, with the source value, the app's value and an empty "Agreed action".
4. **Left out on purpose**, **Not checked**, **Deferred**, **Not applicable** and **Changed since the sync**, each under its own heading. Each deferred row shows what was deferred, why, and what must happen before it can be checked (the "Until" text of its reason). The Summary says, when the result is `pass with exceptions` because of deferred items, "Passed with exceptions: some checks cannot be made yet. See Deferred."
5. **For you to check:** the `forReview` records, each with the app's values, where to look in Jira, and empty "Matches?" and "Comment" boxes.

"Where to look in Jira" is a link `${JIRA_SITE_URL}/browse/${key}`. `JIRA_SITE_URL` is a seam for the firm: unset by default, and when set it must match `^https://[a-z0-9-]+(\.[a-z0-9-]+)+$` (no path, no port), or the command refuses. A link is built only for a key that matches `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]*$`. Without the setting, the sheet prints the key and "open it in Jira".

### 6.3 Safe cells

- Every text is escaped (`&`, `<`, `>`, `"`, `'`) by one function, `escapeHtml`, and nothing is written as raw HTML.
- Every `<td>` and `<th>` has `style="mso-number-format:'\@'"`, so Excel, if someone opens the page in it, treats every cell as text, and a value that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is never a formula. That is checked on the HTML (H04). How Excel itself behaves cannot be tested here, and the README says that the sheet is meant to be printed, not opened in Excel.
- The page carries `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'">`, holds no script, and loads nothing.
- Values are shown as they are, at any length, with `overflow-wrap: anywhere`.

### 6.4 Cases for 15.2

Tests read the page back with a reader written for the test, `readSheet(html)`, which reads only the tables this writer makes and undoes the five escapes.

| Id | Given | Expect |
|---|---|---|
| H01 | Output with faults of every kind | Read back, **every** figure and row equals the JSON, checked by looping over the JSON |
| H02 | `pass`, `pass with exceptions`, a failure | The words on the summary match, and a failure cannot look like a pass |
| H03 | No differences | The section says "None found" |
| H04 | A title starting with `=`, `+`, `-`, `@`, a tab or a carriage return | Escaped text in a cell with the text format; no cell lacks it |
| H05 | An unknown `format`, a missing key, totals that do not match the rows | Refuses, writes nothing |
| H06 | A 300-character title, `<script>`, `"><img onerror=…>`, an emoji | Shown as it is; the page has no `<script` and carries the CSP |
| H07 | Output folder inside the repository, or a sheet already there | Refuses |
| H08 | Decision, name, date, Matches?, Comment and Agreed action cells | Blank |
| H09 | `JIRA_SITE_URL` unset; set to `http://x`, `https://x.example/path`, `https://jira.example.com`; a key `javascript:x` | No link; refuses; refuses; links; no link for the bad key |
| H10 | The footer | Every `<table>` has a `<tfoot>` with the result, the run ids and the first 12 characters of the SHA-256 given to `renderSheet`; the CSS sets `tfoot { display: table-footer-group }`; no content sits outside a table; every row has a row number |
| H11 | Output with deferred items | A Deferred heading, with what, why and until for each; the Summary's sentence for deferred items |

Use plain words: "different", "left out on purpose", "not checked", "deferred", "not applicable". Add both commands to the README in a few lines, with the warning that the files hold real data, that they must be kept outside the repository, and that the signed sheet goes back to the product owner.

## 7. Done when

Each case has a passing test named by its id. Each fault in A01 to A29 was confirmed to be found. Typecheck, lint, unit tests, database tests and the build pass. No real Jira or PTS was used, nothing from `lib/sync` or `lib/acceptance` reaches the static build, and no new dependency was added.

## 8. Answer to the review

| Finding | What changed, or why not |
|---|---|
| M11 | 13.1 puts the JQL builder and the check on arrival in `lib/sync/jira/restricted.ts`, which imports nothing from the normaliser, the run or the writer. Rule 2 lists it as allowed, and lists what is forbidden, `fields.ts` included. The script resolves field ids itself and compares its map with `sync.field_map` (A24) |
| M12 | Section 3.1 maps each issue type to its tables and says how each is counted. Work products count only slots with an issue key, reviews count slots, and Initiatives and Themes are counted in both `pm_node` and `work_item` (A26) |
| M13 | The rules table names each field's source. The deliverable owner is `not checked` until the PTS carries it, never the assignee (A23). The PTS-owned columns follow packet 2.4 and the precedence in `applyPortfolioAssignments` |
| M14 | Starts after the two merges, 12.1, 12.2 and 13.1 |
| S15 | Rule 5: a record is changed since the sync when any issue its value depends on changed ("depends on" column), and the deleted-since rule uses the raw `fetched_at` (A09) |
| S16 | Rules 4 and 5: the latest successful run that covered the project (A12) |
| S17 | `not applicable` for read-when-present built-in fields, listed on the sheet (A15) |
| S18 | Settled by the owner's decision: HTML, printed and signed, with the steps in 6.1. Text cells carry the text format, all text is escaped, and the page has a restrictive CSP (H04, H06) |
| S19 | The `JIRA_SITE_URL` seam, validated, and links only from keys that match the pattern (H09) |
| S20 | "Inside" is defined on real paths, ignoring case on Windows, against the git root or the app folder. Permissions on Windows are the firm's job (A20) |
| S21 | Random 16-byte hex seed by default, printed; SHA-256 of UTF-8 `seed + ':' + id`, sorted on the hex digest (A16) |
| Minor 8 | An existing `--json` file is refused (A20) |
| Minor 9 | A22 asserts no `sync_run` row. It also allows the script's own `sync.budget_use` rows, because every Jira command is now counted against the hourly budget (packet 12.2) |

### Second review (b64bb0c)

| Finding | What changed, or why not |
|---|---|
| N5 | New state `deferred`, allowed only for the two reasons in `DEFERRED_REASONS` (`owner-pts` and `held-slot`). Each names why it is deferred and what must happen before it can be checked: the PTS carrying the owner, or a person releasing the hold. A deferred item allows `pass with exceptions` at most, never `pass` (rule 3). The owner (A23) and held slots (rule 7, A25) are deferred, not `not checked`, so the baseline can be met. The JSON gains `deferred`, and the sheet a Deferred heading (H11). A28 tests the exit codes and A29 the reason list |
| N13 | The page count is dropped. Every table repeats a `tfoot` with the result, the run ids and the hash on every printed page, nothing sits outside a table, and every row is numbered (6.1, H10) |
| Minor 1 | `renderSheet(output, { jsonSha256 })`, pure; the command computes the hash |
| Minor 9 (as accepted) | A22 also asserts that the script's reservations are closed when it ends, after a failure too, and have mode `accept`, so they count in the background share |

### Third review (20a1772)

| Finding | What changed, or why not |
|---|---|
| P6 | Rule 6 drops PTS rows whose ref or key is withheld, on both sides, through `isWithheld`; A19 includes such a row |
| Minor: work-product slot | A lowered work product slot is `deferred` with `held-slot`, like a review slot (rule 7, A25) |
| Minor: owner column | `owner-pts` applies while the extract's manifest lists no `PTS_OWNER_COLUMN` column, a seam with the default `Deliverable Owner` |

### Answers at build, 24 December 2026, by the orchestrator

| Question | Answer |
|---|---|
| `isWithheld` did not exist | 15.1 adds `isWithheld(kind, value, hashes)` to `lib/sync/jira/restricted.ts`: SHA-256 hex of `ref:` + ref or `key:` + key, as the purge writes and `withheld()` in `lib/db/upsert.ts` reads, over the hashes the caller read from `sync.withheld_ref`; a database test shows the two agree |
| `lib/config/pts.ts` did not exist | `PTS_OWNER_COLUMN` lives in `lib/config/portfolio-feed.ts` (default `Deliverable Owner`), which rule 2 already allows |
| What A21 forbids | It fails when any file reached through the import graph is on rule 2's forbidden list, or when the check imports a file of `lib/` outside `lib/acceptance/` that is not on the allowed list; other files reached through allowed ones, and packages, are allowed |
| PTS rows the latest extract leaves out (review S2) | The check follows the app's rule. A reported status the latest extract leaves out keeps its last reported value: the check reads the stored raw rows of the earlier succeeded portfolio loads (`raw.portfolio_import`, file `reported_status`) and keeps, per deliverable and period, the row with the latest `reported_at`, as the importer's upsert does. Links are a snapshot: the importer soft-deletes a link the latest extract leaves out, so the app's rule for links is the latest extract, and the check compares links with the latest extract only. A13 has the second-extract case |
| Cases the normaliser list did not cover (review S4) | Where `normaliser-cases.md` is silent, the check follows the sync's present behaviour. Two cases were added as N88 (an app account with no Assignee Type on a type other than a story is a human assignee, and the app account is not a person, so no assignee) and N89 (a valid but unregistered Agent ID with an assignee account that is a registered agent: the agent is unknown, with no fallback to the account), marked "added 24 December 2026 at 15.1 review, by the orchestrator". Both are tested on the sync and on the check |
| Real path of the `--json` folder (review S5) | `fs.realpathSync.native`, for the folder and for the root, so a Windows 8.3 short name resolves to the long one |
| Result strings (review S6) | Recorded in section 4: `fail` names the failure, and `changed since the sync` alone gives `pass with exceptions` |
| A sheet for `run the sync and try again` (review 15.2, S3) | The check compared nothing, so there is nothing to accept or sign. For that result the Summary has no name, date, decision or signature boxes; one row says "Do not sign: the check did not compare the data. Run the sync and the check again." Every other section stays. The other three results keep the sign-off boxes. The product owner may change this |
| Deferred wording on the sheet (review 15.2, S2) | The sheet prints the JSON's own why and until, and checks only that the reason is one of the ids in `DEFERRED_REASONS`, so a filed JSON can be printed again after the wording changes |
