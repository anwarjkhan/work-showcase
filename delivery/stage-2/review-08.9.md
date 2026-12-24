# Review: 08.9, CSV exports of gaps and the fix backlog

Reviewer: an Opus instance that did not build it. Branch `build/08.9` at `5298138` (built on `f097932`). Paths are under `prototypes/delivery-intelligence/` unless shown. Database `rev_089r` only.

## Verdict

**Ready**, with four should-fix items. Nothing must be fixed before merge.

My own derivation of both files, worked from packet 08 sections 6 and 10 and `lib/estate/sample/expected.ts` before I opened `export.ts` or the CSVs, agrees with `expected-fix-backlog.csv` and `expected-gaps.csv` on every row, thing, project list, count and order. The two places where they differ are wording only: the "What to change" text, which 08.6 writes, and which the hand-worked file words differently (S1). The expected files do not just repeat the code's logic. They pin it, but they cannot check the action text on their own, and that text loses information the hand-worked backlog has.

## Checks run

| Check | Result |
|---|---|
| Full vitest, `DATABASE_URL=…/rev_089r`, `--maxWorkers=3`, from `/C/dev/...` | 122 files, 2,613 tests, all passed |
| `tsc --noEmit` | clean |
| `eslint .` | clean |
| `git status` after the breaks | clean |

## Independent derivation

### Set-aside rule

Packet section 10 says "a row helps the projects that use the thing and are not set aside". Section 6 sets a project aside through the project rules, so set aside means class Incompatible or Not assessed. `expected.ts` also lists WOAD (`extra-type-issues`) under O's `setAside`. That only affects a Conformant configuration, which has no gaps, so it changes neither file. Projects not set aside: 60 − 8 − 5 = 47 (22 Remediable + 7 Mappable + 18 Conformant).

### Fix backlog (all 12 rows)

Each thing comes from section 10's table applied to the gaps in `EXPECTED_CONFIGS`. "Helps" is the projects of the configuration on that thing, not set aside. Order: most helped first. Within a tie, I ordered rows by their first project key, the rule the builder states. The packet leaves the tie order open.

| # | Thing | Config | Fixes | Helps |
|---|---|---|---|---|
| 1 | workflow scheme `ws:D:2` | D | 2: In review missing; extra In progress > In test | ANISE, BASIL |
| 2 | workflow scheme `ws:E:1` | E | 1: In review in category done | CLOVER, DILL |
| 3 | field scheme `fs:G:1` | G | 1: wrong kind | HEATH, IRIS |
| 4 | field scheme `fs:H:1` | H | 1: missing (Deliverable IDs only similar) | JASMINE, KALE |
| 5 | field context `context:deliverableId:Tech Deliverable` | J | 1: no Epic in the context | MINT, NETTLE |
| 6 | screen `screen:K:1:tech-deliverable:edit` | K | 1: Governance Mode Advice on no screen | ORACH, PANSY |
| 7 | issue type scheme `its:L:1` | L | 1: Evidence missing | QUINCE, RUE |
| 8 | workflow scheme `ws:M:1` | M | 1: global Reset | SAGE, TARRAGON |
| 9 | field context `context:riskTier:Any issue type without T4` | N | 1: no option T4 | UMBEL, VERBENA |
| 10 | workflow scheme `ws:D:1` | D | 2: the same two as row 1 | YARROW, ZINNIA |
| 11 | field scheme `fs:I:1` | I | 1: ambiguous | LOVAGE |
| 12 | field scheme `fs:P:1` | P | 1: two exact names | YUCCA |

- **Configuration D (E28):** one configuration, two workflow schemes. That gives two rows, rows 1 and 10, and each row carries both gaps.
- **C and F:** absorbed, so no thing and no row.
- **Helped counts:** 10 × 2 + 2 × 1 = 22, which equals the Remediable count in `EXPECTED_CLASS_COUNTS`. Each Remediable project appears exactly once.
- **Comparison:** `expected-fix-backlog.csv` matches the table above on ranks, kinds, locators, configurations, fix counts, keys and names. The hand-worked `EXPECTED_BACKLOG` uses letter order for ties, and its own comment says that order is only the file's. So the order differs from that list but not from the packet.

