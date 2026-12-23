# Fixes after review: 01.1, 04.1 and 06.1

Fixes for [review-01.1-04.1-06.1.md](review-01.1-04.1-06.1.md), on branch `fix/01-04-06` (made from `codex/stage-1-and-wp11` at `4cc26d5`). No real address, name or secret is written here: findings are named by fingerprint and file.

## 01.1 Repository scan

| Finding | What changed |
|---|---|
| Must 1: the report was a finding short | The line behind `url-password 523742fde9a6` (`lib/estate/env.test.ts`, commit `0454721`, local branches `build/08.4` to `build/08.6`) was read: the user, password and database in it are plainly invented words from a test that proves a database address is never repeated. It is allowed, for that file only. The report has the new counts, the commit and the branches |
| Should 1: an entry was accepted anywhere, in any case | Every entry in `repo-scan.allow.json` now lists `paths` (patterns: `**` crosses folders, `*` does not, case counts). An entry with no paths accepts nothing and is reported as unused. Secrets are fingerprinted as written, without lower-casing; only addresses, names and terms ignore case. The container password is accepted only in the CI workflow, the env example, `drizzle.config.ts`, `scripts/db.mjs`, `docker-compose.yml` and the build reports that quote it. Six invented-marker fingerprints changed because of the case rule, and were checked by eye. The same content saved as two files is now seen under both paths (it was seen once) |
| Should 2: office files | Word runs are joined (each xml part is also searched with its tags removed). Embedded office files are opened, to depth 3. Every part that is not text is listed as `file!part`. `.xlsm`, `.xltx`, `.xltm`, `.docm`, `.dotx`, `.dotm`, `.pptm`, `.potx` and `.potm` are unpacked. A damaged or LFS-pointer file is listed as unread and the scan goes on |
| Should 3: lower-case drive letters | `c:\Users\...` is found. A value made only of dots, such as `/Users/...` in prose, is not a name (this had made the review report itself a finding) |
| Should 4: untested parts | Tests plant an xlsx, a docx, a pptx with an embedded workbook, a damaged xlsx and a commit author, in a throwaway repository |
| Should 5: limits | Added to the report and the script header: untracked and ignored files, dangling objects and reflogs are not scanned, so the move must be a clone or a push |
| Minor | Report table has a fingerprint column; row 2 says the home-folder name is the owner's own computer account name; "history only" now reads "not on this branch"; the header says `--all` includes remote-tracking refs; report's "Limits" names the shapes not searched (`PASS=`, `PWD=`, `*_KEY=`, unquoted YAML, phone numbers without `+`, annotated tags, notes, ref names). These are not fixed in the scanner |

## 04.1 Rules inventory

| Finding | What changed |
|---|---|
| Must 1: DQ8 meant two things | DQ8 stays with the portfolio import (two requests claim one target). The Jira normaliser's unknown issue type is now **DQ12** (`normalise/work.ts`, `normalise/types.ts`, `normalise.must-fix.test.ts`, `delivery/phase-2/normaliser-cases.md`). A search of the whole repository for `DQ8` found no other use in the app or a fixture (`sandbox-book.expected.json` holds no DQ8). Two historical build reports (`build-report-2.3-normaliser-fixes.md`, M9, and `build-report-2.4.md`) still say DQ8 for what was then true: left as they were |
| Must 2: DQ9 to DQ12 missing | Listed, each linked to the file that raises it. The header counts are now 12 data-quality checks |
| Must 3: test could not see new codes | `DATA_QUALITY_CODES` is exported beside the type, and the type is taken from it. The test goes over that list, and fails if a code has no row, or a row has no code. R codes were already read from the code (`RULES`) and tested both ways |
| Should 1: weak check | The linked file must raise the code with a message from the list in the test (`finding('DQn'` or `code: 'DQn'`, then the message), and the inventory description must match a phrase for it. The list is typed `Record<DataQualityCode, ...>`, so a new code needs an entry |
| Should 2: R5 | Now "reported Green, or has no reported status", and tested against `reportedRag === null` |
| Should 3: judgements | Added "Other judgements": the executive timeline order (weights 4, 2, 1) and the move-back suggestion. `engine/constants.ts` is named and linked, with the forecast gates (28 days, 25%, 5 items), and the three zero-day tolerances in `thresholds.ts` are named |
| Minor | "As of" gives the commit; one line says DQ6 and R10 test one condition at load and at run time |

Not done: the governance checks G1 to G7 are still only under "Limits on agents" (the review's third bullet under "Some judgements" was not in the list of items to fix).

## 06.1 Governance templates

- "R1" in Affects is "release R1 (not detection rule R1)".
- The data-quality count is all DQ codes, after the first sync and import. It names where they are: saved with each sync run and import run. No screen shows them, and the sheet says so rather than naming one.
- Status surprises names the source (steering packs or PTS history) and the rule (last status before the meeting Green, Red at the meeting or the week after).
- The "no approving your own work" check names the two columns: "Does it" and "Answers for it" must hold different names on the code, threshold and data-access rows.
- Minor items: task D with fewer timings; "Deliverables covered" is 1 for B and C and blank for D; where the sheets live and who keeps the master; "Raised on" and "Raised by" columns in the decision log.

## Deliberate breaks, each restored

| One-line break | Caught by |
|---|---|
| `zipText` returns no text | office-file tests: Word runs, xlsx and embedded workbook, damaged file |
| Author scan reads nothing | "reads the author of a commit" |
| Allow list ignores paths | the path test and the no-paths test |
| Secrets lower-cased again | "keeps the case of a secret" and the path test |
| Tags not stripped | "joins text that Word split across runs" |
| Embedded files not opened | the embedded workbook test |
| A damaged file stops the scan | four office-file tests |
| Drive letter upper-case only | "lower-case drive letter" |
| DQ8 linked to `types.ts` | DQ8 row test |
| DQ2 given DQ8's description | DQ2 row test |
| `'DQ13'` added to the type | "lists no data-quality check that does not exist" and the DQ13 row test |
| R5 no-status wording removed | R5 test |
| Unknown-type finding raised as DQ8 again | the DQ12 row test and the M9 normaliser test |

## Checks

From `prototypes/delivery-intelligence`, without DATABASE_URL (database tests skip): the whole suite has 100 files passed and 5 skipped, 1,991 tests passed and 193 skipped. The scan and inventory tests: 33 in `lib/repo-scan.test.ts` (was 24), 44 in `lib/engine/inventory.test.ts` (was 37). `tsc --noEmit` and `eslint .` are clean. No build was run: no app code outside `lib/sync` changed.
