# Build report: 08.9, CSV exports of gaps and the fix backlog

Branch `build/08.9`, from `f097932`. Paths are under `prototypes/delivery-intelligence/`. Packet 08 section 10 is the design.

## What was built

| File | What it is |
|---|---|
| `lib/estate/export.ts` | Pure functions over an `ExportAssessment` (plain data: projects, configurations, gaps, gap targets, site warnings). `gapsCsv`, `fixBacklogCsv`, `gapRows`, `backlogRows`, `exportFiles`, `guardCell`, `csvCell`, `toCsv`. It imports only `./types`, so the static app can build both files in the browser with no server and no database. A test fails if it imports anything else. |
| `lib/estate/export-load.ts` | `loadExportAssessment(db, runId)` reads the same data from the scan's tables (command line and tests). The static app does not import it. |
| `lib/estate/export.test.ts` | 24 tests with no database: the guard for each of `=`, `+`, `-`, `@`, tab and carriage return (E34), format, backlog and report rules (E28). |
| `lib/estate/export.sample.test.ts` | The sample estate through a real scan and the database, compared with the two hand-written files (E37, E28). |
| `lib/estate/sample/expected-gaps.csv`, `expected-fix-backlog.csv` | The expected files, written by hand. |

No shared file was changed. `lib/estate/types.ts`, `score.ts`, `gaps.ts`, `assess.ts`, the schema, `package.json` and the sample's `expected.ts` are untouched.

## The files

`gaps.csv`: Configuration, Configuration class, Dimension, Kind, Item, Issue types, Found, What to change, Things to change, Projects, Project keys, Project names.
`fix-backlog.csv`: Rank, Thing kind, Thing id, Configurations, Fixes, What to change, Projects helped, Project keys, Project names.

- UTF-8 with a byte order mark (Excel needs it to read non-ASCII names), every cell quoted, a quote doubled, rows ended by CRLF.
- Guard: a cell starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading apostrophe, applied to every cell before quoting.
- The thing to change per gap is not decided here: it is the gap's target rows, which `gaps.ts` (08.6) fills by the packet's rule. One problem is one gap (08.6 already groups it). A transition the template lacks is named by its ends, `In progress > In test`, because that is the gap's item.
- Backlog: one row per thing (kind and id), over all configurations. Its fixes are the distinct actions of the gaps that name it, in the scan's order. Its projects are those that use it and are not set aside (class Incompatible or Not assessed). A thing only set-aside projects use has no row. Gaps that a map settles, and usage gaps, name no thing.
- Order, so that a file can be worked out by hand without hashes: backlog by projects helped (most first), then the first project key, then thing kind and id. The gap report: site warnings, then configurations by projects not set aside (most first), then first project key; a configuration's gaps in the scan's order; then usage gaps by project key.
- Counts add up: every "Projects" and "Projects helped" count is the number of keys beside it, and the helped counts of the sample backlog sum to the 22 Remediable projects (a test checks it).

## Decisions where the packet is silent

1. **Usage gaps are in gaps.csv**, one row each, with the project's configuration. They are gaps in the `gap` table and section 4 says usage is "reported as a gap". They have no thing, so they are not in the backlog.
2. **Site warnings are in gaps.csv**, first, as `site` / `warning` rows. Section 5 says they are shown "in the gap report". They name the thing `site site` and no projects. They are not in the backlog: the hand-worked backlog in `expected.ts` has 12 rows and none for the warning.
3. **A gap a map settles** (absorbed) is a row with no thing, and names the configuration's projects that are not set aside.
4. **Byte order mark.** Packet says UTF-8; the mark is still UTF-8 and lets Excel read names correctly. One constant (`CSV_BOM`) removes it.
5. **Thing names are not exported**, only kind and id. The scan stores scheme names, but a field context has none as a row, and a name column would be blank for some things.
6. **Command line.** Section 10 says nothing about one for the exports, and section 8 gives `estate:scan` (08.10) no export option, so no command was added. `loadExportAssessment` plus `exportFiles` are what a command would call.
7. **Case E34's project HAZEL** (`=HYPERLINK("x")`) is in configuration A, which has no gap, so it appears in neither export of the sample. E34 is tested with a constructed assessment in `export.test.ts`, once for each guarded character, and for a name in the middle of a list. Section 9 of the packet and the sample put HAZEL where no export will show it.

## How the expected files were derived

By hand, from the packet and from the sample's hand-worked results, never from the code's output. The export code was written first, the files second, and I did not run the export on the sample until both were done.