### gaps.csv (configuration order and six rows of different kinds)

Configurations are ordered by projects not set aside: D (4), then F and C (3 each; ELDER comes before TANSY). The two-project configurations follow by first key: E, G, H, J, K, L, M, N. Last come I and P (1 each). A, B and O have no gap. The warning row goes first and the 6 usage rows last. That makes 1 + 14 + 6 = 21 rows plus a header, and the file has 22 lines.

| Kind | My row (cfg, class, dim, kind, item, types, found, things, n, keys) | File |
|---|---|---|
| warning | –, –, site, warning, duplicate-field-name, –, –, site, no projects | same |
| missing | D, remediable, workflows, missing, In review, Story; New Feature; Improvement, –, ws:D:2; ws:D:1, 4, ANISE; BASIL; YARROW; ZINNIA | same |
| wrong | E, remediable, workflows, wrong, In review, Story; New Feature; Improvement, In review, ws:E:1, 2, CLOVER; DILL | same |
| absorbed | C, mappable, workflows, absorbed, In review, Delivery types, Peer Review, –, 3, TANSY; TEASEL; THYME (VETCH set aside) | same |
| ambiguous | I, remediable, fields, ambiguous, Deliverable ID, Tech Deliverable; Epic, the two names, fs:I:1, 1, LOVAGE | same |
| screens | K, remediable, screens, missing, Governance Mode Advice, Tech Deliverable, –, edit screen, 2, ORACH; PANSY | same |
| low-usage | A, conformant, usage, low-usage, Deliverable ID, Epic, 49 of 100, –, 1, FIR | same |

The usage totals in the file (100, 100, 4, 100, 90, 104) are the ones in sample-estate.md section 7.

### Thing to change per gap (section 10 table, against `gaps.ts` and `score.ts`)

| Packet | Code | Agrees |
|---|---|---|
| Issue type → issue type scheme | `score.ts:232` | yes |
| Level, link type → site | `score.ts:253`, `:342` | yes |
| Duplicate name → site | `score.ts:285`: a field with two exact names goes to the **field scheme** | **no**: see S2 |
| Status or transition → workflow scheme | `score.ts:416` | yes |
| Field missing, wrong kind, ambiguous or limited to other types → field scheme | `score.ts:284-301` | yes |
| Missing option or issue type → the context the project uses, or the field when it has none | `score.ts:306`, `:320`; `gaps.ts:58-61` | yes |
| Screen gap → the edit screen of that issue type | `gaps.ts:63-69` (`editScreenId`) | yes |

One gap per problem across issue types: `gaps.ts:24-40` groups by dimension, kind, item and problem, and the files show one row each for D, N and the others. A transition is named by its two ends: `In progress > In test`, `any status > Ideation & Requirements`. Correct.

## Must fix

None.

## Should fix

**S1. The fix text in the backlog loses which workflow and which transition, and no test checks its content.**
- **What is missing.** `fix-backlog.csv` row 1 says "Add the status In review to the workflow, with its transitions." The thing is a workflow scheme. That scheme maps several workflows, and the backlog has no item or issue-type column (`export.ts:206`), so an admin cannot tell which workflow to change. Row 8 says "Remove the transition to Ideation & Requirements that can be made from any status" without naming Reset or PDLC. The hand-worked `EXPECTED_BACKLOG` (`expected.ts:364-375`) names "the Delivery workflow", "Reset" and "the PDLC workflow". The action text comes from `score.ts:434`, `:461` and `:484` (08.6).
- **Is it acceptable that the wording has no independent check?** Partly. The byte-for-byte files do pin the wording (break B6 was caught), so the wording cannot drift silently. What they cannot show is that the wording is right, and here it is not complete.
- **Fix.** Add "Items" and "Issue types" columns to the backlog, built from the gaps that name the thing. Or put the workflow name in the workflow actions (an 08.6 change). Then add one assertion that each workflow-scheme row names its workflow, as the hand-worked file does.
- **Decision 5 (kind and id only).** Same ruling. The `scheme` table holds a name (`lib/db/schema/estate.ts:167`, nullable). A "Thing name" column, left empty where there is no name, costs little and makes the id usable.

