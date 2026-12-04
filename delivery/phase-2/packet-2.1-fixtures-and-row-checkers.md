# Work packet 2.1: sample Jira payloads and CSV row checkers

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet (`claude-sonnet-5-5`) |
| Review | A fresh Opus instance that did not build it |
| App folder | `prototypes/delivery-intelligence` (paths are relative to it unless they start with `/`) |
| Depends on | Nothing in phase 2. It does not touch the database, so it can run before phase 1 passes review |

## 1. Goal

Two sets of test material that packets 2.3 and 2.4 build against:

1. **Sample Jira payloads.** JSON shaped exactly as Jira Cloud returns it, covering every case in `/delivery/phase-2/normaliser-cases.md`.
2. **CSV row checkers.** One pure function per column table in the spec's "PTS CSV feed" section (5 tables), with tests, plus sample extracts (one good, several bad).

## 2. Files you may touch

Create:

- `lib/sync/jira/fixtures/*.json` and `lib/sync/jira/fixtures/index.ts`, which exports the loaded fixtures with types
- `lib/sync/jira/fixtures/README.md`: one table mapping each case id (N01 to N82) to the fixture file and issue key that covers it
- `lib/sync/jira/types.ts`: TypeScript types for the Jira response shapes the fixtures use (issue, fields, changelog history, sprint, user, status, field). Only the properties we read, with `[key: string]: unknown` on `fields`
- `lib/sync/portfolio/records.ts`: the typed record for each file (`InvestmentRequestRecord`, `InvestmentRequestLinkRecord`, `ReportedStatusRecord`, `PortfolioNodeRecord`, `ManifestRecord`)
- `lib/sync/portfolio/checks.ts`: the row checkers
- `lib/sync/portfolio/checks.test.ts`
- `lib/sync/portfolio/fixtures/<extract-id>/*.csv`: the sample extracts
- `/delivery/phase-2/build-report-2.1.md`

Do not touch anything else.

## 3. Read first

- `/delivery/phase-2/normaliser-cases.md`: every case.
- `lib/jira/template.ts`: `ISSUE_TYPES`, `CUSTOM_FIELDS`, `SYSTEM_FIELDS`, `WORKFLOWS`, `LINK_TYPES`. The fixtures use these names exactly.
- The spec's "Jira Cloud integration" and "PTS CSV feed" sections, in `/prototypes/delivery-intelligence/Delivery Intelligence — Jira Cloud Data Model Spec.md`.
- `lib/types.ts`: `InvestmentRequest`, `PmNode`, `RagStatus`, `ActivityRisk`, `DeliveryRoute`, `PmNodeLevel`.

## 4. Sample Jira payloads

Use the public Jira Cloud REST v3 and Agile v1 response shapes. Do not call any Jira site to get them; write them from the published API documentation. Every account id, name, email and URL is invented: use `example.com` hosts and `5b10ac8d82e05b22cc7d4ef0`-style ids that are obviously fake.

| File | Endpoint it mimics | Holds |
|---|---|---|
| `fields.json` | `GET /rest/api/3/field` | Every custom field in `CUSTOM_FIELDS` with a `customfield_1xxxx` id, plus `Story Points` and `Story point estimate`, plus the system fields. One extra field with a name close to a real one (`Deliverable Id`, wrong case) to prove matching is exact |
| `fields-site-b.json` | Same | A second site where `Story Points` exists and `Story point estimate` does not (case N07) |
| `statuses.json` | `GET /rest/api/3/status` | Every status in `WORKFLOWS` with ids and categories, plus one status not in any workflow (N55) |
| `search-page-1.json`, `search-page-2.json` | `POST /rest/api/3/search/jql` | The issues, split across two pages joined by `nextPageToken`; the last page has `isLast: true` |
| `changelogs.json` | `POST /rest/api/3/changelog/bulkfetch` | Histories for the Tech Deliverables, Outcomes, criteria and reviews, with one issue's histories split across two pages (N57 uses a generated one) |
| `sprints.json` | `GET /rest/agile/1.0/board/{id}/sprint` | Three sprints, with `values` and `isLast` |
| `users.json` | `GET /rest/api/3/user/bulk` | Users, with `accountType` `atlassian` and `app`; one account asked for and not returned (N38) |
| `directory.json` | Not Jira: the directory the normaliser is given | People (with `account_id`), pods (option value to pod id and hub), agent identities, `defaultHubId` |

The issues form one small book, the **fixture book**:

- One Theme, one Initiative.
- Three Tech Deliverables: TD-1001 is the main one, TD-1002 a dependency partner, and a third is a duplicate claim for N21.
- Four Epics and about 25 story-level items and sub-tasks.
- Three Outcomes with six Acceptance Criteria.
- Eight PDLC Reviews, four Evidence, three RAID, two Dependencies and two Milestones.

Each case's oddity sits on its own issue where possible, so one bad value does not hide another. Note in the fixture README which issue carries which case.

