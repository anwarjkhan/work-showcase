# Build report 12.3: freshness and "stale" labels

Branch `build/12.3`, built on `7a11ed1` (12.2 merged). Packet: [packet-12-13-live-sync.md](packet-12-13-live-sync.md), section 5 in full, cases F01 to F14, and the section 9 answers that name 12.3 (M10, Minor 1 to 3, P1). Section 7 has no 12.3 row, so there is no migration.

## What was built

- **`SourceFreshness`** (`lib/types.ts`) has the packet's fields: `asOf`, `lastSyncedAt` (the finish time, kept for the footer), `recordCount`, `projects`, `lastFailure` (`failed`, `budget` or `paused`), `unreadable` (key and code), `limitMinutes`. It also has one field the packet does not name, `waitingForPerson` (deviation 2).
- **Config.** `JIRA_CONFIG.staleAfterMinutes: 15` next to `pollMinutes: 10` (12.2 had already changed that to 10). `PORTFOLIO_FEED.staleAfterMinutes: 1560`. `lib/config/jira.ts` still imports no Jira client, and the label does not import it at all (see "Bundle").
- **`lib/data/freshness.ts`** is pure and client-safe, and imports only the terminology and types. It holds:
  - `freshness(asOf, now, limitMinutes)`, which returns `'fresh' | 'stale' | 'clock-problem' | 'not-loaded'`. Stale starts at exactly the limit (`>=`). A clock problem is an `asOf` more than 60,000 ms after `now`.
  - `staleAt` and `oldestProject`.
  - `describeSource` and `describeMeta`, which give the label's words.
  - `unreadableList`, which keeps only something shaped like an issue key and an error code.
  - `nextChange`, which gives the moment for the one timer.
- **The label's words:**
  - "Jira, 4 min ago" and "Jira, stale: 27 min old (PAY)", naming the oldest project.
  - "Portfolio system, 25 h ago".
  - "Jira, not loaded".
  - "Jira, clock problem: dated after this computer's clock".
  - "Jira, waiting for a person (PAY)" in place of an age (P1).
  - Suffixes: "last sync failed", "over the hourly limit", "waiting for a person", and "3 records could not be read".
- **`lib/db/freshness.ts`** is server-only and is called by `DbSource` when there is no snapshot row. It holds:
  - Jira: `select distinct on (k) k, r.* … unnest(r.project_keys) k … order by k, started_at desc` for each project's latest succeeded run. `asOf` is the **start** of the oldest of those runs.
  - For each project, the newest `failed` or `paused` run that started after that project's latest success, through a `lateral unnest` and a join on the per-project maximum. A failed run whose errors include `budget` or `jira-limit` counts as `budget`.
  - The `unreadable` list comes from the errors of each project's latest good run. An entry is kept only when it has an `issueKey` of that project, and only the key and the code are kept. It must look like `^[A-Z][A-Z0-9]{1,9}-\d+$` plus a short code. A key whose `'key:' || key` hash is in `sync.withheld_ref` is never listed.
  - `waitingForPerson` lists the projects whose `sync.backfill_position` has `paused_run_id` set and is not complete.
  - The portfolio feed: `asOf` is the extract's `as_of`, and its last failure is the newest `failed`, `rejected` or `paused` import after the latest success.
  - A snapshot build (and any `synthetic` run) keeps today's behaviour, with `asOf = lastSyncedAt` (`finishedOnly`).
- **`components/shell/FreshnessLabel.tsx`** (`data-testid="freshness-label"`) is placed in `TopBar`, so it is on every screen.
  - Each source is shown as words with an icon, never colour alone: check, triangle, clock, crossed circle or hand.
  - Sample data: the label element is there (`data-state="sample"`), but it adds no words, sets no timer and is never stale. The sample keeps its own "Sample data" marks (sidebar, provenance pills, Home footer). See deviation 9.
  - The age is worked out in the browser from the built `asOf`. The static HTML has no age. The clock is read at mount (`useSyncExternalStore`, server snapshot `null`), and again only when the one `setTimeout` fires. That timeout is set for the exact moment the next source reaches its limit.
  - When a source goes from fresh to stale while the page is open, one `aria-live="polite"` region (`freshness-announcement`) gets one sentence. A page that opens already stale announces nothing, because the label says it.
  - "N records could not be read" is a `<details>` that opens a list of issue key and error code, and nothing else.
  - It does not carry `di-demo-label`, so Labels off does not hide it.
