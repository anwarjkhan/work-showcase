# Build report 2.4 (parser part): CSV parser (09.11) and component list (03.2)

Builder: Sonnet (`claude-sonnet-5-5`). Not committed, not pushed.

## What was built

All paths are under `prototypes/delivery-intelligence/`.

Task 09.11, the parser only (no feed, importer or command):

- `lib/sync/portfolio/csv.ts`: `parseCsv(bytes, { required, optional? })`. Returns `{ ok: true, rows: RawRow[], lines: number[], unknownColumns: string[] }` or `{ ok: false, error: { line, message } }`. No dependency.
- `lib/sync/portfolio/csv.test.ts`: 43 tests.

Task 03.2:

- `scripts/licences.mjs` and the npm script `licences` in `package.json`.
- `docs/third-party-components.md`, the generated output (664 components from 675 lockfile entries). Not added to CI.

## How the parser behaves

- Input is the file's bytes. A UTF-8 byte-order mark is an error (line 1). Invalid UTF-8 is an error (strict decoder). An empty file is an error.
- Rows hold strings as sent. An empty cell is null. `lines[i]` is the physical source line where `rows[i]` starts (the header is line 1), so the importer can say "file, line".
- Unknown headers are returned in `unknownColumns`, in file order. Their cells stay in the rows.
- Structure errors, each with a line: unterminated quote (the line it opened on), stray quote inside an unquoted field, text or a quote after a closing quote, bare CR, too many or too few cells, missing required header (names them), duplicate header.
- It does not throw on bad input.

## Decisions

1. **A quoted empty cell (`""`) is null**, the same as an unquoted empty cell. The spec says "Empty means null. No placeholders" and does not separate the two; the packet says "empty cells as null". Pinned by a test.
2. **A bare CR outside quotes is a structure error.** Line breaks are CRLF or LF only. CRLF inside quotes is kept as sent.
3. **A blank line is a row with one empty cell**, so it fails as "too few cells" (unless the file has one column). Only the final line break is optional. Safest reading: a blank line in the middle of an extract is a sign of damage, not something to skip.
4. **Headers match exactly** (no trimming, case-sensitive), as the spec says "exact snake_case names".
5. **Expected columns are `required` plus `optional`, and every column in the spec's tables is required.** (Corrected in round 2; the first version treated the spec's "Required: No" columns as optional headers, which was wrong.) The spec's "Required" column is about values, not headers: a missing header must not load as a column of nulls. Only `theme` is optional. The lists are exported once as `PTS_COLUMNS` in `csv.ts`; the tests import it.
6. **Whether the manifest and each extract's files should be parsed with the same column lists is left to 09.12.** The test lists are my reading of the spec tables; `theme` is optional (see 2.1 report, open question 2).

## Tests

- Parser: quoted comma, quoted line break (and physical line numbering), doubled quote, a BOM, CRLF and LF giving the same rows, trailing newline or none, unknown column, plus quoted empty cell, whitespace kept, column order, non-ASCII, `__proto__` header, header-only file, unterminated quote, stray quote, text after closing quote, bare CR, too many and too few cells, blank line, missing and duplicate headers, empty file, invalid UTF-8, and "does not throw" on odd input.
- Sample extracts: `pts-20261126-1730`, `pts-20261127-0900`, `pts-older`, `pts-mass-delete`, `pts-bad-manifest`, `pts-bad-rows` parse, with no unknown column and row counts that match their manifests. `pts-bad-structure` fails as named: `investment_requests.csv` at line 1 ("missing required header: owner_email"), `reported_status.csv` at line 3 (stray quote).

## Component list script

