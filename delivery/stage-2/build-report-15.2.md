# Build report 15.2: the acceptance sheet (HTML)

Branch `build/15.2`, built on `a4c2dd2` (15.1 merged into `codex/stage-1-and-wp11`). Packet: [packet-15-acceptance.md](packet-15-acceptance.md), section 6, the 15.2 part of section 7, cases H01 to H11, and the section 8 answers that bear on the sheet (S18, S19, N13, Minor 1). No new dependency.

## What was built

- **`npm run accept:sheet -- --from <json file> --out <folder>`** (`scripts/accept-sheet.mjs`). The steps run in this order:
  1. It checks `JIRA_SITE_URL` (`jiraSiteUrl`).
  2. It needs `--out` to be a folder that exists.
  3. It reads the JSON's bytes and decodes them as strict UTF-8.
  4. It checks the JSON (`parseOutput`).
  5. It computes the SHA-256 of the bytes as hex.
  6. It names the file `acceptance-<extractId>-<checkedAt as yyyyMMddTHHmmssZ>.html`.
  7. It refuses through 15.1's own rule (see deviation 2), renders, and writes once with mode 600 and flag `wx`.

  On any refusal it writes nothing and exits 1. The console prints the path written, the result and the first 12 characters of the hash, never a field value.
- **`lib/acceptance/sheet.ts`**:
  - `renderSheet(output, { jsonSha256, jiraSiteUrl? })` is pure. It imports only `./rules` (for `DEFERRED_REASONS`) and `./types`, and no Node module.
  - `escapeHtml` is the one escape for `&`, `<`, `>`, `"` and `'`. Text gets into the page only through `t()`, which calls it.
  - `el()` makes every element, and gives every `<td>` and `<th>` `style="mso-number-format:'\@'"`. It is the only place that does.
  - `parseOutput` checks the JSON (H05). `jiraSiteUrl` and `sheetFileName` are the other helpers. `RESULT_WORDS`, `EXCEPTION_WORDS`, `STEPS` and the sign-off labels are constants.
- **The page.**
  - The head holds only a charset, the CSP of 6.3 (written exactly), a viewport, the title and one `<style>`. There is no script, form field, image or external resource.
  - The body holds nine `<table>`s and nothing else: Summary, Counts, Differences, Left out on purpose, Not checked, Deferred, Not applicable, Changed since the sync, and For you to check.
  - Each table has a title row and a column row in `thead`, and one `tfoot` row. That row holds the result in words, every sync run (project and run id) and the first 12 characters of the SHA-256.
  - Every body row starts with "Row n". An empty section has one row, "None found".
  - Every section after the Summary starts on a new page. Rows are not split across pages, and the boxes to fill in are empty cells at least 12 mm high. Values wrap with `overflow-wrap: anywhere`.
  - Columns have fixed widths (`<colgroup>`, `table-layout: fixed`), so a narrow column is never squeezed to a letter a line.
- **Values keep their kind.** A value is shown with a class for its kind:
  - `no value` for null, and `empty text` for `""`;
  - `yes` or `no` for a boolean;
  - numbers as they are;
  - one line for each item of a list, and `none` for an empty list.

  So the test reader can give back exactly the JSON value. A difference of null against `""` stays visible on paper too.
- **The Summary** holds:
  - the result in words, and the result string as the JSON gives it;
  - for `pass with exceptions`, one sentence for each kind of exception there is. For deferred items this is exactly "Passed with exceptions: some checks cannot be made yet. See Deferred.";
  - checked at, the projects, each sync run (project, run id, started at), the extract, the seed and the three totals;
  - how many rows each section has;
  - the real-data warning and the five steps of 6.1;
  - empty Name, Date, Decision and Signature boxes for the pilot user and for the product owner.
