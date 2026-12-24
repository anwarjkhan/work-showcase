# Review 12.3: freshness and "stale" labels

Reviewer: independent of the build. Branch `build/12.3`, reviewed at `cca003f` against base `7a11ed1`. I checked every claim myself and did not rely on the build report. I wrote probes and breaks as temporary edits to tracked test or source files. A script applied each one, ran the named tests and restored the file with `git checkout`. The tree was clean after each one.

**Verdict: not ready to merge. There are two must-fixes.** Both have the same cause. One project's state stands in for the whole Jira source, so a project that has never loaded, or that is stale, can sit behind a clean-looking label. Everything else the packet asks for is in place and tested, and the builder's breaks I repeated are caught.

## Must fix

### M1. A project that has never loaded is hidden, along with its failures

`lib/db/freshness.ts:73-95`.

- `projects` comes only from succeeded runs (lines 73-79).
- The failure query joins each run to the project's latest success (`join (...) g on g.key = k`, lines 87-92). A project with no success is therefore dropped from both.

**Probe REVIEW-PD1** (database). PAY succeeded 4 minutes ago. CARD has one `failed` run with code `budget` and no success. The label reads `"Jira, 4 min ago"`, with `projects: [PAY]` and `lastFailure: null`. CARD is not named, the source is not "not loaded", and there is no "over the hourly limit".

This is not a corner case. When a project is added, its stepped backfill (4.3) ends `failed` with `budget` at every step until it completes, which can take hours. For all that time the top bar reads as a clean, fresh load, while none of CARD's data is on any screen.

- Rule 2 says the oldest project counts, and a project that never loaded is the oldest there is.
- Rule 5 says a source that never loaded says "not loaded".
- Rule 6 says missing records must not look like a clean load.

I agree with the builder that the packet's query, read literally, produces this. But the result breaks rules 2, 5 and 6, so it is a must-fix and not a new rule to add later.

**Suggested fix.** Take the project keys from every Jira run, plus `sync.backfill_position` rows that are not complete. Any key with no success makes the source "Jira, not loaded (CARD)", or a per-project "not loaded" that outranks an age. That key's newer failures and stops still add their suffix.

### M2. "Waiting for a person" on one project hides another project's age and staleness

`lib/data/freshness.ts:114-119` and `:134`.

When `waitingForPerson` is non-empty:

- The whole Jira item becomes `state: 'waiting'`, and the age and the stale wording are dropped for every project.
- `staleAt` is `null`, so no timer is set.

**Probes:**

- **REVIEW-PD2** (database). PAY waits for a person. CARD's latest good run started 50 minutes ago. The label reads `"Jira, waiting for a person (PAY)"` with `state: waiting`. CARD is stale, and the word "stale" is not shown.
- **REVIEW-PJ2** (jsdom). PAY waits, and CARD is 5 minutes old on an open page. There are 0 timers. After 65 minutes the label still reads `"Jira, waiting for a person (PAY)"`, and the announcement is `""`. CARD never turns stale, and nothing is announced.

The existing test `F12 P1` (`lib/db/freshness.db.test.ts`) asserts exactly this masking: CARD is 50 minutes old there.

- P1 says *such a project* reads "Waiting for a person" instead of an age. That is per project, not for the whole source.
- Rule 3 and F03 say the other projects must still go stale on time and be announced.

**Suggested fix.** Work out the age, the stale state and `staleAt` from the projects that are not waiting. Add "waiting for a person (PAY)" as a suffix. Use the "waiting" head only when every project is waiting.

## Should fix

### S1. The age text does not move on an open page

Deviation 8. `components/shell/FreshnessLabel.tsx:46` reads the clock once at mount and again only when the stale timer fires.

**Probe REVIEW-PJ1** (jsdom). The page opens at 4 minutes. After 10 more minutes the label still reads `"Jira, 4 min ago"`, when the true age is 14 minutes.

