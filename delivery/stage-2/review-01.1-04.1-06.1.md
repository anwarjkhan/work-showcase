# Review of 01.1, 04.1 and 06.1

Independent review, 23 December 2026, on `codex/stage-1-and-wp11` at `a073441`. Read against the done-when in the extensions plan and the code as it is today. No real address, name or secret is repeated here: findings are named by fingerprint or file.

What was run, from `prototypes/delivery-intelligence`:

- `npm run scan:repo` (the script is `scan:repo`, not `repo-scan`). It took 6 seconds.
- `npx vitest run lib/repo-scan.test.ts lib/engine/inventory.test.ts --maxWorkers=3`: 61 tests pass.
- Deliberate one-line breaks of the scanner, the inventory and the code it checks, each restored afterwards (results below). `git status` is clean apart from the untracked `old-jira.txt`, which is not mine.

| Task | Verdict |
|---|---|
| 01.1 Repository scan | **Not ready.** The scanner is sound, fast and covers history. The report is out of date: today's run exits 1 on a finding the report and allow list do not mention |
| 04.1 Rules inventory | **Not ready.** DQ8 means two different things in the code, and DQ9 to DQ11 are missing. The test cannot see either, because its list of checks is typed in by hand |
| 06.1 Governance templates | **Ready**, with small wording fixes |

## 01.1 Repository scan

**What holds.** `rev-list --all --objects` reads every blob reachable from every ref, including deleted files and other branches. Breaking it to `HEAD` fails the test. Commit messages on every ref are read, and so are author and committer identities. A shallow clone is refused. `.xlsx`, `.docx` and `.pptx` are unpacked from the central directory, both stored and deflated parts. I checked this with workbooks I made myself. Pictures and other binaries are listed for someone to look at. Matches are only ever shown as a length and a 12-character fingerprint. On 2,104 file versions and 230 commits the run takes 6 seconds, well inside a minute.

**The owner's two findings.** Report row 1 says the commit-author address (`aac5c60f446c`) is the owner's. Row 2 (`daeaac23ab4e`, home-folder, in `PDLC_Jira_Cloud_Configuration_Matrix.xlsx`) calls it only "a computer user name". Its fingerprint matches the account name on this computer, so it is the owner's too, but the report does not say so.

### Must fix

1. **The report does not match today's scan.** The run exits 1 with three open findings. The third, `url-password 523742fde9a6` in `lib/estate/env.test.ts`, is neither in the report nor in the allow list. It comes from commit `0454721` (today) on the local branches `build/08.4`, `build/08.5` and `build/08.6`. Masked, it is an invented value in a test that proves a database address is never repeated, so it only needs an allow entry. But the lead is asked to review "every finding", and the report gives them a list that is one short. The numbers are stale as well: the report says 1,388 versions, 140 commits and 26 accepted. Today it is 2,104 versions, 230 commits and 30 accepted. Re-run the scan, add the entry, and state in the report which commit and which set of branches it covers, so the lead can tell when it has gone stale.

### Should fix

1. **An allowed fingerprint is accepted anywhere, in any case.** Entries are keyed on rule and fingerprint only, and the value is lower-cased before it is hashed. `url-password 225ed6562f68`, the local container password, is accepted in 13 places, including `.github/workflows/delivery-intelligence.yml`. If someone reused that password for a real shared database, in any file, or with different capitals, the scan would stay green. Add a path pattern to each entry (for example `**/*.test.ts`, `.env.example`). Hash secrets without lower-casing them, and lower-case only emails and terms.
2. **Text inside office files can be missed without any warning.**
   - Word splits text across runs, so an address or token cut in two by `</w:t><w:t>` is not found. I tested a key split across two runs: no match. Also scan the parts with their tags removed.
   - Files embedded inside an office file are skipped. A workbook in `ppt/embeddings/*.xlsx` is the common case: pptxgenjs, which this app uses for decks, embeds the chart data that way. So are `.vml` parts and anything that is not `.xml`, `.rels`, `.txt` or `.csv`. These parts are not listed as unread either. Unpack embedded office files, and list every part that was skipped.
   - `.xlsm`, `.xltx`, `.dotx` and `.potx` are not unpacked. They are at least listed as unread.
   - One damaged or LFS-pointer `.xlsx` throws "not a zip file" and stops the whole scan. List it as unread instead.