**S2. "A duplicate name, the site" (section 10) has no effect anywhere.**
- **Case P (E45).** P's gap is two fields named exactly Deliverable ID. `score.ts:285` sends it to the field scheme, and `expected.ts:375` agrees.
- **The site warning.** The site-wide duplicate is a warning, not a gap, so it has no target and no backlog row (builder decision 2).
- **Why it matters.** Section 5 says that until the duplicate is fixed the sync cannot read even a Conformant project. That makes it the change that helps the most projects (47), yet it is missing from the backlog.
- **The packet should decide.** Either add one `site` row for each site warning, helping every project not set aside, or change section 10 to say that a duplicate name in a project goes to the field scheme and that site warnings appear only in gaps.csv. I lean towards the site row. The builder followed the hand-worked file, which is reasonable, so this is not the builder's defect.

**S3. The "imports only ./types" check is easy to get round.** `export.test.ts:82-84` matches only one-line `import … from '…'` statements.
- **Break B1.** I added a multi-line import of `@/lib/jira/template` to `export.ts`. It compiled, passed lint and passed all 30 tests. Prettier wraps long imports like that, so this can happen by accident.
- **Also missed.** `export … from`, `import()` and `require` are not matched either.
- **Fix.** Match `from\s*['"]`, `import\(` and `require\(` over the whole file, or add an ESLint `no-restricted-imports` override for `lib/estate/export.ts`.

**S4. In gaps.csv, a Not assessed project on a target is not tested.**
- **Break B9.** I made `Index.helped` (`export.ts:113`) treat only Incompatible as set aside. No test failed.
- **Why the existing tests miss it.** The unit test for set-aside projects (`export.test.ts:114`) checks only `backlogRows`, which uses `isSetAside` directly. In the sample, the Not assessed projects sit in A, which has no gaps, or have no configuration.
- **Why it matters.** A real scan where FOXGLOVE's configuration had a gap would list FOXGLOVE in gaps.csv.
- **Fix.** Add a gap-report test with a `not-assessed` project on a target.

## Minor

