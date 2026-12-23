# Review: task 08.7, suggested field and status maps

Reviewed by a separate Opus instance on 23 December 2026, on `build/08.7` at `18aa48c` (built on `f097932`). I built none of this work. I ran everything myself against my own database (`rev_087r`): the sample estate went through the real client, scan, `assess`, `approveMap` and `withdrawMap`. I also made deliberate breaks. Every file was restored, and `git status` was clean before this file was written. No real Jira site was called.

Paths are under `prototypes/delivery-intelligence/`. Line numbers are at `18aa48c`.

## Verdict

**Not ready. One must-fix item.** Nothing applies a map without a recorded approval by a named person. The scan, `assess` and `reassess` never insert into `approved_map`. The approve and withdraw transactions are sound on a single run. But both act on any complete run the caller names, not on the current view, and they do not take turns with a scan's write. In both cases the current view lists the map as `approved` while its classes ignore it (M1). The rest is should-fix or minor.

## What I ran

- **Full vitest with `rev_087r`, `--maxWorkers=3`, from `/C/dev/...`: 121 files, 2,599 tests, all passed** (308 s). `tsc --noEmit` and `eslint .` are clean. I did not run the build.
- **Migration 0005:**
  - A second `drizzle-kit generate` reports "No schema changes".
  - The 0005 snapshot differs from 0004 only by the column and the check.
  - Applied to a fresh database: 6 migrations, and the column and check are present.
  - Applied to a database first brought to 0004 only (a copy of the folder cut at 0004), then to the full folder: it moves from 5 to 6 migrations, and the column and check are added.
  - In both cases the check refuses `withdrawn_by` on a live row and a blank `withdrawn_by` on a lapsed row, and accepts a name on a lapsed row.
- **Probes** (a temporary test file, now deleted):
  - P1: approval against an older run.
  - P2: approval during a scan's write transaction.
  - P3: three approvals of one item at once, and two withdrawals at once.
  - P4: a same-words approval where the counts are missing.
  - The name guard on 18 names.
- `git diff f097932..18aa48c` touches neither `lib/estate/sample/` (so `expected.ts` and the sample classes are unchanged) nor `lib/config/estate.ts`. `lib/estate` still never imports `lib/config/estate.ts`.

## Must fix

**M1. Approve and withdraw act on any complete run, not the current view, and race a scan's write. The screen then shows "approved" beside a class that ignores the approval.**
`lib/estate/maps.ts:99-104` and `:132-136`, together with `listSuggestions` at `:62-73`.
- `approveMap` checks only that the named run is `complete`. It then reassesses that run alone.
  - It accepts an older run, and a `--project` run, which is never the current view (`current.ts:11`).
  - It takes neither the scan lock nor `WRITE_GATE`, so a scan's write transaction does not wait for it, and it does not wait for one.
- `listSuggestions` marks a suggestion `approved` from the live approvals of the whole site, whatever run is read.
- **P1, stale run.** Scan A, then scan B, so B is current. Approve H's `Deliverable ID -> Deliverable IDs` with A's run id.
  - Result: A has JASMINE and KALE Mappable.
  - Current view B still has both **Remediable**, and `listSuggestions(B)` gives that map `state: 'approved'`.
  - The person's approval changes nothing they can see until the next scan, and the screen says it was applied.
  - The same holds when B changed H's fingerprint. The approval is then recorded against a configuration that no longer exists, for a suggestion the current view does not show, and it lapses at the next scan.
- **P2, race.** Scan B's `write` runs `persist`, which reads the live approvals. Before B commits, another connection approves the same map against A, the current view at that moment.
  - Result: the approval commits and B completes and becomes current.
  - B has JASMINE and KALE **Remediable**, and `listSuggestions(B)` gives the map `approved`. The same holds for a withdrawal.