- **Differences** lists each field row, then each count whose state is `different`: record `count`, key the count's name, field `ids`, the source column showing what is missing from the app, and the app column showing what is extra. Its number of rows is therefore `totals.different`, and the Summary says so. Each row has an empty Agreed action box.
- **For you to check** gives each `forReview` record with the app's values, where to look in Jira, and empty Matches? and Comment boxes. With `JIRA_SITE_URL` set, a key matching `^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]*$` gets a link with the address written out, so it can be read on paper. Any other key, and every key without the setting, prints as "<key>: open it in Jira".
- `lib/acceptance/test-sheet.ts` (a test helper, kept out of A21's walk like `test-book.ts`) holds:
  - `readSheet(html)`: a small parser that reads only the tags and attributes this writer makes, undoes the five escapes, and throws on any other character reference or markup;
  - made-up outputs: a failing one with something of every kind, a passing one, and one with only deferred items.
- `lib/acceptance/sheet.test.ts`: 36 tests, each case named by its id (H01 to H11), plus purity, the file name, the steps and the command end to end.
- Also changed:
  - `package.json` (`accept:sheet`);
  - `.env.example` (`JIRA_SITE_URL=`, commented as unset by default);
  - README (the command, the real-data warning, outside the repository, the signed sheet back to the product owner, printed and not opened in Excel);
  - `lib/data/bundle.test.ts`: the built chunks may not hold `mso-number-format`, the `owner-pts` reason text or `JIRA_POINTS_PER_HOUR`. That test passed after `npm run build`.

## Checks done on the JSON (H05)

Each refusal names the key at fault, never its value, and ends "Nothing was written."

- **Format.** `format` must be exactly `1`. It is checked first, so a later format is named as such and not as a missing key.
- **Keys.** Every key of the section 4 contract must be there, at every level, and nothing else.
- **Types.**
  - Texts are texts. Counts and totals are whole numbers, 0 or more.
  - A value is a string, a finite number, a boolean, null or a list of strings.
  - `result` is one of the four strings. A count's `state` is `match` or `different`, and a field's `state` is `different`.
- **Deferred items.** The `deferred` reason must be in `DEFERRED_REASONS`, and its `why` and `until` must be that reason's own words.
- **Time and extract id.** `checkedAt` must be a UTC instant, because the file name needs it. `extractId` may hold only `[A-Za-z0-9._-]` and must start with a letter or digit, because it goes into the file name.
- **Counts.** A count's `state` must agree with its missing and extra lists.
- **Totals.** `totals.different` must equal the field rows plus the different counts, as 15.1 works it out. `records` and `fieldsCompared` include matches, so the rows cannot check them.
- **The result against the rows.** A `pass` with any difference, check not made or exception is refused. So is a `pass with exceptions` with a difference or check not made, or with no exception at all. A failure can therefore never be printed as a pass, even from an edited JSON.

## Deviations, with reasons

1. **`renderSheet`'s `meta` has a second, optional field, `jiraSiteUrl`.** The packet gives `meta: { jsonSha256 }`. The function must stay pure, so it cannot read the environment. The command checks `JIRA_SITE_URL` and passes it in, and `renderSheet` checks it again and throws on a bad one, so no caller can make a link to an unchecked site. It also refuses a `jsonSha256` that is not 64 lower-case hex characters.
2. **The `--out` refusal reuses 15.1's rule.** `jsonRefusal`'s body became `outputRefusal(file, root, words, platform)` in `paths.ts`, and `jsonRefusal` now calls it with the JSON's words, unchanged, so A20 passes untouched. The sheet calls the same function with its own words, on the sheet's full path. The checks are therefore the same: the real folder through `realpathSync.native` (links and 8.3 names), letter case ignored on Windows, the git root or else the app folder, and a file that already exists (even as a broken link). The command also requires `--out` to be a folder that exists.
3. **Strict JSON checks beyond the three in H05.** H05 names an unknown format, a missing key and totals that do not match. The sheet also refuses unknown keys, a deferred item whose words differ from `DEFERRED_REASONS`, a result the rows do not allow, and an extract id unsafe for a file name. The strictest of these is the `DEFERRED_REASONS` wording: a JSON made before a change to that wording would be refused. See "For the reviewer".
4. **Count differences are also listed under Differences**, after the field rows, each with an Agreed action box. Step 3 asks for an action for each difference, and `totals.different` counts them. They remain in Counts with both figures.
5. **The print-check input.** The 15.1 report's sample JSON has two placeholder rows ("... 74 more count rows ..." and "... 19 more records"), which are not rows of the contract, and the sheet rightly refuses them. The print check uses the sample without them. A second made-up JSON built from it (80 count rows, 20 records to check, `JIRA_SITE_URL=https://jira.example.com`) shows tables running over several pages.
6. **Record kinds are shown as the JSON names them** (`workItem`, `ptsRequest`), not translated, so the printed sheet matches the JSON exactly. The section titles, states and result words are in plain words.
7. **The footer shows each run as "<project> <run id>"**. The packet asks for the run ids; the project is added so a page with several projects can be read.

## Break list (each broken on purpose with one line, a test failed, then restored)

Run with `b152-break.mjs` in the orchestrator scratch folder. It writes one line, runs `lib/acceptance/sheet.test.ts`, records what failed and restores the file. The tree was unchanged afterwards. In the first pass, the `--out` break let the H07 test write a sheet into the app folder. That made the later breaks fail H07 as well, so I removed the file and ran those breaks again one at a time; their results are below. H07 now removes such a sheet itself (`onTestFinished`), and a second run of that break left nothing behind.

| # | Guard | One-line break | Tests that failed |
|---|---|---|---|
| 1 | `escapeHtml` | `return text;` | 20: H01, H02, H04, H06, H08, H09, H10, H11, steps |
| 2 | Text format on every cell | `el`: the format only for `th` | H04 (6), H06 |
| 3 | The CSP | the CSP `<meta>` line written as `''` | H06 |
| 4 | No `<script` | `'<body>'` to `'<body><script></script>'` | H06, H10 (content outside a table) |
| 5 | Footer on every table | `table()`: `foot(width)` left out | H02, H10 |
| 6 | Footer hash, 12 characters | `hash.slice(0, 12)` to `slice(0, 8)` | H10 |
| 7 | Footer repeats on each page (CSS) | `tfoot { display: table-footer-group; }` to `tfoot { }` | H10 |
| 8 | Every row numbered | ``Row ${i + 1}`` to ``Row ${i}`` | H01, H10 |
| 9 | H05 unknown format | `data.format !== 1` to `=== 'never'` | H05 (the function and the command) |
| 10 | H05 missing key | the missing-key refusal behind `if (false)` | H05 |
| 11 | H05 totals | the totals test behind `false &&` | H05 (the function and the command) |
| 12 | `--out` inside the repository | accept-sheet.mjs: `if (false) fail(refusal)` | H07 |
| 13 | Existing sheet | paths.ts: `if (false) return words.exists` | H07 |
| 14 | `JIRA_SITE_URL` pattern | `SITE_URL_PATTERN` to `/^https?:\/\/.+$/` | H09 (the function and the command) |
| 15 | Key pattern | `if (siteUrl && KEY_PATTERN.test(key))` to `if (siteUrl)` | H09 |
| 16 | Blank sign-off cells | the sign-off rows given `t('accept')` | H08 |
| 17 | Blank Matches?, Comment, Agreed action | the box cells given `t('Yes')` | H08 |
| 18 | Failure never reads like a pass (words) | `fail.short` `'Failed'` to `'Passed'` | H02 (2) |
| 19 | Failure never printed as a pass (JSON) | the `pass` consistency refusal behind `false &&` | H02 |
| 20 | The deferred sentence | `if (o.result === 'pass with exceptions')` to `if (false)` | H11 |

## Print check

Each sheet was rendered by the command, printed to A4 PDF with Chrome headless (`--print-to-pdf --no-pdf-header-footer`), and printed again through Playwright with print media (PDF and a full-page PNG), with the installed Chrome. All files are in the orchestrator scratch folder:

- The sample (the 15.1 report's JSON without its placeholders): `b152-print-out.pdf` (10 pages) and `b152-print-out.png`.
- The larger made-up sheet: `b152-print-out-big.pdf` (21 pages) and `b152-print-out-big.png`.

Results:

- I read every page of both PDFs from the Chrome print. The footer row ("Passed with exceptions · Sync runs: DEMO 71351511-… · JSON SHA-256 1abc03d233a8", or `659df5cd2ac8` for the larger sheet) is at the foot of every page. That includes the second page of the Summary, pages 2 to 4 of Counts and every page of For you to check.
- The header rows repeat at the top of every page.
- Each section starts on a new page, no row is split, and the sign-off boxes are empty and tall enough to write in.
- I read the final Playwright PDF of the sample again, after the last change to the column widths, and it shows the same.

## Checks

- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npm run build`, alone: clean. `lib/data/bundle.test.ts` "the built browser bundle" passes on its output.
- `lib/acceptance` without a database: 79 tests pass, and the database files skip.
- The full suite after committing: see the hand-off.

## For the reviewer

- **The strict `DEFERRED_REASONS` wording check (deviation 3).** It keeps the "Until" text on the sheet equal to `rules.ts`, as H11 asks. The cost is that a JSON made before a wording change cannot be printed. The alternative is to print the JSON's own words and check only the reason id; that is a one-line change.
- **A result the rows do not allow is refused, not printed.** I think this is right for a document people sign. Note that `run the sync and try again` and `fail` are not checked against the rows. The sheet cannot recompute the 10% share, and `fail` is always safe to print.
- **`readSheet` is a test reader.** It parses the writer's own output with a small tokenizer. It is deliberately strict (any other tag form, attribute form or character reference throws), so a change in the writer's markup shows up as a reader failure, not a silent pass.
- **Excel's own behaviour is not tested** (6.3). H04 checks the markup only. The README says the sheet is for printing.
- **Breaks to the `--out` guard.** The H07 test points `--out` at the app folder. When the guard breaks, the test would write a sheet there, so it removes one from the app folder and from `lib/` when it finishes.
- **No real Jira, PTS or site.** Every value in the tests and the print check is made up; the host name is `jira.example.com`. No test makes a network call, and every file the tests write is under the OS temp folder.

## After the review

The review is [review-15.2.md](review-15.2.md): ready to merge, no must-fix, four should-fixes and five nits. The orchestrator decided S1 to S4. All four are fixed on `build/15.2`, and so are nits N1, N3, N4 and N5.

### Should fix

| # | Finding | Fix | Tests |
|---|---|---|---|
| S1 | "None found: 1 row" on the Summary could be read as one item found | An empty section now reads "None found (the section is 1 row long)" (`NONE_FOUND_SUMMARY`). A section with rows keeps "n rows" | H01 and H03, which also check that the words are never a bare count beside "None found" |
| S2 | The strict `DEFERRED_REASONS` wording check would make filed JSONs unprintable after a wording change (deviation 3) | Relaxed. The sheet prints the JSON's own why and until, and checks only that the reason is one of `DEFERRED_REASONS`' ids. Deviation 3 above no longer includes the wording check | H05 (an unknown reason id is still refused). H11, new test: other words are printed as the JSON gives them |
| S3 | A `run the sync and try again` sheet still asked for a decision and signatures | Orchestrator's decision, which the product owner can change. For that result the Summary has no name, date, decision or signature boxes. One row reads "Do not sign: the check did not compare the data. Run the sync and the check again." (`DO_NOT_SIGN`). Every other section stays. Recorded in packet 15, section 8, under the answers at build | New test: the stopped sheet has the Do-not-sign row and no sign-off boxes; the other three results keep all eight |
| S4 | Neither `wx` nor mode 600 was tested | Two command tests. (1) Mode 600 on POSIX, skipped on Windows (the README says Windows ignores the mode). (2) The race: a `--import` preload hides an existing sheet from the existence checks, as if it appeared between the check and the write. The `wx` write must then refuse and leave that file as it was. The command now reports `EEXIST` with the "already in the --out folder" words | Both tests write only under the OS temp folder |

### Nits

- **Taken:**
  - **N1.** `checkedAt` must name a real time. 31 February, hour 24 and minute 60 are refused, and 29 February 2028 is allowed.
  - **N3.** H01 also reads the `field` (`ids`) and `state` cells of the count rows under Differences.
  - **N4.** `renderSheet` with a result outside the four throws a `SheetRefusal`.
  - **N5.** An `--out` that names a file says "The --out path is a file, not a folder."
- **Left as it is:**
  - **N2**, a `pass` with nothing compared. The packet's rule ("an empty source is never a pass") is enforced by 15.1, which lists an empty source as not checked. Section 6 says nothing about it for the sheet.

### Breaks after the review

Run with `b152-break2.mjs`: one line each, then `lib/acceptance/sheet.test.ts`, then the file restored. The tree held only the intended edits afterwards.

| # | Guard | One-line break | Tests that failed |
|---|---|---|---|
| S1 | The none-found words | back to `'None found: 1 row'` | H01, H03 |
| S2a | Words printed as the JSON gives them | a refusal of other `until` words put back | H11 (older words) |
| S2b | Reason id checked | `reason: oneOf(...)` to `reason: str` | H05, H11 |
| S3 | No sign-off on a stopped check | the Do-not-sign branch behind `if (false)` | the stopped-sheet test |
| S4a | `wx` | `flag: 'wx'` to `'w'` | the race test |
| S4b | Mode 600 | `mode: 0o600` removed | Not seen by vitest here: the test is POSIX-only and skips on Windows. I checked the same property on Linux instead: the command, run in a `node:22-slim` container with the worktree mounted read-only, writes mode `600`, and `644` with the break |
| N1 | A real instant | `realInstant` returns `true` | H05 |
| N4 | Unknown result | the `RESULT_WORDS` check behind `if (false)` | the SheetRefusal test |
| N5 | `--out` a file | back to the missing-folder words | the `--out` file test |

### Checks after the review

See the hand-off for the full suite on `rev_152` after committing, the build, and the sample sheet printed again.