- **Always on.** `freshness-label` and the label's other test ids (`freshness-item`, `freshness-text`, `freshness-unreadable`, `freshness-unreadable-list`, `freshness-announcement`) join `data-freshness` in `NOT_SWITCHABLE` under `FRESHNESS`. The reason now names the top bar. The label is outside every `SectionPart`.
- **Sample book.** `sampleFreshness()` in `lib/data/synthetic/index.ts` fills the new fields: `asOf = lastSyncedAt`, empty lists, the limits. The sync times and record counts are unchanged.
- README: a "How fresh the data is" paragraph under "Data source and clock".
- Tests (every F case is named with its id):
  - `lib/data/freshness.test.ts` (16, pure): F01, F02, F04, F06, F07, F08, F09, F10, F12 (with P1), F13 and F14.
  - `components/shell/FreshnessLabel.test.tsx` (7, jsdom): F03, F08, F10 and F11.
  - `lib/db/freshness.db.test.ts` (12, Postgres, in `lib/db`, so `npm run test:db` runs it): F04, F05, F06, F07, F10, F12, P1 and F14 through `DbSource`, and the snapshot path.
  - `lib/sync/jira/fields.test.ts`: F13.
  - `e2e-sections/sections.spec.ts`: one browser test that the label is in the top bar on six screens of the `test` profile, a hidden one included, and adds no words to sample data.
  - `components/sections/merge-base.test.tsx` (unchanged) keeps checking that every sample screen and the top bar read as they did at the merge base (F08).

## Deviations from the packet, with reasons

1. **A newer `jira-limit` stop reads "over the hourly limit", like `budget`.** F12 predates 12.2's review (M1), which split Jira's own rate-limit stop into the code `jira-limit`. To a reader of the label, both mean that Jira's hourly room ran out. `LIMIT_CODES = ['budget', 'jira-limit']` in `lib/db/freshness.ts`, and F12's database test covers both codes.
2. **`SourceFreshness.waitingForPerson: string[]`**, a field the packet's type does not have. P1 says a project whose backfill waits for a person reads "Waiting for a person" instead of an age, but nothing in the packet's shape carries that. A newer paused run (`lastFailure.kind = 'paused'`) is not the same thing: an ordinary reconcile pause leaves the age meaningful, because incrementals carry on. With the field set, the label reads "Jira, waiting for a person (PAY)", drops the duplicate "waiting for a person" suffix, and sets no stale timer. In the sentence, "waiting" is lower case after "Jira,"; the packet writes it with a capital letter.
3. **"Not loaded" is the absence of a Jira entry.** The packet's `asOf` is not nullable, so a database with no succeeded Jira run has no `work-tracker` entry. For a `sourceKind: 'jira'` build the label then says "Jira, not loaded" (F07). A failure before the first good load therefore adds no suffix. A database with no succeeded run of any source still fails in `DbSource`, as before.
4. **How the unreadable records are counted.** "N records could not be read" counts distinct issue keys. The list shows each distinct (key, code) pair. One issue with two bad fields is one record with two codes. F10's three errors on three issues read "3 records".
5. **Runs from before 12.1 name no project.** For those runs the Jira entry is as of the newest good run's start, with `projects: []` and no failure. The existing `source.test.ts` case uses such rows. Its expected meta changed to the new shape, and its helper now sets `started_at`.
6. **Sources other than Jira and the portfolio feed** exist only in sample data. They get the feed's daily limit so that the shape is complete, and the label never shows them. The sample book writes Jira's 15 as a literal, so that the static build does not bundle `lib/config/jira.ts` and the template. A test (F13, in `freshness.test.ts`) checks that it equals `JIRA_CONFIG.staleAfterMinutes`.
7. **Restricted keys are filtered a second time.** Purge step 6 (13.1) already scrubs past runs' errors. `DbSource` also drops any unreadable key whose hash is in `sync.withheld_ref`, so the list cannot name a restricted issue, even from a row the purge has not reached. The F10 database test checks it.
8. **The age text does not tick every minute.** The packet asks for one `setTimeout` for the moment the limit is reached, and not polling. So "Jira, 4 min ago" stays as it was rendered until the label turns stale, or until the page is reopened. The store's real clock (5-minute interval) is separate and was not used for the label.
9. **Sample data adds no words to the top bar.** My first build showed a "Sample data" pill in the label. The full suite then failed `merge-base.test.tsx`, because the top bar's text had changed on every scope. F08 says "every existing screen unchanged", and rule 7 says sample data *keeps* its "Sample data" mark, which the sidebar, the provenance pills and the Home footer already carry. So for sample data the label renders as an empty, always-present element, and `merge-base.json` was not re-recorded. F11 is tested with a Jira store and every switch off, and there the label shows its words.

## The break list