For Jira the text can be up to 14 minutes wrong. For the portfolio feed, "Portfolio system, 1 h ago" can stay on an open page for 25 hours. A wall display or a tab left open is a normal use.

This does not make stale data look fresh: the change to stale happens at the right millisecond, and F03 passes. So I do not rate it a must-fix. But the visible words state an age that is false, which rule 4's "Jira, 4 min ago" does not allow.

The packet's "one setTimeout, not a polling interval" pulls the other way, so this needs a decision. Either:

- show the instant, not an age, while fresh ("Jira, as of 09:04"), or
- accept a chained minute timeout, and change the packet's wording.

### S2. A failure before the first good load adds no suffix, and a feed that never loaded says nothing

Deviation 3.

**Probe REVIEW-PD3** (database). There is no Jira success, and there is one `failed`/`budget` run. The labels read `["Jira, not loaded", "Portfolio system, 20 h ago"]`, with no "over the hourly limit".

"Not loaded" is already not clean, so this is weaker than M1. But rule 5's suffixes are additive, and the cause (the CSV, the budget or a pause) is the most useful thing to say when nothing has loaded.

In the same way, `describeMeta` (`lib/data/freshness.ts:153`) shows the portfolio feed only once it has loaded. A feed with only `failed` or `rejected` imports is silent instead of saying "Portfolio system, not loaded". The fix for M1 should cover both.

## Nits

- **N1. The sample top bar has an extra gap.** `TopBar.tsx:28` and `:52`. With sample data, `freshness-label` is an empty flex child, and `gap-6` still puts 24 px around it. Every sample screen's top bar therefore moves slightly. F08's "every screen unchanged" holds for text (`merge-base.test.tsx`) but not for pixels. One fix is to leave the gap out when the label is empty, for example with `empty:hidden`. The live region would then need to sit outside that element.
- **N2. A reconcile pause on another project is dropped.** `lib/data/freshness.ts:119`. While PAY waits, a newer ordinary reconcile pause on CARD loses its own "waiting for a person" suffix, because the splice removes it.
- **N3. A clock problem never clears on an open page.** A label that opens on "clock problem" sets no timer, so it keeps that text until a reload even after the clock catches up. This is acceptable, but it is not documented.
- **N4. Pre-12.1 runs.** Deviation 5. A pre-12.1 run (no `project_keys`) never contributes a `lastFailure`, because the failure query joins on project keys. This is harmless for old data. One line in the report would cover it.
- **N5. Not verified: narrow screens.** The label truncates (`truncate`, and the full text is in `title`). At 1366 px, with a long title, the suffix words ("last sync failed") could be cut off on screen, leaving only the icon and part of the sentence. Screen readers still get the whole text. I did not see this in a browser, because no database build was rendered. It is worth a screenshot when M1 and M2 are fixed.

## Verified

