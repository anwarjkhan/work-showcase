# Review 15.2: the acceptance sheet (HTML)

Branch `build/15.2`, tip `3a71f03`, base `a4c2dd2`. An independent reviewer read the packet (sections 4, 6, 7 and 8), the build report, the whole diff and both print-check PDFs, then checked each claim against the code. All paths below are under `prototypes/delivery-intelligence/` unless they start with `delivery/`.

**Verdict: ready to merge after the orchestrator decides on S1 to S3.** There is nothing to fix before merging. Every guard the packet names holds, and when one line of it is broken a test fails. The only exceptions are the write flag and the file mode (S4).

## Checks run

| Check | Result |
|---|---|
| `npx tsc --noEmit` (in parallel with eslint) | clean |
| `npx eslint .` | clean |
| `NO_COLOR=1 npx vitest run --maxWorkers=3`, `DATABASE_URL=…/rev_152r` (fresh database) | 154 files, 3149 passed, 1 skipped, 409 s. No timeouts |
| `npm run build` (alone, after the test run) | clean. `lib/data/bundle.test.ts` "the built browser bundle" then passes on the new `out/` |
| 13 one-line breaks, each run against `lib/acceptance/sheet.test.ts` and then restored with `git checkout --` | 11 caught, 2 not caught (S4). Tree clean afterwards |
| Probes of hostile values, the four results, old wording, dates and keys (`rev152-probe.mjs`, in the scratchpad) | see below |

## Must fix

None.

## Should fix

**S1. "None found: 1 row" on the Summary can be read as one row found** (`lib/acceptance/sheet.ts:420`). The orchestrator saw this on the sample print: "Section 'Not checked': None found: 1 row". The number is right. The section is one printed row, the "None found" row, and 6.1 asks the Summary to state each section's row count so that a missing page shows. But on a signed document, "Not checked … 1 row" next to "None found" can be misread as one item not checked.
- Suggested wording: "None found (the section is 1 row long)", or "0 found; the section has 1 row".
- `sheet.test.ts:91` and `:167` would follow the change.

**S2. Deviation 3: the strict `DEFERRED_REASONS` wording check should be relaxed** (`lib/acceptance/sheet.ts:165-168`, and `:136` for the reason id).
- *Probe:* a deferred item whose `until` has other words is refused (probe 1: "does not carry the words of its reason").
- *Why it matters:* the JSON is the kept record, and the sheet is filed with it (6.1 step 5). A lost or spoiled sheet must be reprintable from its JSON at any later time. Today, any wording change in `rules.ts` makes every older JSON unprintable. Retiring a reason id does the same, for example `owner-pts` once the PTS carries the owner.
- *The check guards nothing the hash does not already guard.* A hand-edited JSON can change any other text just as easily, and the footer's SHA-256 is what ties a page to its file.
- *Recommendation:* print the JSON's own `why` and `until`. Check only that `reason` is one of the two ids the packet defines (rule 3), and that `why` and `until` are non-empty texts. If the reviewer of a later packet wants the current wording too, add it as a separate line rather than refusing.
- H11 still passes on today's JSON, because 15.1 copies the words from `DEFERRED_REASONS` (`lib/acceptance/rules.ts:36-39`).

**S3. A "run the sync and try again" sheet still asks for a decision and signatures** (`lib/acceptance/sheet.ts:423`).
- *Probe 7:* the stopped sheet has all 8 sign-off rows, offering "accept", "accept with the actions listed" or "do not accept".
- The Result row says "Stopped: … print a new sheet", and the footer of every page says "Stopped: run the sync and try again". So nothing reads like a pass, and H02 holds.
- But a check that did not compare (rule 5) cannot be accepted. Offering "accept" on it invites a signature on a non-result.
- *Recommendation:* for this one result, replace the sign-off rows with one row: "This check stopped before comparing. Do not sign: run the sync and the check again, and print a new sheet." Keep a `fail` sheet signable, because "do not accept" or "accept with the actions listed" are real decisions there.
- This is a product call, so the orchestrator should confirm it.

**S4. Neither `wx` nor mode 600 is tested** (`scripts/accept-sheet.mjs:75`).
- Break B10 (`flag: 'wx'` changed to `'w'`) and break B11 (`mode: 0o600` removed) each left all 36 tests passing.
- `wx` is defence in depth: `outputRefusal` already refuses an existing file. But it is the only thing that closes the window between the check and the write.
- *Suggestion:* a test that writes a file into the folder after the refusal check, using a hook or a stub, or at the least a static assertion on the script source. Add a POSIX-only `statSync(file).mode & 0o777 === 0o600` check, skipped on Windows, which ignores the mode as the README says.

