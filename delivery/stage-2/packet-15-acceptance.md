# Work packet 15: acceptance check and sheet

| | |
|---|---|
| Tasks | 15.1 the comparison script, 15.2 the acceptance sheet |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet, a different instance for each |
| Review | A fresh Opus instance reviews this design, then each build |
| App folder | `prototypes/delivery-intelligence` |
| Starts after | The sync, importer and normaliser fixes are merged, and 13.1, because restricted issues must stay out of the report |

## 1. Goal

Before pilot users trust the screens, show that the database holds what Jira and the PTS hold. The script reads both sources again, compares them with the database and lists every difference. The sheet turns its output into something a pilot user can check and sign.

## 2. Rules

1. **It only reads.** Jira goes through the existing read-only client. The database is read in one `repeatable read, read only` transaction. It fixes nothing.
2. **It does not trust the code it checks.** It may not import the normaliser, the run, the writer or the importer's validation: a fault there would hide itself. A test fails if it imports them, directly or through another file. It may use the Jira client, the sign-in settings, the config (field names, issue types, projects) and the database schema. It reads the CSV files with its own small reader, which is tested against quotes, commas and line breaks inside quotes.
3. **Skipped is not equal.** Everything in section 3 ends as `match`, `different` or `not checked`, with a reason. The overall result is `pass` only when nothing is different and nothing is `not checked`. An empty source is never a pass.
4. **Explained differences stay visible.** The app leaves some records out on purpose, for example a deliverable with a bad id. Such a record counts as explained only if the **latest** run's errors name that exact issue, or the stored import rows reject that exact row. It is listed under "left out on purpose" with the reason, and a person reads that list. The overall result is then `pass with exceptions`.
5. **Timing.** Compare only with a run that succeeded less than 24 hours ago. An issue updated in Jira after the latest successful run for its project **started** is `changed since the sync`, never a difference. If more than 10% of the sample is like that, the result is `run the sync and try again`.
6. **Restricted issues** never appear, in the same way as packet 13.

## 3. What is compared

**Counts**

| What | Source | Database |
|---|---|---|
| Issues in each project | Ids from a fresh Jira search | Live raw issues. Compare the **sets** of ids, not just the totals, so one missing and one extra do not cancel out |
| Issues of each type in each project | Fresh search | Live raw issues, then live core rows of the matching table |
| Issues in each status of each type | Fresh search | Raw status, and core status where core keeps it |
| PTS requests, links, portfolio nodes, status rows | The extract folder | Core rows from the PTS, as sets of refs. Status history holds earlier extracts too, so compare only the periods in this extract |
| PTS totals by RAG and by activity risk | The extract folder | Core |

**Fields**

For each sampled record, compare these with the fresh source value:

| Record | Fields |
|---|---|
| Deliverable | Ref, title, parent node, request, risk tier, pod, owner, stage, planned start and end, governance mode, Core Four seats |
| Outcome | Ref, title, deliverable, weight, due date, acceptance owner |
| Work item | Type, summary, status, deliverable, parent, assignee, pod, points, due date, labels |
| Evidence | Kind, deliverable, outcome or work item, result, observed at |
| RAID item | Kind, title, deliverable, owner, severity, status, mitigation due |
| Milestone | Title, deliverable, date, status |
| Work Product | Issue key, stage, state, owner, document link |
| PTS request | Ref, title, owner, activity risk, status, approved on |
| Reported status | Target, period, RAG, commentary, forecast end |

Work out each expected value from the source with the shortest rule you can write, taken from `normaliser-cases.md` and not from the normaliser's code. Write the rules as a table in one file, so a reviewer can read them beside the cases. A field you cannot give a rule for is `not checked` and says why. Dates compare as dates, times as instants, text exactly after trimming the ends. An empty source and a null match; an empty source and a **value** do not, because that would be an invented default.

**Sample.** All deliverables, outcomes, milestones and PTS requests. Of every other type, 50 for each project, or all if fewer. Choose them by sorting on the SHA-256 of `seed + id`, so the same seed gives the same sample. The seed is printed and can be set with `--seed`. `--all` takes everything. Fetch sampled issues by id, 100 at a time.

## 4. The command and its output

`npm run accept:check -- --extract <folder> [--seed <text>] [--all] --json <file>`

- `--json` is required and refuses to write inside the repository, because it can hold real data. Mode 600.
- The console shows totals only, never field values.
- Exit code 0 for `pass`, 2 for `pass with exceptions`, 1 for anything else.
- The extract is checked against its manifest's checksums, and must be the one the database loaded last. Otherwise stop.

