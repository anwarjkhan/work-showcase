# Phase 2 plan: read sync and CSV import

| | |
|---|---|
| Gate | A sandbox load gives the expected counts and findings |
| Opus | Designs the normaliser's edge cases as test cases (`normaliser-cases.md`), shapes the PortfolioFeed interface, designs the schema change, and reviews every packet |
| Sonnet | The API client, paging and rate limits; the normaliser built to the cases; the importer; the CSV row checkers; the sample Jira payloads |
| Opus, as builder | Sign-in to Jira and reading credentials (packet 2.2, part B) |
| Fable | Reviews what Opus builds, if available; otherwise a fresh Opus instance does |
| Haiku | Not used |

## 1. Packets and order

| Packet | Builds | Starts when | Database |
|---|---|---|---|
| 2.1 | Sample Jira payloads, CSV row checkers, sample extracts | Now | No |
| 2.2 | Jira client, field resolution, env config | 2.1's types are in the tree, and phase 1's `.env.example` exists | No |
| 2.3 | Migration `0001`, the normaliser (test-first to the cases), upsert, sync run, `sync:jira` | Phase 1 has passed review, and 2.1 and 2.2 have passed review | Yes |
| 2.4 | PortfolioFeed, CSV parser and feed, importer, `import:portfolio` | 2.3's schema change has passed review | Yes |
| 2.5 | Sandbox seed script, expected file, the gate run | 2.2 to 2.4 have passed review, and the sandbox is ready (section 4) | Yes |

Each packet runs the same way:

1. Sonnet builds it.
2. I run the checks myself.
3. A fresh Opus reviewer reviews it, and never the builder. Fable, if available, reviews what Opus builds.
4. A packet that fails review twice goes to Opus.

## 2. Decisions taken in the design, for the user to see

1. **Ids.**
   - Jira entities are keyed `jira-<jira id>`, so a key change on a project move does not change the id.
   - Work items stay keyed by issue key, as phase 1 decided. The normaliser reports key changes and the writer rewrites them (case N40).
2. **Column ownership.**
   - The PTS feed owns `investment_request_id` and the reported RAG on deliverables and nodes; Jira owns everything else.
   - Where Jira's RAG Commentary or Forecast End disagrees with the feed, the feed wins if it has a status row for that item.
3. **Invalid values become null and are logged, as the spec says.** That means some `core` columns phase 1 made `NOT NULL` become nullable. The app's types still require them, so `DbSource` refuses a database holding such nulls, with a clear error, until phase 3 decides how screens show missing data.
4. **`work_item.deliverable_id` keeps the Deliverable ID field as Jira has it** (normally set only on Epics and Tech Deliverables), as `lib/types.ts` defines it. The resolved deliverable is still used for the outcome, evidence and RAID joins. The spec's rule says the column itself is resolved through the parent chain; the domain type wins, because engine rule R14 needs the raw value.
5. **Themes map to the `programme` node level**, because the model has no theme level. This is a config value, so it is easy to change.
6. **Work products are not read from Jira in phase 2.** No Jira issue type holds them, so every stage's work products load as `missing`. That makes readiness show "not ready" on real data. **Decided on 19 December 2026:** work products get their own issue type, in template 0.3.0. Reading them is task 11.5 of the platform extensions plan, after this phase's normaliser.
7. **Webhooks are left out of phase 2.** They need a public endpoint (platform work, phase 5). Backfill, incremental and nightly reconcile are in.
8. **Data-quality findings DQ1 to DQ8 are separate from engine rules R1 to R17.** The engine runs on loaded data from phase 3.
9. **One optional CSV column is added: `theme` on `investment_requests.csv`.** `InvestmentRequest.theme` has no other source. To confirm with the PTS owner.
10. **The sandbox seed script is the only code in phase 2 that writes to Jira.** It is fenced (packet 2.5 section 3), and only you run it.

## 3. What the gate pack will hold

- The five build reports, the check results and the five review verdicts.
- The gate run (2.5 section 5):
  - Expected and actual counts, error codes and finding codes.
  - The incremental and reconcile results.
  - The CSV import summary.
- A list of anything the sandbox could not show (the manual cases, webhooks, real data volume).

## 4. What I need from you before 2.5 (2.1 to 2.4 do not need it)

1. **A Jira Cloud sandbox site** with template version 0.2.0 applied. That version added Governance Mode, Governance Mode Advice, and Evidence Conditions, plus the `requirements-validation` option on Evidence Kind.
2. **One empty project** in it for the sandbox book, and the board id of its board.
3. **A service account** with read access to that project, and its credentials set as environment variables on your machine only:
   - `JIRA_CLOUD_ID`, and either `JIRA_EMAIL` and `JIRA_API_TOKEN`, or `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` (decision 1 in the platform extensions plan; packet 2.2 supports both).
   - `JIRA_PROJECT_KEYS` and `JIRA_BOARD_IDS`.
   - `JIRA_SITE_KIND=sandbox`.

   The seed script also needs create and transition rights in that project. Grant those only in the sandbox.
4. **The two pilot project keys** for later phases. The sandbox book does not need them.
5. **The open PTS questions.** The importer runs on placeholders until they are answered:
   - The route and status values, and which statuses mean approved.
   - Whether PTS can export the request-to-Jira links.
   - Whether people's emails are in the extract, and whether Jira shows them. Matching people by email needs both.
   - The reporting cadence.
6. Decision 6 (work products): answered on 19 December 2026.