- **Fix:**
  - In both transactions, take `pg_advisory_xact_lock(WRITE_GATE)` exclusively before reading. A scan write in flight then finishes first, and a later one sees the approval.
  - Then require `input.runId` to be `currentScan(site).id`. Otherwise refuse with "a newer scan is shown; reload", or reassess the current view instead.
  - Refuse a `project` run.
  - Add tests for P1 and P2, both of which pass today.

## Should fix

**S1. The automation guard refuses common real names and lets through the usual bot names. Its code does not say that it is only a seam.**
`lib/estate/maps.ts:37-49`. Names are compared as a **prefix** of the name with spaces and punctuation removed.
- Refused, though they are ordinary given names or surnames: `Cian …`, `Ciaran …`, `Cindy …` (prefix `ci`), `Botha …`, `Bottom…` (`bot`), `Scanlon …` (`scan`), `Cronin …` (`cron`), `Jobson …` (`job`). Every name starting with "Ci" is refused. A real person on the screen is told they "look like automation". `Bo …` is accepted.
- Accepted, though plainly automation: `renovate[bot]`, `github-actions[bot]`, `jira-automation`, `Atlassian Automation`, `ops-bot`, `my-cron`.
- The comment at `:37` says "Account ids of automation". But a real Atlassian automation account id is an opaque id, which no prefix list catches. The tests approve as `sample-account-01`, so the guard's real input is unclear.
- Only the build report says this is a guard against a script and not an identity check. The code says "automation never approves", which overstates it.
- **Fix:**
  - Match whole words. Split on non-letters and refuse when any word is in the list: `bot`, `automation`, `cron`, `ci`, `system`, `service`, `scanner`, `sync`, `job`, `script`. Then the bot names above are refused, and the given names above are accepted.
  - Add a test with a "Ci…" name and a "…[bot]" name.
  - Say in the code that this is a seam until sign-in (packet 32): it checks a string, not who sent the request.

**S2. No test proves that approvals take turns.** The break that drops the approval lock (`maps.ts:104`) is not caught. With the lock gone, P3 gives a raw unique-index error to two of three approvals of the same map, with the query text and its parameters in the message, where the code means to return the same id. Nothing becomes unsafe, because the partial unique indexes still hold. Add the P3 test: three approvals of one map at once return one id and leave one row.

**S3. `withdrawMap` filters by site, and no test sees it.** The break that drops `eq(a.site, run.site)` (`maps.ts:140`) is not caught, because the sample has one site. Without the filter, a withdrawal on one site's run lapses another site's approval and reassesses the wrong run. Add a second-site row to the "unknown approval" test.

## Minor

- **m1. A same-words or alias approval with missing counts gets the b5 warning for the wrong reason.**
  - `assess.ts:75` counts every approved field suggestion as "present only because a person approved a map", including those already absorbed without an approval.
  - P4: delete run A's counts, then approve F's same-words `deliverable-id`. The warning appears for 3 projects and says the field is present only because of the approval, which is false.
  - In a real scan the counts of such a field exist, so this needs another fault to show. Filter on `s.match === 'similar'`, the only match that needs an approval to be present.
- **m2. b5 covers only field maps.** An approved issue-type map that makes a usage field's types present, such as an Epic type under another name for Deliverable ID, also leaves usage uncounted. It gets no warning (`assess.ts:75`, `s.itemKind === 'field'`). Not in the sample. Note it, or include issue-type approvals.
- **m3. The b5 warning skips Not assessed projects, and no test sees it.** The break that drops `cls === 'not-assessed'` at `assess.ts:223` is not caught. The behaviour is right, because usage is not read there.
- **m4. The test that only `maps.ts` writes `approved_map` checks `.insert(` only** (`maps.test.ts:136-145`). An `update` that sets `lapsedAt: null`, raw SQL, or a module outside `lib/estate` would pass it. `assess.ts:263` legitimately updates the table to lapse maps. That is not an approval, so a test of the `set({...})` shape there would close the gap. No such write exists today. I searched the app for `estateApprovedMap` and `approved_map`: only test files insert directly (`lib/db/estate.test.ts`, `assess.test.ts`), and no app code imports them.
- **m5. The status check in `approveMap` (`maps.ts:101`) is backed up by `reassess`'s own check.** A break that lets a partial run through is still refused (by `reassess`) and still matches `/partial/`. That is defence in depth, not a gap.
- **m6. `approvedBy` is stored as the trimmed name** (`maps.ts:119`). A break that stores the untrimmed input is not caught: the trimming test calls `requirePerson` directly. One assertion on the stored row would catch it.
- **m7. `approveMap` and `withdrawMap` accept `now` from the caller** (`maps.ts:96, 129`), so a route that passes it through could set any approval time. Keep it for tests, and have 08.8's server action never pass it.
- **m8. The migration is named `0005_gray_gwen_stacy`.** 0002 to 0004 were given descriptive names, such as `0004_estate_discovery`. Rename it, with the journal tag, before merging, or leave it. Either works.

