# Build report 2.1: sample Jira payloads and CSV row checkers

Builder: Sonnet (`claude-sonnet-5-5`). Not committed, not pushed (git not used).

## What was built

All paths are under `prototypes/delivery-intelligence/`.

Jira side, in `lib/sync/jira/`:

- `types.ts`: Jira response types (issue, fields, ADF, changelog history, sprint, user, status, field definition, link, search and bulk pages).
- `fixtures/fields.json`, `fields-site-b.json`, `statuses.json`, `search-page-1.json`, `search-page-2.json`, `changelogs.json`, `sprints.json`, `users.json`, `directory.json`.
- `fixtures/index.ts`: loads each file, typed. Also exports `jiraFixtures` (the whole set) and the `DirectoryFixture`, `UsersFixture` and `ChangelogsFixture` types.
- `fixtures/README.md`: the file table, the book inventory, and one row per case (N01 to N82) with fixture file and issue or history id. N41, N57 and N82 have no payload (run mode or generated); N40 is built in the test from DEMO-20; N80 and N81 use the whole set.

Portfolio side, in `lib/sync/portfolio/`:

- `records.ts`: the five record types.
- `checks.ts`: the five checkers (`checkInvestmentRequestRow`, `checkInvestmentRequestLinkRow`, `checkReportedStatusRow`, `checkPortfolioNodeRow`, `checkManifestRow`) and the exported constants `ACTIVITY_RISK_VALUES`, `ROUTE_VALUES`, `STATUS_VALUES`, `APPROVED_STATUSES`, `LINK_TARGET_TYPE_VALUES`, `STATUS_TARGET_TYPE_VALUES`, `RAG_VALUES`, `NODE_LEVEL_VALUES`, `COMMENTARY_REQUIRED_RAG`, `STANDALONE_ROUTE`.
- `checks.test.ts`: 117 tests.
- `fixtures/pts-20261126-1730/`, `pts-20261127-0900/`, `pts-bad-manifest/`, `pts-bad-structure/`, `pts-bad-rows/`, `pts-mass-delete/`, `pts-older/`, each with its CSV files and `manifest.csv`.
- `fixtures/make-manifest.mjs`: helper that writes `manifest.csv` (row counts and sha256). Not in `package.json`.

The fixture book: 1 Theme, 1 Initiative, 5 Tech Deliverables, 4 Epics, 24 stories plus 1 sub-task, 3 Outcomes, 6 Acceptance Criteria, 8 PDLC Reviews, 4 Evidence, 3 RAID, 2 Dependencies, 2 Milestones (64 issues; DEMO-36 appears twice for N42, so 65 entries). Every custom field in `CUSTOM_FIELDS` and every status in `WORKFLOWS` is in `fields.json` and `statuses.json`. A throwaway test (since deleted) checked this against `lib/jira/template.ts`, and that every issue type name exists in `ISSUE_TYPES`, and that every case id has a README row.

## Deviations and why

