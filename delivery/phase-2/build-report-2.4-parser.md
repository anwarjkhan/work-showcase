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
5. **Expected columns are `required` plus `optional`.** The packet says "required headers present" and "unknown columns logged", and the spec has optional columns (`objective`, `commentary`, `forecast_end`, `theme`, node columns), so the parser needs to know both. The importer owns the per-file lists; the test file holds a copy.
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
