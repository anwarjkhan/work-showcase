# Review 2.4 (parser part): CSV parser (09.11) and component list (03.2)

Reviewer: Opus, independent (did not build it). Reviewed `git diff phase-2-read-sync HEAD` on `build/09.11` against `packet-2.4-csv-importer.md`, the spec's "PTS CSV feed" section, the 2.1 row checkers and sample extracts, and the 03.2 row of the extensions plan. No file changed except this one. Paths are under `prototypes/delivery-intelligence/` unless they start with `delivery/`.

## Verdict: PASS WITH NOTES

The parser splits CSV correctly. It agreed with a reference parser I wrote separately on all 976,562 short inputs tried: same rows, same nulls, same line numbers, same accept or reject. The licence data is also right: 675 lockfile entries, 664 distinct components, no blanks, and all 510 installed packages declare the licence listed.

**Three things must be fixed before merging**, all small: an absent column loads as null with no signal (F1), the component list says things ship that do not, and the reverse (F2), and the wrong line is given for bad UTF-8 (F3). F4 and F5 are one-line fixes worth making in the same edit.

## Findings, ranked

### Must fix before merging

**F1 (major). A column missing from the extract loads as null, with no error and no log entry.** The column lists at `lib/sync/portfolio/csv.test.ts:189-201` treat every column the spec marks "Required: No" as an optional *header*, and `parseCsv` (`csv.ts:143-147`) does not say when an optional header is absent. The lists sit in the test today, but build report decision 5 presents them as the reading of the spec, so 09.12 will copy them.

Concrete inputs, run through the parser and then the 2.1 checkers:

- `reported_status.csv` without `forecast_end`: `ok: true`, `unknownColumns: []`, the row passes with `forecastEnd: null`. Packet step 6 would then blank `reported_forecast_end` on every target.
- `portfolio_nodes.csv` without `parent_ref`: every node passes with `parentRef: null`, so the hierarchy goes flat.
- The same applies to `objective`, `planned_start`, `planned_end`, and `commentary` on green rows. A misspelt header (`forecast_ends`) does the same and leaves only an unknown-column log line.

The spec says "One header row with the exact snake_case names below". Its "Required" column is about values: it marks `approved_on` "When approved" and `commentary` "When red or amber", yet the lists require the first header and not the second.

Smallest fix: make every column in the spec tables `required`, leaving only `theme` optional, and correct decision 5. I tried this on a scratch copy: all 43 tests still pass, because every sample extract has the full headers. Better still, export the lists from `csv.ts` so that 09.12 and the tests share one copy. The packet's "required headers present" should say the same.

**F2 (major, 03.2). The "Use" column and the "Shipping: 116" count are not facts about the product.** `scripts/licences.mjs:51` and `:76` label everything not flagged `dev` as "ships". Three ways this is wrong in `docs/third-party-components.md`:

- `@playwright/test`, `playwright`, `playwright-core`, `@types/pg`, `@types/react` and `csstype` are listed as "ships" (lines 253, 305, 306, 392, 629, 630). Three of them are direct `devDependencies`. The lockfile flags them `devOptional`, and the document never mentions that flag.
- All 14 LGPL rows (`@img/sharp-*`) are listed as "ships". The product is a static export (`next.config.ts:22`), and the built `out/` holds no native or WebAssembly file and no mention of `sharp-libvips`. An InfoSec or legal reader would take this as LGPL code being distributed.
- `tailwindcss` is listed as "development only" (line 697), yet its base styles and `--tw-*` variables are in the CSS in `out/`.

Build report question 2 admits part of this, but the document does not.

Smallest fix: use the lockfile's own terms. Replace "ships" and "development only" with "production dependency", "development dependency" and, for `devOptional`, "development, or optional in production". Rename the two summary lines to match, and add one sentence: "This is how npm installs the package. It does not say whether its code is in the built files." Then regenerate.

**F3 (medium). Invalid UTF-8 is always reported at line 1** (`csv.ts:126-130`). Input: `a,b,c\n1,2,3\n4,5,6\ncaf\xe9,8,9\n` (Latin-1 `é` on line 4) gives `{ line: 1, message: 'file is not valid UTF-8' }`. A Windows-1252 export with one accented name is a likely real failure, and packet 2.4 requires the message to name the file and line. The test at `csv.test.ts:105` checks only the message, so it hides this.

Smallest fix: in the `catch`, decode the bytes one line at a time (split on `0x0A`, which never occurs inside a multi-byte character) and report the first line that fails. I checked this approach: it returns 4 for the input above. Add a line assertion to the test.

### Should fix (in the same edit if possible)

**F4 (medium). A NUL character passes the parser and the row checker.** `IR-1,Ti\0tle,...` parses, and `checkInvestmentRequestRow` returns `ok: true`. Postgres accepts NUL in neither `text` nor `jsonb`, so the insert into `raw.portfolio_import` will throw and stop the whole import, instead of naming a line. (Postgres behaviour is from knowledge; I did not start a database.) RFC 4180 does not allow the character. Smallest fix: a structure error in `readRecords` when `ch === '\0'`, plus a test.

**F5 (medium, 03.2). `--check` does nothing and exits 0 when the script is run through a link.** `scripts/licences.mjs:148` compares `process.argv[1]` with the real path of the module. Through a Windows junction, with the document replaced by the word `stale`, it printed nothing and exited 0; the same folder by its real path exited 1. A symlinked checkout would behave the same way. Nothing imports this file. Smallest fix: call `main()` unconditionally, or compare against `realpathSync(process.argv[1])`.