3. **The home-folder rule misses lower-case drive letters.** `[A-Z]:` is case-sensitive, so `c:\Users\<name>` with backslashes is not found. VS Code and many Windows tools write paths that way. `c:/Users/...` is found, only through the `/Users/` branch of the pattern. No such path is in the history today. Add the `i` flag to the drive letter.
4. **Two parts of the scanner have no test.**
   - With `zipText` broken to return nothing, all 24 tests still pass.
   - With the author and committer scan removed, all 24 tests still pass.

   Add a test that commits a small `.xlsx` made with jszip, and one with a planted author address.
5. **The report's limits leave out files git does not track.** Ignored and untracked files (`.env`, `old-jira.txt`, `.snapshot/`, `out/`) are not scanned. Nor are dangling objects and reflogs. If the code moves as a copied folder rather than as a fresh clone, all of these go with it. Say that the move must be a clone or a push.

### Minor

- The report's "Needs a decision" table has no fingerprints, so the lead cannot match a row to the scanner's output. Add a column.
- "History only" means "not in this branch's HEAD". `523742fde9a6` is at the tip of three live branches. "Not on this branch" would be clearer.
- The phone rule needs a leading `+`. A UK number written `07700 900123` is not found.
- `PASS=`, `PWD=`, `*_KEY=` and unquoted YAML such as `password: value` are not secret shapes.
- Annotated tags, notes and ref names are not read. There are none today.
- The header comment says "every local branch and tag". `--all` also reads remote-tracking refs, which is better, but the comment and the report should say so.

## 04.1 Rules inventory

**What holds.** All 17 rules are listed with the right severity, and each link opens the file that defines `ruleRn`. The test catches a wrong link (R12 pointed at `rules-team.ts`), a changed severity (R7 changed to medium in `thresholds.ts`) and an extra rule row (R18). All nine agents are present. Their "what it can change" matches the catalogue modes and the code: requirements structuring is a draft that calls `kit.propose`. The quoted thresholds (14 days, 60%, 42 and 120 days) match `thresholds.ts` and `engine/constants.ts`, and no link is broken.

### Must fix

1. **DQ8 means two things in the code, and the inventory gives only one.** `lib/sync/portfolio/validate.ts:165` uses DQ8 for "two requests claim one target", which is the inventory's DQ8. `lib/sync/jira/normalise/work.ts:158` uses DQ8 for "an issue type the sync does not know" (normaliser fix M9, `delivery/phase-2/normaliser-cases.md`). Model risk and the product owner would count both under one heading. Give one of them a new code (a code change, with the normaliser cases), or list both meanings with both links.
2. **DQ9, DQ10 and DQ11 exist but are not listed.** `DataQualityCode` in `lib/sync/jira/normalise/types.ts:139` runs to DQ11:
   - DQ9: the history disagrees with the status (`pdlc.ts:58`)
   - DQ10: a sprint on no board that is read (`work.ts:54`)
   - DQ11: a review in doubt (`pdlc.ts:155` and `:211`)

   The plan's done-when says "DQ1 to DQ8", but the inventory is meant to list everything that judges. These three do judge, and DQ11 changes an approval to pending or returned.
3. **The test cannot notice any of this.** It hard-codes `['DQ1', …, 'DQ8']`. Adding `'DQ12'` to `DataQualityCode` still passes 37 of 37. Derive the list from the code: export the codes as a constant beside the type, and test both ways, as the R rows already are.

### Should fix