## Nits

- **N1. Impossible times are accepted.** `checkedAt` of `2026-02-31T00:00:00Z` or `2026-12-24T24:00:00Z` passes (`sheet.ts:141,159`; probe 3), because `Date.parse` is lenient. The file name then carries an impossible date. Checking that `new Date(x).toISOString()` gives back the same instant would close it. 15.1 always writes `toISOString()`, so this matters only for an edited JSON.
- **N2. A `pass` with nothing compared is accepted.** `parseOutput` accepts `pass` with no counts, no records and `totals.records = 0` (probe 2). Rule 3 says an empty source is never a pass. 15.1 lists an empty source as not checked, so it cannot write this JSON, but one more line at `sheet.ts:174` (`o.totals.records === 0`) costs nothing.
- **N3. H01 checks only four columns of a count row under Differences** (`sheet.test.ts:82-88`): record, key, source and app. It does not read the `field` (`ids`) or `state` (`different`) cells of those rows. A changed `state` there would not be caught.
- **N4. One failure gives the generic message.** `renderSheet` called directly with a result outside the four throws a `TypeError`, not a `SheetRefusal` (`sheet.ts:245`, `:403`; probe 5). The command still says "could not be made. Nothing was written", so this only affects the wording.
- **N5. A wrong `--out` is called missing.** When `--out` names an existing file rather than a folder, the refusal says "The --out folder does not exist" (`scripts/accept-sheet.mjs:54`). "is not a folder" would be exact.

## The orchestrator's questions

1. **Is the sheet safe?** Yes.
   - **One escape.** Every text reaches the page through `t()`, which calls `escapeHtml` (`sheet.ts:35-37`, `:201`), or through `el()` attributes, which are escaped (`:207-209`). The `<title>` is escaped directly (`:493`). The only raw strings are constants: the CSP, the `<style>` and the doctype. `markup()` is not exported and is used only by `t`, `join` and `EMPTY`.
   - **Hostile values beyond H04 and H06.** I put `"'><script>x</script><a href="javascript:x">&#x3C;` into the project, run id and started-at (so into the footer), the projects, the seed, a review record kind and field name, a deferred `what` and a count's `what` and missing list (probe 4). The result:
     - no `<script`;
     - no `javascript:` href;
     - only the two real `<a>` elements;
     - the value read back exactly, footer included.
   - **Attribute contexts.** The only attributes are fixed keys, plus `href`, whose site is checked twice (`:180-184`, `:482`). The key must match `KEY_PATTERN`, and the whole href is escaped anyway. Keys with `\n`, a quote, a full-width letter or `#` get no link (probe 6). A site with a trailing newline is refused.
   - **File name.** `extractId` is limited by `FILE_SAFE` (`:143`) and `checkedAt` by `INSTANT`, so the name cannot hold a separator.
   - **Cells, CSP, no script.** Every `<td>` and `<th>` gets the text format, only in `el` (`:206`). The CSP is written exactly (`:491`). There is no script, form, image or external load; H06 also lists every tag and attribute allowed.