```json
{ "format": 1, "result": "pass", "checkedAt": "", "seed": "", "projects": [], "extractId": "",
  "syncRunIds": [], "counts": [{ "what": "", "source": 0, "database": 0, "missing": [], "extra": [], "state": "match" }],
  "fields": [{ "record": "", "key": "", "field": "", "source": null, "database": null, "state": "different" }],
  "leftOut": [{ "key": "", "reason": "" }], "changedSince": [], "notChecked": [{ "what": "", "reason": "" }],
  "totals": { "records": 0, "fieldsCompared": 0, "different": 0 } }
```

`fields` lists only what is not a match. `totals` is worked out from the same list that is printed, not counted twice.

## 5. Cases for 15.1

Start from the fixture book, loaded with the real sync and importer into a real Postgres, with a fake Jira. **Before any planted fault, the result must be `pass with exceptions`, and every exception must be one the fixtures put there on purpose.** If a real difference shows up, do not adjust the rule to hide it. Report it: it may be a fault in the sync.

Then plant each fault directly in the database or the fake Jira, one at a time:

| Id | Planted | Expect |
|---|---|---|
| A01 | One core row deleted, for each table in turn | A difference naming it |
| A02 | One extra core row, for each table in turn | A difference naming it |
| A03 | One missing and one extra of the same type | Both, although the totals are equal |
| A04 | **Every** field in section 3 changed, one at a time, by looping over the rules table | Exactly that field of that record |
| A05 | An outcome with no weight in Jira, stored as 0 | Different |
| A06 | A deliverable with no pod in Jira, stored with one | Different |
| A07 | Two deliverables' owners swapped | Two differences |
| A08 | A raw row and its core row wrong in the same way | Still a difference, because Jira is read again |
| A09 | An issue edited in Jira after the run started | `changed since the sync`, not a difference |
| A10 | 11% of the sample edited since, then 10% | `run the sync and try again`, then not |
| A11 | Last success 24 hours ago, then one minute less | Refuses, then runs |
| A12 | An error for an issue only in an **older** run | Not explained: a difference |
| A13 | A rejected PTS row, then the same ref missing with no rejection | Left out on purpose, then a difference |
| A14 | Jira returns no issues at all | Not a pass |
| A15 | A field the site does not have | `not checked`, so not a pass |
| A16 | Same seed twice, then another seed | Same sample, then another |
| A17 | A different extract from the one loaded; a changed byte | Both stop |
| A18 | A CSV cell with a comma, a quote and a line break | Compared correctly |
| A19 | A restricted issue with a marker | No trace in the console or the file |
| A20 | `--json` inside the repository | Refuses |
| A21 | The script's imports | None of the code in rule 2 |
| A22 | The run itself | No row in any table changes, and only allowed Jira requests are sent |

## 6. The sheet (15.2)

`npm run accept:sheet -- --from <json file> --out <folder>` writes one Excel workbook with the library the app already uses, or a self-contained HTML page if there is none. Do not add a dependency.

1. **Summary:** the result in words, when it was checked, which projects and extract, the totals, and lines for the pilot user's and product owner's name, date and decision, left blank. No script fills in a decision.
2. **Counts:** one row for each count, with both figures and the state.
3. **Differences:** each one, with the source value, the app's value and an empty "Agreed action".
4. **Left out on purpose**, **Not checked** and **Changed since the sync.**
5. **For you to check:** 20 sampled records chosen by the same seed (deliverables first), each with the app's values, where to look in Jira, and empty "Matches?" and "Comment" columns. The script must put these in its output as `forReview`. Add it to the format above.

| Id | Given | Expect |
|---|---|---|
| H01 | Output with faults of every kind | Read the sheet back: **every** figure and row equals the JSON, checked by looping over the JSON |
| H02 | `pass`, `pass with exceptions`, a failure | The words on the summary match, and a failure cannot look like a pass |
| H03 | No differences | The tab says "None found" |
| H04 | A title starting with `=`, `+`, `-` or `@` | Shown as text, never as a formula |
| H05 | An unknown `format`, a missing key, totals that do not match the rows | Refuses, writes nothing |
| H06 | A 300-character title, `<script>`, an emoji | Shown as it is |
| H07 | Output folder inside the repository, or a sheet already there | Refuses |
| H08 | Decision, name and date cells | Blank |

Use plain words: "different", "left out on purpose", "not checked". Add both commands to the README in a few lines, with the warning that the files hold real data.

## 7. Done when

Each case has a passing test named by its id. Each fault in A01 to A22 was confirmed to be found. Typecheck, lint, unit tests, database tests and the build pass. No real Jira or PTS was used, and nothing from `lib/sync` reaches the static build.