1. **The DQ check is too weak.** It only asks that the linked file contains the string `'DQn'`. Pointing DQ8 at `types.ts`, which names every code, passes. So does giving DQ2 the description of DQ8. Check that the file raises the code (`finding('DQn'` or `code: 'DQn'`), and not just that the code appears in it.
2. **R5's wording is narrower than the rule.** `rules-schedule.ts:102` also fires when a deliverable has **no** reported status (`reportedRag === null`), since the missing-values fixes. The inventory says only "reported Green".
3. **Some judgements are not in the inventory**, although it claims to list "everything that judges, scores or recommends":
   - `lib/slides/compose/slides/portfolio-more.ts:59` ranks which deliverables an executive sees first, with fixed weights (slipping 4, knock-on 2, Red 1).
   - `moveBackSuggestion` in `lib/engine/pdlc.ts:111` recommends sending a deliverable back a stage.
   - The governance checks G1 to G7 appear only as "Limits on agents".
4. **Not every number is where the inventory says.** It says the numbers are in `thresholds.ts`. The forecast gates (42, 28 and 120 days, 25%, 5 items) are in `lib/engine/constants.ts`, which is neither linked nor named. The tolerances for R5, R8 and R16 (all 0 days) are in `thresholds.ts` but not mentioned, and they are judgements too.

### Minor

- "As of 20 December 2026" is now three days and two normaliser fixes old. Give the commit it describes.
- DQ6 and R10 test the same condition at load and at run time. One line saying so would save model risk asking.

## 06.1 Governance templates

Read as the product owner, every column has a plain meaning, an example and a stated unit. The decision numbering really does continue from 18. The baseline method (5 people, 3 timings each, hands-on minutes, the middle value) is clear enough to follow without asking. It meets the done-when.

### Should fix

1. **"R1" in the decision log's "Affects" column is ambiguous.** The example says "WP12 or R1", meaning release R1. The inventory beside it uses R1 for a detection rule. Write "release R1", or use the release names.
2. **"Open data-quality findings: total DQ1 to DQ8 … from the first sync" will undercount**, and does not say where to read them. The codes now run to DQ11, and DQ8 is overloaded (see 04.1). The portfolio DQ8 also comes from the PTS import, not from the sync. Write "all data-quality findings (DQ codes) shown for the pilot projects after the first sync and import", and name the screen.
3. **"Status surprises" does not say where to look.** "Reported Green that turned Red at steering" needs a source and a rule. For example: steering packs or the PTS history, counting a deliverable whose last reported status before the meeting was Green and which was Red in the meeting or the week after.
4. **The responsibilities check "nobody approves their own work on the code, rules or data access rows" cannot be checked from the table.** The person whose work is approved is not in the row. For example, under "Approve changes to the code", is "Does it" the author or the reviewer? Say which two columns must hold different names.

### Minor

- Task D cannot be timed 3 times on demand, since it waits for a dependency to go late. Say what to do with fewer timings: record what there is, and note it.
- "Deliverables covered" means nothing for task C. Write "1" or leave it blank.
- The sheets are Markdown tables in the repository. Say where the product owner should actually keep them (a workbook or a Confluence page) and who keeps the master copy.
- The decision log has no "raised on" date or "raised by". The age of an open question is the first thing a sponsor asks.

## Deliberate breaks

| Change (one line, restored) | Test that caught it |
|---|---|
| Scanner reads `HEAD` instead of `--all` | `repo-scan.test.ts` (another branch) |
| Scanner reads only the last commit message | `repo-scan.test.ts` (commit message) |
| `zipText` returns nothing | **None** |
| Author and committer scan removed | **None** |
| Inventory R12 links to `rules-team.ts` | `inventory.test.ts` R12 |
| R7 severity changed in `thresholds.ts` | `inventory.test.ts` R7 |
| Extra R18 row in the inventory | `inventory.test.ts` "no rule that does not exist" |
| DQ8 linked to `types.ts` | **None** |
| DQ2 given DQ8's description | **None** |
| `'DQ12'` added to `DataQualityCode` | **None** |
