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
