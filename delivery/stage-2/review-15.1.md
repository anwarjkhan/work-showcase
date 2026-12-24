# Review 15.1: the acceptance comparison script

Reviewer: a fresh Opus instance, independent of the builder. Branch `build/15.1` at `b99e780`, base `7a11ed1`. Read against [packet-15-acceptance.md](packet-15-acceptance.md) (all of it, section 8's answers at build included), [build-report-15.1.md](build-report-15.1.md), `delivery/phase-2/normaliser-cases.md` and the diff. Every finding below was proved by a probe or a one-line break on a fresh database (`rev_151r`) or on the tree, then put back. The tree is clean.

**Verdict: not ready to merge.** The structure is right and most guards hold, but four must-fix faults let a planted fault pass, or put a restricted issue into the JSON, or let rule 2 be broken without A21 noticing.

Paths are from `prototypes/delivery-intelligence/`.

## Must fix

### M1. An open issue whose parent or Deliverable ID is restricted puts the restricted key or ref into the JSON (rule 6, A19)

`lib/acceptance/book.ts:100-105` (`parentKey`) falls back to the key in the parent reference when the parent is not in the index. A restricted parent is dropped from the index, so the fallback is the restricted issue's key. `typedRef` (`book.ts:84-86`) returns a Deliverable ID that names a restricted deliverable. The sync clears both (`reduceIssue` in `restricted.ts`: the parent is deleted, reference fields naming a token are cleared). So the check expects the restricted value, the database holds null, and the `different` row prints the restricted value as `source` (`rules.ts:193`, `rules.ts:194`).

Probe (`rev151-probe.test.ts`, P1): the book, plus a restricted Epic `DEMO-9881` with an open story under it, and a restricted Tech Deliverable `TD-987654` with an open Epic carrying that Deliverable ID. The sync stores `parent_key = null` and `deliverable_id = null`. The check's JSON:

```
{"record":"workItem","key":"DEMO-9884","field":"deliverable","source":"TD-987654","database":null,"state":"different"}
{"record":"workItem","key":"DEMO-9882","field":"parent","source":"DEMO-9881","database":null,"state":"different"}
```

The result is also a false `fail`. A19 only plants a restricted deliverable whose children are restricted too, so it does not see this.

Fix: do what the sync does, from what the check may read. Treat a parent reference that the index lacks and whose key `isWithheld('key', …)` as no parent. Treat a typed Deliverable ID that `isWithheld('ref', …)` as empty. Do the same for the `Evidences` ends and any other reference read from a payload. Add both cases to A19.

### M2. A core row for an issue the sync rightly left out passes in silence (skipped is not equal, A02)

The counts (`check.ts:204-227`) compare "every Jira issue of the type" with "every live row". An issue that the sync left out on purpose is explained only when it is missing. If a row for it is there, the count matches, and the field rules skip it: `check.ts:484` (`if (kind === 'deliverable' && !book.written(issue)) continue;`). The dependency table has no field rules at all. So a row the sync should never have written is compared with nothing and named nowhere. It even drops out of "left out on purpose" without a word.

Probe (P2):
- Copy a `core.deliverable` row as `jira_id 20005`. DEMO-5 is the duplicate Deliverable ID, which N21 says gives no row. Result `pass with exceptions`, no difference, every count `match`. `leftOut` goes from five keys to four.
- Copy a `core.dependency` row as `jira_id 20101`. DEMO-101 has no Needs link, which N71 says gives no row. Same result.

Fix: a row whose issue the book says gives no row (`!book.written` for a deliverable or `pdlc_run`, C7 children of an unwritten deliverable, N68, N71) is a `different` count row ("extra"). Do not `continue`. At the least, an issue with a row-dropping error in the latest covering run that still has a row is a difference. Add this to A02.

### M3. Any error naming the issue explains a missing row, also one that does not leave the row out (rule 4)

`explain` (`check.ts:198-201`) accepts the first error of the latest covering run whose `issueKey` is the issue's key, whatever its code. Most errors in the book do not drop a row: `missing-required` on `governanceModeAdvice`, `out-of-range` points, `invalid-date`, `unknown-pod`, `unknown-option`, `invalid-pattern` on `agentId`, `assignee-type-conflict`, `unknown-agent`. That is 11 of the book's live work items, DEMO-3 among them.

Probe (P3): mark DEMO-3's `core.work_item` row deleted. The count row stays `match`, and DEMO-3 is listed as "the sync left it out: missing-required on governanceModeAdvice". The result is `pass with exceptions`. The main deliverable's row could be gone with no difference.

Rule 4 says an error naming that exact issue explains a record "left out on purpose". An error that does not leave anything out is not that. Fix: explain only by the codes that leave the record of that table out (`duplicate-ref`, `invalid-pattern` and `missing-required` on `deliverableId`, `unresolved-deliverable`, `missing-link`, `missing-required` on a NOT NULL column (C6), `unreadable`, `unknown-option` on `reviewRole`, and so on). Keep the list in `rules.ts` beside the rules, so a reviewer can read it against the cases. Add the probe to A12.

### M4. A21's scanner misses valid import forms, so a forbidden import can pass the test

`lib/acceptance/imports.test.ts:44-47` finds imports with regular expressions, after it strips comments with regular expressions. I compared it with TypeScript's own scanner (`ts.preProcessFile`, `rev151-walker.mjs`). It misses:
- `import x from"…"` and `import{x}from'…'`, with no spaces;
- `` import(`…`) `` with a template literal;
- `require('…')`;
- any import after a string that holds `/*` (`'lib/*'`), up to a later `*/`;
- an import on the same line after a string that holds `//` without a colon before it.

Break (one line each, then restored): I added `import { applyPortfolioAssignments as _a } from"@/lib/db/upsert";` to `check.ts` and ``await import(`@/lib/db/upsert`);`` to `scripts/accept-check.mjs`. `imports.test.ts` stays 3/3 green.

Today's graph is clean: a walk with TypeScript's scanner reaches the same 39 files, none of them forbidden. The guard, though, is what keeps rule 2 true. Fix: use `ts.preProcessFile(text, true, true)` (TypeScript is already a dev dependency) or the TypeScript AST, and fail on any `import(` or `require(` whose argument is not a string literal. Keep the "every form" unit test, and add the forms above.

## Should fix

- **S1. An issue restricted after the last sync shows its key** (`check.ts:223`, `check.ts:186`). Jira no longer returns it (it is dropped on arrival), and its raw row is still there, so it is listed under `changedSince` as "Jira no longer returns it, and the last sync read it", by its raw key. Probe P4: set `security` on DEMO-23 in the fake. The JSON contains `DEMO-23`. An extra row with an older `fetched_at` would be labelled with the raw key the same way (`label()`). The build report's note says that the check "never shows text from the database for an issue Jira no longer returns", which is not what `label()` does. At the least, label such rows `Jira id <n>`, as the report says. Whether the check may tell "restricted since" from "deleted" (it would need the restricted query, and rule 6 says every query uses `openOnly`) is the orchestrator's call.
- **S2. The PTS precedence is read from this extract, but `applyPortfolioAssignments` reads the stored history** (`check.ts:429-435`, `rules.ts:158-176`). The packet says both: "PTS when the extract has a status row for the ref", and "the precedence in `applyPortfolioAssignments`". Those differ once a second extract leaves a ref out. Probe P5: import a second extract with no TD-1001 status row. The app keeps the RAG red, its date and its PTS commentary from history. The check expects null and the Jira commentary: four false `different` fields and a `fail`. It errs loudly, not silently, but the first real second extract will fail. Ask the orchestrator which reading is meant, and record it in the packet.
- **S3. Evidence joins differ from C25 and C26, and from the sync** (`rules.ts:217-252`, `book.ts:188-193`):
  - `linked()` reads only `outwardIssue`. The sync reads both ends (`context.ts` `ends`).
  - The deliverable rule considers only story-level items and Epics as "work items". C1 counts a Tech Deliverable, a Theme and so on as work items, and the `workItem` rule beside it uses `WORK_ITEM_TYPES`.
  - It does not drop links into another deliverable (C25 `conflicting-link`) before picking the outcome and the work item.

  None of these is in the book. Each would show as a difference, not a silent pass, but each is a misreading of the cases. Add fixtures.
- **S4. The assignee rule and the sync disagree where the cases are silent, and nothing tests either** (`book.ts:173-185` against `normalise/work.ts:196-209`):
  - With no Assignee Type, the check makes an `app` account an agent for every work item type (N31 as written). The sync does so only for story-level types.
  - With a valid but unregistered Agent ID and a registered `app` assignee, the check falls back to the account. The sync gives null with `unknown-agent`.

  One side is wrong. Settle each with the orchestrator, then add a fixture issue for each, so the book exercises them.
- **S5. `--json` is refused by `fs.realpathSync`, which leaves 8.3 short names alone on Windows** (`paths.ts:51`). Probe: `--json C:\dev\WORK-S~1\_build\15.1\rev151-x.json` passes the refusal (the command goes on to "DATABASE_URL is required."). `fs.realpathSync.native` gives `C:\dev\work-showcase\_build` for the same folder. The packet names `fs.realpathSync`, so this is a gap in the packet rather than a departure from it. Use `.native` for both the folder and the root, and add the case to A20.
- **S6. Deviations 5 and 6 need to go into packet section 4 before 15.2 starts.**
  - Deviation 5 (the failure is the string `fail`, and the fourth result is `run the sync and try again`) fits: the packet names no string. But 15.2's H02 needs the exact set.
  - Deviation 6 (changed since the sync alone gives `pass with exceptions`) goes beyond rule 3's words, which list only deferred and left out. It is the safer reading: those records were not compared, so "skipped is not equal" applies.

  The orchestrator should confirm both in section 8.
- **S7. A19 tests withheld deliverable refs only.** The `key:` side of `withheld()` (links and status rows whose `target_type` is `initiative` or `node`) is not planted. Portfolio nodes (`check.ts:406-407`) are not filtered by `isWithheld` at all. Rule 6 says every PTS row whose ref or key is withheld. Filter them, and plant a withheld Initiative key in A19.

## Nits

- A22's read-only test checks the text of the first `begin` (`check.db.test.ts`). Also running one `insert` on that connection and expecting `25006` would test the behaviour, not the string.
- The A19 break (#11 in the report) fails on the counts, not on the "no trace" needles. With the filter off, the withheld rows match on both sides, so they appear in no list. That is a sign the needle half of A19 is weaker than it looks (see M1).
- `resolveOwnFieldMap` (`fields.ts:42-51`): a built-in field whose name two site fields share is neither mapped nor `absent`. Its rules then compare with null in silence. Make it `missing`.
- The RAID and milestone status tables in `rules.ts:283` and `rules.ts:298` are typed out by hand. `lib/jira/template.ts` (allowed) has `mapsTo` for each status: reading it there would keep the check in step with the template.
- `dependsOn` for a deliverable (`check.ts:577-580`) leaves out a Tech Deliverable with a lower Jira id and the same ref, which decides `written()` (N21).
- The extract is matched with the database only by `extract_id` (`check.ts:87`). `raw.portfolio_import` holds the rows that were loaded, and comparing their count per file would catch an edited extract that kept the same id and a remade manifest.

## Verified

| What | How proved |
|---|---|
| Typecheck, lint, build | `npx tsc --noEmit` clean. `npx eslint .` clean: the first try, in a parallel subshell, picked another ESLint and found no config; run again alone from the app folder, it was clean. `npm run build`, alone, clean. `out/` holds none of `level is EMPTY`, `withheld_ref`, `isWithheld`, `ref_hash`, `DEFERRED_REASONS` or `owner-pts` |
| Full suite with the database | `DATABASE_URL=…/rev_151r NO_COLOR=1 npx vitest run --maxWorkers=3` from `/C/dev/...`: 147 files, 3041 passed, 1 skipped, exit 0. No 20 s timeout |
| The 1 skipped test | `lib/sync/jira/run.locks.test.ts:633`, L17, `skipIf(!process.env.DI_LONG_TESTS)`: an 11-minute real-time test, not part of 15.1. The win32-only A20 case-test ran; `out/` existed, so the bundle test ran |
| Break 14 (read only), probed | `check.ts:85` without `read only`: `A22 the database is read in a read-only transaction` fails. Restored |
| Break 11 (withheld PTS filter), probed | `check.ts:371` behind `false &&`: A19 fails (the link count is 4/4, not 3/3). Restored |
| Break 18 (`DEFERRED_REASONS`), probed | `rules.ts:37` throw behind `if (false)`: A29 fails. Restored |
| Read-only, A22 | `check.ts:84-133`: one `repeatable read read only` transaction, rolled back in `finally`. Reservations on a second connection, `runId: null`, mode `accept`. `meter.finish()` runs in `finally` when started. The A22 tests (an md5 of every raw, core and sync table but `budget_use`, on success and on failure half way) pass. No `sync_run` row is written |
| Result and exit codes | `rules.ts:356-366`: `run the sync…` above 10%; `fail` on any field row, a count not `match` or `not checked`; `pass with exceptions` on deferred, left out or changed since; `pass` otherwise. `exitCode` gives 0, 2 and 1. A28 covers all three |
| `deferral()` | Only `DEFERRED_REASONS` keys; an unknown one throws. Deferred only for `owner-pts` (no `PTS_OWNER_COLUMN` in any file header) and `held-slot` |
| `isWithheld` against the SQL | `restricted.ts:60-68`: SHA-256 hex of the UTF-8 `kind + ':' + value`, the same as `refreshWithheld` in `purge.ts:224` and `withheld()` in `upsert.ts:24`. `withheld.db.test.ts` compares the two over 14 values and passes |
| R26 and `node:crypto` | `restricted.ts` is imported only by the sync (`run.ts` and others), `lib/acceptance` and tests. Nothing under `app/` or `components/` reaches it. The build output holds none of its strings, so `node:crypto` does not reach the browser |
| `--json` refusals | The command, probed: `c:\DEV\work-showcase\_build\15.1\…` is refused (case); `package.json` is refused (it exists); a file in the scratch folder is allowed through to "DATABASE_URL is required.". The junction case is in `paths.test.ts:28`. The file is written with `wx` and mode 600 (`accept-check.mjs:70`). Exception: S5 |
| Console shows totals only | `accept-check.mjs:71-82` prints the result, the seed and numbers. Errors print an `AcceptanceStop` or `JiraError` message, or a fixed text |
| JSON shape against section 4 | `types.ts:31-49` has the same keys in the same order. `counts.state` is `match` or `different`; `fields.state` is `different`; `deferred` holds `what`, `reason`, `why` and `until`; `forReview.values` holds `field` and `value`. `totals.different` is the field rows plus the count rows not `match` (`check.ts:535`) |
| Rules table against the cases | Read row by row against `normaliser-cases.md`. The stage rule (N50, N55, N56, C22, C28: the last mapped change, else the present status, Closed with no history the last stage), C4's pod, N01 and N02 refs, N08 and N73 amounts, N10, N11, N13, N14, C3, C14, C19, C24 and N66 all agree with the cases. I found no shared misreading in the stage rule or C4. The disagreements found are S3 and S4 |
| A21 today | A walk of the same roots with TypeScript's scanner reaches 39 files, none forbidden; `lib/sync/jira/types.ts` is imported with `import type` only. Exception: M4 |
