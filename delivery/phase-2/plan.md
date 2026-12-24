# Phase 2 plan: read sync and CSV import

| | |
|---|---|
| Gate | A sandbox load gives the expected counts and findings |
| Opus | Designs the normaliser's edge cases as test cases (`normaliser-cases.md`), shapes the PortfolioFeed interface, designs the schema change, and reviews every packet |
| Sonnet | The API client, paging and rate limits; the normaliser built to the cases; the importer; the CSV row checkers; the sample Jira payloads |
| Opus, as builder | Sign-in to Jira and reading credentials (packet 2.2, part B) |
| Other models | Not used. A fresh Opus instance reviews what Opus builds |

## 1. Packets and order

**Sandbox gate pending.** Reviewed 19 December 2026 on `phase-2-read-sync` at `7352943`. The [platform development plan](../../prototypes/delivery-intelligence/Delivery%20Intelligence%20%E2%80%94%20Platform%20Extensions%20Plan.md#what-to-finish-next) tracks the build branches and task order. The local changes are integrated in the working tree and still need independent review and merge.

| Packet | Status | Remaining work | Database |
|---|---|---|---|
| [2.1](packet-2.1-fixtures-and-row-checkers.md) | Merged | [Fixtures, sample extracts and row checkers](build-report-2.1.md) include the [review](review-2.1.md) fixes. Use them for 2.3 and 2.4. | No |
| [2.2 A](packet-2.2-jira-client.md) | Merged | [Site config, client and resolver](build-report-2.2a.md) include the [review](review-2.2a.md) fixes. Tasks 09.1 to 09.3 and 09.5 are complete. | No |
| [2.2 B](packet-2.2-jira-client.md) | Awaiting review | Both sign-in methods and environment checks are integrated locally. Review credential handling and token refresh. | No |
| [2.3](packet-2.3-normaliser-and-sync.md) | Awaiting review | Review migration `0001`, `DbSource`, the [cases](normaliser-cases.md), [normaliser](build-report-2.3-normaliser.md) and [writer and sync](build-report-2.3.md). | Yes for integration tests |
| [2.4](packet-2.4-csv-importer.md) | Awaiting review | The [parser](build-report-2.4-parser.md) is merged. Review the [feed and importer](build-report-2.4.md) and check the handoff to the Jira writer. | Yes for the importer |
| 2.3 and 2.4 commands | Awaiting review | Review the summaries and JSON for `sync:jira`, `sync:jira:dry` and `import:portfolio`. | Yes, except `sync:jira:dry` |
| [2.5](packet-2.5-sandbox-gate.md) | Offline checks complete | Independently review [sandbox writes and limitations](build-report-2.5.md). The product owner runs the live gate after setup. | Yes for the gate |

### Checks before the sandbox

- [x] Apply `0001` to a fresh database, rerun the phase 1 contract and verify that regenerating the schema creates no new migration.
- [x] Confirm the [normaliser case suite](normaliser-cases.md) fails against the stubs and passes against 09.8.
- [x] Backfill a blank database. Test the default `hub-ldn` and sandbox directory `hub-london` separately. Check reference data before dependent rows.
- [x] Check repeat loads, overlap, recovery, malformed pages, empty scope, excessive deletion and confirmation. The threshold is `maxDeletionShare` in `lib/config/jira.ts`.
- [x] Run every extract in packet 2.4's test table and verify late links with `applyPortfolioAssignments`.
- [x] Apply PTS assignments in the Jira transaction and prove that a later Jira run retains feed-owned fields.
- [x] Compare offline results and exercise the seed preview without network access.
- [ ] Independently review every sandbox write, approve the credential paths and collect live results for the gate pack.

Use the builder named in each packet. The orchestrator reruns the checks and a fresh Opus reviewer reviews each build. Follow the platform plan's handoff rules if a task is returned twice.

## 2. Decisions taken in the design, for the user to see

1. **Ids.**
   - Jira entities are keyed `jira-<jira id>`, so a key change on a project move does not change the id.
   - Work items stay keyed by issue key, as phase 1 decided. The normaliser reports key changes and the writer rewrites them (case N40).
2. **Column ownership.**
   - The PTS feed owns `investment_request_id` and the reported RAG on deliverables and nodes; Jira owns everything else.
   - Where Jira's RAG Commentary or Forecast End disagrees with the feed, the feed wins if it has a status row for that item.
3. **Missing values.** Migration `0001` makes selected `core` columns nullable. Log invalid values and store null where allowed. Follow the case rules for rows that still violate constraints. The local [WP11 implementation](../wp11/missing-values.md) preserves all 21 new nullable fields through `DbSource` and handles them in the engine, screens, slide previews and exported packs. Independent review is pending.
4. **`work_item.deliverable_id` keeps the Deliverable ID field as Jira has it** (normally set only on Epics and Tech Deliverables), as `lib/types.ts` defines it. The resolved deliverable is still used for the outcome, evidence and RAID joins. The spec's rule says the column itself is resolved through the parent chain; the domain type wins, because engine rule R14 needs the raw value.
5. **Themes map to the `programme` node level**, because the model has no theme level. This is a config value, so it is easy to change.
6. **Work Products from Jira.** The local reader maps template 0.3.0 Work Products to the expected stage by type. Migration `0002` stores the issue key, owner and document link. Release readiness still uses required evidence and critical dependencies. Check the [Work Product cases](../wp11/missing-values.md#jira-work-products) in the sandbox.
7. **Webhooks are left out of phase 2.** They need a public endpoint (platform work, phase 5). Phase 2 provides backfill, incremental and reconcile commands. Scheduling the nightly run belongs to WP12.
8. **Data-quality findings DQ1 to DQ8 are separate from engine rules R1 to R17.** The engine runs on loaded data from phase 3.
9. **One optional CSV column is added: `theme` on `investment_requests.csv`.** `InvestmentRequest.theme` has no other source. To confirm with the PTS owner.
10. **The sandbox seed script is the only code in phase 2 that writes to Jira.** It is fenced (packet 2.5 section 3), and only you run it.

## 3. What the gate pack will hold

- Build reports, check results and independent review verdicts for every packet, including separately reviewed parts and evidence that required fixes landed.
- Evidence from the [gate run](packet-2.5-sandbox-gate.md#5-the-gate-run-done-by-the-user-recorded-in-the-gate-pack)
  - Expected and actual counts, error codes and finding codes.
  - The incremental and reconcile results.
  - The CSV import summary.
- A list of anything the sandbox could not show (the manual cases, webhooks, real data volume).

## 4. Setup for the live gate and pilot

Packets 2.1 to 2.4 and the offline checks for 09.13 use sample data. Only the product owner runs commands that contact the sandbox.

1. **A Jira Cloud sandbox site** with [template 0.3.0](packet-05-work-product-template.md) applied, including the Work Product type. Run the verifier on the sandbox export and obtain Jira admin sign-off (WP05).
2. **One empty project** for the sandbox book and its board ID.
3. **A service account** with read access to that project, and its credentials set as environment variables on your machine only:
   - `JIRA_CLOUD_ID`, and either `JIRA_EMAIL` and `JIRA_API_TOKEN`, or `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` (decision 1 in the platform extensions plan; packet 2.2 supports both).
   - `JIRA_PROJECT_KEYS` and `JIRA_BOARD_IDS`.
   - `JIRA_SITE_KIND=sandbox`.

   Check that the account can read boards and sprints. The seed script also needs permission to create, link, edit and transition issues in the empty sandbox project only.
4. **PTS onboarding (WP10).** Confirm the following with the PTS owner and validate a first approved extract at the firm. The gate run itself uses the sample extract in packet 2.5.
   - The route and status values, and which statuses mean approved.
   - Whether PTS can export the request-to-Jira links.
   - Whether people's emails are in the extract, and whether Jira shows them. Matching people by email needs both.
   - The reporting cadence and whether the optional `theme` column is available.

**For the pilot after discovery**, obtain the two project keys and agree the named pilot group. The sandbox book only needs the empty project above.