- Which gaps, in which configurations, with which issue types and found names: `sample/expected.ts` (`EXPECTED_CONFIGS` gaps, `EXPECTED_BACKLOG`, `EXPECTED_SITE_WARNINGS`) and `delivery/stage-2/sample-estate.md`, section 3.
- Which things and which projects each row helps: `EXPECTED_BACKLOG`. Project names: `sample/projects.ts`. Usage rows: the usage gaps in `EXPECTED_PROJECTS` (6 projects) with the issue types and totals worked out in section 2 item 6 of the sample file (Deliverable ID on Epics; Pod, Outcome ID and Risk Tier on the template's lists, in the template's order; a Core Four seat on Tech Deliverable).
- Row order: worked out from the order rules above using the class and project lists (for example, D has 4 projects, F and C have 3, so D, F, C; then the 2-project configurations by first key CLOVER, HEATH, JASMINE, MINT, ORACH, QUINCE, SAGE, UMBEL; then LOVAGE and YUCCA with 1). Tied backlog rows are ordered by first project key, so the hand-worked file's own order (D:1 first) is not the order here; the packet leaves that open.
- The wording of "What to change" is the gap's own `action`, written by 08.6 in `score.ts`. The packet does not fix that wording and no hand-worked file has it (`expected.ts` has only descriptive text). I wrote each from the template strings in `score.ts` with the sample's names filled in, so a mistake in an action text would be a mistake in 08.6 and not caught here. The sums, names, projects, classes, orders and counts are independent of the code.
- Things the sample cannot give by hand: a configuration's short id (a hash prefix) and Jira's id for a thing. The files hold `{cfg:X}` and `{loc:...}`. The test fills them from the scan's configuration row of a project the hand-worked file puts in that configuration, and from the sample's own locators, not from the export. Everything else is compared byte for byte (line ends are normalised to CRLF on reading, so git's line-end setting cannot change the result).

## Breaks (one line each, restored; each caught)

| Break | Caught by |
|---|---|
| Guard regex without tab | "gets a leading apostrophe when it starts with tab" |
| ... without carriage return | "... carriage return" |
| ... without `@` | "... @" and "guards the text of a gap and of a warning" |
| ... without `-` | "... -" and the same |
| ... without `+` | "... +" and the same |
| ... without `=` | "... =", the project name tests |
| Quote not doubled | the guard and project name tests |
| Not assessed no longer set aside | "leaves out projects that are set aside" |
| Backlog fewest first | the order test, and both hand-worked file tests |
| A fix listed twice | "lists a fix once (E28)" |
| Rows end with LF | the format test |
| No byte order mark | the format test |
| Thing keyed by kind only | "gives two things two rows (E28)", the order test |
| Set-aside projects counted as helped | "leaves out projects that are set aside" |

## Checks

- Full vitest with the database (`rev_089`, `--maxWorkers=3`): 122 files, 2,613 tests, all passed (30 of them new).
- `tsc --noEmit`: clean. `eslint .`: clean. `npm run build` (run alone): passed.

## For the reviewer

- Decisions 1, 2, 4, 5 and 7 above are where I read the packet; reverse any in one place.
- The apostrophe guard also applies to header cells, to counts and to ranks, which never start with those characters.
- A target that names a project missing from the assessment helps nobody, and a gap with no matching project is dropped silently.

## Fixes after review

Database `rev_089`. Checks after the fixes: full vitest 122 files, 2,624 tests, all passed (2,613 before; 11 new); `tsc --noEmit` clean; `eslint .` clean; `npm run build` (alone) clean. `lib/estate/sample/expected.ts` and `lib/config/estate.ts` are unchanged.

| Finding | What changed |
|---|---|
| S1 | `fix-backlog.csv` has three new columns: Thing name, Items, Issue types (now 12 columns). Items are the gaps' items (a status, or a transition by its two ends), issue types are the union of the gaps' types in the order the fixes name them. Thing name comes from the scheme table's `name` where one is stored (workflow and issue type schemes; field schemes, screens and contexts have none, so the cell is empty). `ExportAssessment` has an optional `thingNames`, filled by `export-load.ts`. The workflow actions in `lib/estate/score.ts` now say "the Delivery workflow" or "the PDLC workflow" (add status, move status, keep one status, add transition, remove transition, both forms). Assertion in `export.sample.test.ts`: every workflow-scheme row has a name, every fix matches "the (Delivery or PDLC) workflow", and the transition fix names its ends. |
| S2 | Each site warning is a fix of a row with the thing `site`, helping every project not set aside (47 in the sample). Several warnings share the one `site` row. It is rank 1. Packet 08 section 10 has the sentence, marked "decided by the orchestrator, 23 December 2026, after the 08.9 review". |
| S3 | The import check runs over the whole file (`modulesOf`): `from '...'` (so wrapped imports and re-exports), side-effect `import '...'`, `import('...')`, `require('...')`, and a computed `import(x)`. A unit test feeds it each form. |
| S4 | New gap-report tests with a Not assessed and an Incompatible project on a target, and on an absorbed gap. |
| M1 | `guardCell` guards a trigger that follows any leading white space (`\s*`), and a tab or carriage return anywhere first. Full-width `＝ ＋ ＠` do not need it: Excel and LibreOffice do not read them as formulas. A test pins them as left alone. Packet section 10 states both. |
| M2 | A non-absorbed gap with no thing shows `no thing found` in "Things to change" (still names the configuration's projects). An absorbed gap shows an empty cell as before. |
| M3 | A site warning row of `gaps.csv` has Projects `0`. |
| M4 | Not done. The fields are not named in a gap because `ResolvedConfig` carries no field id (adding it would change fingerprints), and the ids belong to each project's sources, which can differ inside one configuration. A reviewer or 08.10 can decide whether to add them. |
| M5 | G's action is now "Associate a short text (single line) field named Deliverable ID. The one the project has under that name is of another type." when the two names are the same (the old text is kept when they differ). The warning's thing is `site`, not `site site` (`gaps.csv` too, for any site thing). |

Packet 08 section 10 also records builder decisions 1 (usage gaps in `gaps.csv`) and 6 (no command-line export; 08.10 may add `--export DIR`) as the review rules them, and the new columns and "no thing found".

### Expected files, and how they were worked out

`expected-fix-backlog.csv` and `expected-gaps.csv` were changed by a one-off script that is not in the repo. It does not call `export.ts`, `score.ts` or any scan output. It reads the old hand-worked CSVs, `EXPECTED_CONFIGS` and `EXPECTED_PROJECTS` in `expected.ts`, and the sample's project names in `projects.ts`:
- Items and issue types of each row come from the gaps of that row's configuration in `expected.ts` (D, E, G, H, J, K, L, M, N, I, P), found through the configuration letter in the row.
- Thing names come from the sample's naming rules in `build.ts`: `Workflows D` (variant 1 is plain), `Workflows D (copy 2)` for `ws:D:2`, `Workflows E`, `Workflows M`, `Issue types L`. Field schemes, contexts and screens have no stored name, so empty.
- The site row: the 47 projects of `expected.ts` that are not Incompatible or Not assessed, sorted by key, with names from `projects.ts`. Its fix text is the warning text already in the hand-worked `gaps.csv`. HAZEL, whose name starts with `=`, now appears in the middle of that cell (the review's decision 7: it was never visible before); no apostrophe is expected there, as only the first character of a cell is guarded.
- New wording: written by hand (see S1 and M5). Ranks of the old rows moved down by one. The tie order (ws:D:2 before ws:D:1) is the old file's, kept.
- The code's first run matched both files, with no edit to either file after seeing its output.

### Breaks (each one line, still compiled, caught, then restored from a copy; `git status` shows only the intended files)

All run with `export.test.ts` and `export.sample.test.ts`.

| Fix | Break | Caught by |
|---|---|---|
| S1 | "Add the status ... to the workflow" without the workflow name (`score.ts`) | the S1 sample assertion, and both file tests (3 failed) |
| S1 | `name: ''` for the thing name | S1 unit test, S1 sample assertion, backlog file test (3) |
| S1 | `issueTypes: []` | S1 unit test, S1 sample assertion, backlog file test (3) |
| S2 | no site row (`return` before it) | 2 unit tests, the S2 sample test, backlog file test, the count test (5) |
| S2 | the site row helps all projects, set aside too | 2 unit tests, S2 sample test, backlog file test, "lists no project that is set aside" (5) |
| S3 (B1) | a multi-line `import { ISSUE_TYPES } from '@/lib/jira/template'` in `export.ts` | "needs nothing but ./types" (1); before the fix it passed |
| S4 (B9) | `helped` treats only Incompatible as set aside | the S4 test (1); before the fix nothing failed |
| S4 | `live` treats only Not assessed as set aside | S4 test, 2 other unit tests, gaps file test (4) |
| M1 | the old first-character-only guard pattern | the M1 white-space test (1) |
| M2 | `noThing = false` | the M2 test (1) |
| M3 | blank count for the site | M3/M5 test and gaps file test (2) |
| M5 | `site site` again | M3/M5 test and gaps file test (2) |
| M5 | the old G wording | both file tests (2) |

### For the reviewer

- The backlog now has 13 rows (the 12 plus the site row). The "helped add up to the Remediable projects" check excludes the site row.
- A non-absorbed gap with no thing is reported in `gaps.csv` but still has no row in the backlog, since a row needs a thing. Only the unusual screen case can do that.
