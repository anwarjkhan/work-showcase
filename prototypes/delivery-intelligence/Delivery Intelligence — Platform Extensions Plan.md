# Delivery Intelligence — Platform Extensions Plan

Draft, 19 December 2026. This file is an export of the working plan; diagrams are redrawn in Mermaid and the roadmap as a table. Names of internal systems and figures from internal data are left out of this public copy.

## Development status

Updated 20 December 2026 on `phase-2-read-sync` at `7352943`. **6 of 120 tasks are merged. The 114 open tasks include 15 implemented locally and awaiting review (05.1, 05.2, 09.4, 09.6 to 09.10, 09.12, 09.13 and 11.1 to 11.5).** The count covers the numbered tasks below. The approved [phase 1](../../delivery/phase-1/gate-pack-01.md) and [phase 3](../../delivery/phase-3/gate-pack-3.1.md) gates predate those tasks.

| Build stage | Merged | Open | Next step |
| --- | ---: | ---: | --- |
| 1. Jira and portfolio import | 5 | 7 | Review the seven local changes together, including the sign-in paths, deletion guard and Jira/PTS ownership tests. |
| 2. Pilot features and preparation | 1 | 31 | Review [WP11](../../delivery/wp11/missing-values.md), including migration `0002`, the slides and Work Product imports. Extend the sync locks (12.1), then schedule sync and reconciliation (12.2) and show freshness (12.3). |
| 3. Server and automated checks | 0 | 12 | Design the server (16.1), then build the app schema (17.1 and 17.2) before the action routes (16.4). |
| 4. Settings and section switches | 0 | 15 | Build the settings service, configuration checks and admin controls. |
| 5. Access, rules, front door and scale | 0 | 19 | Design permission checks, register the rules and test loading by scope. |
| 6. Automation and operations | 0 | 20 | Test write-back against simulated Jira and prepare monitoring and guides. |
| At the firm | 0 | 10 | 01.2, 07.1, 14.1, 28.1 to 28.5, 30.2 and 31.1 need firm inputs. Approvals and live checks are tracked separately. |