- **M1. Leading space and full-width characters.**
  - **What passes unguarded.** `guardCell` (`export.ts:75`) checks only the first character, as section 10 says. `export.test.ts:37` pins `' =x'` as left alone. A leading space, `\n`, or a full-width `＝` (U+FF1D), `＋` or `＠` also passes.
  - **Does it matter?** Excel and LibreOffice treat a cell that starts with a space as text when opening a CSV, and they do not evaluate full-width signs. I know of no bypass through them.
  - **Where it could.** An importer that trims whitespace before it parses (for example Google Sheets' "trim whitespace" option) could turn `' =x'` into a formula.
  - **Suggestion.** Guard when the first character after any leading whitespace is a trigger. It is cheap and harmless. The packet could say so.
  - **The guard is otherwise sound.** It runs before quoting, on every cell: headers, ids, short ids, counts, project names, configuration names and fix text. Break B10 showed that guarding after quoting is caught.
- **M2. A gap with no target can look like an absorbed one.**
  - **How.** At `export.ts:163`, a gap with no targets names all the configuration's live projects and shows no thing.
  - **Example.** A Remediable screen gap whose type has no `editScreenId` (`gaps.ts:66` skips it) would look like an absorbed gap in gaps.csv and would be missing from the backlog without any notice.
  - **Suggestion.** Fall back only for `kind === 'absorbed'`, or mark the row "no thing found".
- **M3. Site warning rows leave the Projects count blank** (`export.ts:153`). Section 10 says counts add up, and a blank is not a count. Write `0`, or state that the cell is blank for the site.
- **M4. Two identical names in the Found column.** P's Found cell is "Deliverable ID; Deliverable ID", which does not say which two fields. Field ids would help.
- **M5. Two wording oddities.**
  - G's action reads "a … field named Deliverable ID, in place of Deliverable ID, which has another type" (`score.ts:296`).
  - The warning's thing reads `site site` (`export.ts:120`, `:153`). `site` alone would do.

## The builder's decisions where the packet is silent

| # | Decision | Ruling | Packet change |
|---|---|---|---|
| 1 | Usage gaps in gaps.csv, with no thing | Agree. Section 4 says a usage gap "is reported as a gap" | Say it in section 10 |
| 2 | Site warnings in gaps.csv, first, and not in the backlog | Agree that they belong in gaps.csv (section 5 says "in the gap report"). Their absence from the backlog is S2 | Yes, see S2 |
| 3 | An absorbed gap names the configuration's live projects | Agree. See M2 for the fallback | No |
| 4 | Byte order mark | Agree. It is still UTF-8, and Excel needs it | Optional: "UTF-8 with BOM" |
| 5 | Kind and id only | Disagree in part: add the name where one is stored (S1) | No |
| 6 | No command-line export | Agree. Section 8 gives `estate:scan` no export option, so it is for 08.10 or the packet | 08.10 may add `--export DIR` |
| 7 | E34's HAZEL is in A, which has no gap, so the sample's exports never show it | Agree. The constructed tests cover each character and a name in the middle of a list. Making HAZEL visible would mean changing the hand-worked sample | Note on E34 that it is tested on a constructed assessment |

## Counts and percentages

- **Counts match the keys.** Every Projects and Projects helped cell equals the number of keys beside it.
- **Backlog sum.** The helped counts sum to 22, the Remediable count.
- **Gap report sum.** The configuration-gap rows of each configuration name only its projects that are not set aside: D 4, C 3 of 4, and so on.
- **Percentages.** The exports contain none.

## Static app

`export.ts` imports only `import type … from './types'` (line 10). The import is type-only, so nothing is pulled in at run time. The database reader is separate (`export-load.ts`). The check that enforces this is weak (S3).

## Breaks

Each break was one line or one replacement that still compiled. I ran `export.test.ts` and `export.sample.test.ts` with the database after each one and restored the file with `git checkout` afterwards. `git status` was clean at the end.

| # | Break | File | Caught by |
|---|---|---|---|
| B1 | Add a multi-line `import { ISSUE_TYPES } from '@/lib/jira/template'` | export.ts:10 | **Nothing (S3)** |
| B2 | `csvCell` without `guardCell` | export.ts:84 | 9 tests (E34 per character, names) |
| B3 | An absorbed gap names set-aside projects too | export.ts:155 | 2 unit tests and gaps.csv file test |
| B4 | No first-key tie-break in the backlog | export.ts:243 | fix-backlog.csv file test |
| B5 | Usage rows ordered by scan position, not key | export.ts:179 | gaps.csv file test |
| B6 | Action "Add the status …" without "with its transitions" | score.ts:434 | Both file tests |
| B7 | Field-context target becomes the field scheme | gaps.ts:61 | Both file tests and the backlog row test |
| B8 | Things in a gap row ordered by kind and id, not first project | export.ts:173 | gaps.csv file test |
| B9 | `helped` treats only Incompatible as set aside | export.ts:113 | **Nothing (S4)** |
| B10 | Guard applied after quoting | export.ts:84 | 9 tests |
| B11 | Backlog fixes joined by `; ` instead of ` \| ` | export.ts:257 | fix-backlog.csv file test |