Each break was one line, applied by a script (`b123-break.mjs` in the orchestrator's scratch folder) that ran the named tests and restored the file. Every break made at least one test fail, and every file was restored and checked afterwards.

| Guard | Break | Failed |
|---|---|---|
| 15:00.000 boundary | `age >= limit` became `age > limit` | F02, F14, F03 |
| Oldest project named (label) | `<` became `>` in `oldestProject` | F04 (pure) |
| Oldest project (database `asOf`) | `<` became `>` in the reduce | F04 and F06 (database) |
| Start, not finish | the per-project query read `r.finished_at as started_at` | F04, F05, F06, F10, F12 (database) |
| Clock problem | `if (false && -age > …)` | F09 |
| "last sync failed" suffix | suffix only for kinds other than `failed` | F06 |
| "over the hourly limit" words | `budget: 'last sync failed'` | F12 (pure) |
| `jira-limit` counts as budget | `LIMIT_CODES = ['budget']` | F12 (database, `jira-limit` half) |
| Pause kind | dropped the `paused` branch of the kind | F12 pause, F12 P1 (database) |
| Only failures newer than the good run | `f.started_at > g.good - interval '1 day'` | F06 "a good run newer than the failure clears it" |
| P1 waiting for a person | the `backfill_position` query read `where false` | F12 P1 (database) |
| Unreadable: keys and codes only (label list) | `out.push(u)` (the whole entry) | F10 (pure) |
| Unreadable: keys and codes only (screen) | rendered `JSON.stringify(u)` in the list | F10 (jsdom) |
| Unreadable: keys and codes only (database) | pushed `message` with the key and code | F10 (database) |
| Unreadable: never a restricted key | dropped the `withheld_ref` check | F10 (database) |
| Always-on label (switch list) | removed `freshness-label` from `NOT_SWITCHABLE` | F11 |
| Always-on label (top bar) | removed `<FreshnessLabel />` from `TopBar` | F11 (every switch off, Jira store), F08 (top bar) |
| Sample never stale (rules) | removed `if (isSample(meta)) return []` | F08 (pure) |
| Sample never stale (label) | `const sample = false && isSample(meta)` | F08 (jsdom, "adds no words to a sample screen") |
| The single setTimeout | `setTimeout` became `setInterval` | F03 |

The jsdom F08 tests did not fail when only the pure guard was broken, because the label checks for sample data itself. In the same way, `merge-base.test.tsx` did not fail when only the label's own check was broken, because `describeMeta` already gives nothing for sample data. Each of the two guards has a test that fails when it alone is broken. The sample and top-bar breaks were run again after the change in deviation 9.

## Checks

- `npx tsc --noEmit`: clean. `npx eslint .`: clean. `npm run build`: clean.
- The built chunks (`out/_next`) hold no `pg-protocol`, `drizzle-orm`, `api.atlassian.com`, `changelog/bulkfetch`, `requestPoints`, `SEARCH_PAGE_SIZE`, `budget_use`, `withheld_ref` or `node:crypto`. `lib/data/bundle.test.ts` passed against them.
- `npm run e2e:sections` (port 4275): 7 passed, including the new freshness test. `npm run e2e:previews-off` (port 4276): 2 passed.
- Full vitest suite with `DATABASE_URL=…/rev_123` and `--maxWorkers=3`: the first run, after the first commit, failed `merge-base.test.tsx` (deviation 9). It was fixed in the second commit, and the suite was run again after that commit (result reported to the orchestrator).

## For the reviewer

- **The main `e2e/` suite with the system Chrome** (`PW_CHROMIUM_PATH`) fails on every page with one console error, a 404 for `/favicon.ico`. The app has no favicon, and the system Chrome asks for one. I confirmed with a probe that it is the favicon, not anything this change loads. That suite is not in this task's checks. In the same run, the 1366 px horizontal-overflow assertions, which come before the console check, did not fail.
- `lastSyncedAt` and `recordCount` of the Jira entry are still the newest succeeded run's finish and count, as the footer showed before. For an incremental run, that count is only the issues that run touched. This is unchanged from before, but it is now beside per-project data.
- A project that has runs but has never succeeded does not appear in `projects`, as the packet's query defines. So if PAY is loaded and CARD has only failed, the label shows PAY's age. That follows the packet, but it may deserve a rule of its own.
- The label reads `seed.meta` from the store (the built data), and `Date.now()` for the age, by design. The store's clock is not used.
- No screenshots: the two in the scratch folder (`b123-topbar-*.png`) show the first version's sample pill, which was removed (deviation 9). No database build was screenshotted, so the label's look with real data has been checked only in jsdom.