**F6 (medium). The tests do not protect line numbers after a quoted line break, or after quoted CRLF.** The code is right today, but these broken versions pass all 43 tests:

- counting both `\r` and `\n` inside quotes, so `"l1\r\nl2"` shifts every later line by one (`csv.test.ts:47` checks only the text);
- reporting a cell-count error at record index + 2 instead of the physical line;
- reporting a stray quote at the line where the row starts instead of the line it is on;
- turning a whitespace-only cell into null, and rejecting a bare CR inside quotes. Both behaviours are documented or implied, and neither is tested.

Smallest fix, three assertions:

- `a,b,c\r\n"x\r\ny",2,3\r\n4,5\r\n` fails at line 4;
- `a,b,c\n"x\ny",2 "q",3\n` fails at line 3;
- `a,b,c\r\n"x\r\ny",2,3\r\n4,5,6\r\n` gives `lines` `[2, 4]`.

### Low

- **F7. Memory use is about 26 times the file size** (`csv.ts:90`, `:109`). Appending one character at a time leaves a chain of string pieces behind every cell. Time is linear, with no quadratic case. A 20 MB file used 0.5 GB of heap, 100 MB used 2.6 GB, and 200 MB killed the process ("heap out of memory"), which is not the "never throws" the header promises. Real extracts should be far smaller. Fix: take cells with `text.slice(start, i)`, or have the 09.12 feed refuse files over a set size.
- **F8. A blank header name is accepted once.** `a,b,c,` gives `unknownColumns: ['']`, so the log names nothing; `a,b,c,,` fails with `duplicate header ""`. Fix: make an empty header name a structure error that gives the column position.
- **F9. A missing closing quote can be blamed on a later line.** `a,b,c\n"open,2,3\n1,"x, y",3\n` reports line 3, "text after the closing quote", but the fault is on line 2. Fix: when `quoteLine` differs from `line`, add "(the field opened on line N)" to the message.
- **F10. Dead branch.** "quote after the closing quote of a field" (`csv.ts:103`) cannot happen, because a quote straight after a quote is always read as a doubled quote. It never appeared in the 976,562 inputs. The test at `csv.test.ts:133` claims to cover it but tests a space. Remove the `quoted` flag and that message, and rename the test.

## For packet 2.4 before 09.12 starts (not defects in this build)

1. **The fixed interface has nowhere to put `lines` or `unknownColumns`.** `PortfolioExtract.files` holds only `RawRow[]`, and `FeedResult` with `ok: true` has no notes field. Either the CSV feed logs unknown columns itself, or the interface gains an optional field.
2. **`rowNumber` needs a definition.** Row errors and `raw.portfolio_import` store `rowNumber`. After a multi-line commentary, the row index and the file line differ. If people are to find a row by line, the interface must carry the line; if not, say "data row N, header excluded".
3. **The parser's error has no file name.** The feed must add it to `message` or `details`. Only the first structure error in a file is returned, and a quoting error on a later line is reported ahead of a missing header on line 1.

## Checked and sound

- **RFC 4180:** quoted commas, doubled quotes (`""""` gives `"`), CRLF and LF, mixed line endings, final line break or none. A space before or after a quoted cell is an error, not a guess.
- **Cell counts:** a short or long row is always an error, never padded or cut. Blank lines, including one at the end of the file, are rejected; that is strict but safe.
- **Odd headers:** `__proto__`, `constructor` and `toString` become ordinary own properties, survive JSON and object spread, and are reported as unknown. A *required* header with such a name is correctly reported missing.
- **Encodings:** a byte-order mark and UTF-16 are rejected.
- **Contract with 2.1:** raw strings, empty and `""` as null, whitespace left for the checkers. `RawRow` is a type-only import, and there is no new dependency.
- **Licence script:** output is the same without `node_modules`, the same on a second run, and holds no path, date or platform detail. Every lockfile entry has a licence, so the installed-package fallback is never used. No name and version pair has two licences.
- **`--check`** fails on an edited licence, an added lockfile entry, a blank licence and a stale file. It passes with CRLF line endings, as intended. F5 is the only false pass I found.
- **Builder's decisions 1 to 4** (quoted empty is null, bare CR is an error, blank line is an error, exact headers): accept. Decision 5: see F1. The permissive list is reasonable; it only decides what gets listed for a closer look.

## What I ran

- `npx vitest run lib/sync`: 2 files, 161 passed. `npm test`: 49 files passed, 2 skipped; 801 tests passed, 19 skipped (the build report says 800 and 20; I did not look into the difference). `npm run typecheck` and `npm run lint`: clean. I did not run `npm run build`; I read the `out/` folder already in the worktree.
- `node scripts/licences.mjs --check`: exit 0, 664 components.
- Scratch scripts, all outside the repository:
  - 27 awkward inputs through `parseCsv`;
  - every string of up to 8 characters over `a , " CR LF`, after a one-column and a two-column header, compared with my reference parser;
  - files of 2 to 200 MB for time and memory;
  - 16 broken versions of the parser against a copy of the test file (10 caught, 6 not: the five in F6 and the dead flag in F10).
- The licence facts recomputed from `package-lock.json` and compared with every installed `package.json`, plus eight attempts to make `--check` pass wrongly in a scratch copy.
- `git status` is clean apart from this file.