| What | Where | How |
|---|---|---|
| Boundary: 14:59.999 is fresh and 15:00.000 is stale (`>=`) | `lib/data/freshness.ts:30` | **Break B1** `>=` became `>`: F02 and F14 failed. Restored |
| Start, not finish (rule 1) | `lib/db/freshness.ts:75` | **Break B5** `r.started_at` became `r.finished_at as started_at`: F05 failed (11:50 against 11:44). Restored |
| Restricted keys never listed (13.1) | `lib/db/freshness.ts:102,114`; the hash format matches `lib/sync/jira/purge.ts:224-225` (sha256 hex of `'key:'+key`) | **Break B2** dropped the `withheld` check: F10 failed, with 4 entries against 3. Restored |
| One `setTimeout`, no interval, one announcement | `components/shell/FreshnessLabel.tsx:62,85` | **Break B3** `setTimeout` became `setInterval`: F03 failed. I read the F03 test: it advances 999 ms, then 1 ms, then 1 h. The announcement is set once, and the timer count is 0 afterwards. Restored |
| Always on: in `NOT_SWITCHABLE` under `FRESHNESS` | `lib/config/sections.ts:315` | **Break B4** removed `'freshness-label'`: F11 failed. Restored. F11 also renders `TopBar` with every switch off and with `production` plus every switch off, and the label still shows its words |
| `unreadable` holds only keys and codes | `lib/data/freshness.ts:81-97` (screen); `lib/db/freshness.ts:107-120` (database) | Read: only `{key, code}` objects are built, and both are checked against patterns. The key pattern `^[A-Z][A-Z0-9]{1,9}-\d+$` matches `PROJECT_KEY` in `lib/sync/jira/env.ts:23`. Every stop and error code in `lib/sync/jira` matches the code pattern. The F10 tests check that no message, value or field reaches `meta.freshness` or the HTML |
| Errors are current for every run | `lib/sync/jira/run.ts:617,676-691` | The normaliser runs over all the project's raw issues each run, so the latest good run's errors are the full current list, not only the changed issues |
| Words plus an icon, never colour alone | `components/shell/FreshnessLabel.tsx:22-28,100` | Every state has its own icon (marked `aria-hidden`) and its own words. The colour only adds to them |
| Not a demo label | `FreshnessLabel.tsx` | It has no `di-demo-label` class, and it sits outside every `SectionPart` in `TopBar` |
| `jira-limit` counts as `budget` (deviation 1) | `lib/db/freshness.ts:30,84` | F12 in the database tests covers both codes |
| Deviation 7 (restricted keys filtered again) | `lib/db/freshness.ts:114` | Proved by B2 |
| Deviation 9: sample data adds no words, and rule 7's mark still holds | `FreshnessLabel.tsx:74-77` | The sidebar's "Synthetic data for demonstration only" is visible on six screens (the new e2e test), and so is the top bar's `data-provenance="sample"` pill at 1536 px and wider. `merge-base.test.tsx` passes without being re-recorded. I accept the deviation (see N1) |
| Deviations 2, 4, 5 and 6 | the type, the counting, `source.test.ts`, `sampleFreshness` | Read. Each is reasoned and tested. Deviation 6's literal 15 is checked against `JIRA_CONFIG` in `freshness.test.ts` |
| pg, Drizzle and the Jira client stay out of the client bundle | `out/_next` after `npm run build` | None of `pg-protocol`, `drizzle-orm`, `api.atlassian.com`, `changelog/bulkfetch`, `requestPoints`, `SEARCH_PAGE_SIZE`, `withheld_ref`, `node:crypto`, `jiraFreshness` or `LIMIT_CODES` is in it. Only `PORTFOLIO_FEED`'s constants and the literal 15 are. `lib/data/bundle.test.ts` passed |
| F13 | `lib/sync/jira/fields.test.ts` | `pollMinutes` is 10 and `staleAfterMinutes` is 15. The old assertion moved into the new test |

## Checks run

All checks ran in the `_build/12.3` worktree, from `/C/dev/...`, on the new database `rev_123r`.

- `npx tsc --noEmit`: clean. `npx eslint .`: clean. The first attempt, started in parallel, picked up a different eslint binary and found no config. Run again on its own with the local v9, it was clean.
- `NO_COLOR=1 npx vitest run --maxWorkers=3` with `DATABASE_URL=…/rev_123r`: **143 files, 2994 passed, 1 skipped**, exit 0.
- `npm run build` (run alone): clean. Then the bundle scan above, and `lib/data/bundle.test.ts`: 16 passed.
- `npm run e2e:sections` (`E2E_SECTIONS_PORT=4375`, system Chrome): **7 passed**, including the new freshness test.
- `npm run e2e:previews-off` (`E2E_PREVIEWS_OFF_PORT=4376`): **2 passed**.
- Probes: REVIEW-PD1, PD2 and PD3 (database), and REVIEW-PJ1 and PJ2 (jsdom). Each fails as described above. They were inserted temporarily and removed with `git checkout`.
- Builder breaks repeated: B1 to B5 above. All five were caught and restored.
