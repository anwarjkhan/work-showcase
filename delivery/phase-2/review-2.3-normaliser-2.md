# Review 2.3, normaliser, second round (b5e6a73)

Scope: the fixes in b5e6a73 on `fix/normaliser`, not the merge 5148306. App paths are under `prototypes/delivery-intelligence/`. "Run" means I made it happen with my own input; "read" means from the code only.

## Verdict

**No must fix. Ready to merge once the five should-fix items are fixed or accepted by the owner.**

The main finding of the last round is fixed: a past stage no longer looks approved unless every review is approved now, and a bot cannot clear a person's return. In the synthetic book all 65 past stages still show as approved, so ordinary reviews are not held back. The fixture book's errors and findings are unchanged. The gaps left are edge cases: one makes the app too strict, one too lenient, two show the wrong text, and one still stops a run.

Checks run:
- Full suite with the database: all passed (95 app test files, 1,888 tests).
- 18 normaliser probes, 7 acceptance probes and 8 odd-record database runs (each run three times: backfill, incremental, backfill).
- 22 new deliberate breaks, plus the 4 that were missed last round. All files were restored; `git diff` was empty before this file.

## Earlier findings

| Finding | State | Basis |
|---|---|---|
| A past stage looked approved (rail and slide) | Fixed | run: builder tests, breaks 16, 17 and 19 caught, 65 synthetic stages still approved |
| A bot could clear a person's return | Fixed | run: bot approves, bot sets Pending, agent approves, return by a user not in the directory, a new round after a standing return |
| Two Review issues for one slot | Fixed for two issues; wrong with three (S1) | run |
| An unreadable new round left the old approvals standing | Fixed when the role or stage is empty or unknown; not when the whole Review issue is unreadable (S2) | run |
| One odd record stopped the run (`raw.ts`) | Fixed for history entries, links, users, sprint name and dates; a sprint with no state still stops it (S5) | run |
| A later failing business acceptance did not stop acceptance | Fixed in the engine; the R11 text and one slide are wrong (S3, S4) | run |
| An undated pass was green (reference panel, evidence slide) | Fixed | run: breaks 20 and 21 caught |
| Four breaks no test noticed | Fixed: all four are caught now | run |

## Must fix

None.

## Should fix

**S1. With three Review issues, an older return beats a later approval.**
- Where: `lib/sync/jira/normalise/pdlc.ts:196-201`. The return is compared only with the newest issue's last change by a person.
- Input: three Review issues for Design / Tech Lead.
  - A, created day 1, returned by a person on day 5.
  - B, created day 2, approved by a person on day 6.
  - C, created later on day 2, approved by a person on day 3.
- Wrong result: the review is `returned`, with DQ11 naming A and C. B's later approval by a person is ignored, so a person did change the refusal and it still stands.
- Fix: compare the return with the latest change by a person on any issue for that slot, not only on the newest one.

**S2. A person's return on an unreadable Review issue leaves the old approval standing.**
- Where: `lib/sync/jira/normalise/context.ts:133-140`. An issue with a bad or missing `created` (or any issue C23 drops) is dropped before `reviewHistory`, so `doubt` (`pdlc.ts:149`) never sees it.
- Input: Review A approved by a person on day 2. A newer Review issue for the same slot is returned by a person, and its `created` is `soon` or missing.
- Wrong result: `approved`, with only `invalid-date` or `missing-required` on `created`. There is no DQ11, and the return is lost.
- Context: this was the second half of the last round's SHOULD 2. Jira should never send this, so the risk is low.
- Fix: apply `doubt` to dropped issues of type PDLC Review whose parent can be read. Or state the limit in C20.

**S3. When the only blocker is a later failing acceptance record, the R11 text is broken.**
- Where: `lib/engine/rules-records.ts:93-124`. `parts` has no entry for `business-acceptance-failed`.
- Input: an outcome reported Complete, every mandatory acceptance accepted, a dated pass, then a later or undated fail.
- Wrong result: "... is reported complete in Portfolio system with no acceptance recorded: ." The sentence ends in ": ." and wrongly says no acceptance is recorded.
- Fix: add a part, for example "a later failing business acceptance record is held", and do not say "no acceptance recorded" when there is one.