2. **Can a failure read like a pass?** No.
   - **The words for each result** (`sheet.ts:40-57`):
     - `fail`: "Failed: … Do not treat the app's data as checked."
     - `run the sync and try again`: "Stopped: …"
     - `pass with exceptions`: "Passed with exceptions: …", with one sentence for each kind of exception present. The deferred sentence is exactly the packet's (`:61`, `:404-406`).
     - Only `pass` says "Passed:".
   - **The same words in every footer.** The footer of every table carries the same short words.
   - **No exception sentences on a failure.** A failure with deferred items gets no "Why exceptions" row; H11 asserts this, and break B12 shows it.
   - **The JSON cannot claim a pass its rows deny.** `parseOutput` refuses a `pass` or `pass with exceptions` that its rows do not allow (`:172-175`; breaks B9 and the builder's #19).
   - **Changed since the sync alone** gives only the changed-since sentence (probe 7).
3. **Does H01 read back every row?** Yes, and it is real. `expectSheetEqualsJson` loops over `Object.entries(o)` and throws on an unknown key, so a new key in the contract fails the test until the sheet handles it (`sheet.test.ts:38-99`). For each section it loops over the JSON rows and their keys, and checks the table's row count (`Math.max(n, 1)`) and the Summary's count. My breaks each failed H01:
   - a dropped Left out row (B4);
   - a changed Changed since text (B5);
   - a dropped review value (B6);
   - a dropped count row under Differences (B7);
   - a Summary total swapped (B8);
   - dropped Not applicable rows (B13).

   N3 is the only gap.
4. **Why does "For you to check" show 1 record, and "None found: 1 row"?** The 1 record comes from the input the builder printed, not from a fault in 15.1 or 15.2.
   - The 15.1 build report shows its sample JSON shortened: "1 of the 20 `forReview` records", with a placeholder `"... 19 more records"` (`delivery/stage-2/build-report-15.1.md:89`, `:270`). The sheet rightly refuses that placeholder, so the builder removed it (deviation 5).
   - 15.1 takes 20 compared records, deliverables first, by the seed (`lib/acceptance/check.ts:566-569`). The fixture compares 68 records.
   - The larger made-up print (`b152-print-out-big.pdf`) shows 20 rows, Summary "20 rows", over pages 12 to 21, with the footer on every page.
   - The "None found: 1 row" wording is correct but ambiguous: see S1.
5. **Deviations 3 and 4.**
   - **Deviation 3** should change: see S2.
   - **Deviation 4: accepted.** Step 3 of 6.1 asks for an agreed action for every difference. `totals.different` counts the different count rows (`check.ts:592`, `rules.ts:438`). Listing those rows under Differences is what makes that section's row count equal `totals.different`. The column headings say what the source and app columns hold for a count ("only in the source", "only in the app"), and Counts still shows both figures.
6. **`--out` refusal and writing.**
   - **One rule.** `outputRefusal` is 15.1's body, moved unchanged. `jsonRefusal` now calls it with the same words, so A20 is untouched (`lib/acceptance/paths.ts:47-84`). The sheet calls it on the full file path, with the git root or the app folder (`scripts/accept-sheet.mjs:71`).
   - **Inside the repository.** H07 covers the app folder itself, a junction into `lib/`, the other letter case on Windows, an existing sheet, and a missing folder.
   - **Nothing written on a refusal.** Every refusal happens before `writeFileSync` (`accept-sheet.mjs:53-73`), and H05 and H09 assert that the out folder stays empty.
   - **Mode and `wx`.** The write uses `wx` and mode 600, but neither is tested (S4).
7. **Static build and dependencies.**
   - **Nothing reaches the static build.** No file outside `lib/acceptance/`, `scripts/` and tests imports `lib/acceptance`. `sheet.ts` imports only `./rules` and `./types`, and a test asserts this (`sheet.test.ts:251-256`). `bundle.test.ts:188-197` now also rejects `mso-number-format`, the `owner-pts` text and `JIRA_POINTS_PER_HOUR` in the built chunks.
   - **No new dependency.** `package.json` gains only the `accept:sheet` script, and the lockfile is unchanged.

## Verified

| What | Where | How proved |
|---|---|---|
| One `escapeHtml`, five characters | `sheet.ts:32-37`, `:201`, `:208`, `:493` | Code read. Probe 4. H06 escape test |
| Text format on every `td` and `th`, only in `el` | `sheet.ts:205-212` | Break B1: 7 tests failed (H04 ×6, H06) |
| CSP exact; no script, form or load | `sheet.ts:18`, `:491` | H06 allowlist of tags and attributes. Probe 4 |
| Only `pass` reads like a pass | `sheet.ts:40-57` | Break B2 (`Failed` changed to `Passed`): H02 ×2 failed |
| Result consistent with the rows | `sheet.ts:172-175` | Break B9: H02 failed |
| Deferred sentence only for `pass with exceptions` | `sheet.ts:404-406` | Break B12: H02 and H11 failed |
| Link only for a pattern key | `sheet.ts:381-387` | Break B3: H09 failed. Probe 6 |
| H01 loops over the JSON and catches a dropped or altered row in every section | `sheet.test.ts:38-99` | Breaks B4 to B8 and B13: H01 failed each time |
| Footer, row numbers, page CSS | `sheet.ts:243-273`, `:446-473` | H10. Both PDFs read: footer and header on every page, each section on a new page, no row split, boxes empty |
| `--out` uses 15.1's rule; nothing written on refusal | `paths.ts:47-84`, `accept-sheet.mjs:52-79` | H07 and H05/H09 command tests. Code read |
| Not in the static build; no new dependency | `bundle.test.ts:188-197` | grep for importers. `git diff --stat` of `package.json` and the lockfile |
| Builder's breaks probed again | #2, #15, #18, #19 | B1, B3, B2, B9 |
| `wx` and mode 600 | `accept-sheet.mjs:75` | Code read only: breaks B10 and B11 were not caught (S4) |

The probe and break scripts and their output are in the orchestrator scratchpad, as `rev152-probe.mjs`, `rev152-break.mjs` and `rev152-break-out.txt`. They wrote nothing into the repository.