1. **Five Tech Deliverables, not three.** N02 (lower-case id) and N03 (no id) each need their own Tech Deliverable, and N01 (`" TD-1001 "`) sits on TD-1001 itself. DEMO-6 and DEMO-7 are the extras. They have no changelog.
2. **N50 as written contradicts the stage order.** The case says Ideation, Design, Build, two forward moves, no finding. In `PDLC_STAGES`, Design and Build are not neighbours (Risk, Control & Compliance sits between), so that sequence would raise DQ2. The fixture covers N50 as Ideation to Design (history 70001) then Design to Risk (history 70010), two forward moves with no skip. TD-1001 also reaches Build later (70012). Opus should either fix the case text or confirm what the normaliser treats as a skip.
3. **Case sequence on shared issues.** The PDLC cases N50 to N55, N58 to N60 all live on TD-1001's changelog, as one coherent run of 14 histories (it ends in Build). N53 and N56 are on TD-1002. A test that needs one case alone should slice the histories by id (the README lists them).
4. **`isLast` on search pages.** The packet asks for it, so page 1 has `isLast: false` and page 2 has `isLast: true`, with `nextPageToken` on page 1. I am not certain the live `search/jql` endpoint returns `isLast`; packet 2.2 should not rely on it over the token.
5. **File shapes that are not a single Jira response.** `changelogs.json` is `{ pages: [...] }` (two bulk-fetch responses, with a `_comment` key). `users.json` is `{ request: { accountId: [...] }, response: {...} }` so that N38 can show an account asked for and not returned. These are the only places the files are wrapped.
6. **`directory.json` shape is my guess.** The packet names the contents (people with `account_id`, pods, agent identities, `defaultHubId`) but not the keys. I used `people[].account_id`, `pods[].option/podId/hubId`, `agentIdentities[].handle/account_id`, plus `hubs`. Packet 2.3 should adopt it or change it.
7. **Cross-column errors all use code `rule`.** That covers the route rule, `approved_on` required and empty, `commentary` required, and `planned_end` before `planned_start`. The packet named `rule` only for the route rule. A missing `approved_on` could also have been `missing-required`; I chose one code per kind so tests and the importer treat them alike.
8. **Strict timestamps.** `YYYY-MM-DDTHH:MM:SSZ` only: no fractional seconds, no offset. The spec's format rule gives one example without fractions.
9. **Whitespace.** Single-line text columns are trimmed and a whitespace-only value counts as empty. `objective` and `commentary` keep their text as sent. Emails are trimmed and lower-cased as the packet says.
10. **`pts-20261126-1730` has 10 requests, not the spec's 2.** It keeps the spec's two example rows (IR-1042, IR-1077) and adds IR-1101 to IR-1108. Reason: the packet says `pts-mass-delete` "drops 3 of 10 requests" and `pts-20261127-0900` removes one. With only 2 rows, removing one is 50%, which would trip the 10% pause on the "valid" next-day extract. With 10, the next-day load removes 1 of 10 (not over 10%) and `pts-mass-delete` removes 3 of 10. Links (3) and status rows (3) are the spec's.
11. **Extra column in one extract.** `pts-20261127-0900/investment_requests.csv` carries the optional `theme` column, and that extract also has a `portfolio_nodes.csv` (2 rows), so the optional file and column are exercised.
12. **Test file reads fixtures.** `checks.test.ts` includes a small strict RFC 4180 reader and tests that the sample extracts behave as described (valid rows pass, hashes match, bad-manifest mismatches one file, bad-structure has a missing header and a stray quote, bad-rows has exactly five failing rows). The reader is test-only; the real parser is packet 2.4.
13. **A checker also catches a throw.** `guarded()` turns an unexpected exception into a failed row, so "never throws" holds even for odd input.

## Left out on purpose (importer, packet 2.4)

References between files (`ir_ref` must exist, the unknown `ir_ref` in `pts-bad-rows`), uniqueness, the one-request-per-target rule (`TD-2001` claimed twice in `pts-bad-rows`), cycles in `parent_ref`, a `parent_ref` equal to its own `node_ref`, manifest consistency across rows (`extract_id` matches the folder and is the same on every row, `as_of` the same on every row) and which file names are allowed in the manifest. The checkers do not look at unknown columns.

## Open questions