## The deviations and b5

- **`withdrawn_by` and its check: agree.** It makes a withdrawal attributable, it is null for a lapse caused by a changed configuration (tested), and the check works on both migration paths.
- **Similar candidates dropping off once one is approved: agree.** It follows from absorption: the item is matched, and withdrawing brings them back. The refusal "withdraw first" for a second candidate is right, and tested.
- **Approving same-words and alias suggestions: agree.** It is harmless, and it changes no class. See m1 for its one side effect.
- **b5, `usage-not-measured`:**
  - It appears after approving H's similar map (2 projects).
  - It goes on withdrawal, and on the next scan, which counts the field.
  - It is absent when no approval made a field present.
  - The only wrong reason I found is m1.
  - On a stale or raced run (M1) it is written to the run that was reassessed, not the current view, so M1's fix covers it too.

## Things that held

- No path applies a map without an approval:
  - A scan and reassessing record nothing (E07 tests).
  - Only a suggested name can be approved, and never one from another configuration.
  - Blank names are refused.
  - The `approved_by` check and the new `withdrawn_by` check hold in the database.
- One transaction: if the classes cannot be worked out again (wrong template version), no approval is recorded.
- P3, with the lock: three concurrent approvals of one map return one id and leave one row. Two concurrent withdrawals: one succeeds and the other is refused as "no live approval".
- An approval in E08 makes JASMINE and KALE Mappable, with remediable 20 and mappable 9, without a new scan. A withdrawal returns the expected counts.
- E36: a map lapsed by a changed configuration has no `withdrawn_by`.

## Breaks

Each was one line, still compiled, and was run against `maps.test.ts` and `assess.test.ts`. Every file was restored with `git checkout`.

| # | Break | Result |
|---|---|---|
| 1 | `maps.ts:101` status check lets a partial run through | Not caught by intent; still refused by `reassess` (m5) |
| 2 | `maps.ts:104` approval advisory lock not awaited | **Missed** (S2) |
| 3 | `maps.ts:112` same approval not recognised | Caught: "approving the same map again changes nothing" |
| 4 | `maps.ts:119` stores the untrimmed name | **Missed** (m6) |
| 5 | `maps.ts:140` withdrawal ignores the site | **Missed** (S3) |
| 6 | `maps.ts:140` withdrawal ignores `lapsedAt` | Caught: "refuses automation, an unknown or already withdrawn approval" |
| 7 | `maps.ts:73` list state always `suggested` | Caught: E08 "records the person and the time…" |
| 8 | `assess.ts:223` b5 counts Not assessed projects | **Missed** (m3) |
| 9 | `assess.ts:75` b5 takes every field suggestion, approved or not | Caught: "says nothing for a field no approval made present" |
| 10 | `maps.ts:116` candidate-taken check off | Caught: "keeps one live map for each template item and each candidate" |
| 11 | `maps.ts:47` guard matches whole names only, not prefixes | Caught: "refuses a blank name and the names of automation" |

M1 needs no break to show it: P1 and P2 fail against the code as it is.