**S4. The outcome-criteria slide shows the old pass as green while the outcome is not accepted.**
- Where: `lib/slides/compose/slides/outcome.ts:84`. It shows `businessAcceptance[0]` with `tone: 'green'`.
- Input: as in S3.
- Wrong result: the KPI reads "Business acceptance: DOC-118, Pass · 12 Feb 2027", in green, beside "Outcome: Not accepted".
- Fix: when the reason `business-acceptance-failed` is present, show the failing record, or "Failed later", in red.

**S5. A sprint with no state still stops the run.**
- Where: `lib/sync/jira/raw.ts:289`. `state: s.state` goes into `raw.jira_sprint.state`, which is NOT NULL.
- Input: a board returns a sprint with `state: null`.
- Wrong result: the run fails, rolls back and rethrows the Postgres error.
- Context: the same happens when `originBoardId` is not a number. Jira is unlikely to send either.
- Fix: store the sprint with a fallback state, or leave it out and report it. Or add it to the known limits.

## Minor

- **Bot reopens an approval silently.** A person approves, then a bot moves the review to Pending. It becomes `pending` with no error or finding (`pdlc.ts:179-186`; run). This follows C27, but a bot's move on a return is reported and this one is not. Report it too.
- **A stray Review with no role clears every approval of its stage.** The approvals stay pending until each role is decided again (run, as C20 says). The DQ11 text (`pdlc.ts:155`) does not say how to clear it: approve or delete the stray issue, or fill in its role.
- **Two orderings that follow the rule but may surprise.** Both run, both match C20:
  - If the newer issue was returned and a person later approves the older one, the review stays `returned` with no finding.
  - If a new round was opened and a person later returns the stale older issue, the review is `returned` with DQ11.
- **A later conditional or pending record clears an earlier failure.** For a dated fail followed by a later conditional or pending record, `latestRecord` picks the later one and the outcome is accepted (`lib/engine/acceptance.ts:64`; run). A fail and a pass at the same instant are decided by record id (`lib/engine/evidence.ts:45-54`; run).
- **A user with no display name is called "Former user".** The user is stored as `''` (`raw.ts:257`); the normaliser then names that active person "Former user" (`normalise/context.ts:222`; read, and the run succeeded).
- **Ids the database cannot hold are used once and then vanish.** A history id that is all digits but not a safe integer, such as 20 digits, passes the normaliser's `/^\d+$/` (`context.ts:165`) but is not stored by `raw.ts`. It is used in this run with no error, then is gone from later runs (run: the run succeeds; the rest is read). Use the same check as `isNumericId`.
- **Two lines no test protects.** Both changes were missed by the tests (breaks 1 and 18):
  - `pdlc.ts:198`: changing `>` to `>=` (a return at the same instant as the newest issue's last change).
  - `lib/slides/compose/slides/deliverable-more.ts:110`: removing `r.state === 'approved' &&` and `.slice(-1)`. The slide then names earlier approvers of a review that was later decided again.

## Deliberate breaks: 22 new, 20 caught

All ran with the database on, against `lib/sync/jira`, or against `lib/engine`, `lib/agents`, `components` and `lib/slides`.

**Caught:**
- `pdlc.ts`: refusal stands, the DQ11 post-pass, an approved Review takes nothing, the present stage when the stage is missing, all roles when the role is missing, last change by a person, the `doubt` call.
- `context.ts`: the history id check.
- `raw.ts`: the merge of unusable histories, the `app` fallback, the sprint name, the sprint date, the links that are not a list, the history guard.
- The engine's acceptance failure, `passed = refused`, the stage rail, the slide stage text, the RefPanel tone, the outcome slide tone.

**Missed:** break 1 and break 18 (see Minor).

The four breaks missed last round (`context.ts` dropped issues, the second Epic, the node slide's regulatory tone, the EvidenceTab tone) are all caught now.

## Not checked

- Typecheck, lint, build
- Real Jira, a browser, PowerPoint
- The merge 5148306
- Incremental and reconcile runs after a review state changes, beyond the builder's tests