See [what to finish next](#what-to-finish-next) for task IDs and dependencies, the [phase 2 plan](../../delivery/phase-2/plan.md) for the sandbox gate and [build order](#build-order-now-then-at-the-firm) for the complete sequence.

## Recommendations at a glance

Run the work as a short mobilisation and three releases: a read-only pilot on live data, then the managed platform, then governed automation. Build first on sample data, with the firm’s details left as configuration, because the firm’s environment is not available yet (see Build order). Once it is, mobilise (the code’s permanent home, accounts, approvals and a baseline), because approvals, not building, set the pace there. Start the estate discovery scanner as soon as its read-only account and the Jira client exist: it extends the template verifier already in the repository, and its results pick the pilots. Build the Jira integration, settings and rules engine in that order, because each needs the one before it. Layer the agent flavours on the rules engine, keeping reasoning models for free text and wording. Add the landing page as a thin signed-in front door inside the same app. Hold the knowledge graph: expose the graph already in Postgres first, and project it into Neo4j only when a stated trigger is met. Plan production readiness (access mirrored from Jira, engineering controls, operations and scale) as work packages in their own right, not a closing checklist. The estimates cover the original scope. Re-estimate the remaining work after build stage 3.

| # | Extension | Verdict | Why | Release | Rough size | Depends on |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Jira REST integration | Build, read-first | It is the point of the product; phases 2, 4 and 6 cover it. The read client and field resolver are in place | R1 read; R3 write-back | About 5.5 weeks (WP09, WP12, WP25) | Template built in a sandbox and signed off; service account; PTS answers; decision 1 |
| 2 | Rules engine | Build in two layers | Thresholds and rule scope need changing without a release; detection rules and governance controls stay in code | R2 layer 1; R3 layer 2 | About 6 weeks (WP20, WP27) | Server runtime, settings, decision 4 |
| 3 | Settings and administration | Build with 1 and 2 | Today every setting is a hand-edited TypeScript file; real use needs audited, role-gated changes, access mirrored from Jira, and a way to switch sections on in stages | R2; section switches start in R1 | About 7.5 weeks with the app schema, data access and section switches (WP17 to WP19, WP32) | Server runtime, single sign-on |
| 4 | Landing front door | Build thin, inside the same app | Different audiences need different starting points; a separate website adds a deployable and a second sign-in for no gain | R2 | About 1.5 weeks (WP21) | Server runtime, sign-in |
| 5 | Delivery knowledge graph | Graph view now; Neo4j when triggered | The data is already a graph in Postgres; a graph view covers the first questions; a Neo4j projection waits for evidence it is needed | R3 | About 1.5 weeks for the view and API (WP29) | Live Jira data |
| 6 | Jira estate discovery and gap analysis | Build first | Thousands of projects on template variants; the template and its verifier already exist as code; results choose pilots and drive remediation | R1, starting in R0 if its account is ready | About 3 weeks (WP08) | A read-only discovery account with admin-level read (decision 9); the Jira client (packet 2.2) |
| 7 | Agent flavours | Build on the rules engine | Most agents are rule-shaped; decision models give business-owned, explainable logic; reasoning through the firm’s agent platform only for free text and wording | R0 spike; R3 | About 6 weeks (WP07, WP26, WP28) | Rules engine layer 1, decisions 10 and 11, model risk route |
| 8 | Foundations, production readiness and adoption (added in review) | Plan and fund as work packages | Approvals, the server runtime, access, operations, scale-out and adoption decide whether a pilot can become a service | R0 to R3 | About 20 weeks across 16 packages, plus rollout waves | Code home (decision 12), platform onboarding, approvals |

End to end that is about 24 weeks from mobilisation to the end of release 3, against 16 to 18 in the first draft. The difference is work the first draft left out (mobilisation, approvals, access, operations, scale-out and adoption), not slower building. The building is split into 120 tasks, each given to the cheapest model that can do it safely ([Build breakdown and model handoffs](#build-breakdown-and-model-handoffs)). Decisions 14 to 16 are settled. The first outstanding decisions for mobilisation are 12 (code home), 9 (discovery access) and 1 (Jira authentication).

## Starting point

Phases 1 and 3 are built, and their gates were approved on 19 December 2026, so the plan starts further on than its first draft assumed. Phase 2 is part-built and the Jira template already exists as code. The detailed Jira data model lives in [Delivery Intelligence — Jira Cloud Data Model Spec](Delivery%20Intelligence%20%E2%80%94%20Jira%20Cloud%20Data%20Model%20Spec.md); the packets, build reports, reviews and gate packs live in the repository’s delivery folder.

| Area | State on 19 December 2026 | Where | What it means for this plan |
| --- | --- | --- | --- |
| Phase 0: Jira template | [Template 0.3.0](../../delivery/phase-2/packet-05-work-product-template.md), guide and offline verifier are implemented locally. Sandbox verification and admin sign-off remain open | lib/jira/ | The target manifest for discovery already exists, and the verifier is the comparison core to extend |
| Phase 1: schema and DbSource | Built, reviewed and approved: core and sync schemas; synthetic data round-trips identically in CI | lib/db/ | PR #2 was closed in its favour. The raw schema arrives with packet 2.3; the app schema (approvals, audit, write queue, credentials, settings) is not built |
| Phase 2: read sync and CSV import | Merged [2.1](../../delivery/phase-2/build-report-2.1.md) (fixtures and row checks), [2.2 A](../../delivery/phase-2/build-report-2.2a.md) (config, read client and field resolver) and the [2.4 parser](../../delivery/phase-2/build-report-2.4-parser.md). Migration `0001`, normalisation and portfolio imports work on samples. Jira sign-in, the Jira writer, sync commands and sandbox gate remain open | delivery/phase-2/, lib/sync/ | The critical path to live data |
| Phase 3: app reads the database | Built, reviewed and approved: the app builds from a Postgres snapshot; fresh data needs a new build | lib/data/, lib/db/source.ts | 15-minute freshness comes with the server runtime, which the pilot uses from the start (decision 15) |
| Engine and rules | Rules R1 to R17 (R17 flags a relaxed governance mode on T3 and T4) with parameters in one file; the sync design adds data-quality checks DQ1 to DQ8 | lib/engine/, lib/config/thresholds.ts | Rules engine layer 1 starts from this file |
| Governance | Controls G1 to G6 in code | lib/agents/governance.ts, lib/config/risk-tiers.ts | G2 to G6 stay in code; only G1’s ceiling becomes a setting |
| Settings, as files | Terminology, organisation tree, PDLC stages and reviews, permissions, record fields | lib/config/\*.ts | Taken over by the settings section |
| CI | Typecheck, lint, migrations and the unit suite against Postgres 16 on every push; browser tests run locally only | .github/workflows/ | Browser tests and security scans join CI (WP23) |
| Function environment | A real portfolio extract for one function, with no Jira data; kept out of this repository | Local only | Proves the PTS side; discovery and the connector fill the Jira side |

### Open items carried from the delivery records

- **Work products.** The local Jira reader maps template 0.3.0 Work Products to stage records. Fixture checks cover all three readiness states. Verify the document links, owners and stage assignments in the sandbox before the pilot.
- **Missing values.** The [WP11 design](../../delivery/wp11/missing-values.md) covers screens, measures and rules. Locally, `DbSource` preserves the 21 nullable fields from migration `0001`. Local checks cover all routes, slide previews, exported PowerPoint files and speaker notes. Pilot acceptance is open.
- **PTS answers:** the route and status values, whether request-to-Jira links can be exported, whether emails are in the extract, the reporting cadence, and the optional theme column.
- **Concurrent loads.** The local Jira writer holds a Postgres advisory lock for each run and shares the portfolio lock during the merge. Extend locking to each project and feed before scheduling sync in WP12.
- **Clock:** real time is UTC only; people in other hubs need local times, labelled with whose time they are.

### Prototype backlog

The [design backlog](DESIGN.md#15-backlog) also records work outside the 120 tasks. Confirm what relaxed governance can skip (B1) and the Core Four mapping (B6). The requirements workspace adapter (B2) and corporate slide master (B10) still need scope and scheduling. WP25 covers Jira writes. The portfolio outcome write in B15 still needs a separate integration decision.

## Book of work

The work runs as a mobilisation stage and three releases: 32 work packages and about 52 weeks of effort. Spread across up to three parallel streams, that is roughly 17 weeks of work; approvals, gates and pilot feedback stretch it to about 24 weeks to the end of release 3. Weeks count from the day the firm’s environment is available, not from a calendar date. They have not been re-estimated for the new build order: much of the building will be done by then, so the remaining time at the firm will be mostly approvals, gates and pilot feedback. Re-estimate when build stage 3 is done. Every package can be loaded into Jira as a Tech Deliverable on the PM Simplification template, so Delivery Intelligence reports on its own delivery.

### Releases

| Release | Weeks (estimate) | What people get | Exit gate |
| --- | --- | --- | --- |
| R0 Mobilise | 0 to 4; approvals run on to about week 8 | Nothing on screen yet: the code in its permanent home, accounts and sandbox ready, approvals under way, a measured baseline | Code home agreed; sandbox, accounts and phase 0 sign-off in place; approvals submitted |
| R1 Read-only pilot | 5 to 10 | Live, read-only data for two pilot projects, on the server version with sign-in and approved hosting, and an estate discovery report | Phase 2 and 4 gates passed; pilot users confirm the numbers match Jira and PTS |
| R2 Managed platform | 10 to 16 | Settings, the front door, rules layer 1, operations and access mirroring; the first full function onboarded | Sign-in, roles, audit and data access live; security sign-off for wider use |
| R3 Governed automation | 16 to 24 | Write-back, decision-model agents, rules layer 2, reasoning through the agent platform, the graph API | Write scope granted; rule-change process and model risk route agreed |
| Rollout waves | From 16 | Further functions, in waves chosen from discovery | Scale-out done; training and a champion in place for each function |

### Work packages

| ID | Work package | Release | Priority | Effort (weeks) | Depends on | Lead |
| --- | --- | --- | --- | --- | --- | --- |
| WP01 | Code home and engineering controls: settle ownership, move the code to the firm’s source control and pipeline, name the accountable engineer (decision 12) | R0 | Must | 1 | None | Product owner, engineering lead |
| WP02 | Platform onboarding: app registration; dev, test, UAT and production; Postgres; CI/CD; secret store | R0 | Must | 2 | WP01 | Platform engineer |
| WP03 | Security and data protection: data classification, threat model, privacy assessment, open-source approvals, penetration test booked | R0 | Must | 1, plus review lead time | WP01 | InfoSec and data protection |
| WP04 | AI and model risk triage: classify the rules, decision models, evidence-based RAG and reasoning agents; agree validation and use of the agent platform | R0 | Must | 0.5, plus review lead time | None | Model risk |
| WP05 | Jira sandbox, service accounts and phase 0 sign-off: template 0.3.0 built in a sandbox, verifier passes, Jira admin signs; sync and discovery accounts issued | R0 | Must | 1 | None | Jira admin |
| WP06 | Governance and baseline: sponsor, steering, RACI, decision log, rule owners named; baseline measures taken | R0 | Must | 1.5 | None | Product owner |
| WP07 | Agent platform interface spike: interface, data classification limits, cost model | R0 | Should | 0.5 | An agent platform contact | Opus orchestrator |
| WP08 | Estate discovery scanner and pilot selection (section 6) | R1 | Must | 3 | WP05, and the Jira client from WP09 | Agent delivery team |
| WP09 | Phase 2 completion: Jira client, normaliser and sync, CSV importer, sandbox gate (packets 2.2 to 2.5) | R1 | Must | 2.5 | None for packets 2.2 to 2.4; WP05 and WP10 for the sandbox gate (2.5) | Agent delivery team |
| WP10 | PTS onboarding: the owner’s answers, a first real extract, the importer run on it, the deliverable owner taken from the new PTS fields (decision 18) | R1 | Must | 0.5 | The PTS owner | Product owner |
| WP11 | Missing values and work products: screens show missing data honestly; work products read from their own Jira issue type (decision 14) | R1 | Must | 1 | WP09 | Agent delivery team |
| WP12 | Live sync (phase 4) with a run lock and scheduled refresh | R1 | Must | 1 | WP09 | Agent delivery team |
| WP13 | Pilot access controls: a named pilot group only; issues with a security level excluded | R1 | Must | 0.5 | WP02 | Engineering lead |
| WP14 | Pilot hosting: the server version on approved internal hosting | R1 | Must | 1 | WP02, WP03, WP16 | Platform engineer |
| WP15 | Pilot acceptance: counts and sampled fields checked against Jira and PTS with pilot users | R1 | Must | 1 | WP12, WP14 | Pilot users, product owner |
| WP16 | Server runtime and sign-in (phase 5) | R1 | Must | 2 | 03.1 for design, 17.2 for action routes, WP02 and identity-provider registration to go live | Agent delivery team |
| WP17 | App schema (approvals, audit, write queue, credentials, settings, rule versions), and the spec’s database section re-baselined to the code | R2 | Must | 1 | 16.1 for design. Build 17.2 before 16.4 in stage 3. | Opus design |
| WP18 | Settings (section 3) | R2 | Must | 3.5 | WP16, WP17 | Agent delivery team |
| WP19 | Data access mirroring: group-based project visibility from Jira permission schemes, enforced with row-level security | R2 | Must | 1.5 | WP16, WP08 | Engineering lead |
| WP20 | Rules engine layer 1 and the rule registry (section 2) | R2 | Should | 3 | WP17, decision 4 | Agent delivery team |
| WP21 | Front door (section 4) | R2 | Should | 1.5 | WP16 | Agent delivery team |
| WP22 | Operations: monitoring and alerts, runbooks, support model, restore rehearsal | R2 | Must | 2 | WP02 | Engineering lead |
| WP23 | CI hardening: browser tests, dependency and secret scanning, static analysis | R2 | Must | 0.5 | None to build; WP01 to repeat in the firm’s pipeline | Engineering lead |
| WP24 | Scale-out: the engine runs on the server with stored results, per-scope loading, a performance test at target volume | R2, before rollout | Must for rollout | 3 | WP16 | Opus design |
| WP25 | Write-back (phase 6) with the safeguards in Production readiness | R3 | Should | 2 | WP17, WP18 | Agent delivery team |
| WP26 | Decision service and two decision-model agents (section 7) | R3 | Should | 3 | WP20, decision 10 | Agent delivery team |
| WP27 | Rules engine layer 2: decision tables | R3 | Could | 3 | WP26 | Agent delivery team |
| WP28 | Agent platform gateway, MCP tools and the agent evaluation harness | R3 | Could | 2.5 | WP07, WP04, decision 11 | Agent delivery team |
| WP29 | Graph view and graph API (section 5) | R3 | Could | 1.5 | WP12 | Agent delivery team |
| WP30 | Adoption and the data-quality loop | R1 to R3 | Must | 2, spread across releases | WP08 | Product owner |
| WP31 | Rollout waves to further functions | From R2 | Should | About 1 per wave | WP19, WP24 | Product owner |
| WP32 | Sections and features: switch any part of the app on or off, everywhere or by portfolio (section 3) | R1 file-based; R2 in Settings | Must | 1.5 | None for R1; WP18 for R2 | Agent delivery team |

Priorities are for the 24-week horizon: Must packages make the pilot safe and credible, Should packages make it a platform, and Could packages wait for evidence. The Neo4j projection stays outside the horizon until a section 5 trigger is met.

The tasks inside each package, and the model that builds each one, are in [Build breakdown and model handoffs](#build-breakdown-and-model-handoffs).

### Team and capacity

| Role | Time needed | Releases |
| --- | --- | --- |
| Sponsor (MD or director) | Release gates and a fortnightly steering slot | All |
| Product owner | About 2 days a week | All |
| Accountable engineering lead, a named person in the firm | 2 to 3 days a week; approves every merge | All |
| Agent delivery team (Opus orchestrator, designers, reviewers and sensitive builds; Sonnet builders and test engineers) | Up to three parallel build streams | All |
| Jira admin | About 2 days a week in R0 and R1, then on call | R0, R1, R3 |
| Platform engineer | About 1 day a week, more during onboarding | R0 to R2 |
| PTS owner | Answers, then a regular extract | R1 onward |
| InfoSec, data protection and model risk partners | Reviews as scheduled | R0 to R2 |
| Rule owner and rule approver | A few hours per rule change | R2, R3 |
| Pilot users: the Core Four and delivery leads of the two pilot projects | 1 to 2 hours a week | R1, R2 |
| Agent platform team contact | The spike in R0, build support in R3 | R0, R3 |

The binding constraints are people, not build capacity: the accountable engineer’s review time, the Jira admin’s availability in R0 and R1, and approval lead times. A slip in any of them moves the releases week for week.

## Sequencing

### Build order: now, then at the firm

Decided by the product owner on 19 December 2026. There is no access to the firm’s environment yet, so the product is built first on sample data, with everything specific to the firm left as configuration. The pilot goes straight to the server version; the static pilot is dropped (decision 15). This order replaces the release order for building. The releases still describe what people at the firm get, and in what order.

**Build now.** Nothing here needs the firm.

| Stage | What gets built | Tasks | Tested with |
| --- | --- | --- | --- |
| 1 | Jira and portfolio import | 09.1 to 09.12 | Sample Jira replies and portfolio files |
| 2 | Pilot features, work products, and drafts for later approval | 01.1, 03.1, 03.2, 04.1, 05.1, 05.2, 06.1, 08.1 to 08.10, 09.13, 11.1 to 11.5, 12.1 to 12.3, 13.1, 15.1, 15.2, 32.1 to 32.3 | The sample book and a made-up Jira estate |
| 3 | Server, sign-in, app database and automated checks | 02.1, 16.1 to 16.5, 17.1 to 17.4, 23.1, 23.2 | A local test sign-in service that follows the OIDC standard |
| 4 | Settings, and section switches for platform admins | 02.2, 18.1 to 18.10, 32.4 to 32.7 | Made-up functions, portfolios and roles |
| 5 | Data access, editable rules, front door and scale | 19.1 to 19.4, 20.1 to 20.7, 21.1 to 21.3, 24.1 to 24.5 | Made-up users and permission schemes |
| 6 | Write-back, decision models, graph view, monitoring and guides | 22.1 to 22.3, 25.1 to 25.6, 26.1 to 26.4, 27.1 to 27.3, 29.1 to 29.3, 30.1 | A simulated Jira |

**At the firm.** Each step needs the one before it.

| Step | What happens | Tasks and packages |
| --- | --- | --- |
| A | Code home, platform, accounts and approvals | WP01 to WP06; 01.2 |
| B | Template 0.3.0 set up in the sandbox and signed off by the Jira admin, then the sandbox gate and a first real portfolio file | WP05, WP10, packet 2.5 |
| C | Hosting on the firm’s platform, its own sign-in, and the pilot | 14.1; WP13 to WP15 |
| D | Security sign-off, then rollout in waves | 30.2, 31.1; WP22, WP30, WP31 |
| E | Write-back against real Jira, and the agent platform | 07.1, 28.1 to 28.5; WP25, WP28 |

07.1 can happen as soon as there is a contact in the agent platform team.

**Configured later, not built later**

| Area | What the firm supplies |
| --- | --- |
| Jira | Cloud id, project keys, board ids, credentials, and approved field and status maps |
| PTS | Where the extracts arrive, the default portfolio, and the deletion threshold |
| Sign-in | The identity provider’s address and client, and which groups get which role |
| Organisation | Functions, portfolios, programmes, hubs, pods and terminology |
| Rules | Parameters, owners and approvers |
| Rollout | Which sections are on, and for which portfolios |
| Hosting | Database, addresses and secrets |

**Rules for building this way**

- **No firm data** in this repository or in any test until step A is done. Agree who owns the code written before then (decision 12).
- **No hard-coded firm values.** Task 02.2 lists every setting, and the app refuses to start with a message naming any that are missing.
- **Undecided choices** (decisions 4, 5, 7, 10 and 13) are built to this plan’s recommendation, behind an interface, and confirmed before firm use.
- **"Done" here means done on sample data.** Where a task’s finishing check needs a person or system at the firm, it is checked on a stand-in now and checked again in steps A to E. Real Jira and PTS data may still need code changes, not only settings.
- **Optional early check:** the product owner can run the import against a personal Jira Cloud trial site holding made-up data. No agent calls it.

### At the firm: releases over time

Releases set the order at the firm: mobilise and discover first, live read-only data for two pilot projects next, then the managed platform, then governed automation. Phases 1 and 3 are already done, shown in the Done column.

**Live pilot data by week 10, the managed platform by 16, automation by 24.** Weeks from mobilisation, not to scale. The Done column shows what already exists; the bold cell is the first live-data milestone.

| Workstream | Done | R0 Mobilise (weeks 0 to 4) | R1 Pilot (weeks 5 to 10) | R2 Platform (weeks 10 to 16) | R3 Automation (weeks 16 to 24) |
| --- | --- | --- | --- | --- | --- |
| Mobilise | | Code home; accounts and sandbox; approvals started | Approvals land by about week 8 | Security sign-off for wider use | Rule-change process agreed |
| Discovery · 6 | Verifier in code | Starts if its account is ready | Estate scan, gap reports, pilots chosen | Fix backlog by scheme, rescans | Waves tracked, conformance trend |
| Jira and PTS · 1 | 2.1, 2.2 part A and the 2.4 parser | Template signed off in a sandbox | **Phase 2 complete; live sync; pilot on live data** | First full function loaded | Write-back, dry run first |
| Platform | Phases 1 and 3 | Environments, Postgres, CI/CD, secret store | Pilot hosting on the server version, with sign-in | Operations, scale-out | Service in run, rollout waves |
| Admin · 3, 4 | | | Section switches, set in a file | Settings, data access mirroring, front door, section switches by portfolio | Agent settings, settings bundles |
| Rules · 2 | R1 to R17 in code | Owners named; engine approval requested | | Layer 1 and registry, with preview and approval | Layer 2 decision tables |
| Agents · 7 | Nine scripted agents | Agent platform interface spike; model risk triage | | | Decision models, agent platform gateway, evaluation sets |
| Graph · 5 | | | | | Graph view and API; Neo4j only on a trigger |
| Adoption | | Baseline and measures, RACI | Champions, pilot feedback loop | Training by role, admin guide | Rollout waves, measures reviewed |
| **Exit gate** | | G0: code home, sandbox signed off | G1: numbers match Jira and PTS | G2: access and audit live | G3: write scope, model risk route |

The pilot runs on approved internal hosting as the server version, with sign-in (decision 15). Switching on rule editing waits for sign-in and an agreed rule-change process (decision 4), and the agent platform spike in R0 confirms whether the agents lane’s timing holds.

## 1. Jira REST integration

Build a server-side connector that runs as one service identity, reads first, and writes back only through the approved queue. The spec already fixes the template, fields and endpoints; this section adds the implementation design and four changes in Jira Cloud since the spec was written that affect it.

### What has changed in Jira Cloud

| Change | Effect on the design | Source |
| --- | --- | --- |
| The old search endpoint has been removed; search is now /rest/api/3/search/jql, paged with nextPageToken | No total count and no offset paging; the connector pages until no token comes back, and JQL must be bounded by project and updated date | [Atlassian KB](https://confluence.atlassian.com/jirakb/run-jql-search-query-using-jira-cloud-rest-api-1289424308.html), [RFC-61](https://community.developer.atlassian.com/t/rfc-61-evolving-search-capabilities-addressing-scalability-with-a-new-enhanced-search-api/83027) |
| The new search returns only issue ids by default | Search for ids, then fetch fields in batches with issue bulk fetch, naming only the fields the field map needs | [RFC-61](https://community.developer.atlassian.com/t/rfc-61-evolving-search-capabilities-addressing-scalability-with-a-new-enhanced-search-api/83027) |
| Points-based hourly rate limits enforced from 2 March 2026 for OAuth 2.0 (3LO), Forge and Connect apps; API-token traffic stays on burst limits | Budget points per sync run, read the rate-limit headers, back off on 429; which limit applies depends on the auth choice below | [Jira rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting), [Atlassian blog](https://www.atlassian.com/blog/development/evolving-api-rate-limits) |
| Service accounts can use OAuth 2.0 client credentials (60-minute tokens); API tokens now expire within a year | No personal tokens and no yearly manual rotation; the connector fetches short-lived tokens itself | [Service account OAuth](https://support.atlassian.com/user-management/docs/create-oauth-2-0-credential-for-service-accounts/), [API tokens](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/) |
| Dynamic webhooks can only be registered by Connect or OAuth 2.0 (3LO) apps, and expire after 30 days unless refreshed | Webhooks need a 3LO app plus a refresh job; polling every 15 minutes stays the baseline | [Webhooks API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-webhooks) |

### Authentication

| Option | How it works | Fits | Gaps |
| --- | --- | --- | --- |
| Service account with OAuth 2.0 client credentials (recommended) | The app exchanges a client id and secret for a 60-minute token; access is limited to the sites and scopes the account is given | Sync, reconcile and write-back as the app’s own audited identity | Cannot register dynamic webhooks |
| Service account with a scoped API token | Basic or bearer auth with a token that expires within a year | Quick start in the sandbox | Manual rotation; a long-lived secret |
| OAuth 2.0 (3LO) app | A person consents for a site; the app holds a refresh token | Dynamic webhooks; actions in a named person’s context | Points quota applies; consent and refresh-token care |

The spec chose 3LO for production. This plan recommends a service account with client credentials as the default, adding a 3LO app only if webhooks prove necessary. That is a decision to confirm (decision 1). Write-back comments then come from the service account and name the approver in the text, for example “Approved by J. Smith in Delivery Intelligence”. Whether client-credential traffic counts against the points quota needs confirming with Atlassian before load testing.

### Connector design

1. **Jira client.** The read client handles retries, jitter and rate limits. The local build adds sign-in and token refresh (09.4) and records request counts per run (09.9). Add points budgeting in WP12.
2. **Endpoint adapters**: search, issue bulk fetch, changelogs, fields, statuses, projects, users, boards and sprints (Agile API), and for write-back: comment, edit, transition, create.
3. **Field resolver**: maps logical fields (Deliverable ID, Outcome ID, Pod, Core Four seats) to each site’s custom field ids through sync.field\_map, discovered on first run and editable in settings.
4. **Normaliser and writer.** Normalise all raw rows for the projects in the run. Update core in one transaction per run, matching on Jira’s stable numeric id and rewriting issue keys on moves.
5. **Write executor**: drains app.jira\_write one request at a time, idempotent by key, at most 5 tries, never a write without an approval except an agent-run comment.

### Sync modes

| Mode | When | What it reads |
| --- | --- | --- |
| Backfill | A project is enabled in settings | Every in-scope issue, its changelog, links and sprints |
| Incremental | Every 15 minutes | Issues updated since the project’s cursor, with a 5-minute overlap |
| Webhook (optional) | On issue change, if a 3LO app is approved | The changed issue only; polling still runs as the safety net |
| Reconcile | Nightly | Ids only, to find deletions and moves; soft-deletes what has gone |
| On demand | An admin presses Sync now on a project | As incremental, for that project |

### Failure handling

- A failed run leaves the last good core data on screen, marked stale after 15 minutes.
- A record that will not normalize is kept in raw with its error and shown in the data-quality view; it never blocks the rest.
- Credential expiry and failed token fetches alert 30 days and 1 day ahead, and on first failure.
- Field-map drift (a custom field renamed or removed) stops that project’s sync with a clear message rather than writing nulls.
- Tests run against recorded fixtures and a sandbox site only; nothing in a test can reach production Jira.
- Two loads never run at once: a run lock per project and per feed, because the phase 1 gate found the writer unsafe if two loads overlap (WP12).

The original estimate was 5.5 weeks across WP09, WP12 and WP25. The merged client counts requests and handles retries. [Packet 2.2](../../delivery/phase-2/packet-2.2-jira-client.md) moves points budgeting to WP12. Confirm how the quota applies before load testing.

## 2. Rules engine

Turn the business logic people need to tune into versioned, tested, approved data, and keep the logic that protects the control environment in code. The app holds four kinds of logic today, and each needs a different home.

| Kind | Examples today | Proposed home | Who changes it |
| --- | --- | --- | --- |
| Parameters | R1 milestone window 14 days and 60% closed; R4 stale after 14 days; severities per rule; RAG cut-offs; required evidence and autonomy per risk tier | Managed settings, versioned, with a schema per parameter | Rule owner, approved by a second person |
| Decisions | Which rules apply to which template, tier or portfolio; how evidence-based RAG is derived; which evidence a stage needs; route by activity risk | Decision tables, run by an embedded engine | Rule owner, approved by a second person, with test cases |
| Detection rules | R1 to R17 logic and the DQ1 to DQ8 data-quality checks: walking the parent chain, RAID title similarity, dependency timing, Core Four completeness | TypeScript, as now, registered with metadata: id, owner, description, inputs, parameter schema, scope, on or off | Developers, through a release; admins can switch a rule on or off, scope it and set its parameters |
| Governance controls | G2 no agent approvals; G3 approver is not the assignee; G4 reported RAG never changed; G5 audit everything; G6 Core Four order | Code only, never configurable | Developers, through a release and a control review |

The last row matters most. If an admin could switch off “an agent can never approve”, the control would be only as strong as the settings page, and an auditor would treat it as a weakness. G1 is the one exception: the autonomy ceiling per tier becomes a setting, but only downwards from a maximum set in code.

### Engine options

| Option | Strengths | Weaknesses | Verdict |
| --- | --- | --- | --- |
| Config tables plus TypeScript (no engine) | No new dependency; types checked; fastest to build | Decisions still need a release | Do first: covers parameters, scope and on or off |
| GoRules ZEN engine | Open source (MIT), embeds in Node, decision tables and graphs in a JSON model, an embeddable React editor, sub-millisecond evaluation ([GoRules docs](https://docs.gorules.io/developers/sdks/nodejs), [ZEN on GitHub](https://github.com/gorules/zen-go)) | A native binary to approve on the platform; a second expression language | Adopt for decisions, if the platform approves it |
| json-rules-engine | Pure JavaScript, simple JSON conditions | No decision tables; logic becomes hard to read past a few rules | No |
| Open Policy Agent (Rego) | Strong for access policy | A specialist language business owners will not read | Consider later for permissions only |
| Commercial rules platforms | Full rule management | Licence, separate runtime, platform onboarding | No, for a product this size |

### How a rule change happens

1. A rule owner drafts a new version in settings: new parameters, a changed table, or a new scope.
2. The draft runs against the test portfolio and its golden findings, and against today’s live data as an impact preview: findings added, removed and changed, by deliverable.
3. A second person with the rule-approver role reviews the preview and approves; the author cannot approve their own change.
4. The version is published with an effective date. Every finding records the rule version that raised it.
5. Rollback is republishing the previous version, which is itself audited.

Two policies make this workable in a bank. **Change class:** a parameter change inside its schema’s bounds can be pre-approved as a standard change once the change process agrees it. A new or changed decision table, a change to how evidence-based RAG is derived, or anything touching a model in model risk’s inventory goes through normal change, with validation where model risk asks for it. **Precedence:** where a parameter is set at several levels, the most specific wins (project, then programme, then template, then portfolio, then the default in code), and any finding can say which level set the value behind it.

### What it adds to the database

- app.rule\_definition: id, kind (parameter, decision, detection), owner, description.
- app.rule\_version: the parameters or decision model as JSON, status (draft, approved, active, retired), effective date, author and approver.
- app.rule\_scope: which portfolios, templates, tiers or projects a rule applies to, and whether it is on.
- app.rule\_test\_case: inputs and expected outputs, run before every publish.
- A rule\_version column on app.finding, so any past finding can be explained by the rule as it stood.

The engine loads the active versions once per computation, so results stay deterministic and repeatable. In demo mode it can read a published rule snapshot instead of the database.

Layer 2 and the decision-model agents in section 7 share one decision service, so every decision model is authored, tested and approved the same way.

Effort: layer 1 (parameters, scope and on or off, with versioning and approval) and the detection-rule registry about 3 weeks (WP20). Layer 2 (decision tables for RAG, readiness and rule applicability) about 3 weeks (WP27), after the decision service it shares with section 7 (WP26).

## 3. Settings and administration

One admin area, server-side, with ten sections. Every change is role-gated, validated, versioned with a reason, and written to the audit trail. Settings replace the TypeScript config files; defaults stay in code so a fresh install works with nothing configured.

| Section | What is managed | Replaces today | Edited by |
| --- | --- | --- | --- |
| Connections | Jira sites: cloud id, auth method, credential (encrypted, never shown again after saving), expiry date, a Test connection button. PTS feed: CSV drop location now, PTS MCP endpoint later | Environment variables | Platform admin |
| Projects and scope | Per Jira project: enabled, sync frequency, extra JQL filter, field-map and status-map overrides, template variant. Include and exclude lists by PTS Programme, Investment Request, Project, Tech Deliverable and Outcome | Hard-coded pilot scope | Portfolio admin |
| Organisation | Functions and sub-functions, delivery portfolios and their load state, hubs | lib/config/portfolios.ts | Portfolio admin |
| Pods | Pods, the Jira Pod value each maps to, members, lead, agent identities | Synthetic data only | Portfolio admin |
| People and roles | People (from Jira users and PTS emails), app roles, Core Four seats per deliverable (normally from Jira, overridable with a reason), agent identities and their accountable owners | Synthetic data, lib/config/permissions.ts | Portfolio admin; app roles by platform admin |
| Data access | Which identity-provider groups see which Jira projects and PTS programmes, mirrored from Jira permission schemes and refreshed nightly; exceptions with a reason and an expiry; a who-can-see-what report | Nothing: the prototype shows everything to everyone | Platform admin, approved by the data owner |
| Business rules | Rule parameters, decision tables, scope and on or off, with the draft, preview and approve flow from section 2 | lib/config/thresholds.ts, risk-tiers.ts, pdlc.ts | Rule owner and rule approver |
| Agents | Each agent on or off, its schedule, the autonomy ceiling per tier (below the code maximum) | lib/agents/registry.ts, risk-tiers.ts | Platform admin |
| Sections and features | Which parts of the app are on, for everyone or for chosen portfolios, so new features can go live in stages (see below) | Nothing: every screen is always shown | Platform admin only |
| Terminology and display | Internal names for systems, levels, statuses and roles; labels; theme | terminology.local.ts, theme.css | Portfolio admin |

Two read-only views sit alongside: the audit trail, and data health (last sync per project, rejected rows, field-map drift, credential expiry).

### Scope: what is in and what is out

Eligibility can be set at any PTS level, so the rules for combining them have to be explicit:

1. The most specific setting wins. A Tech Deliverable included under an excluded Programme is in.
2. At the same level, exclude beats include.
3. Nothing is in unless its Jira project is enabled and something above it, or it, is included.
4. Every record can answer “why is this in or out?”, naming the setting that decided it.
5. A scope change takes effect on the next sync; records that fall out are soft-deleted, not removed, so history stays.

The first rule is a proposal; decision 5 confirms it.

### Sections and features: going live in stages

A platform admin can hide any section of the app, everywhere or for chosen portfolios, without a release. For example, the world map can be switched off for every portfolio, or for one portfolio while the others keep it. Only platform admins see this tab or can change it.

**What can be switched.** Every part of the app has an entry in one list in the code, so nothing is missed:

| Level | Examples |
| --- | --- |
| A whole screen | Hierarchy, Plan, Global, Lifecycle, By role, Agent centre, Slides, Blueprint, Pilot evidence, estate discovery, the write-back queue |
| A part of a screen | The world map on the Global screen, the dependencies on the Plan, one slide type, one home page panel |
| A single agent | Already in the Agents section; both switches must be on for it to run |
| A settings section | Business rules or Data access, until that feature is ready |

**The choices for each entry.**

| Setting | Who sees it |
| --- | --- |
| Off everywhere | Nobody. This always wins, whatever a portfolio’s own setting says, so it also works as an emergency off switch |
| Preview | Platform admins and named testers only, marked “Preview” on screen |
| On for chosen portfolios | People working in the portfolios on the list |
| On everywhere | Everyone, except in portfolios listed as exceptions |

**How it behaves.**

1. New sections start as Off everywhere in production. Going live is a setting, not a release.
2. Hiding a screen hides its parts. A part can be hidden while its screen stays.
3. A hidden section is gone everywhere: the navigation, links from other screens, the home page, search, slides and exports, the guide, and the tools offered to the agent platform. Opening its address directly shows “Not available for this portfolio”, and the server refuses its requests.
4. In the All portfolios view, a section appears if it is on for at least one portfolio the person can see. It counts only those portfolios, and says which are left out.
5. Before saving, the admin sees which portfolios and how many people are affected, what else depends on the section, and any approvals or reviews waiting in it.
6. Every change needs a reason and is written to the audit trail, with one-click undo. One platform admin can make it alone, so that a faulty feature can be switched off at once.

**What hiding does not do.**

- **It is not access control.** It decides what is offered, not who may see the data. Data access (WP19) still decides that.
- **It never relaxes a control.** Rules, required evidence, approvals, sync and the audit trail carry on when the screen that shows them is hidden. If approvals are waiting in a section, they must stay reachable from the home page or the section cannot be hidden.
- **Some things cannot be hidden:** sign-in, Home, the audit trail, data health, and this tab.

**Before the Settings tab.** Until build stage 4, the same list is read from a configuration file, and a change takes effect at the next build. The Settings tab, with changes that take effect at the next page load, replaces the file (WP32).

### App roles

| Role | Can | Cannot |
| --- | --- | --- |
| Platform admin | Manage connections, credentials, agents, app roles, and which sections and features are on | See a credential after it is saved; approve rule changes |
| Portfolio admin | Manage scope, organisation, pods, people, terminology | Change connections or rules; show or hide sections |
| Rule owner | Draft rule changes for their area | Approve their own change |
| Rule approver | Approve or reject rule drafts | Draft the change they approve |
| Delivery user | Use the platform; take the actions governance allows them | Open settings |
| Auditor | Read everything, including the audit trail and settings history | Change anything |

These app roles are separate from the Core Four and the governance rules, which still decide who may approve a proposal or a stage review.

### How settings work underneath

- Stored as typed rows (app.setting: key, scope, value as JSON, version, changed\_by, reason, changed\_at), each validated against a schema before saving.
- Secrets are encrypted in the app before they reach the database, with the key in the platform secret store. Phase 1 has no credentials table yet; it arrives with the app schema (WP17), and pt-scheduler’s AES-256-GCM helper is a tested pattern to reuse.
- Settings export and import as a signed JSON bundle, so dev, test and production can be promoted like code, with a drift report between environments.
- Sign-in through the firm’s identity provider (OIDC or SAML); app roles come from identity-provider groups where possible, so joiners and leavers are handled there.

Effort: about 3.5 weeks after the server runtime (WP18), with connections and scope first because the Jira connector needs them. The app schema comes first (WP17, about 1 week), and data access mirroring runs alongside (WP19, about 1.5 weeks). Sections and features is about 1.5 weeks (WP32): half a week in R1 for the list and the file-based switches, and a week in R2 for the Settings tab. That is a rough size, set by comparison with the front door.

## 4. Landing front door

Yes to a front door, no to a separate website. Make it the signed-in home page of the same app: a role-aware starting point that sends each person to what needs them. Borrow pt-scheduler’s shell patterns, and a few of its modules almost as they are, but not its data layer or its consumer features.

### Why it earns its place

- **Different people need different starting points.** An MD wants the portfolio in one screen; a delivery lead wants approvals and reviews waiting on them; an admin wants data health.
- **It is where new functions arrive.** The portfolio switcher already knows loaded, partial and not-loaded portfolios; the front door shows which functions are live and what onboarding a new one involves.
- **It makes the environment obvious.** A clear banner separates the demo, a function’s extract and live data, which matters now that two environments exist.
- **It hosts the guide.** Getting started, what’s new and the rule catalogue, written as content rather than code.

A separate website would add a second deployable, a second sign-in and a split between content and data, for an internal audience that needs no marketing or search ranking.

### What it shows

| Panel | For | Content |
| --- | --- | --- |
| Waiting on me | Everyone | Proposals to approve, reviews I hold, acceptance I own, findings on my deliverables |
| Portfolio headline | MDs, programme leads | Deliverables by evidence-based RAG against reported RAG, per function, with the gaps called out |
| Data freshness | Everyone | Source, last sync, environment banner |
| What’s new and guide | Everyone | Release notes, how-to pages, the rule catalogue |
| Admin status | Admins | Connection health, rejected rows, credential expiry, rule drafts awaiting approval |

### What to reuse from pt-scheduler and tessa-suomi

Both repos share the Delivery Intelligence stack (Next.js 16, React 19, Tailwind 4), so patterns transfer cleanly. tessa-suomi is itself a remix of pt-scheduler, so pt-scheduler is the source to take from; tessa-suomi adds two useful ideas.

| Element | From | Reuse as | How |
| --- | --- | --- | --- |
| Encrypted credential storage (AES-256-GCM, versioned format, bound to a purpose) | pt-scheduler src/lib/video-secrets.ts | Jira credentials in Connections | Port almost as is; change the purpose label and key name |
| Provider settings with a default and retained credential versions | pt-scheduler trainer/settings video settings | Several Jira sites and auth methods | Port the pattern |
| Settings tab shell, server-rendered panels, remembered tab | pt-scheduler trainer/settings/settings-tabs.tsx | The settings sections | Port the pattern |
| Role-grouped account menu with badges, defined as content | pt-scheduler USER\_MENU in src/content/site.ts | The user menu, with an approvals badge | Port the pattern |
| Sign-in gate in proxy.ts, with roles checked against the database rather than trusted from the token | pt-scheduler src/proxy.ts | Route protection for /settings and personal views | Port the pattern; swap Google sign-in for the firm’s identity provider |
| In-app guide pages (getting started, handbook, what’s new) | pt-scheduler trainer/guide | The guide | Port the structure |
| Each user’s own timezone, with labels saying whose time is shown | tessa-suomi User.timezone | People across hubs in different time zones | Adopt the rule |
| Brand as CSS custom properties with named Tailwind tokens | tessa-suomi globals.css | Already how Delivery Intelligence themes; keep one approach | Confirm, no change |

Leave behind: the Prisma data layer (Delivery Intelligence uses Drizzle), Stripe billing, the booking and availability engines, Daily video, marketing sections and testimonials, and consumer sign-in (Google, Apple, magic links). Keep Delivery Intelligence’s own components/ui primitives rather than adding pt-scheduler’s shadcn and Base UI set, so there is one component library.

Effort: about 1.5 weeks after the server runtime (WP21). A static version without personal panels could ship earlier.

## 5. Delivery knowledge graph

Not as a separate graph database yet. The delivery data is already a graph, held in Postgres as foreign keys and link tables. Expose it as one, through a typed edge view and a small graph API, and add a graph engine only when one of the triggers below is met. The relational core stays the single source of truth throughout; any graph is a projection rebuilt from it, never written to directly.

### What the graph would hold

| Node types | Edge types |
| --- | --- |
| Investment Request, Programme, Project, Tech Deliverable, Epic, work item, Outcome, acceptance criterion | funds, contains, implements, delivers, counts towards |
| Evidence, milestone, RAID item, dependency | evidences, gates, threatens, depends on, blocks |
| Person, Pod, hub, agent identity | owns, holds core role, reviews, member of, located in, accountable for |
| Rule, finding, proposal, approval, audit event | raised by, about, proposed by, approved by, derived from |

It also records identity across sources: one deliverable is a PTS reference, a Jira Tech Deliverable key and a Deliverable ID on every Epic, and the graph makes that link explicit.

### Questions it answers better than tables

- **Impact:** if this dependency slips, which regulatory milestones, outcomes and Investment Requests are exposed, through how many hops?
- **Traceability:** show the chain from an Investment Request to the signed-off test result behind an accepted outcome, for audit or a regulator.
- **Concentration:** which people or Pods sit on the critical path of several deliverables at once?
- **Shared causes:** which findings trace back to the same blocked dependency or the same missing Core Four seat?
- **Agent context:** give an agent the neighbourhood of a deliverable, with every fact citable, instead of whole tables.

### Options

| Option | What it is | For | Against | Verdict |
| --- | --- | --- | --- | --- |
| A. Edge view in Postgres | A core.edge view built from existing keys and link tables, queried with recursive SQL, behind a graph API with depth limits | No new technology; covers one to three hops; always consistent | Deep traversals and graph algorithms are awkward in SQL | Do first |
| B. Neo4j, as a projection | A Neo4j database loaded from core after each sync, read by the graph API only | Mature, widely used, Cypher, graph algorithms; Enterprise Edition adds role-based access control, clustering and backups ([Neo4j editions](https://neo4j.com/docs/operations-manual/current/introduction/)) | A second store to load, secure and run; Enterprise needs a commercial licence; Community Edition is GPLv3 and gives every user full access ([licensing](https://neo4j.com/licensing/), [Cypher by edition](https://neo4j.com/docs/cypher-manual/current/introduction/cypher-neo4j)) | Preferred graph engine if a trigger is met and the firm hosts or licenses Neo4j Enterprise |
| C. Apache AGE in the same Postgres | A Postgres extension adding openCypher next to SQL; supports Postgres 16 and 17 ([Apache AGE](https://age.apache.org/overview/)) | Same database and backups | May not be available on the internal platform | Only if the platform offers it |
| D. Semantic layer (RDF and an ontology) | Formal vocabulary linked to enterprise data catalogues | Integration with firm-wide data governance | Heavy, specialist skills | Only if the firm mandates it |

### If a graph engine is approved: Neo4j

- Check first whether the firm already runs Neo4j Enterprise, or another approved graph service, and use that. Community Edition is not suitable here: it has no role-based security.
- Neo4j is a projection, never a source. A loader rebuilds it from core after each normalization: MERGE nodes and edges by their stable ids, delete what has gone, and run a full rebuild nightly as a consistency check. The app never writes to it directly.
- Users and agents never connect to Neo4j. They go through the graph API, which applies the same role checks and project visibility as the screens, so access rules live in one place. An edge to a project the viewer cannot see shows as a restricted node: the dependency is visible, what it depends on is not.
- Write graph API queries in Cypher. Neo4j and Apache AGE both speak openCypher, so the queries largely carry over if the platform choice changes later.
- Graph algorithms (centrality for single points of failure, community detection for shared root causes) come with Neo4j’s Graph Data Science library, licensed separately for Enterprise use.

### Architecture

1. An ontology file in code names every node and edge type and maps each to its core tables, next to lib/types.ts so the two stay in step.
2. After each normalization, the edge view (or, once a graph engine is approved, the Neo4j projection) is refreshed from core in the same transaction window.
3. A server-side graph API offers neighbours, paths and impact queries, with depth and size limits and the same role checks as the screens.
4. Consumers: an impact view on Deliverable detail, an extended Hierarchy explorer, agents as a read-only retrieval tool, and audit traceability reports.

### Triggers for adding a graph engine

- Impact queries beyond three hops take more than 2 seconds on production volumes.
- More than one function is loaded and cross-portfolio dependencies need mapping.
- Agents need path retrieval as part of their reasoning, not only single-hop facts.
- Audit or a regulator asks for traceability reports on a recurring basis.

Effort: option A (the graph view and API, WP29) about 1.5 weeks once Jira data is loaded; a Neo4j projection about 3 to 4 weeks more if the firm already hosts Neo4j, longer if it has to be onboarded; Apache AGE about 3 weeks if the platform offers it.

## 6. Jira estate discovery and template gap analysis

Build a read-only scanner that fingerprints every project’s configuration, groups the projects that share one, and scores each group against the target template. Projects share schemes, so the effort is sized by distinct configurations, not by the thousands of projects. Much of the comparison core already exists: lib/jira/template.ts holds template 0.3.0 as code, and lib/jira/verify.ts checks one site’s exported configuration against it offline. The scanner needs only read access, so it starts as soon as its discovery account exists (decision 9) and the Jira client from packet 2.2 is built, in R0 if possible: its results pick the pilots and size the template rollout.

```mermaid
flowchart TB
  crawl["Crawl<br/>Projects and schemes"] --> fingerprint["Fingerprint<br/>Normalise and hash"]
  fingerprint --> cluster["Cluster<br/>Projects sharing one"]
  cluster --> compare["Compare<br/>Score each dimension"]
  tmpl["Target template 0.3.0<br/>Code, then settings"] --> compare
  compare -->|classify| conformant["Conformant<br/>Matches the template;<br/>enable in settings"]
  compare --> mappable["Mappable<br/>Onboard via maps,<br/>no Jira change"]
  compare --> remediable["Remediable<br/>Fix the scheme once,<br/>its projects follow"]
  compare --> incompatible["Incompatible<br/>Team-managed or<br/>unused; case by case"]
  conformant --> waves["Onboarding waves<br/>Pilots picked first"]
  mappable --> maps["Suggested maps<br/>Field and status"]
  remediable --> backlog["Fix backlog<br/>Grouped by scheme"]
  incompatible --> heatmap["Estate heatmap<br/>Conformance by silo"]
  classDef emphasis stroke:#1a73e8,stroke-width:2px
  class tmpl,waves,maps,backlog,heatmap emphasis
```

*Compare each configuration once, then classify every project that shares it. Work is sized by distinct configurations, not by project count. Blue borders: the target and the outputs.*

Outputs feed the product directly: suggested maps become settings once approved, and onboarding waves become the list of projects to enable.

### What it reads

| Configuration | Why it matters for the template |
| --- | --- |
| Projects: company- or team-managed, category, lead, last activity | Team-managed projects don’t use shared schemes, so their issue types, fields and workflows are read project by project; inactive ones can be skipped |
| Issue type schemes and hierarchy levels | Whether Theme, Initiative, Epic, Tech Deliverable, Outcome and the story-level types exist where the template needs them |
| Workflow schemes, workflows and statuses per issue type | Whether every status maps to a PDLC stage and status category, and whether the gated transitions exist |
| Custom fields, their contexts and field configuration schemes | Whether Deliverable ID, Outcome ID, Pod, Risk Tier and the Core Four seats exist and apply to the right issue types and projects |
| Issue type screen schemes | Whether people can actually see and fill those fields |
| Issue link types | Whether dependency links follow the template |
| Boards and sprints | Scrum, Kanban or neither |
| Usage: issue counts by type and fill rates of key fields, from JQL counts | A field that is configured but empty is still a gap |

Most scheme endpoints need the Administer Jira global permission ([workflow schemes](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflow-scheme-project-associations/), [field schemes](https://developer.atlassian.com/cloud/jira/platform/rest/v2/api-group-field-schemes/), [screen schemes](https://developer.atlassian.com/cloud/jira/platform/rest/v2/api-group-screen-schemes/)). Granular read scopes such as read:workflow-scheme:jira exist, so the scanner should run as its own read-only discovery service account, separate from the sync and write-back identity, or be run by a Jira admin. If parts of the estate are still on Data Center during the Cloud migration, a second adapter reads the Data Center REST API; the fingerprint and comparison stay the same.

### The target template as a manifest

The manifest already exists as code: PM Simplification 0.3.0 in lib/jira/template.ts, with its issue types, custom fields, workflows, link types, automations and sandbox tests, and a verifier that compares a site’s exported issue types, fields, statuses, link types and workflows against it. Discovery extends that verifier from one sandbox to the estate and turns pass or fail into a score per dimension. Once settings exist, the manifest moves into them as versioned data: required issue types and hierarchy levels; required fields per issue type with type and allowed values; per workflow, the statuses with their category and PDLC stage, the required transitions and validators; required link types; and what is optional. It also holds tolerances, such as status aliases (“Peer Review” counts as “In Review”) and equivalent fields by name and type, so near-misses are classed as mappable rather than failed. Automation rules the template relies on are checked from an admin’s export, or by hand, where the API cannot read them.

### How projects are classed

| Class | Meaning | Route to onboarding |
| --- | --- | --- |
| Conformant | Matches the manifest | Enable the project in settings |
| Mappable | Differences Delivery Intelligence can absorb: status names, field names, extra issue types | Accept the suggested field and status maps; no Jira change |
| Remediable | Needs a Jira configuration change: a missing field context, issue type or status | Fix the shared scheme once; every project using it moves up a class |
| Incompatible | Structural: no Epics in use, archived or long inactive; team-managed projects that cannot carry the template’s fields and workflows | Case by case: out of scope, a move to a company-managed project, or a migration decision |

Each project also gets a conformance score per dimension (issue types, hierarchy, fields, workflows, links, usage), so progress can be tracked by silo over time.

### Storage and running

- A new estate schema: scan runs, projects, schemes with their raw JSON and a content hash, project-to-scheme links, fingerprints, gaps (dimension, item, class, suggested fix) and usage counts.
- A full scan weekly and a daily delta for new or changed projects. Schemes are fetched once by id and cached, so calls grow with distinct schemes, not projects. Usage counts run within the same points budget as the sync.
- The same scanner can compare a project before and after its migration, which gives the migration’s validation a second, independent check.

Effort: about 3 weeks (WP08), down from 4 because the template and verifier exist: crawler and store 1.5 weeks, extending the verifier into a scored comparison 0.5 weeks, reports and suggested maps 1 week.

## 7. Agent flavours: rules, decision models and reasoning

Use the simplest flavour that does the job. Most of the nine agents are rule-shaped and should stay deterministic; a reasoning model earns its place only where the input is free text or the task is wording. All three flavours share one agent contract and the same governance, so changing an agent’s flavour never changes what it is allowed to do.

| Flavour | Runs on | Good for | Explainability | Available |
| --- | --- | --- | --- | --- |
| 1. Scripted rules | TypeScript in the app, as all nine agents are today | Checks with fixed logic: completeness, dates, counts, matching | Full: the code and the records it cites | Now |
| 2. Decision models (JDM or DMN style) | A decision service: a local open-source engine now, the firm’s decision platform when it arrives | Policy-shaped decisions that business owners should own: evidence required by tier and stage, readiness, routing, escalation | Full: every decision returns the table rows that fired | Local engine after platform approval; corporate platform later |
| 3. Reasoning agents | The firm’s agent platform, called through a gateway | Free text: structuring requirements, matching story wording to outcomes, spotting duplicate RAID or unstated dependencies, drafting narrative | Partial: cites the facts it was given; its reasoning is not exactly repeatable | When the agent platform offers an interface the app can call |

The rule that keeps this safe: facts and decisions come from flavours 1 and 2; flavour 3 may propose and word, never decide. The code already works this way: its ModelProvider interface lets a model take over wording only, with facts and citations still computed.

### One contract for every flavour

- **Input:** a scope and a fact pack (records, findings, graph neighbourhood) put together by the app. No agent queries the database itself.
- **Output:** findings, proposals and drafts, each citing records and carrying its flavour, its rule, model or decision-model version, and a provenance label.
- **Governance:** G1 to G6 run in the app after the agent, whatever the flavour. A reasoning agent’s proposal joins the same approval queue as a scripted one.
- **Trace:** every run stores its input fingerprint, its output and its decision trace or model id, so any result can be explained or replayed.

### Which agent fits which flavour

| Agent | Recommended flavour | Why |
| --- | --- | --- |
| Requirements structuring | Reasoning, checked by rules | The input is free text; rules then check the structured result is complete |
| Outcome mapping | Decision model, with reasoning suggestions | Mapping by Deliverable ID and Epic is tabular; matching story wording to outcomes needs language |
| Control evidence check | Decision model | Required evidence by tier and stage is policy that risk owners should own and read |
| Release readiness | Decision model | Readiness is a table of conditions, and the explanation must be exact |
| RAID quality | Scripted, with reasoning for similar wording | Owner, date and staleness checks are fixed; near-duplicate wording benefits from language |
| Dependency discovery | Reasoning to propose, rules to validate | Finding unstated dependencies in text is a language task; dates and statuses then validate them |
| Portfolio reconciliation | Scripted | Comparing PTS with Jira field by field is exact matching |
| Status reporting | Scripted facts, reasoning for wording | The facts are computed; only the prose benefits |
| Executive briefing | Scripted facts, reasoning for wording | As above, at portfolio level |

So three agents become decision models (one with reasoning suggestions), two become reasoning-led with rule checks, three keep computed facts with a reasoning helper for wording, and one stays purely scripted. None runs on reasoning alone.

### Decision models before the firm has a platform

1. Put a DecisionService interface in the app: evaluate a model id and version against an input, return the output and a trace.
2. First adapter: the GoRules ZEN engine running JDM models in process. It is open source, and the models are JSON files that live in the repository and in settings.
3. Second adapter, later: the firm’s decision platform. If that platform uses DMN, the OMG standard, models will need converting; keeping them small, tabular and covered by test cases makes that mechanical. Decision 10 picks the authoring format once the corporate direction is known.
4. The same service runs layer 2 of the rules engine (section 2), so decisions are authored, tested and approved one way.
5. If no engine is approved, decision tables become typed settings read by a small TypeScript evaluator. Explainability stays; the visual editor is lost.

### Working with the agent platform, both ways

- **Delivery Intelligence calls the agent platform:** an agent gateway sends a fact pack and receives structured proposals, with timeouts, size limits and no direct data access. If the agent platform is unavailable, the scripted or decision-model fallback runs and the result says so.
- **The agent platform calls Delivery Intelligence:** a read-only MCP server offers deliverable facts, findings and graph neighbourhoods as tools, plus “propose a change”, which lands in the approval queue and never applies directly. This matches the planned PTS MCP direction.
- **Model risk:** reasoning output is labelled, sampled for review, and taken through the firm’s model risk process before production users rely on it. Decision models and the evidence-based RAG may also fall within the firm’s model or tool inventory, so WP04 asks model risk to classify all three flavours in R0; validation lead time could otherwise gate R3.
- **Data boundary:** before each call, the fact pack is checked against an allow-list of fields and data classes approved for the agent platform. Anything else is dropped, and the drop is logged.
- **Evaluation harness (WP28):** each reasoning task has a golden set of cases with expected results, drawn from synthetic and pilot data. Every model or prompt change runs the set and is compared with the scripted or decision-model baseline before it ships; live results are sampled weekly and override rates tracked.
- **Interface spike (WP07, in R0):** half a week with the agent platform team to confirm how agents are called, which data classes the platform may receive, the cost per call, and whether it can use an MCP server. R3’s timing depends on the answer.

Effort: about 6 weeks. The agent platform spike is half a week in R0 (WP07). The contract, the decision service with the local engine, and converting the control evidence and release readiness agents are about 3 weeks (WP26). The agent platform gateway, MCP tools and evaluation harness are about 2.5 weeks once the platform’s interface is known (WP28).

## Target architecture

One app and one Postgres database. The extensions sit in the layers that already exist, and the database stays the single source of truth.

```mermaid
flowchart BT
  subgraph experience ["Experience"]
    screens["Platform screens<br/>Portfolio to evidence"]
    settings["Settings · 3<br/>Audited, role-gated"]
    door["Front door · 4<br/>Role-aware home"]
    gaps["Gap reports · 6<br/>Against the template"]
  end
  subgraph domain ["Domain"]
    engine["Engine<br/>Rules R1 to R17, RAG"]
    rules["Rules engine · 2<br/>Parameters, registry"]
    decisions["Decisions · 7<br/>Models with traces"]
    agents["Agents · 7<br/>Three flavours, G1 to G6"]
  end
  subgraph data ["Data"]
    pg["Postgres<br/>raw · core · app · sync · estate"]
    gview["Graph view · 5<br/>Neo4j when triggered"]
  end
  subgraph integration ["Integration"]
    sync["Jira sync · 1<br/>Sync and write-back"]
    disc["Discovery · 6<br/>Schemes and usage"]
    loader["PTS loader<br/>CSV now, MCP later"]
    gateway["Agent gateway · 7<br/>Calls and MCP tools"]
  end
  subgraph sources ["Sources"]
    jira["Jira Cloud<br/>Issues, projects, schemes"]
    pts["PTS<br/>Book of record"]
    platform["Agent platform<br/>Firm-hosted"]
  end
  subgraph cross ["Cross-cutting"]
    signin["Firm sign-in"]
    secrets["Firm secret store"]
    audit["Append-only audit"]
    access["Mirrored access"]
  end
  cross ~~~ sources
  sources <-->|"Jira read and config, PTS extract, reasoning · approved writes back to Jira"| integration
  integration <-->|"synced records, estate scans, PTS rows · the approved-write queue"| data
  data <-->|"facts and graph neighbourhoods · approvals and audit"| domain
  domain <-->|"findings, RAG, proposals · settings edit the rules"| experience
  classDef extension stroke:#1a73e8,stroke-width:2px
  class settings,door,gaps,rules,decisions,agents,gview,sync,disc,gateway extension
```

*Seven extensions plug into seams the app already has. Blue borders: the new extensions, numbered by section; the rest exist today or are already planned.*

Settings edit the rules engine, which feeds both the existing engine and the decision models the agents use. Discovery reads Jira configuration read-only and stores it in the estate schema behind the gap reports. The graph view is derived from Postgres and serves agents. Reasoning goes out to the agent platform only through the agent gateway, and approved writes are the only path back into Jira. Sign-in, the secret store, the audit trail and access mirrored from Jira cut across every layer.

## Production readiness: controls and service

The first draft treated production as a final phase. In a regulated bank these controls set the pace more than the build does, so each is now a work package with an owner. Targets here are proposals to agree with the platform, InfoSec, data protection and model risk partners.

### Data access: mirror Jira, never widen it

- **The rule:** a person sees in Delivery Intelligence only what they can already see in Jira and the PTS. That includes what a roll-up, a graph edge or an agent’s fact pack might reveal.
- **The static build cannot enforce it.** Today the whole portfolio ships inside the build and the engine runs in each visitor’s browser, so access can only be controlled at the front door, for the whole site. That is fine for a demo on sample data but not for firm data, which is why data access needs the server runtime.
- **Pilot (WP13, decision 13):** a named pilot group whose members can already see both pilot projects. Issues with a Jira security level are left out at load, not hidden on screen.
- **Platform (WP19):** project visibility is read from Jira permission schemes and mapped to identity-provider groups on a schedule. Postgres row-level security enforces it, so a missed check in a screen cannot leak data. Discovery flags schemes that grant access to individuals or project roles rather than groups; those projects stay restricted until they are mapped.
- **Checking:** the bulk permissions endpoint (POST /rest/api/3/permissions/check) can check another user’s access, but only for a caller with the Administer Jira permission. So a nightly sample check runs under the discovery account and compares Jira’s answer with the app’s.
- **Roll-ups:** function and portfolio totals count only what the viewer can see, unless their role is cleared for the whole function. This is decided screen by screen and written into the RACI.
- **PTS data:** visibility follows PTS’s own access once the PTS can supply it; until then the pilot group is cleared for the pilot function’s extract.

### Data protection

- **Classification (WP03):** Jira summaries, descriptions and comments can hold confidential and client information. The stores and the agent fact packs are classified before anything is loaded.
- **Minimisation:** load only the fields the rules and screens use. Descriptions and comments are loaded only where an agent needs them, and attachments never.
- **Personal data:** names, emails and role seats of people on projects. A privacy assessment covers purpose, retention and person-level views. The product shows team and project patterns, not individual performance league tables.
- **Retention:** raw payloads are kept for a short period, for example 30 days; normalised data and the audit trail follow the records policy. Deletions in Jira flow through at the nightly reconcile.
- **Reasoning models:** only data classes approved for the agent platform are sent to it; each fact pack is checked against a field allow-list before the call (section 7).

### Engineering controls

- **Code home (decision 12):** the repository is a personal showcase holding synthetic data. Before any firm data touches the code, agree ownership of the code written so far, then move it into the firm’s source control and pipeline.
- **An accountable engineer:** agents build, but a named engineer in the firm reviews and approves every merge and owns production changes. The agent team never holds production credentials; the deployed app reads them from the secret store.
- **Pipeline (WP23):** typecheck, lint, migrations and the unit suite already run in CI. Browser tests join them (they run locally today), with dependency, licence, secret and static-analysis scans.
- **Change:** releases go through the firm’s change process. Parameter changes within their schema’s bounds can become standard changes once the rule-change process is agreed (section 2).
- **Environments:** dev, test, UAT and production on the internal platform. Synthetic data outside production, and production data never in dev.
- **Third-party components:** open-source approvals for Next.js, Drizzle, d3 and, if used, GoRules ZEN. Neo4j Community Edition has no role-based security, so it cannot meet the access rule; only Enterprise or a firm-hosted service qualifies.

### Testing

| Layer | Today | Added |
| --- | --- | --- |
| Unit and engine | 777 tests against Postgres in CI | Rule-version and scope tests (WP20) |
| Browser end to end | 210 tests in both data modes, run locally | In CI (WP23) |
| Sandbox gates | Phase 0 verifier written; phase 2 gate designed | Run at each release gate |
| Data acceptance | Function extract loads and checks | Counts and sampled fields against Jira and PTS with pilot users (WP15) |
| Performance | None | Target volume, sized from discovery (WP24) |
| Security | None | Threat model, penetration test before R2 exit (WP03) |
| Recovery | None | Restore rehearsal before R2 exit (WP22) |
| Agents | Golden findings for scripted rules | Evaluation sets for reasoning tasks (WP28) |

### Service targets (proposed)

| Measure | R1 pilot | R2 onward |
| --- | --- | --- |
| Availability | Business hours, best effort | 99.5% across the hubs’ business hours |
| Data freshness | At least daily through a scheduled rebuild, or 15 minutes if the server comes forward | Jira within 15 minutes; PTS within an hour of each extract arriving |
| Page response | A project page in under 3 seconds | A project page in under 2 seconds; a function roll-up in under 5 |
| Recovery point and time | 24 hours and 2 business days | 1 hour and 4 hours |
| Support | Product owner, in hours | Service desk queue and a named support group; a priority 1 incident answered within an hour |

### Operations (WP22)

- **Monitoring and alerts:** sync lag and failures, rate-limit backoffs, run-lock waits, rule run time, write-back queue depth, credential expiry, and agent call volume and cost.
- **Runbooks:** a failed sync; a partial or late PTS extract; a Jira outage; a bad rule version (roll back); the write-back kill switch; a restore.
- **Support model:** the service desk first, the product team second, the accountable engineer third, and the Jira admin for template problems.
- **Backups:** as the spec’s database section sets, proven by a restore rehearsal before R2 exit.

### Write-back safeguards (WP25)

- **Allow-list:** only approved fields, issue types and comment kinds can be written; no transitions or deletions in R3.
- **Dry run first:** each write rule runs in dry run for at least two weeks per project, posting what it would change to the approvals queue.
- **Per-project switch on, one switch off:** each project’s delivery lead turns write-back on. One setting stops all writes at once, with per-rule and per-project switches beneath it.
- **Loop prevention:** the sync ignores changes made by the app’s own account when raising findings. Writes are idempotent by key, and a rule never writes a field it reads as its trigger without checking the value changed.
- **Notification noise:** edit issue takes notifyUsers=false only from an account with the Administer Jira or Administer Projects permission, and the comments endpoint has no such flag. A comment added inside an issue edit (update.comment.add) carries the flag. So either grant Administer Projects to the write account on enabled projects only, as a reviewed exception, or accept notifications and write one summary comment per run rather than one per finding. WP25 settles this with the Jira admin.
- **Rate:** a queue with per-project limits inside the points budget, and a cap on writes per project per run.
- **Audit and reversal:** every write is stored with its before value, approver and run, so a whole run can be reversed.

### Scale (WP24)

- **Today:** the build carries the whole portfolio and the browser runs the engine on load and on every change. That is fine for one function’s portfolio, not for thousands of projects.
- **Change:** run the engine on the server after each sync, store findings and roll-ups, and load by scope (function, programme, project) with paging. The browser engine stays only for what-if views.
- **Prove it:** a performance test at target volume, sized from discovery, before the first rollout wave.
- **Jira budget:** incremental sync by updated time; backfills and full scans out of hours; backoff driven by the rate-limit headers.

## Adoption, measures and governance

A pilot proves the numbers are right; adoption proves they are worth having. Measures need a baseline taken before R1 (WP06), and the sponsor sets the targets, not this plan. Without a baseline, the case for rollout rests on anecdote.

### Measures

| Measure | How it is taken | Baseline | Target |
| --- | --- | --- | --- |
| Time to prepare a programme status pack | Timed sample of delivery leads, before and after | WP06, in R0 | Sponsor to set |
| RAG differences found before steering rather than at it | Evidence-based RAG that differs from reported RAG, raised and explained ahead of the forum | WP06 | Sponsor to set |
| Data-quality findings closed | Open and closed DQ1 to DQ8 findings per project per month | First discovery run | Falling each month |
| Template conformance | Share of in-scope projects passing the verifier, by class | First discovery run | Set per rollout wave |
| PDLC gates decided with evidence | Share of stage reviews with the required evidence linked | WP06 | Sponsor to set |
| Active use | Weekly users by role, and which screens they use | From R1 | Sponsor to set |
| Agent usefulness | Share of agent proposals accepted, changed or rejected | From R3 | Sponsor to set |

### Adoption plan (WP30)

- **Champions:** one in each pilot project, then one per function in each rollout wave.
- **Training by role:** a 30-minute walkthrough for delivery users; the admin guide for settings admins, rule owners and approvers.
- **Feedback:** a fortnightly session with pilot users through R1 and R2. Requests become work packages or are declined with a reason.
- **The data-quality loop:** findings go back to project leads as a worklist, not a score. Steering sees trends by function, never league tables of people.
- **Message discipline:** evidence-based RAG is a cross-check that prompts a conversation. The reported RAG in the PTS stays the book of record, and the app never changes it (G4).
- **Rollout waves (WP31):** chosen from discovery, conformant and mappable projects first, so each wave starts with credible data.
- **Features in stages (WP32):** each new section opens first as a preview, then for one or two portfolios, then for everyone. A portfolio that is not ready for a section keeps it off without holding the others back.

### Who decides what

| Decision or change | Responsible | Accountable | Consulted | Informed |
| --- | --- | --- | --- | --- |
| Release go or no-go | Product owner | Sponsor | Engineering lead, InfoSec, pilot users | Steering group |
| Merge to the main branch | Agent delivery team | Accountable engineer | Opus reviewer | Product owner |
| Moving a task to a cheaper model than planned | Opus orchestrator | Accountable engineer | Opus reviewer | Product owner |
| Rule change | Rule owner | Rule approver | Product owner; model risk for decision models | Affected project leads |
| Template change | Jira admin | Product owner | Discovery results, PM Simplification leads | Project leads |
| Data access mapping | Engineering lead | Data owner | InfoSec | Pilot users |
| Write-back on for a project | Product owner | That project’s delivery lead | Jira admin | Project team |
| Use of a reasoning model | Product owner | Model risk | Agent platform team, InfoSec | Steering group |
| Pilot and wave selection | Product owner | Sponsor | Discovery results, function heads | Steering group |

Steering meets fortnightly. Decisions are logged in the repository’s delivery folder beside the gate packs, so the record of why travels with the code.

## Build breakdown and model handoffs

Each work package with a build in it is split below into tasks small enough for one agent, and each task goes to the cheapest model that can do it safely. Sonnet 5.5 builds most of the product. Opus 5.5 runs the delivery, designs, reviews, and builds the parts where a mistake is costly or hard to spot. There are 120 tasks: 26 for Opus and 94 for Sonnet.

Haiku is not used, as the [data model spec](Delivery%20Intelligence%20%E2%80%94%20Jira%20Cloud%20Data%20Model%20Spec.md) and the phase 2 plan already say. Every task goes to Sonnet or Opus, and no other model is used (decision 16).

### Which model gets which task

| Model | Gets a task when | Never gets | List price per million tokens, input / output |
| --- | --- | --- | --- |
| Sonnet 5.5 (`claude-sonnet-5-5`) | The design is fixed: most builds, all test writing, and all repeated or fully specified work | Building credential handling, access rules, approval checks, or writes to a real Jira project | $2.00 / $10.00 |
| Opus 5.5 (`claude-opus-5-5`) | The design is still open, or a mistake would expose data, weaken a control or write wrongly to Jira. Also every work packet and every review | Its own work to review | $4.00 / $20.00 |

A separate Opus instance reviews everything Opus designs or builds, and gives each release a final review before its gate. The reviewer starts fresh and sees the packet and the code, not the builder’s reasoning. Builder and reviewer are then the same model and can share a blind spot, so on the sensitive builds (09.4, 13.1, 17.3, 18.5, 20.4, 25.2, 25.4 and 28.4) and the five founding designs (03.1, 16.1, 19.1, 25.1 and 28.1) the orchestrator also tests the must-fix points itself, and the accountable engineer reads the change before approving it.

For example, a build that reads 500,000 tokens and writes 50,000 costs about $1.50 on Sonnet and $3.00 on Opus, before caching. These are [list prices](https://platform.claude.com/docs/en/about-claude/pricing) on 19 December 2026 with made-up token counts, so replace them with measured figures once the first packets are done.

Cheaper models lower the cost, not the calendar. Reviews, merges and approvals still set the pace, so the release dates and the effort figures in the book of work stay as they are.

### How a handoff works

```mermaid
flowchart LR
  O["Opus orchestrator<br/>Writes the packet,<br/>picks the model"] --> S["Sonnet builder"]
  O --> P["Opus builder<br/>Sensitive parts"]
  O --> F["Opus designer<br/>Highest-stakes designs"]
  S --> C["Tests and checks<br/>Added by a separate Sonnet,<br/>run by the orchestrator"]
  P --> C
  F --> R
  C -->|pass| R["Reviewer<br/>A separate Opus"]
  C -->|fail| O
  R -->|"sent back once"| S
  R -->|"sent back twice"| O
  R -->|pass| E["Accountable engineer<br/>Approves the merge"]
```

The spec’s handoff files and rules still apply. These are added:

1. **Packets for fully specified work are self-contained.** Each one names the files to read, the files it may change, the example to copy, the exact commands that must pass, and when to stop and ask. A missing answer is a reason to stop, not to guess.
2. **The builder does not mark its own work.** A separate Sonnet instance writes or extends the tests, and a reviewer that did not build the work reads it.
3. **The orchestrator runs the checks itself.** A builder’s report that they passed is not evidence.
4. **Work sent back twice moves up.** A Sonnet task returned twice goes back to the orchestrator, which replans it or gives it to Opus. An Opus task returned twice stops, and the orchestrator and the accountable engineer rework the design before anyone builds again.
5. **Set the pattern, then repeat it.** Where several screens or sections look alike, one task builds the first and later tasks copy it.
6. **Small tasks can share an agent.** Tasks in one packet with the same model can go to one builder, which saves reading the same files twice.
7. **Work moves up a model freely, but down only by agreement.** Moving a task to a cheaper model than this plan names needs the accountable engineer’s approval.
8. **Model ids are pinned** in the orchestrator’s configuration, so a change of model is a reviewed commit.

The spec keeps the schema and the normaliser for Opus. The phase 2 packets already refine that, and this plan follows them: Opus fixes the decisions and writes the cases, Sonnet builds to them, and Opus reviews the result. Credentials, access rules, approval checks and the code that writes to real Jira projects are never built by Sonnet. One task moves from the spec’s Opus list to Sonnet: the container configuration (02.1), because the platform engineer checks and deploys it.

### What to finish next

**Complete on this branch** — [09.1](../../delivery/phase-2/packet-2.2-jira-client.md) specifies both Jira sign-in methods. [09.2, 09.3 and 09.5](../../delivery/phase-2/build-report-2.2a.md) cover site configuration, the read client and field resolution. [09.11 and 03.2](../../delivery/phase-2/build-report-2.4-parser.md) cover CSV parsing and the generated licence inventory. The inventory still needs the firm’s open-source review under WP03.

| Integrated locally | Original worktree branch | Before merging |
| --- | --- | --- |
| 09.4 Jira sign-in | `build/09.4` | Review both credential paths, token refresh, environment validation and tests for secrets in errors and logs. |
| 09.6 Database changes | `build/09.6` | Migration `0001` is included locally. Review the fixes and Postgres contract results. |
| 09.7 Normaliser tests | `build/09.7` | Review the case coverage and correction to the two sample count assertions in N80 and N81. |
| 05.1 Work Product template | `build/05.1` | Review 0.3.0 together with [05.2 verification](../../delivery/phase-2/build-report-05.2.md). |

**Implemented locally** — [09.8](../../delivery/phase-2/build-report-2.3-normaliser.md) maps the Jira sample to core rows. [09.12](../../delivery/phase-2/build-report-2.4.md) loads portfolio extracts through `import:portfolio`. Both need independent review before integration.

The [Jira writer, sync and commands](../../delivery/phase-2/build-report-2.3.md) (09.9 and 09.10) and [sandbox book](../../delivery/phase-2/build-report-2.5.md) (09.13) are also implemented locally. The sandbox gate remains open.

1. Review the seven outstanding stage 1 tasks, including credential handling, restore and deletion behaviour and the PTS merge. Review the sandbox write paths independently before use.
2. Review [11.1 to 11.5](../../delivery/wp11/missing-values.md) against the sparse sample and complete demo. Continue offline with the project and feed locks (12.1), scheduled runs (12.2) and freshness labels (12.3). The discovery scanner can also continue offline. The static app still defaults to synthetic data.
3. In step B the product owner runs the sandbox gate, compares the results with the fixture book and records manual cases and workflow differences.

The tables below group tasks by release. Follow the [build order](#build-order-now-then-at-the-firm) for implementation and repeat checks that need the firm’s systems or approval in steps A to E.

### R0 Mobilise: tasks

Most of R0 is done by people. Agents prepare drafts and evidence; they do not approve anything.

| Task | What it delivers | Built by | Needs | Done when |
| --- | --- | --- | --- | --- |
| 01.1 | A scan of the repository and its history for secrets, personal data and real names, before the code moves | Sonnet | None | The engineering lead has reviewed every finding |
| 01.2 | A pull request template that links the packet and review, and updated code owners | Sonnet | Decision 12 | A test pull request shows the template and asks the right people for review |
| 02.1 | A standard container for the app, then deployment configuration for the internal platform | Sonnet, to an Opus design | None for the container; platform requirements for the rest | The container runs locally and the app opens; later, the platform engineer deploys it to dev |
| 02.2 | A reference of every setting the firm must supply, and a start-up check that names any missing | Sonnet | 02.1, 18.1 | A script finds no variable in the code that the reference leaves out, and the app refuses to start without a required one |
| 03.1 | Draft threat model and data-flow description for InfoSec | Opus | None | InfoSec accepts it as the basis for review |
| 03.2 | A list of open-source components and licences, generated from the lockfile | Sonnet | None | The component count matches the lockfile and no licence is blank |
| 04.1 | An inventory of the rules, data-quality checks and agents for model risk, each linked to its code | Sonnet | None | It lists R1 to R17, DQ1 to DQ8 and all nine agents |
| 05.1 | Template 0.3.0 with the Work Product issue type | Opus | None | Template tests pass; the Jira admin agrees the change in step B |
| 05.2 | Template verifier tests, sample exports and documentation for 0.3.0 | Sonnet | 05.1 | The guide regenerates and the verifier passes on a sample export now, and on the sandbox export in step B |
| 06.1 | Templates for the decision log, the responsibilities table and the baseline timing sheet | Sonnet | None | The product owner can fill them in without asking what a field means |
| 07.1 | Agent platform spike: one throwaway call and a note on the interface, data limits and cost | Opus | The platform team’s contact | Decision 11 can be taken from the note |

### R1 Read-only pilot: tasks

| Task | What it delivers | Built by | Needs | Done when |
| --- | --- | --- | --- | --- |
| **WP08** | **Estate discovery** | | | |
| 08.1 | Design: the estate schema, fingerprint rules and project classes, each with test cases | Opus | None | Every class has at least one case on each side of its boundary |
| 08.2 | Estate tables and migration | Sonnet | 08.1 | The migration applies to a fresh database and regenerating it changes nothing |
| 08.3 | A synthetic estate: sample projects for every variant in the design | Sonnet | 08.1 | A shape test passes and every variant is present |
| 08.4 | The crawler: projects, schemes and usage counts, with caching and a request budget | Sonnet | 08.2, 09.3, 09.4 | Each shared scheme is fetched once, and only read endpoints are called |
| 08.5 | Fingerprints and grouping | Sonnet | 08.2, 08.3 | The same configuration in a different order gives the same fingerprint |
| 08.6 | The template verifier extended to score and class each group | Sonnet | 08.1, 08.5 | All the design’s cases pass, and the existing verifier tests are unchanged |
| 08.7 | Suggested field and status maps | Sonnet | 08.6 | Near-misses get a suggestion, and nothing applies without approval |
| 08.8 | The estate discovery screen (mockup 05) | Sonnet | 08.6 | It matches the mockup, using the app’s own components and theme |
| 08.9 | CSV exports of gaps and the fix backlog | Sonnet | 08.6 | The export matches an expected file exactly |
| 08.10 | The command that runs a scan, with its help text | Sonnet | 08.4, 08.6 | It behaves like the other sync commands and refuses a token as an argument |
| **WP09** | **Phase 2 completion** (packets 2.2 to 2.5) | | | |
| 09.1 | Packet 2.2 updated to cover an API token and client credentials | Opus | None; it covers both options in decision 1 | It adds the token endpoint to the allowed calls, and leak tests for both methods |
| 09.2 | Site configuration without secrets | Sonnet | 09.1 | Field names come from the template, and no site-specific value is committed |
| 09.3 | The Jira client: paging, one request at a time, retries, rate limits and errors | Sonnet | 09.1 | Every behaviour in packet 2.2 has a passing test with no network |
| 09.4 | Jira sign-in, token refresh, environment validation and `.env.example` (packet 2.2 part B) | Opus | 09.1, 09.3 | No token appears in any error, log line or serialised object |
| 09.5 | Field resolver: Jira field names to field ids | Sonnet | 09.2 | Passes on both sample sites, and on missing, near-miss and duplicate names |
| 09.6 | Migration 0001 and the matching changes to `DbSource` | Sonnet | Packet 2.3 | The phase 1 contract test passes, with only the expected value named in packet 2.3 changed |
| 09.7 | Tests for cases N01 to N82 and conventions C1 to C22, written before the normaliser | Sonnet | Packet 2.3 | Each case has a test named by its id, and each fails for the right reason |
| 09.8 | The normaliser, built by a different Sonnet instance from 09.7 | Sonnet | 09.6, 09.7 | Every case and convention passes. Two returned reviews send it to Opus. |
| 09.9 | The database writer, Jira run lock, sync and reconcile deletion guard | Sonnet | 09.4, 09.5, 09.8 | Running it twice changes nothing, and a failed run leaves the last good data |
| 09.10 | The `sync:jira`, `sync:jira:dry` and `import:portfolio` commands | Sonnet | 09.9, 09.12 | The printed summary matches the expected text for each sample run |
| 09.11 | The CSV parser | Sonnet | Packet 2.4 | All the parser tests listed in packet 2.4 pass |
| 09.12 | The portfolio feed and importer | Sonnet | 09.6, 09.11 | Each sample extract gives the result in packet 2.4’s table |
| 09.13 | The sandbox seed script and expected results. It writes to the sandbox only, and only a person runs it | Sonnet | 09.9 | The reviewer has read every line that writes, and a dry run needs no network |
| **WP11** | **Missing values and work products** | | | |
| 11.1 | Design: what each screen, measure and rule does when a value is missing | Opus | None | Every nullable field has a stated rule |
| 11.2 | Types, `DbSource` and the engine accept missing values | Sonnet | 09.6, 11.1 | A sparse sample book computes, and results for the full book are unchanged |
| 11.3 | The “not recorded” display, and the first two screens | Sonnet | 11.2 | The sparse book shows no blank, “null” or “NaN” on either screen |
| 11.4 | The same display on the remaining screens and slides | Sonnet | 11.3 | The same check passes on every route |
| 11.5 | Work products read from Jira | Sonnet, to Opus cases | 05.1, 09.8 | Readiness for a sample deliverable matches its expected result |
| **WP12** | **Live sync** | | | |
| 12.1 | The run lock for each project and feed | Sonnet, to Opus cases | 09.9 | Two runs started together never overlap, and a crashed run releases its lock |
| 12.2 | Scheduled sync, request points budget and nightly reconcile | Sonnet | 12.1 | Runs respect the agreed budget. Deleted issues are marked as deleted and come back if restored. |
| 12.3 | Freshness and “stale” labels | Sonnet | 12.2 | Labels change at exactly 15 minutes in a test with a fixed clock |
| **WP13 to WP15** | **Pilot access, hosting and acceptance** | | | |
| 13.1 | Issues with a Jira security level left out when data is loaded | Opus | 09.8 | A restricted sample issue appears in no table, total or log |
| 14.1 | Release and rollback of the server version, which keeps the last good version on failure | Sonnet | 02.1, 16.2 | A forced failure leaves the previous version live and raises an alert |
| 15.1 | A script comparing counts and sampled fields with Jira and the PTS | Sonnet | 09.9, 09.12 | It finds every difference planted in the sample data |
| 15.2 | The acceptance sheet for pilot users, filled from that script’s output | Sonnet | 15.1 | The sheet’s figures match the script’s output exactly |
| **WP32** | **Sections and features, part 1** | | | |
| 32.1 | Design: the list of sections and parts, the four settings, what each depends on, and what can never be hidden | Opus | None | Every screen and every example in section 3 has an entry and a test case |
| 32.2 | The list, the rule that works out what is on, and switches read from a file | Sonnet, to Opus cases | 32.1 | A test fails if a screen has no entry; Off everywhere always wins |
| 32.3 | Navigation, links, screens, slides and the guided demo follow the switches | Sonnet | 32.2 | With each section hidden in turn, no link to it remains and no page breaks |

| **WP16** | **Server runtime and sign-in** | | | |
| 16.1 | Design: routes, caching, sessions and what the server trusts | Opus | 03.1 | An independent review passes; InfoSec’s comments on 03.1 are answered before firm use |
| 16.2 | Static export removed; pages load data on request | Sonnet | 16.1 | All the browser tests pass in both data modes |
| 16.3 | Sign-in through any OIDC identity provider, set by configuration, with app roles from groups; a local test provider for development | Opus | 16.1 | Expired, forged and wrong-role sessions are all refused |
| 16.4 | Server routes for the app’s actions, which run the existing governance checks on the server | Sonnet | 16.3, 17.2 | Every governance test also passes when the route is called directly |
| 16.5 | Existing browser tests moved to a signed-in helper | Sonnet | 16.3 | The same number of tests run, with no assertion removed |

### R2 Managed platform: tasks

| Task | What it delivers | Built by | Needs | Done when |
| --- | --- | --- | --- | --- |
| **WP17** | **App schema** | | | |
| 17.1 | Design: approvals, append-only audit, write queue, settings and rule versions | Opus | 16.1 | Every later package’s table is covered |
| 17.2 | Migrations and types for that design | Sonnet | 17.1 | The app’s database role cannot update or delete an audit row |
| 17.3 | Credential encryption, taken from the tested pt-scheduler helper | Opus | 17.1 | Tampered, wrong-key and wrong-purpose values are all refused |
| 17.4 | The spec’s database section brought in line with the code | Sonnet | 17.2 | A script finds no table or column that differs between the two |
| **WP18** | **Settings** | | | |
| 18.1 | The settings service: typed values, validation, versions, reasons and audit | Sonnet, to an Opus design | 17.2 | An invalid change is refused, and a valid one is audited |
| 18.2 | Scope rules: what is in, what is out and why | Sonnet, to Opus cases | 18.1, decision 5 | Every case passes, and each answer names the setting that decided it |
| 18.3 | Today’s configuration files moved to typed defaults | Sonnet | 18.1 | A comparison shows every value unchanged |
| 18.4 | The settings area and its Scope tab (mockup 03); sets the pattern | Sonnet | 18.1, 18.2 | It matches the mockup, and only the right roles can save |
| 18.5 | Connections: saving, testing and expiry of credentials | Opus | 17.3, 18.1 | A saved credential never returns to the browser |
| 18.6 | Organisation, Pods and Terminology sections, copying 18.4 | Sonnet | 18.4 | Each passes the same test set as the Scope tab |
| 18.7 | People and roles, and Agents sections | Sonnet, to Opus cases | 18.4 | Nobody can raise their own role, or an agent’s limit above the maximum set in code |
| 18.8 | The account menu by role (mockup 02) | Sonnet | 16.3 | Each role sees exactly the links listed for it |
| 18.9 | Settings export, import and drift report | Sonnet | 18.1 | A changed bundle is refused, and no secret is exported |
| 18.10 | Read-only audit and data health views | Sonnet | 18.4 | Filters and paging pass the prepared tests |
| **WP19** | **Data access** | | | |
| 19.1 | The access model and the database’s row-level security rules | Opus | 16.3, decision 13 | A query with no user context returns nothing |
| 19.2 | Reading Jira permission schemes, the mapping job and the nightly sample check | Sonnet, to Opus cases | 08.4, 19.1 | An unmapped project stays restricted |
| 19.3 | Leak tests for every table, route, total and export | Sonnet | 19.1 | The suite fails if a new table or route has no leak test |
| 19.4 | The Data access tab and the “who can see what” report | Sonnet | 18.4, 19.2 | The report agrees with what the database allows |
| **WP20** | **Rules engine, layer 1** | | | |
| 20.1 | Design: the rule registry, parameter limits, precedence, and the one-way limit on agent autonomy | Opus | 17.1, decision 4 | G2 to G6 cannot be expressed as settings |
| 20.2 | Registry entries for R1 to R17 and DQ1 to DQ8 | Sonnet | 20.1 | Every rule appears once, and its defaults equal today’s values |
| 20.3 | The engine reads active rule versions and stamps them on findings | Sonnet | 20.2 | With default settings, every finding matches today’s |
| 20.4 | Approve, publish and roll back, with the second-person check | Opus | 20.1, 16.4 | An author cannot approve their own change by any route |
| 20.5 | The impact preview | Sonnet | 20.3 | Planted changes appear as added, removed or changed |
| 20.6 | The rules screen (mockup 04) | Sonnet | 20.4, 20.5, 18.4 | It matches the mockup and passes the approval tests |
| 20.7 | Rule catalogue pages, generated from the registry | Sonnet | 20.2 | There is one page per rule, and no text is typed by hand |
| **WP21** | **Front door** | | | |
| 21.1 | The home page and its “Waiting on me” panel (mockup 01) | Sonnet | 16.3, 19.1 | Each role sees only its own items |
| 21.2 | The headline, freshness, admin status and environment panels | Sonnet | 21.1 | Figures equal those on the screens they link to |
| 21.3 | Getting started, what’s new and how-to pages | Sonnet | 21.1 | All links work, and the product owner approves the text |
| **WP22** | **Operations** | | | |
| 22.1 | Monitoring, alerts and their limits | Sonnet | 12.2, 16.2 | Each listed failure, when forced, raises its alert |
| 22.2 | Runbooks | Sonnet | 22.1 | Someone who did not write it can follow each one |
| 22.3 | Scripts for the restore rehearsal | Sonnet | 17.2 | The platform engineer restores a copy, and row counts match |
| **WP23** | **Pipeline** | | | |
| 23.1 | Browser tests in the pipeline | Sonnet | WP01 | The whole suite runs on every pull request, in both data modes |
| 23.2 | Dependency, licence, secret and code scans | Sonnet | WP01 | A planted example of each problem blocks a test pull request |
| **WP24** | **Scale** | | | |
| 24.1 | Design: the engine on the server, stored results and when they refresh | Opus | 16.1 | It states what a viewer sees while results are being recalculated |
| 24.2 | The engine runs after each sync and stores its results | Sonnet | 24.1 | Stored results equal those the browser computes today |
| 24.3 | Loading by function, programme and project, with paging | Sonnet | 24.2, 19.1 | No page loads the whole portfolio |
| 24.4 | A synthetic data generator at target volume | Sonnet | 24.1 | The same seed gives the same data, at an assumed volume now, and at the volumes discovery finds later |
| 24.5 | Performance tests against the service targets | Sonnet | 24.3, 24.4 | Page times meet the proposed targets |
| **WP32** | **Sections and features, part 2** | | | |
| 32.4 | A mockup of the Sections and features tab, in the style of mockup 03 | Sonnet | 32.1 | The product owner approves it |
| 32.5 | Switches stored in settings and enforced on the server, for pages, actions and exports | Sonnet, to an Opus design | 18.1, 16.4, 32.2 | A hidden section’s address and actions are refused when called directly |
| 32.6 | The Sections and features tab, with the effect shown before saving, and undo | Sonnet | 18.4, 32.4, 32.5 | Only a platform admin can open it or save, and every change is audited |
| 32.7 | Tests for each section in each setting, for one portfolio, several and all | Sonnet | 32.5 | The suite covers every entry in the list by itself, so a new section is tested without extra work |

### R3 Governed automation: tasks

| Task | What it delivers | Built by | Needs | Done when |
| --- | --- | --- | --- | --- |
| **WP25** | **Write-back** | | | |
| 25.1 | Design: the allow-list, repeat protection, stop switches and reversal | Opus | 17.1 | Each safeguard under Production readiness maps to a test |
| 25.2 | The write executor: approval check, limits and stop switches, with a simulated Jira to test against | Opus | 25.1 | Nothing is written without an approval, except an agent-run comment |
| 25.3 | One mapping for each approved kind of write | Sonnet | 25.2 | Each matches its expected request exactly |
| 25.4 | Dry run, then reversal of a whole run | Opus | 25.2 | A reversed run leaves every field as it was, on the simulated Jira now and in the sandbox before firm use |
| 25.5 | The write-back queue screen (mockup 06) | Sonnet | 25.2, 18.4 | It matches the mockup and passes the approval tests |
| 25.6 | Sync ignores the app’s own changes when raising findings | Sonnet | 25.2 | A write followed by a sync raises nothing new |
| **WP26** | **Decision service** | | | |
| 26.1 | Design: the DecisionService interface and its trace | Opus | Decision 10 | The same interface fits both a local engine and the firm’s platform |
| 26.2 | The local engine behind that interface | Sonnet | 26.1, decision 3 | Every result names the table rows that fired |
| 26.3 | Test cases taken from how the two scripted agents behave today | Sonnet | 26.1 | Re-running the scripted agents reproduces every case |
| 26.4 | The control evidence and release readiness agents as decision models | Sonnet | 26.2, 26.3 | Every case gives the same answer as before |
| **WP27** | **Rules engine, layer 2** | | | |
| 27.1 | Decision tables for RAG, readiness and which rules apply | Opus | 26.2 | The rule owner can read each table and agrees with it |
| 27.2 | The engine uses the tables | Sonnet | 27.1 | Results match today’s on the whole synthetic book |
| 27.3 | The table editing screen | Sonnet | 27.2, 20.6 | Changes follow the same approval steps as layer 1 |
| **WP28** | **Agent platform** | | | |
| 28.1 | The gateway’s data boundary: which fields may be sent | Opus | 07.1, WP04 | A field that is not on the list never leaves the app, and the drop is logged |
| 28.2 | The gateway client: timeouts, size limits and fallback | Sonnet | 28.1 | With the platform off, every agent still answers and says it used the fallback |
| 28.3 | Read-only tools for the agent platform | Sonnet | 28.1, 19.1 | The leak tests pass through the tools too |
| 28.4 | The “propose a change” tool | Opus | 28.3 | A proposal only ever reaches the approval queue |
| 28.5 | The evaluation harness and draft cases | Sonnet | 28.2 | A person has confirmed each expected result, and a worse prompt fails the run |
| **WP29** | **Graph view** | | | |
| 29.1 | Design: node and edge types, and how restricted projects appear | Opus | 19.1 | Every edge type maps to a table in `core` |
| 29.2 | The edge view and the graph API, with depth and size limits | Sonnet | 29.1 | The leak tests pass, and a loop in the data does not hang it |
| 29.3 | The impact view on the deliverable screen | Sonnet | 29.2 | A planted slip shows every milestone it affects |

### Adoption and rollout: tasks

| Task | What it delivers | Built by | Needs | Done when |
| --- | --- | --- | --- | --- |
| 30.1 | Training guides by role, and the admin guide | Sonnet | WP18, WP21 | One person in each role completes the walkthrough unaided |
| 30.2 | Release notes drafted from merged pull requests | Sonnet | Each release | Every entry links to its pull request, and the product owner approves it |
| 31.1 | Onboarding files for each rollout wave, made from the approved maps | Sonnet | 08.7, 18.9 | The files pass validation; a person applies them |

### Packages with no build handoff

People do the substance of WP04 (model risk), WP05 (building and signing off the sandbox), WP06 (governance and baseline), WP10 (PTS onboarding), the pilot group in WP13, acceptance in WP15 and wave selection in WP31. Agents only prepare the material listed above.

## Risks, dependencies and decisions

Of the 17 decisions below, 14, 15 and 16 are settled. Decisions 12, 9 and 1 are needed for the code move and account requests. Sample builds can continue while they are open. The highest-rated risks are approval lead times, code ownership, permission leakage, pilot credibility on real data, and how widely the templates vary. Ratings combine likelihood and impact: High needs action now, Medium is reviewed at each steering meeting, and Low is accepted with its mitigation.

### Decisions needed

| # | Decision | Options | Recommendation | Needed before |
| --- | --- | --- | --- | --- |
| 1 | Jira authentication | Service account with OAuth client credentials; scoped API token; OAuth 3LO app | Service account with client credentials; 3LO only for webhooks | Now, for the account request; used in R1 (WP09) |
| 2 | Webhooks or polling only | Polling every 15 minutes; add webhooks through a 3LO app | Polling only for the pilot; revisit if 15 minutes proves too slow | R1 (WP12) |
| 3 | Rules engine dependency | Config tables only; add GoRules ZEN for decision tables | Config tables first; request platform approval for ZEN in R0 | R3 (WP26, WP27) |
| 4 | Who owns business rules, and the change process | Delivery Excellence or PMO as rule owners; four-eyes approval; change record per published version | Named owner per rule pack, approver from a different team; parameter changes as standard changes | R2 (WP20) |
| 5 | Scope precedence | Most specific wins; or exclude always wins | Most specific wins, exclude wins at the same level | R2 (WP18) |
| 6 | Front door placement | Home page of the same app; separate site | Same app | R2 (WP21) |
| 7 | Identity provider integration | OIDC or SAML through the firm’s identity provider; role mapping from groups | OIDC, roles from groups; register the app in R0 | R1 (WP16) |
| 8 | Graph store | Stay on the edge view; Neo4j Enterprise projection; Apache AGE | Edge view now; Neo4j Enterprise when a trigger is met, if the firm hosts or licenses it | After R3, on a trigger |
| 9 | Discovery access | Separate read-only discovery account with admin-level read scopes; a Jira admin runs the scanner | Separate account, granular read scopes only, no write scopes | Now (WP08) |
| 10 | Decision model format and engine | JDM on the GoRules ZEN engine now; wait for the corporate platform; typed tables read by a small evaluator | JDM behind the DecisionService interface; revisit when the corporate platform is known | R3 (WP26) |
| 11 | Agent platform integration | Delivery Intelligence calls the agent platform; the agent platform calls Delivery Intelligence through MCP tools; both | Both directions, read-only tools first, proposals only through the approval queue | Spike in R0 (WP07); build in R3 (WP28) |
| 12 | Code home and accountable engineering | Keep building in the personal repository and port later; move now to the firm’s source control and pipeline, with a named engineer approving merges | Move now, before any firm data touches the code, after agreeing ownership of the code written so far | Now (WP01) |
| 13 | Data access model | One pilot group cleared for everything; groups mirrored from Jira permission schemes with row-level security; a live check against Jira on every request | Pilot group for R1; mirrored groups with row-level security from R2; live checks only as a nightly sample | R1 (WP13); R2 (WP19) |
| 14 | Where work products come from (phase 2’s open decision 6) | A Work Product issue type under the Tech Deliverable; a field on the Tech Deliverable; records kept in the app | **Decided by the product owner on 19 December 2026:** an issue type at story level under the Tech Deliverable, like Evidence, added as template 0.3.0 and linking to the document where it lives. A field cannot hold an owner and status per product | Decided |
| 15 | Server runtime timing | Static build refreshed on a schedule for the pilot, server in R2; bring the server into R1 | **Decided by the product owner on 19 December 2026:** the pilot uses the server version from the start. The static build goes in task 16.2; from then on the demo runs on the same server with sample data | Decided |
| 16 | Which models build and review | Sonnet and Opus only; add Haiku for fully specified tasks; add Fable for the highest-stakes work | **Decided by the product owner on 19 December 2026:** Sonnet and Opus only. No Haiku and no Fable | Decided |
| 17 | How section switches combine (WP32) | A portfolio can turn on what is off globally; or Off everywhere always wins | Off everywhere always wins, so there is one reliable off switch. This differs on purpose from decision 5, where the most specific setting wins | R1 (32.1) |
| 18 | Where a deliverable’s owner comes from | The Jira assignee; PTS | **Decided by the product owner on 20 December 2026:** PTS. The PTS workbook at the firm will carry the extra fields. Until then the app shows the Jira assignee as a stand-in, and the importer and column ownership change once the fields are known | Decided; built at the firm with WP10 |
| 19 | Which brief the portfolio-brief slide shows when the latest executive brief is a programme brief (WP32) | Only a portfolio brief; the programme brief, labelled as one | **Decided by the product owner on 23 December 2026:** show the programme brief, labelled as a programme brief, never as "The whole portfolio" | Decided; a small fix after 32.3 |
| 20 | Whether the Jira sync pauses when a run would leave a table with no live records (review of the sync fixes, minor 1) | Name everything and go on; pause for a person | **Decided by the product owner on 23 December 2026:** pause for a person, as a reconcile already does when a project would lose every issue | Decided; a small fix to the sync |
| 21 | Who may release a held review refusal (packet 12-13, N6) | Only the holder of the role that refused, or the product owner; the product manager for any role | **Decided by the product owner on 23 December 2026:** the product manager (the gate-role seat holder) may release any role's refusal, as may `SYNC_PRODUCT_OWNER`. Each release needs a named person and a reason, and is recorded append-only | Decided; built in 13.1 as designed |

### Risks

| Risk | Rating | Effect | Mitigation |
| --- | --- | --- | --- |
| Approvals (platform onboarding, InfoSec, privacy, open source, model risk) take longer than the build | High | Releases slip week for week | Start every approval in R0 (WP02 to WP04); pilot only on components already approved; each new component (ZEN, Neo4j) has a fallback that needs none; lead times tracked at steering |
| Ownership and home of code built in a personal repository are unclear | High | It cannot be deployed in the firm, or ownership is disputed later | Decision 12 now: agree ownership, then move the code into the firm’s source control before any firm data touches it |
| Permission leakage through a roll-up, a graph edge or an agent fact pack | High | Data exposure; approvals withdrawn | Pilot limited to a cleared group; security-level issues excluded; mirrored access with row-level security (WP19); restricted nodes in the graph; fact-pack allow-lists |
| Incomplete pilot records hide evidence or leave readiness unknown | High | Pilot users dismiss the numbers | Review WP11, confirm Work Product mapping in the sandbox and compare readiness with pilot users (WP15) before R1 exit. |
| Template variants are wider than expected | High | More remediation than planned | Discovery first; size by distinct configurations; the mappable class absorbs near-misses without Jira changes |
| Poor source data, such as Epics without Deliverable IDs | High | Thin Jira side even after integration | Pick pilot projects that discovery classes as conformant or mappable; show data-quality findings from day one |
| The build-time, in-browser engine does not stretch from one function to the estate | Medium; High at rollout | Slow pages, long builds, a failed rollout | Server-side engine with stored results and per-scope loading (WP24); a performance test before the first wave |
| Jira points quota or burst limits hit during backfill or discovery | Medium | Sync stalls; screens go stale | Points budget per run, backfill and full scans out of hours, header-driven backoff, schemes fetched once and cached |
| Custom field ids differ between Jira sites and projects | Medium | Wrong or empty fields | Field discovery per site, field map in settings, stop-on-drift |
| The discovery account holds admin-level read across the estate | Medium | A powerful credential | Granular read scopes only, a separate account with no write scopes, secret in the platform store, access reviewed |
| A rule change moves findings unexpectedly | Medium | Lost trust in RAG and findings | Impact preview, test cases, four-eyes approval, rule version on every finding, one-click rollback |
| A reasoning agent’s output is wrong or inconsistent | Medium | Misleading proposals or wording | Reasoning only proposes and words; rules validate; evaluation sets before release; governance approval; labelled output; sampled review |
| Evidence-based RAG is treated as the official status | Medium | Conflict with the PTS book of record and governance forums | Labelled as evidence-based; the reported RAG stays the book of record and is never changed (G4); differences are explained, not overwritten |
| Low adoption: people keep their own spreadsheets | Medium | The value is not realised | Baseline and measures (WP06), champions, fortnightly feedback, a front door by role |
| The agent platform’s interface is unknown or unsuitable | Medium | Reasoning agents slip | Spike in R0 (WP07); scripted and decision-model fallbacks already cover every agent |
| Write-back creates notification noise or loops | Medium | Teams ask for it to be switched off | Dry run first, kill switch, own-change filter, notification control, per-project switch-on (Production readiness) |
| Credential leak or expiry | Medium | Data exposure or outage | Encryption in the app, platform secret store, expiry alerts, short-lived tokens |
| The product owner and the accountable engineer are single points of failure | Medium | Pace drops when either is away | A deputy for each; delivery records in the repository so work can be picked up |
| A builder’s mistake passes its checks | Medium | A defect reaches the pilot, or rework wipes out the saving from a cheaper model | Tests from a separate instance; an independent review of every packet, by a different model for sensitive work; work sent back twice moves up a model |
| Settings sprawl makes the product hard to run | Low | Misconfiguration; slow onboarding | Defaults in code, only settings with a named owner, settings bundles promoted between environments |
| The corporate decision platform uses a different format from JDM | Low | Conversion work | Small tabular models with test cases, behind the DecisionService interface |
| A control is made configurable by mistake | Low | Control weakness raised by audit | Governance G2 to G6 stay in code; a test fails if a governance rule appears in settings |
| Hiding a section is taken for access control, or hides work that someone must act on | Medium | Data assumed to be protected when it is not; approvals missed | Data access is enforced separately (WP19); waiting approvals stay reachable or the section cannot be hidden; controls carry on when their screen is hidden |
| Running costs grow (agent platform calls, a Neo4j licence, hosting) | Low | Budget pressure | Cost per call measured in the spike; reasoning only where it earns its place; a graph engine only on a trigger |

### Dependencies

- Met: the database schema (phase 1) and the app reading from Postgres (phase 3), both approved on 19 December 2026.
- Decision 12: the code’s permanent home and a named accountable engineer (R0).
- Platform onboarding: app registration, environments, Postgres, CI/CD and the secret store on the internal platform (R0, WP02).
- A Jira sandbox with the template built and signed off by a Jira admin (0.3.0, with the Work Product type), and one empty project with its board id for the phase 2 gate (R0, WP05).
- Service accounts: a sync account with read scopes on the pilot projects, and a separate read-only discovery account with admin-level read scopes (R0).
- The PTS owner’s answers and a first real extract (R1, WP10).
- Pilot project keys and data from the product owner, informed by discovery (R1).
- The app registered in the firm’s identity provider, with groups for app roles and data access (registered in R0, used from R1).
- InfoSec, data protection and model risk reviews booked (R0 to R2).
- A rule owner and a rule approver named for the first rule pack (R2).
- The firm’s approved coding tools offering Sonnet and Opus once the code moves (WP01).
- A contact in the agent platform team and the platform’s interface for calling agents and registering tools (spike in R0, build in R3).
- Later: whether the firm hosts or licenses Neo4j Enterprise.

## Review log

Reviewed on 19 December 2026 against the repository’s main branch at commit 1d970e0.

| Area | Change | Why |
| --- | --- | --- |
| Starting point | Re-baselined: phases 1 and 3 built and approved, packet 2.1 built, PR #2 closed in favour of main, template 0.2.0 and its verifier in code, rules R1 to R17 and checks DQ1 to DQ8; open items carried from the delivery records | The first draft predated these, so it counted done work as to-do and missed what is still open |
| Book of work | Added: mobilisation and three releases, 31 work packages with priority, effort, dependencies and lead, and the team and capacity behind them | The extensions needed an order, owners and sizes that can be loaded into Jira and tracked |
| Production readiness; adoption | Added two sections: data access mirrored from Jira, data protection, engineering controls, testing, service targets, operations, write-back safeguards and scale; measures with baselines, an adoption plan and a RACI | Approvals, access, operations and scale were assumed rather than planned, and in a bank they set the pace |
| Decisions, risks, dependencies | Decisions 12 to 15 added (code home, data access, work products, server timing); risks rated and widened from 12 to 22; dependencies re-baselined | Findings from the repository and the controls work |
| Sections 1 to 7 | Jira: run lock, remaining effort. Rules: R17, change classes, precedence. Settings: a data access section, secrets wording. Graph: restricted nodes. Discovery: reuses the verifier, reads team-managed projects one by one, 3 weeks. Agents: data boundary, evaluation harness, agent platform spike, model risk classification | The detail behind the rows above |
| Timeline | About 16 to 18 weeks became about 24 | Work the first draft left out, not slower building |
| Build breakdown (added after the review) | 113 build tasks with a model, dependencies and a finishing check for each; handoff rules; Sonnet and Opus only (decision 16). WP08 and WP09 dependencies corrected: packets 2.2 to 2.4 do not need the sandbox, and discovery needs the Jira client | To give each task to the cheapest model that can do it safely, and to show what can start now |
| Sections and features (added after the review) | WP32: a platform admin can hide any section, everywhere or by portfolio, to release features in stages. 7 tasks, decision 17 and one risk added | Requested by the product owner. Adds about 1.5 weeks of effort. Release dates are unchanged for now, but R2 is fuller, so check it at the R1 gate |
| Build order (added after the review) | Building comes before mobilisation, in six stages on sample data, with the firm’s details as configuration. The static pilot is dropped, so server and sign-in (WP16) move to R1. Tasks 02.1, 02.2, 14.1, 16.1, 16.3, 24.4, 25.2 and 25.4 reworded; none added or removed | Requested by the product owner, who has no access to the firm’s environment yet |
| Branch review at `7352943` | Checked merged tasks and four separate worktrees. Aligned the next steps with packets 05 and 2.2 to 2.5 and moved WP16 task rows to R1. | Typecheck, lint and the licence check passed. `npm test` passed 970 tests and skipped 19. `npm run test:db` passed all 55 on fresh Postgres 16 with migration `0000`. This does not verify the pending `0001` migration. |
| Still open | The spec’s database section still describes the closed PR #2 schema; WP17 re-baselines it to main | Outside this plan; flagged so it is not missed |

## Sources

Code read on 19 December 2026:

- work-showcase, Delivery Intelligence prototype: [lib/data/source.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/data/source.ts), [lib/engine/rule-kit.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/engine/rule-kit.ts), [lib/engine/rules-work.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/engine/rules-work.ts), [lib/config/thresholds.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/config/thresholds.ts), [lib/config/risk-tiers.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/config/risk-tiers.ts), [lib/config/permissions.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/config/permissions.ts), [lib/config/portfolios.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/config/portfolios.ts), [lib/agents/governance.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/agents/governance.ts)
- Delivery records and code on main: [delivery/](https://github.com/anwarjkhan/work-showcase/tree/main/delivery) (phase 1 and 3 gate packs, phase 2 plan), [lib/jira/template.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/jira/template.ts), [lib/jira/verify.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/jira/verify.ts), [lib/db/](https://github.com/anwarjkhan/work-showcase/tree/main/prototypes/delivery-intelligence/lib/db), [lib/store/store.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/store/store.ts), [CI workflow](https://github.com/anwarjkhan/work-showcase/blob/main/.github/workflows/delivery-intelligence.yml). PR #2 was closed in favour of the phase 1 schema on main.
- pt-scheduler: [src/lib/video-secrets.ts](https://github.com/anwarjkhan/pt-scheduler/blob/main/src/lib/video-secrets.ts), [src/proxy.ts](https://github.com/anwarjkhan/pt-scheduler/blob/main/src/proxy.ts), [src/app/trainer/settings/settings-tabs.tsx](https://github.com/anwarjkhan/pt-scheduler/blob/main/src/app/trainer/settings/settings-tabs.tsx), [src/content/site.ts](https://github.com/anwarjkhan/pt-scheduler/blob/main/src/content/site.ts), [README](https://github.com/anwarjkhan/pt-scheduler/blob/main/README.md)
- tessa-suomi: [README](https://github.com/anwarjkhan/tessa-suomi/blob/main/README.md), [CLAUDE.md](https://github.com/anwarjkhan/tessa-suomi/blob/main/CLAUDE.md)

Vendor documentation:

- Anthropic: [Model pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- Atlassian: [Run JQL search with the Jira Cloud REST API](https://confluence.atlassian.com/jirakb/run-jql-search-query-using-jira-cloud-rest-api-1289424308.html), [RFC-61 enhanced search](https://community.developer.atlassian.com/t/rfc-61-evolving-search-capabilities-addressing-scalability-with-a-new-enhanced-search-api/83027), [Jira rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting), [Evolving API rate limits](https://www.atlassian.com/blog/development/evolving-api-rate-limits), [OAuth 2.0 credentials for service accounts](https://support.atlassian.com/user-management/docs/create-oauth-2-0-credential-for-service-accounts/), [Manage API tokens](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/), [Webhooks API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-webhooks), [OAuth 2.0 (3LO) apps](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/)
- GoRules: [Node.js SDK](https://docs.gorules.io/developers/sdks/nodejs), [ZEN engine](https://github.com/gorules/zen-go)
- Apache AGE: [Overview](https://age.apache.org/overview/), [Releases](https://age.incubator.apache.org/download)

- Jira configuration APIs: [Workflow scheme project associations](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflow-scheme-project-associations/), [Field schemes](https://developer.atlassian.com/cloud/jira/platform/rest/v2/api-group-field-schemes/), [Screen schemes](https://developer.atlassian.com/cloud/jira/platform/rest/v2/api-group-screen-schemes/)
- Neo4j: [Editions](https://neo4j.com/docs/operations-manual/current/introduction/), [Licensing](https://neo4j.com/licensing/), [Cypher by edition](https://neo4j.com/docs/cypher-manual/current/introduction/cypher-neo4j)
- Agents code: [lib/agents/provider.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/agents/provider.ts), [lib/agents/registry.ts](https://github.com/anwarjkhan/work-showcase/blob/main/prototypes/delivery-intelligence/lib/agents/registry.ts)
- Jira write and permission APIs: [Edit issue (notifyUsers)](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-put), [Get bulk permissions](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-permissions/#api-rest-api-3-permissions-check-post)