- Reads `package-lock.json`. The licence is the lockfile's `license` field, so output does not depend on the operating system and optional platform packages that are not installed here still appear. The installed `package.json` is read only when the lockfile has no licence and the package is not optional. No licence at all is listed as `(missing)`.
- One row per distinct name and version (664); nested copies with the same name and version are merged. The summary states the lockfile entry count (675, the project itself excluded).
- "Ships" or "development only" comes from the lockfile's `dev` flag. A package flagged `devOptional` counts as shipping (it can be needed in production as an optional package).
- Top of the file: counts by licence, then "Needs a closer look" (missing, unknown, multiple licences, then licences not on the script's permissive list), then all components. Sorted by code unit, no dates, so the output is deterministic.
- `--check` exits 1 when the file is missing or differs from a fresh render (line endings normalised), when the summary count or the table row count differs from the lockfile, or when any component or table row has a blank licence.
- The document states facts and says it is not a legal review.

Licences that need a closer look (34 components), as facts:

- Multiple licences: `jszip` 3.10.2 (MIT OR GPL-3.0-or-later; the lockfile does not flag it dev, because pptxgenjs depends on it), `pako` 1.0.11 (MIT AND Zlib), and four `@img/sharp-*` packages (Apache-2.0 AND LGPL-3.0-or-later, one also AND MIT).
- Not on the permissive list: three `@fontsource-variable/*` fonts (OFL-1.1), ten LGPL-3.0-or-later `@img/sharp-libvips-*` packages (optional, platform specific), 13 MPL-2.0 packages, `caniuse-lite` (CC-BY-4.0), `argparse` (Python-2.0, development only).
- No package has a missing or unknown licence.

## Deviations

- Paths: the packet files and the report live in the repo-level `delivery/` folder, not under the app folder, so the report is at `delivery/phase-2/build-report-2.4-parser.md`.
- `package.json` is the only existing file edited (one script line).

## Open questions

1. Which licences count as permissive is a list in `scripts/licences.mjs` (`PERMISSIVE`). Opus or the owner should confirm it.
2. The `@img/sharp-*` packages are optional and appear as shipping because the lockfile does not flag them `dev`. The static export may not include them at all. The list states the lockfile's view only.
3. Line endings: `docs/third-party-components.md` is written with LF. With `core.autocrlf=true` on Windows, git may convert it; `--check` normalises CRLF, so it still passes.

## Commands and results

Run from `prototypes/delivery-intelligence`.

| Command | Result |
|---|---|
| `npx vitest run lib/sync` | 2 files, 161 tests passed (118 existing, 43 new) |
| `npm test` | 49 files passed, 2 skipped; 800 tests passed, 20 skipped (820) |
| `npm run typecheck` | passed |
| `npm run lint` | passed (no output) |
| `npm run build` | passed |
| `node scripts/licences.mjs --check` | exit 0, up to date (664 components) |

`--check` was also tried against a hand-edited summary line and a file with a row removed: both exit 1.

`npx tsc --noEmit --erasableSyntaxOnly` (per the orchestrator note): no errors in my files. It reports 4 existing errors outside this task (`lib/data/synthetic/random.ts`, `lib/db/source.ts`, `lib/slides/compose/canvas.ts` x2), not touched.

## Round 2: fixes after the Opus review

Review: `review-2.4-parser.md` (PASS WITH NOTES). Files touched: `csv.ts`, `csv.test.ts`, `scripts/licences.mjs`, `docs/third-party-components.md`, this report. Each fix had its test written first and seen failing for the stated reason (the F1 tests failed first because `PTS_COLUMNS` did not exist).

| Finding | What changed |
|---|---|
| F1 | `PTS_COLUMNS` (and type `PtsFile`) exported from `csv.ts`, keyed by the four data files and `manifest.csv`. Every column in the spec tables is required; only `theme` (investment_requests.csv) is optional. The sample-extract tests import it. New tests: for every file and every column, a header without it is a structure error naming the column (including `forecast_end`, `parent_ref`); `theme` may be absent. |
| F2 | "ships" and "development only" replaced by "production dependency", "development dependency" and "development, or optional in production" (`devOptional`). A component listed more than once with different flags is shown once under the widest use (production, then development or optional in production, then development); the document says so, and adds "This is how npm installs the package. It does not say whether its code is in the built files." Summary lines renamed to match (108 / 8 / 548). Document regenerated. |
| F3 | Invalid UTF-8 is reported at the first bad physical line (bytes split on 0x0A, each line decoded strictly; only on the error path). Test: Latin-1 e-acute on line 4 gives line 4; the old test now asserts line 2. |
| F4 | A NUL character is a structure error naming its line, inside and outside quotes (tests for both, the quoted one after a line break). |
| F5 | `licences.mjs` compares `realpathSync(process.argv[1])` with the real path of the module. Shown with a junction made in a temporary folder outside the repository: before the fix `--check` on a stale document exited 0 through the junction and 1 by real path; after the fix both exit 1, and after regenerating both exit 0. The junction was removed with `rmdir` (the link only; the app folder and its files were untouched). |
| F6 | Added the three review assertions (short row after quoted CRLF at line 4; stray quote at line 3; `lines` [2, 4] after quoted CRLF), plus whitespace-only cell stays as sent and bare CR inside quotes is kept. |
| F7 | Cells are now cut with `text.slice` (quoted cells: slice, then `replaceAll('""', '"')` only if the cell had a doubled quote). No string is built a character at a time. This was simple and made the code shorter. I did not measure memory again and added no size limit: the 20 MB limit belongs to task 09.12 (`maxFileBytes`). |
| F8 | An empty header name is a structure error on line 1: `empty header name at column N` (first empty one). |
| F9 | "text after the closing quote of a field" gets " (the field opened on line N)" when the field opened on an earlier line. |
| F10 | The unreachable "quote after the closing quote" branch and the `quoted` flag are removed; the test is renamed "rejects a space between a closing quote and the next quote" and asserts the message. |

Not fixed: nothing. The review's three notes for packet 2.4 (interface has no place for `lines` or `unknownColumns`, `rowNumber`, file name in errors) are not parser defects and the packet's "Decided on 19 December 2026" block already covers them.

Check: I compared the new parser with the previous one on all 195,312 inputs up to 7 characters over `a , " CR LF` (two header shapes): same accept or reject and same error line on every one (messages differ only where F9 and F10 changed them).

### Round 2 results

Run from `prototypes/delivery-intelligence`, without DATABASE_URL.

| Command | Result |
|---|---|
| `npx vitest run lib/sync` | 2 files, 207 tests passed (118 existing, 89 in csv.test.ts) |
| `npm test` | 49 files passed, 2 skipped; 847 tests passed, 19 skipped (866) |
| `npm run typecheck` | passed |
| `npm run lint` | passed |
| `npm run build` | passed |
| `node scripts/licences.mjs --check` | exit 0, up to date (664 components) |

Failures seen on the way, all mine and fixed before the final runs: the first lint run rejected two function names starting with `use` (react-hooks rule), renamed to `countOf` and `lockfileUse`; the first typecheck run rejected `PTS_COLUMNS` declared with `satisfies` (property `optional` missing on some members), now typed as `Record<PtsFile, CsvColumns>`.