1. **Line endings in the sample CSVs.** The sha256 values are over the bytes on disk (LF). This checkout has `core.autocrlf=true` and the repo has no `.gitattributes`, so a clone on Windows may turn the files into CRLF and break every hash and the tests that compare them; Linux CI will check out LF. Suggest a `.gitattributes` line `lib/sync/portfolio/fixtures/** -text` (outside this packet's file list, so not added).
2. **`theme`** on `investment_requests.csv` is an optional column the spec does not have, added because `InvestmentRequest.theme` has no other source. Confirm with the PTS owner.
3. **Route and status values** (`formal`/`standalone`, `proposed`/`approved`/`in-delivery`/`closed`) and which statuses mean approved are placeholders from `lib/types.ts`. One line each: `ROUTE_VALUES`, `STATUS_VALUES`, `APPROVED_STATUSES` in `lib/sync/portfolio/checks.ts`.
4. **N50 text** (see deviation 2).
5. **Mass-delete baseline.** The importer test for `pts-mass-delete` should load `pts-20261126-1730` first (10 requests: the fixture drops IR-1106, IR-1107, IR-1108).
6. **Dependency status cases.** N70 says Blocked and Delivered map directly, and other statuses use dates. The book has DEMO-100 (In progress, Need By 2026-12-01, Committed 2026-12-15) and DEMO-101 (Requested). There is no Blocked or Delivered dependency issue; the test can change the status in memory.

## Commands and results

Run from `prototypes/delivery-intelligence`. The other builder's work in `lib/db` did not break any check, so nothing had to be scoped.

| Command | Result |
|---|---|
| `npx vitest run lib/sync` | 1 file, 117 tests passed |
| `npm test` | 46 files passed, 2 skipped; 733 tests passed, 16 skipped (749) |
| `npm run typecheck` | passed (typegen, then `tsc --noEmit`, no errors) |
| `npm run lint` | passed (`eslint .`, no output) |
| `npx tsc --noEmit -p .` | 0 errors |
| `npx eslint lib/sync` | clean |

The JSON fixtures and the README were produced by a throwaway generator script kept outside the repo (in the session scratchpad), so they are not reproducible from the repo; the files are the source. `make-manifest.mjs` was run as `node lib/sync/portfolio/fixtures/make-manifest.mjs <folder> <as_of>` (with `--lines` for `pts-bad-structure`); the `pts-bad-manifest` hash for `investment_request_links.csv` was then edited by hand (first hex digit changed).

Files outside this packet's list: none touched. Nothing imports `lib/sync` from `app/`, `components/`, `lib/store`, `lib/engine` or `lib/agents`.

## Fixes after review

All changes are inside `lib/sync/**` and this report. Same session, no git.

1. **F1.** DEMO-4 history 70101 now goes Ideation to Risk & control (N53, corrected case). New history 70102 moves Risk & control to Build (10 Mar), so the old Build to Launch and Launch to Closed histories are now 70103 and 70104. N56 is 70104.
2. **F2.** README rows for N50, N53 and N56 follow the corrected case text and new ids. The N40 row now lists both search pages. The book table lists DEMO-8.
3. **F3.** New clean Tech Deliverable DEMO-8 (`TD-1005`, status Risk & control, parent DEMO-2) with histories 70201 (Ideation to Design) and 70202 (Design to Risk & control), neighbours only. N50 is now on DEMO-8 and needs no slicing. The book has 6 Tech Deliverables and 65 issues (66 entries with the duplicate DEMO-36). N51 and N52 are still on DEMO-3 (histories 70002 and 70005).
4. **F4.** DEMO-29 (N09) now has the registered app account as assignee (account ending a1) and Human Reviewer Ben, so once `Code-Bot` is treated as absent the only error is `invalid-pattern` on `agentId` (the assignee fallback resolves to the registered identity, no DQ6). I re-read the other single-case issues (DEMO-22 to 28, 30 to 39, 51 to 55, 6, 7, 13, 42 to 48, 80 to 83, 90 to 111) and found no further accidental second oddity. DEMO-53 and DEMO-54 (N26) have no Epic, so they would also raise DQ5 unless the normaliser skips cycle members; that is a case-text question for Opus, not changed.
5. **Directory keys** are camelCase: `accountId` on people and agent identities, `jiraOption` on pods. `fixtures/index.ts` types updated.
6. **too-long** counts Unicode code points (`[...s].length`). New test: 255 emoji pass, 256 fail. Fractional-second timestamps are still rejected.

Results: `npx vitest run lib/sync` 118 tests passed (was 117). `npx tsc --noEmit -p .` reports errors only outside `lib/sync` (components/about, lib/agents tests, lib/data tests: another builder's work in progress); 0 errors in `lib/sync`. `npx eslint lib/sync` clean.