Paragraph fields (`description`, RAG Commentary, Return Reason, Rejection Reason, Evidence Conditions) are Atlassian Document Format, as Jira sends them.

## 5. CSV row checkers

One function per file:

```ts
type Checked<T> = { ok: true; value: T } | { ok: false; errors: RowError[] };
interface RowError { column: string; code: RowErrorCode; value: string | null; message: string }
type RawRow = Readonly<Record<string, string | null>>; // empty cell already turned into null by the parser

checkInvestmentRequestRow(row: RawRow): Checked<InvestmentRequestRecord>
checkInvestmentRequestLinkRow(row: RawRow): Checked<InvestmentRequestLinkRecord>
checkReportedStatusRow(row: RawRow): Checked<ReportedStatusRecord>
checkPortfolioNodeRow(row: RawRow): Checked<PortfolioNodeRecord>
checkManifestRow(row: RawRow): Checked<ManifestRecord>
```

- **What a checker does.** It checks only what one row can show: required columns, types, enum values, lengths, patterns, and rules between columns of the same row. It reports every failing column, not just the first. A checker never throws.
- **What it leaves out.** References to other files, uniqueness and the one-request-per-target rule need the whole extract. They belong to the importer (packet 2.4). Leave them out here.
- **Error codes:** `missing-required`, `bad-type`, `bad-enum`, `too-long`, `bad-pattern`, `bad-email`, `rule`.
- **Rules from the spec, plus these decisions:**
  - Emails are lower-cased and trimmed. A valid email is one `@` with a dot in the domain; nothing stricter.
  - Dates are real calendar dates (`2026-02-30` fails).
  - Timestamps are ISO 8601 with a `Z` and nothing else (an offset fails, by the spec's format rule).
  - `route` and `status` take the values of `InvestmentRequest['route']` and `InvestmentRequest['status']` in `lib/types.ts`. These are placeholders until the PTS owner confirms them (spec, "To confirm"). Keep the allowed values in one exported constant per column, so the confirmation is a one-line change.
  - `approved_on` is required when `status` is `approved`, `in-delivery` or `closed`, and must be empty when it is `proposed`. Keep that list as an exported constant too (`APPROVED_STATUSES`).
  - `route` must be `standalone` exactly when `activity_risk` is `low`. This is rule `rule` and matches database check 4.
  - `commentary` is required when `rag` is `red` or `amber`.
  - `target_ref` follows `target_type`: initiative is a Jira key `^[A-Z][A-Z0-9]+-\d+$`; deliverable is `^TD-\d+$`; investment_request and node take any non-empty text.
  - `planned_end` is on or after `planned_start` when both are set.
  - `sha256` is 64 lower-case hex characters. `row_count` is a non-negative integer.
  - One optional column the spec does not have: `theme` on `investment_requests.csv`, because `InvestmentRequest.theme` has no other source. Mark it as "to confirm with the PTS owner" in the build report.
- **Tests:** for each checker, a fully valid row, then one test per rule above that breaks only that rule and expects only that error. Add one row that breaks three rules at once and expects three errors.

## 6. Sample extracts

Under `lib/sync/portfolio/fixtures/`, one folder per extract, using the folder layout from the spec:

| Folder | Purpose |
|---|---|
| `pts-20261126-1730/` | Valid. The spec's example rows, with real sha256 values and with route and status filled in from the placeholder unions. It links to the fixture book's TD-1001 and TD-1002 |
| `pts-20261127-0900/` | Valid, one day later. One request removed (soft delete), one status row replaced by a later `reported_at` |
| `pts-bad-manifest/` | A sha256 that does not match |
| `pts-bad-structure/` | A missing required header, and a stray quote that breaks RFC 4180 |
| `pts-bad-rows/` | Valid structure, but with five failing rows of different kinds, one target claimed by two requests, and a link to an unknown `ir_ref` |
| `pts-mass-delete/` | Valid, but drops 3 of 10 requests (over the 10% pause) |
| `pts-older/` | `as_of` earlier than `pts-20261126-1730` |

Write a small `scripts/` helper only if you need one to compute the sha256 values. If you do, put it in `lib/sync/portfolio/fixtures/make-manifest.mjs` and list it in the build report. Do not add it to `package.json`.

## 7. Definition of done

- `npm test`, `npm run typecheck` and `npm run lint` pass, and the unit test count only grows.
- Every case id N01 to N82 appears in the fixture README with the issue that covers it. N57 and N82 are generated in their tests, so they are listed as "generated".
- No real names, emails, hostnames, account ids or internal tool names.
- No file outside this packet's list is changed. Nothing imports `lib/sync` from `app/`, `components/`, `lib/store`, `lib/engine` or `lib/agents`.
- `/delivery/phase-2/build-report-2.1.md` written: what was built, any deviation and why, open questions, and the commands run with their results.
- Do not commit or push.
