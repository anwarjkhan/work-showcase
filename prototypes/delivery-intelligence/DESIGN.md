# Delivery Intelligence — Design

**Status:** built and extended. Sections 1 to 8 are the original design, kept as the baseline. Section 9 lists where the first build differs from it. Sections 10 to 14 describe what was added after the first build (slides, the labels toggle and the Core Four roles). Section 15 is the backlog for continuing the work, and section 16 explains how to pick it up inside the firm.
**Last updated:** 27 November 2026.
**Working title:** "Delivery Intelligence" (set in the terminology file, changeable).
**Location:** `prototypes/delivery-intelligence/` in this repository. All paths below are relative to that folder unless they start with `/`.

---

## 1. Purpose

A working, visual prototype that a single presenter can drive in about eight minutes to win **authority to run a pilot**. It has to show three things:

1. A firm grasp of the **PM Simplification hierarchy**: what sits in the portfolio system as book of record, what sits in Jira, and how they join.
2. A firm grasp of the **five-stage AI-first PDLC model**, and where agents and humans work within it.
3. That **agents can do visible, governed work** across delivery data: find problems, draft outputs, and propose changes that a named human approves.

Audience order: own management, divisional leadership, wider technology leadership, central PDLC team.

### Boundaries

- Synthetic data only. 
- No live connections. No Jira calls, no model calls. Interfaces are left ready for both.
- No financial or budget figures.
- Nothing on screen may present scripted or sample output as a real result. Every screen carries a provenance label.

---

## 2. Decisions already agreed

| Topic | Decision |
|---|---|
| Hierarchy | Investment Request → Initiative / Programme / Project (moderate and high activity risk only) → Technology Deliverable → Outcome |
| Book of record | The portfolio system owns everything down to Outcome, including RAG at deliverable level and above |
| Jira mapping | A Technology Deliverable maps to **one or more Epics**. Each Epic carries a Deliverable ID and belongs to exactly one deliverable. The blueprint also shows a dedicated "Tech Deliverable" issue type at Epic level as the target option |
| Outcomes in Jira | Story-level items carry an **Outcome ID** field. An outcome can draw work from several Epics of the same deliverable |
| Three measures | **Work completion**, **accepted outcomes** and **delivery readiness** are computed and shown separately. None is derived from another (section 5) |
| PDLC workflow | Each deliverable has an interactive run through the five stages, with agent assists, human reviews and recorded evidence (section 5) |
| Jira hierarchy | Theme → Initiative → Epic → story level (Story, New Feature, Task, Bug, Improvement, RAID, Production Issue, Spike) → Sub-task |
| Activity risk | Low / Moderate / High. Low takes the standalone deliverable route |
| Pod fields | Work items carry pod, assignee type (human or agent), agent identifier and named human reviewer |
| PDLC stages | Ideation & Requirements → Design & Specifications → Risk, Control & Compliance Reviews → Build, Test & Validate → Delivery & Launch, with two-way movement between neighbours. No named gates are invented |
| Agents | Deterministic engine that computes over the data, labelled as such. A provider interface is left for an approved model |
| Write-back | Approving a proposed change updates the in-app data only, standing in for a Jira write |
| Plan view | Year, quarter (default), month and two-week sprint zoom |
| Geography | Delivery hubs on six continents |
| Styling | Corporate navy and blue palette in one theme file; no brand marks. Dark and light themes |
| Stack | Next.js, TypeScript, Tailwind |
| Presenter | Solo, so a guided demo mode is included |

### Decisions made while writing this design (please check)

1. **The repository is not empty, so nothing is overwritten.** It already has a folder convention, sharing guidelines and `PDLC_Jira_Cloud_Configuration_Matrix.xlsx`. The application goes in `prototypes/delivery-intelligence/`, which is what `prototypes/README.md` asks for. Existing files stay.
2. **The configuration matrix feeds the blueprint screen.** Its 14 work types, 8 workflows and field catalogue are the "target template" content, adjusted for the Epic-per-deliverable decision.
3. **Two risk scales, kept separate.** Activity risk (Low / Moderate / High) decides the route through the hierarchy. The matrix's work-item risk tiers (T1 Low to T4 Critical / Regulated) set the **agent autonomy ceiling**, so the Agent centre uses them.
4. **Fully static.** The application has no server code, so it runs with `npm run dev` on localhost and can also be exported as static files for internal hosting.
5. **Fonts are bundled** as npm packages, so the build does not fetch anything from the internet.
6. **The demo clock is fixed** at 8 March 2027, so every screen shows the same thing on every run.

### Repository exposure — resolved 16 November 2026

- `PDLC_Jira_Cloud_Configuration_Matrix.xlsx` was replaced with a cleaned copy: the portfolio system's short name became "Portfolio System", the technology domain list became generic, and the author name was removed from the file properties.
- The history was rewritten so the original file is no longer in any commit on `main`, and `main` was force-pushed.
- The blueprint screen takes its content from `lib/config/blueprint.ts`, written with generic names, so it does not depend on the spreadsheet.

---

## 3. The story the demo tells

One hero deliverable carries the narrative. 

- **Deliverable:** "Counterparty exposure — stress scenario reconciliation", inside the programme "Counterparty Credit Risk Modernisation".
- **Shape:** three Epics across two hubs, four outcomes.
- **Reported:** Green in the portfolio system.
- **Work completion:** 82%.
- **Accepted outcomes:** 1 of 4. Two more are marked on track in the portfolio system with no acceptance recorded.
- **Delivery readiness:** Not ready. The reconciliation test is failing, control evidence is missing, a market-data dependency from a hub on another continent is nine days late, and the linked risk has had no update for 23 days.

A second deliverable carries the PDLC workflow walk-through: "Limit-monitoring dashboard filters", a standalone low-risk deliverable that starts at Ideation & Requirements with a thin Epic.

Guided demo steps:

| Step | Screen | Point made |
|---|---|---|
| 1 | Portfolio | The whole book at a glance; four deliverables where reported status and evidence disagree |
| 2 | Hierarchy | How the simplified model works, and which system owns each level |
| 3 | Deliverable detail | The hero deliverable: 82% of work done, 1 of 4 outcomes accepted, not ready, each traced to records |
| 4 | Global | The late dependency crosses hubs; where the work physically sits |
| 5 | Plan | The knock-on effect on the quarter's commitments |
| 6 | Lifecycle | The same portfolio through the five PDLC stages; where agents assist |
| 7 | By role | Who is waiting on whom: the Risk Lead view lists what waits on that role, including the walk-through deliverable, and seat gaps |
| 8 | PDLC workflow | Walk one deliverable through the stages: agent drafts, human reviews, a failed test sends it back, acceptance and readiness are recorded |
| 9 | Agent centre | Run an agent across the portfolio; review and approve its proposed changes; the evidence view updates |
| 10 | Deliverable detail | The drafted status report, every sentence cited |
| 11 | Blueprint | We own the templates; this is the target template that makes it repeatable |
| 12 | Pilot evidence | What we would measure, and the ask |

---

## 4. Screens

| Route | Screen | Content |
|---|---|---|
| `/` | Portfolio | Headline counts by hierarchy level; reported against evidence-based RAG; "status disagreements" list; health by programme; stage distribution; data freshness |
| `/hierarchy` | Hierarchy explorer | Expandable tree from Investment Request to story. A band marks the book-of-record boundary. Standalone deliverables shown as a distinct route. Activity risk shown on each request |
| `/plan` | Plan | Timeline with rows following the hierarchy. Zoom: year, quarter, month, sprint. Milestones, today line, forecast against plan, late dependencies |
| `/global` | Global | World map with delivery hubs sized by deliverable count and coloured by health. Arcs for cross-hub dependencies. Hub panel with pods and deliverables |
| `/lifecycle` | Lifecycle | Five PDLC stages as columns with two-way connectors. Deliverables placed by stage. Agents available per stage. Human review points. Human and agent share of work per stage. Each deliverable opens its workflow |
| `/lifecycle/[id]` | PDLC workflow | One deliverable's run through the five stages. Per stage: work products, agent assist, human review, evidence required and evidence held. Controls to run the stage agent, approve or return a review, record evidence, and move forward or back |
| `/agents` | Agent centre | Catalogue of agents with stage, mode and autonomy ceiling. Live run with visible steps. Approval queue with before and after. Audit trail |
| `/deliverables/[id]` | Deliverable detail | The three measures side by side. Epics, outcomes with acceptances, work grouped by outcome, evidence register, RAID, dependencies, findings, pod, and the drafted status with citations |
| `/blueprint` | Template blueprint | Current rapid and advanced templates beside the target template. Issue types mapped to the hierarchy. New fields. Rollout across the project estate |
| `/evidence` | Pilot evidence | Baseline against assisted effort, exception counts, draft acceptance, weekly users. Each chart is an empty frame until measured; nothing is invented. The pilot ask |
| `/about` | About this build | What is computed, scripted, sample or planned. How to plug in real data and a model |
| `/slides` | Slide builder | *Added after the first build (section 11).* Pick a scope and a pack or individual slides, preview them and export editable PowerPoint |
| `/roles` | By role | *Added after the first build (section 13).* For each Core Four role: reviews waiting on that role, reviews coming up, and seat gaps |

Cross-cutting: left navigation, top bar with provenance badge, theme switch, guided-demo control and "Reset demo". Added later: the slide basket (section 11) and the labels on/off toggle (section 12).

Provenance labels used everywhere: `Sample data`, `Computed from data`, `Scripted agent`, `Portfolio system (reported)`, `Planned`.

---

## 5. Architecture

```
app/ (routes, client components)
   │
lib/store        in-memory state, reset, approvals, audit trail
   │
lib/engine       rollups, checks, evidence-based RAG, plan maths
lib/agents       agent definitions, runner, proposals, autonomy rules
   │
lib/data         DataSource interface → SyntheticSource (seeded generator)
                                      → JiraSource (interface only, not built)
lib/config       terminology, theme tokens, demo clock, estate numbers
```

- **Stack:** Next.js (App Router, static export), React, TypeScript in strict mode, Tailwind. Exact versions are pinned in the lockfile at scaffold time, choosing versions that build together.
- **Libraries, kept few for the internal package mirror:** `d3-geo`, `d3-scale`, `d3-shape`, `topojson-client`, `world-atlas` (embedded map geometry), `motion`, `lucide-react`, bundled font packages. Charts are hand-built SVG components, not a chart library.
- **Tests:** Vitest for logic, Playwright for the browser journey.
- **State:** one client-side store seeded from the data source. Approvals change the store and append to the audit trail. Reset restores the seed.
- **Terminology:** every label for a system, template or tool is read from `lib/config/terminology.ts`. An optional `terminology.local.ts`, ignored by git, overrides it inside the firm.
- **Theme:** all colours and fonts are CSS variables in `app/theme.css`. Brand values are set there after import.

### Domain model (`lib/types.ts`)

Imported data can be incomplete. The [missing-value design](../../delivery/wp11/missing-values.md) covers the nullable fields, the three measures, R1 to R17 and the display on each route. A missing source value displays as “Not recorded”. A calculation that lacks the inputs it needs explains why.

| Type | Key fields |
|---|---|
| `InvestmentRequest` | ref, title, objective, owner, activityRisk, route (`formal` or `standalone`) |
| `PmNode` | level (`initiative`, `programme`, `project`), parentId, investmentRequestId, reportedRag |
| `TechDeliverable` | ref, title, pmNodeId or null, investmentRequestId, epicKeys (one or more), template, reportedRag, pdlcStage, riskTier, hubIds, podId, plannedStart, plannedEnd |
| `Outcome` | deliverableId, title, weight, dueDate, reportedOnTrack, acceptanceOwnerId |
| `AcceptanceCriterion` | outcomeId, text, mandatory, state (`open`, `accepted`, `rejected`), acceptedById, acceptedAt |
| `WorkItem` | key, type, summary, status, statusCategory, deliverableId (on Epics), epicKey, outcomeId, parentKey, assignee (`human` or `agent`), reviewerId, podId, hubId, sprintId, points, created, updated, due |
| `Evidence` | kind (`requirements sign-off`, `design review`, `control assessment`, `test result`, `business acceptance`, `release checklist`), deliverableId, outcomeId, workItemKey, result (`pass`, `fail`, `pending`), source, observedAt, recordedById, provenance |
| `PdlcRun`, `PdlcStageState` | per deliverable: current stage, per-stage state, review decisions, moves forward and back |
| `ReadinessAssessment` | state (`ready`, `not ready`, `unknown`), required evidence, held evidence, reasons |
| `RaidItem` | key, kind, deliverableId, ownerId, severity, status, updated, mitigationDue |
| `Dependency` | fromDeliverableId, toDeliverableId, fromHubId, toHubId, needBy, committed, status |
| `Milestone` | deliverableId, title, date, regulatory flag |
| `Hub`, `Pod`, `Person`, `AgentIdentity`, `Sprint` | reference data |
| `Finding` | ruleId, severity, entity reference, message, evidence references |
| `AgentRun`, `AgentStep`, `ProposedChange`, `Approval`, `AuditEvent`, `StatusDraft` | agent and governance records |


### Engine rules

Three measures, computed independently and always shown together:

| Measure | Question it answers | How it is computed | Form |
|---|---|---|---|
| Work completion | How much of the planned work is closed? | Closed points ÷ total points, across all Epics of the deliverable. Per outcome: the same, for items carrying that Outcome ID | Percentage |
| Accepted outcomes | How much has the business accepted? | An outcome is accepted only when every mandatory acceptance is accepted by a named human and a `business acceptance` evidence record exists. Deliverable figure = accepted outcome weight ÷ total weight | Count and percentage |
| Delivery readiness | Is there verified evidence it can be released? | Required evidence kinds are set per risk tier in config. `ready` if every required kind is held and passing; `not ready` if any is failing or a critical dependency is open; `unknown` if any is missing or stale | Three states, never a percentage |

- 100% work completion does not make an outcome accepted. Accepted outcomes do not make a deliverable ready.
- Evidence is stale when the linked work changed after the evidence was observed.
- An agent can never record acceptance or set readiness; it can only report what is held and what is missing.
- Zero weights or no linked work return "not computable", not zero.

PDLC workflow (per deliverable):

- Five stages in order, with moves allowed forward and back between neighbours.
- Each stage defines its work products, the agent that assists, one human review, and the evidence it should leave behind:

> **Superseded on 27 November 2026.** The "Human review" column below is the original single-reviewer design. Reviews now follow the Core Four gates in section 13.

| Stage | Agent assist | Human review | Evidence left |
|---|---|---|---|
| Ideation & Requirements | Requirements structuring | Requirements owner | Requirements sign-off |
| Design & Specifications | Outcome mapping | Design reviewer | Design review |
| Risk, Control & Compliance Reviews | Control evidence check | Control owner | Control assessment |
| Build, Test & Validate | Release readiness | Independent validator | Test results |
| Delivery & Launch | Release readiness | Business owner, then release owner | Business acceptance, release checklist |

- Moving forward needs the stage's review approved. A returned review, or failing evidence found later, moves the deliverable back with the reason recorded.
- Test results in the prototype arrive through a "Simulate evidence arriving" control, labelled as simulated. Nothing is executed.
- The reviews are illustrative and set in config. They are not presented as the firm's official gates.

Checks (each produces `Finding` records; thresholds live in config):

| Rule | Condition |
|---|---|
| R1 | Milestone due within 14 days and under 60% of linked work closed |
| R2 | Epic closed while children remain open |
| R3 | Due date passed and item not closed |
| R4 | RAID item with no owner, no mitigation date, or no update in 14 days |
| R5 | Reported Green while a critical dependency is blocked or late |
| R6 | Dependency committed date falls after the receiver's need-by date |
| R7 | Likely duplicate RAID items |
| R8 | Portfolio-system fields disagree with the Jira Epic (dates, owner, deliverable ID) |
| R9 | Story-level item with no Outcome ID |
| R10 | Agent-assigned item with no named human reviewer |
| R11 | Outcome not accepted, and either reported complete, or reported on track while past its due date or with all linked work closed |
| R12 | Evidence older than the latest change to the work it covers |
| R13 | A required test result is failing |
| R14 | Epic with no Deliverable ID, or a Deliverable ID that does not exist |
| R15 | *Added (section 13).* Core Four incomplete: a role not named. High when the In-Business Risk Lead is missing on a T3 or T4 deliverable, otherwise medium. One person holding two core roles is allowed and raises nothing (owner decision, 4 Dec 2026) |
| R16 | *Added (section 13).* Work started before the Core Four was complete. Medium |
| R17 | *Added (B1).* A T3 or T4 deliverable runs in a relaxed governance mode (Light-touch). High. The message names who set the mode and, when it differs, the Risk Lead's advice |

Evidence-based RAG: Red if any critical finding or a missed committed date; Amber if any high finding or stale data; Green otherwise; Unknown if there is too little data. It is always shown beside the reported RAG and never replaces it.

### Agents

All are deterministic and labelled `Scripted agent`. Each implements `AgentDefinition.run(state) → { steps, findings, proposals, draft }`.

| Agent | PDLC stage | Mode | Output |
|---|---|---|---|
| Requirements structuring | Ideation & Requirements | Draft | Proposed stories with acceptances for a thin Epic |
| Outcome mapping | Design & Specifications | Propose change | Outcome ID suggestions for unmapped items |
| Control evidence check | Risk, Control & Compliance Reviews | Read only | Missing fields and evidence for the item's risk tier |
| Release readiness | Build, Test & Validate / Delivery & Launch | Read only | Readiness checklist with exceptions |
| RAID quality | Cross-cutting | Propose change | Owner, date and duplicate fixes |
| Dependency discovery | Cross-cutting | Propose change | Candidate dependencies with evidence |
| Portfolio reconciliation | Cross-cutting | Read only | Book-of-record against Jira discrepancy report |
| Status reporting | Cross-cutting | Draft | Weekly status with a citation per sentence |
| Executive briefing | Cross-cutting | Draft | Decision-focused portfolio brief |

Governance rules enforced in code and tested:
- An agent can never approve, accept an outcome, or set readiness. Approval needs a named human who is not the item's assignee.
- *Added (section 13):* a stage review can be decided only by the person holding that Core Four role on the deliverable, in order, with the Product Manager last.
- Autonomy ceiling by risk tier: T1 may auto-apply specifically allowed changes; T2 and T3 propose only; T4 is advisory only, with no proposed changes.
- Every run, proposal, approval and rejection appends to the audit trail.
- Reported RAG in the portfolio system can never be changed by an agent or an approval.
- *Added (B1):* only the Product Manager sets a deliverable's governance mode, and only the In-Business Risk Lead advises on it. The Product Manager cannot approve the Ideation & Requirements gate until a requirements validation is recorded as Pass or Conditional pass (G7).

---

## 6. Deliverables

Each deliverable is built by one subagent. "Model" is the cheapest that should do it well. Files listed are owned by that deliverable; no two deliverables in the same wave share a file.

### Wave 1

**D1 — Foundation and contracts** · Model: opus
- Scaffold, pinned dependencies, theme, application shell, navigation, provenance badge, theme switch, all shared types, terminology and config, store skeleton, placeholder page per route.
- Files: `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `.gitignore`, `app/layout.tsx`, `app/theme.css`, `app/globals.css`, `app/**/page.tsx` (placeholders), `components/shell/*`, `lib/types.ts`, `lib/config/*`, `lib/store/*`, `lib/data/source.ts`
- Acceptance:
  - `npm install`, `npm run dev`, `npm run build`, `npm run typecheck`, `npm run lint` and `npm test` all succeed.
  - `npm run build` produces a static export.
  - All eleven routes render inside the shell with working navigation.
  - Dark and light themes both work; every colour comes from a variable in `app/theme.css`.
  - No network request leaves the machine at build or run time.
  - `lib/types.ts` contains every type in section 5.

### Wave 2 (parallel, after D1)

**D2 — Synthetic portfolio** · Model: sonnet
- Files: `lib/data/synthetic/*`, `lib/data/synthetic.test.ts`
- Acceptance:
  - Same seed gives identical data on every run.
  - Volumes match section 5 within 10%.
  - Referential integrity test passes: every id reference resolves.
  - Hero-story and workflow-story records exist exactly as in section 3.
  - At least eight deliverables have more than one Epic; every Epic belongs to exactly one deliverable.
  - At least one outcome draws work from two Epics.
  - Evidence and acceptances exist for every deliverable, with a realistic mix of passing, failing, pending and stale.
  - At least four deliverables are reported Green with evidence that should compute Red or Amber.
  - Hubs cover six continents.
  - No employer, internal tool or internal template name appears.

**D3 — Engine** · Model: opus
- Files: `lib/engine/*`, `lib/engine/*.test.ts`
- Acceptance:
  - The three measures match section 5, including zero-weight and no-work cases returning "not computable".
  - Tests prove independence: 100% work completion with no acceptance gives 0 accepted outcomes; all outcomes accepted with a failing required test gives `not ready`; missing evidence gives `unknown`, never `ready`.
  - Work completion sums across all Epics of a deliverable.
  - PDLC workflow transitions are tested: forward needs an approved review, back records a reason, non-neighbour moves are refused.
  - Each of R1 to R14 has a passing test for a hit and a miss.
  - Evidence-based RAG has tests for Red, Amber, Green and Unknown.
  - Plan helpers return correct spans for year, quarter, month and sprint zoom.
  - All functions are pure and take the demo clock as a parameter.

**D4 — Interface primitives** · Model: sonnet
- Files: `components/ui/*`, `components/charts/*`
- Acceptance:
  - Provides: card, RAG pill, paired reported/evidence RAG, stat tile, tabs, drawer, tooltip, table, progress bar, stacked bar, donut, sparkline, legend, empty state.
  - Status is always text plus shape, never colour alone.
  - Keyboard focus is visible on every interactive element.
  - All components read colours from theme variables and work in both themes.
  - Motion respects the reduced-motion setting.

### Wave 3 (parallel, after wave 2)

**D5 — Agents and governance** · Model: opus
- Files: `lib/agents/*`, `lib/agents/*.test.ts`, `lib/store/actions.ts`
- Acceptance:
  - All nine agents in section 5 run against the synthetic portfolio and return steps, and findings, proposals or a draft as their mode requires.
  - Changing the input data changes the output (tested).
  - Every sentence in a status draft carries at least one evidence reference that resolves.
  - Governance rules in section 5 each have a passing test, including the T4 ceiling and "an agent cannot approve, accept or set readiness".
  - Store actions exist for the PDLC workflow: run stage agent, approve or return a review, record evidence, accept a criterion, move stage. Each appends an audit event.
  - Approving a proposal changes the store, re-runs the engine, and appends an audit event; rejecting changes nothing but is logged.
  - Reset restores the seeded state exactly.
  - A `ModelProvider` interface exists with the scripted provider as the only implementation.

**D6 — Portfolio screen** · Model: sonnet
- Files: `app/page.tsx`, `components/portfolio/*`
- Acceptance: shows everything listed for `/` in section 4; the three measures appear as separate portfolio figures; the disagreements list links to the right deliverable; counts equal engine output; readable at 1920 and 1366 wide.

**D7 — Hierarchy explorer** · Model: sonnet
- Files: `app/hierarchy/page.tsx`, `components/hierarchy/*`
- Acceptance: tree expands from Investment Request to story, with multiple Epics shown under a deliverable; the book-of-record boundary is visible and labelled from terminology; standalone deliverables are visually distinct; activity risk and route shown per request; expand and collapse work by keyboard.

**D8 — Plan** · Model: opus
- Files: `app/plan/page.tsx`, `components/plan/*`
- Acceptance: four zoom levels; rows expand through the hierarchy; today line at the demo clock; milestones and regulatory milestones distinct; forecast slip shown against plan; horizontal scroll stays inside the timeline; 26 deliverables render without visible lag.

**D9 — Global** · Model: opus
- Files: `app/global/page.tsx`, `components/global/*`
- Acceptance: map renders from embedded geometry with no network; 18 hubs placed correctly; hub size and colour follow the data; dependency arcs drawn with late ones distinct; selecting a hub opens its panel; a list view gives the same information without the map.

**D10 — Lifecycle** · Model: sonnet
- Files: `app/lifecycle/page.tsx`, `components/lifecycle/*`
- Acceptance: five stages in order with two-way connectors; deliverables placed by stage; agents listed per stage from the agent catalogue; human review points shown generically; human and agent share per stage computed from work items; each deliverable links to its workflow at `/lifecycle/[id]`.

**D11 — Blueprint, Pilot evidence, About** · Model: sonnet
- Files: `app/blueprint/page.tsx`, `app/evidence/page.tsx`, `app/about/page.tsx`, `components/blueprint/*`, `components/evidence/*`, `lib/config/blueprint.ts`
- Acceptance: blueprint shows the three templates side by side with issue types mapped to the hierarchy, the new fields (Deliverable ID on Epics, Outcome ID, acceptance and evidence references, pod, assignee type, agent identifier, reviewer), the many-Epics-to-one-deliverable pattern, and estate numbers read from config; every figure on Pilot evidence is marked as a placeholder; About lists what is computed, scripted, sample and planned, and how to plug in real data.

### Wave 4 (parallel, after wave 3)

**D12 — Agent centre** · Model: opus
- Files: `app/agents/page.tsx`, `components/agents/*`
- Acceptance: catalogue shows stage, mode and autonomy ceiling; running an agent plays its steps and ends with computed results; approval queue shows before and after per change; approve and reject work and update other screens; T4 items show advisory output with no approve control; audit trail lists every event; "Scripted agent" label always visible.

**D13 — Deliverable detail** · Model: sonnet
- Files: `app/deliverables/[id]/page.tsx`, `components/deliverable/*`
- Acceptance: every deliverable has a statically generated page; the three measures are shown side by side with the reasons behind readiness; shows Epics, outcomes with acceptances and who accepted them, work grouped by outcome, an evidence register with result, source, date and staleness, RAID, dependencies, findings, pod with human and agent members; reported and evidence-based RAG side by side with the reasons; status draft shows citations that open the cited record; the hero deliverable matches section 3.

**D16 — PDLC workflow** · Model: opus
- Files: `app/lifecycle/[id]/page.tsx`, `components/workflow/*`
- Acceptance:
  - Every deliverable has a statically generated workflow page.
  - Shows the five stages with the current one marked, and per stage: work products, agent assist, review state, evidence required and held.
  - The presenter can run the stage agent and see its steps and draft; approve or return the review; simulate evidence arriving; accept acceptances as the named owner; move forward or back.
  - Forward is disabled with the reason shown until the review is approved.
  - A failing test result blocks readiness. At Delivery & Launch (the pre-launch rerun) it offers the move back to Build, Test & Validate; at Build it is fixed in place. A passing rerun clears it (owner decision, 4 Dec 2026).
  - The three measures update live as actions are taken and match the Deliverable detail screen.
  - The workflow-story deliverable can be walked from the first stage to `ready` in under two minutes.
  - Simulated evidence and scripted agent output are labelled as such.

### Wave 5 (after wave 4)

**D14 — Guided demo, browser tests, documentation** · Model: sonnet
- Files: `components/demo/*`, `lib/config/demo-script.ts`, `e2e/*`, `README.md`, `/prototypes/README.md`, `/README.md` (one table row)
- Acceptance:
  - Guided mode walks the twelve steps in section 3 with a prompt per step, forward and back, by keyboard.
  - Browser tests: every route loads with no console errors; the guided journey completes; approving a change in the Agent centre changes the hero deliverable's evidence view; the workflow-story deliverable is walked from the first stage to `ready`, including the test failing before launch and the move back to Build; reset restores everything.
  - `README.md` follows the repository's project documentation standard: problem, approach, demonstration, running locally, limitations, sharing status.

**D15 — Review and release** · Done by the lead, not a subagent
- Review every deliverable's diff against its acceptances.
- Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run e2e`.
- Look at every screen in a browser in both themes at 1920 and 1366 wide.
- Search the whole folder for employer, internal tool and internal template names.
- Commit and push to `main`.

---

## 7. What this build does not do

- Connect to Jira, the portfolio system or any model.
- Authenticate users. The presenter acts as named sample people; Core Four roles are enforced against the persona chosen in "Acting as", not a login.
- Persist anything; a refresh returns to the seeded state.
- Generate code, execute tests or deploy anything. Test results arrive as simulated evidence.
- Show money or headcount.

## 8. After import inside the firm

1. Add `terminology.local.ts` with internal names.
2. Set brand colours, fonts and logo in `app/theme.css`.
3. Set the real estate numbers in `lib/config`.
4. Validate the read-only Jira sync and portfolio import against the pilot projects and PTS extract (B3 and B4).
5. Implement a `ModelProvider` against the approved agent platform.
6. Fill the measured baseline into `lib/config/pilot.ts` (`PILOT_MEASUREMENTS`) as the pilot records it; the Pilot evidence charts fill in, week by week.

Section 16 expands this into a working checklist.

## 9. Where the build differs from this design

- **TypeScript 6, not the newest major**, because the lint tooling does not yet support it.
- **Rule R11 was refined.** It fires only when an unaccepted outcome is reported complete, or reported on track while past its due date or with all linked work closed. An outcome that is on track, not yet due and still has open work raises nothing.
- **Forecasts are gated.** A throughput forecast is shown only when the deliverable started at least 28 days ago, is at least 25% complete and closed at least five items in the last 42 days. Otherwise the planned end is shown with the reason. A projected slip over 120 days is flagged as at risk without a date.
- **A "simulate work closed" step was added** to the Build, Test & Validate stage, so the walk-through ends with all three measures complete. It is labelled as simulated.
- **Required evidence per risk tier is illustrative:** T1 needs requirements sign-off, test result, business acceptance and release checklist; T2 adds design review; T3 and T4 need all six kinds. Set in `lib/config/risk-tiers.ts`.
- **Evidence-based status for a parent** (project, programme, initiative, investment request) is its worst child's. Beside it, a **weighted** status scores each deliverable Green 0, Amber 1, Red 2, weighted by its total story points; under 0.5 is Green, under 1.5 Amber, otherwise Red. Unknown and unestimated deliverables are left out and counted. Thresholds in `WEIGHTED_RAG` (`lib/config/thresholds.ts`); code in `weightedRag` (`lib/engine/rag.ts`). Shown on the Hierarchy explorer, the Plan rows (a small W glyph), the agent centre's record panel and the programme overview slide (owner decision, 4 Dec 2026: both views).
- **Any open critical incoming dependency makes a deliverable not ready**, even when it is on track.
- **Synthetic volumes:** 855 work items and 301 evidence records, against about 900 and about 300 in section 5.
- **A sixth provenance label, "Simulated evidence"**, was added to those in section 4.
- **The on-screen name for the hierarchy** is "Simplified delivery hierarchy", set in the terminology file.
- **Browser tests:** 43, covering every route at two widths, both themes, the guided journey, the main storyline, the agent centre with a governance refusal, the workflow walk-through and reset.

---

## 10. Change log

| Date | Change |
|---|---|
| 16 Nov 2026 | First build: foundation, synthetic portfolio, engine (three measures, R1 to R14), screens, agents and governance |
| 17 Nov 2026 | Forecast gating, data tuning, PDLC workflow screen, agent centre, guided demo, browser tests. Section 9 records the differences |
| 18 Nov 2026 | Dev and build scripts fixed for Windows paths |
| 19 to 22 Nov 2026 | Slide extraction planned and built: single slides, five packs, PowerPoint export, slide builder, previews (section 11) |
| 23 Nov 2026 | Labels on/off toggle for a cleaner presenting view (section 12) |
| 24 Nov 2026 | Sample presenter renamed by the owner |
| 27 Nov 2026 | Core Four pod roles adopted across model, rules, workflow, screens and template blueprint (section 13) |
| 27 Nov 2026 | Portfolio switcher added as a visual stub: one real portfolio, others shown as not-loaded previews (section 17) |
| 4 Dec 2026 | Owner answers to the open questions (section 15): a failing test surfaces at Delivery & Launch and moves back to Build; weighted parent status beside the worst-child status; one person may hold two core roles. `scripts/next.mjs` now flattens the static export's prefetch files on Windows (Next.js wrote them as folders there, so every prefetch returned 404) |

---

## 11. Slide extraction (added 19 to 22 Nov 2026)

The full plan, and where the build differs from it, is in `docs/SLIDES_PLAN.md`. In short:

- **What it does:** turns what the app shows into editable PowerPoint: single slides collected in a basket from any screen, or complete packs for an outcome, a Technology Deliverable, a project, a programme, the portfolio or the template blueprint.
- **How:** three layers. `lib/slides/extract` reads facts from the data and engine. `lib/slides/compose` turns facts into renderer-neutral slide specifications. `lib/slides/render` draws them as native PowerPoint with PptxGenJS 4.0.1, and as HTML previews in the app.
- **Where in the app:**
  - "Add to slides" buttons on each screen;
  - the Slides basket in the top bar;
  - "Export pack" buttons;
  - the `/slides` builder;
  - `npm run slides -- --scope <scope>` from the command line.
- **Rules carried into slides:** reported status beside evidence-based; three measures kept separate; readiness never a percentage; scripted drafts labelled; a provenance footer on every slide; record keys in the speaker notes.
- **Since then:** a full-size slide viewer, hover previews and a preview in the pack dialog were added.
- **Unaffected by** the labels toggle. Slides now include the Core Four on the `td-pod` and `td-pdlc` slides.
- **Blueprint pack (added 29 Nov 2026):** the Blueprint screen as twelve slides that keep its structure, look and colours: the template cards, capability marks, hierarchy, mapping diagram, fields, governance, workflows, autonomy tiers and rollout charts, redrawn as native shapes so they stay editable. Open it with "Export pack" on the Blueprint screen, or choose **Blueprint** in the slide builder (`/slides/#scope=blueprint&pack=blueprint`), where its slides can also be picked one by one.

---

## 12. Labels on/off (added 23 Nov 2026)

**Purpose:** a crisper screen when the owner presents, and the fully labelled screen when someone runs the demo alone.

- **Default: labels on.** The setting is per browser (`localStorage` key `di-labels`) and Reset demo does not change it.
- **Control:** a small tag toggle in the top bar, with the tooltip "Labels on" or "Labels off". Shift+L also switches it, except while typing in a field. The guided demo's start popover has the same setting as a "Labels on" tick box.
- **What hides when off:**
  - every provenance badge (`ProvenanceBadge` and `ProvenanceBadges` carry the class `di-demo-label`);
  - every explanatory note, wrapped in `components/ui/DemoNote.tsx` (class `di-demo-note`);
  - table columns and card footers that hold only labels (`Card` `footerLabel`, `DataTable` and `KeyValue` `demoLabel`).
- **Mechanism:** one CSS rule in `app/globals.css` keyed off `<html data-labels="off">`, set before first paint by `components/shell/theme-script.ts`.
- **What never hides:**
  - controls, figures and status pills;
  - section descriptions;
  - the "Prototype" marker that replaces the top bar's labels;
  - the sidebar line "Synthetic data for demonstration only";
  - the Pilot evidence "Not measured yet" tags and intro line;
  - the guided demo bar;
  - exported slides.
- **Guarding it:**
  - `components/demo-notes.test.ts` fails if a known demo-note phrase appears outside `DemoNote`. Add new note phrases to its list.
  - The browser suite runs twice, with labels on and off (`playwright.config.ts` projects).
  - `e2e/labels.spec.ts` checks every route with labels off.

---

## 13. The Core Four (added 27 Nov 2026)

**Source:** the organisation's description of the PDLC team, in which every pod has four roles and the Product Manager is the process owner with go/no-go at every gate. The mapping of roles to stages below is an interpretation of that material, held in configuration, not the official model.

### Owner decisions
1. Only the Core Four are modelled. Business Analyst, QA and architecture approvers are not.
2. The Product Manager approves the gate at all five stages, always last, after that stage's specialist confirmations.
3. Changes 1 to 4 of the proposal are built (roles and checks, gates, the By role screen, template fields). Change 5, governance mode and requirements validation as evidence, is built too (B1, 4 Dec 2026; see "Governance mode and requirements validation" below).

### Roles
| Role | Short label | Owns |
|---|---|---|
| Product Manager | PM | The why and the value; the go/no-go decision at every gate; business acceptance of outcomes |
| Tech Lead | Tech Lead | Architecture, feasibility and technical validation |
| In-Business Risk Lead | Risk Lead | Naming the obligations; confirming risk and controls for the second line |
| UX Design Lead | UX Lead | User context, journeys, accessibility and prototypes |

### Gates (`lib/config/pdlc.ts`)
| Stage | Confirms first, in order | Decides |
|---|---|---|
| Ideation & Requirements | Risk Lead (obligations named), UX Lead (user context) | Product Manager (after the requirements validation: Pass or Conditional pass) |
| Design & Specifications | Tech Lead (architecture validated), UX Lead (prototype reviewed) | Product Manager |
| Risk, Control & Compliance Reviews | Risk Lead (risk and controls confirmed for the second line) | Product Manager |
| Build, Test & Validate | Tech Lead (technical validation; needs a passing test result) | Product Manager |
| Delivery & Launch | Tech Lead (release checklist) | Product Manager (after business acceptance) |

### Model and logic
- **Model:** `TechDeliverable.coreTeam: Partial<Record<CoreRole, { personId; joinedAt }>>` replaces the old per-stage `reviewers`. `CoreRole` is `'product-manager' | 'tech-lead' | 'risk-lead' | 'ux-lead'`, and `ReviewRoleId` is an alias of it.
- **Governance:** `lib/agents/governance.ts` `checkReviewDecision` refuses, with a sentence naming the person:
  - agents;
  - an empty seat;
  - a non-holder;
  - a person holding two seats;
  - a decision made out of order.

  Every refusal is audited as `governance.blocked`.
- **Workflow read model:** `describeWorkflow(data, results, id, actingAs?)` returns each review with its holder, what they confirm and whether the acting person may decide it. It also returns `nextReview`, so the next-step control can switch persona and act in one click.
- **Rules:** R15 and R16 are in `lib/engine/rules-team.ts`, with helpers in `lib/engine/core-team.ts`. One person may hold two seats (owner decision, 4 Dec 2026): no rule, no refusal; the screens show it for information.
- **Rule counts on the default seed:** R1 3, R2 3, R3 22, R4 11, R5 2, R6 5, R7 3, R8 4, R9 12, R10 6, R11 7, R12 4, R13 2, R14 4, R15 3, R16 5, R17 1.

### Governance mode and requirements validation (B1, built 4 Dec 2026)
- **Model:** `TechDeliverable.governance?: { mode; setById; setOn; advice: { personId; mode; on } | null }`. Absent means the source does not carry it: shown as "Not set" and never flagged. `EvidenceKind` gains `requirements-validation`; `EvidenceResult` gains `conditional` (a pass with conditions, kept in `Evidence.conditions`).
- **Modes (`lib/config/governance-modes.ts`):** Standard, and Light-touch (relaxed). The default is Light-touch for T1 and Standard otherwise. In this build the mode is recorded, shown and checked by R17; it does not yet change which reviews or evidence a stage needs. Which reviews a relaxed mode may skip is a question for the central PDLC team, alongside B6.
- **Requirements validation:** Ideation & Requirements lists it first in `evidenceLeft` and in `evidenceRequiredBefore` for the Product Manager's gate, at every risk tier. It is not part of readiness. A Fail blocks the stage's reviews, like any failing record, until a new validation passes. Only kinds in `CONDITIONAL_PASS_KINDS` (just the requirements validation) may be recorded as Conditional pass, and that needs its conditions. Readiness and gates treat a Conditional pass as passing.
- **Governance (G7):** `checkGovernanceModeChange` and `checkEvidenceBeforeReview` in `lib/agents/governance.ts`. Store actions `setGovernanceMode` and `adviseGovernanceMode` are audited as `governance.mode-set` and `governance.mode-advised`; refusals as `governance.blocked`.
- **Synthetic data (`lib/data/synthetic/governance.ts`):** draws no random numbers, so every other record is unchanged. Each deliverable gets its tier default, set by its Product Manager when its run started, with the Risk Lead's matching advice (none on TD-1014, which has no Risk Lead). Each deliverable past the first stage gets a requirements validation, recorded by its Product Manager half an hour before the gate decision. Deliberate cases: TD-1008 (T4, already Red) runs Light-touch against the Risk Lead's advice of Standard, raising R17; TD-1010 (T3) passed its validation with conditions. The headline figures did not move.
- **Screens:** the workflow page has a governance mode panel in the Core Four review (advise as the Risk Lead, set as the Product Manager, as the acting person) and a mode badge in the header. The Ideation & Requirements evidence offers Pass, Conditional pass (with a conditions box) and Fail. The gate row says it needs the validation. The guided next step records the validation as the Product Manager just before the first gate, so the TD-2001 walk-through is 36 clicks. The Pod tab shows the mode, who set it, the advice and any R17 flag. Evidence records show their conditions.
- **Slides:** the stage slide lists the requirements validation; the pod slide's notes state the mode and the advice; the decisions slide has an action for R17.
- **Jira template (version 0.3.0).** Work Product issues sit under Tech Deliverables. Each has a Work Product Type and requires an assignee and Document Link to move from Drafted to Complete. The [Jira reader](../../delivery/wp11/missing-values.md#jira-work-products) resolves the stage from the type. The Core Four still decide each gate, and release readiness uses evidence and critical dependencies. Version 0.2.0 added Governance Mode and Governance Mode Advice (select fields on the Tech Deliverable), Evidence Conditions (paragraph, on Evidence), the `requirements-validation` evidence kind and the `conditional` evidence result. Regenerate the build guide with `npm run jira:template -- guide`.

### Synthetic data (`lib/data/synthetic/core-team.ts`)
Every deliverable has four distinct people, except these deliberate gaps:

| Deliverable | Gap | Rules |
|---|---|---|
| TD-1014 (T3) | No In-Business Risk Lead | R15 high, R16 |
| TD-1019 (T2) | No UX Design Lead | R15, R16 |
| TD-1007 (T4) | No UX Design Lead | R15, R16 |
| TD-1005 (T2) | One person holds the Tech Lead and UX Design Lead seats (allowed) | none |
| TD-1009 (T3) | Risk Lead joined after work started | R16 |
| TD-2005 (T2) | UX Lead joined after work started | R16 |

The gaps sit on deliverables that were already Amber, or are medium severity, so the headline figures did not move. These are: the evidence-based RAG mix (14 Green, 6 Amber, 4 Red, 2 Unknown), readiness (8 ready, 3 not ready, 15 unknown), the six status disagreements, and TD-1001's facts. The sample presenter is Product Manager on TD-2001 (the walk-through) and TD-1001.

### Screens
- **Workflow page:** "The Core Four review" shows one row per confirmation and a distinct "Gate · Product Manager" row. The "Acting as" list shows the Core Four first. The next-step control acts as the right person in one click. The TD-2001 walk-through is 36 clicks (the requirements validation added one; B1).
- **Pod tab:** a Core Four panel with each seat In place, Not named or Joined late, plus a neutral Holds two roles marker (allowed, not a gap).
- **Lifecycle board:** stage headers list the confirming roles. Cards say who they are waiting on and flag gaps.
- **By role (`/roles`):** count cards per role, then three lists: waiting on you, coming up, and seat gaps. Each "Open workflow as …" link opens the workflow with that person selected. Supports the hashes `#role=`, `#person=` and, on the workflow page, `#act-as=`.
- **Blueprint:** the target template adds the four role pickers, governance mode, the requirements validation result (Pass, Conditional pass or Fail) and the risk sign-off reference. It also adds a capability row, and an automation rule that blocks moving past Ideation & Requirements until all four seats are filled.

---

## 14. Current state and how to check it

**Routes (13):** portfolio, hierarchy, deliverable detail, plan, global, slides, lifecycle, PDLC workflow, by role, agent centre, blueprint, pilot evidence, about.

**Checks at the last update (4 Dec 2026, on Windows)**, all passing:

| Command | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm test` | 577 tests in 44 files |
| `npm run build` | static export |
| `npm run e2e` | 210 tests, run once with labels on and once with labels off (about 2.5 minutes) |

**Requirements:** Node 22 (22.22 or later) or 24 (24.15 or later). `npm run slides` needs Node 22.15 or later. Works on Windows, macOS and Linux.

**Documents to read before changing anything:**
- this file;
- `CONTRACTS.md` (ownership, store hooks, actions, page pattern, the Core Four section);
- `lib/agents/README.md` (agents, workflow actions, refusal sentences, worked walk-through);
- `docs/SLIDES_PLAN.md` (slides);
- `components/ui/README.md` (shared components);
- `README.md` (running, screens, demo script).

**Rules every change must keep:**
- Synthetic data only, and no real company or internal tool names in this public repository. Internal names go in the git-ignored `lib/config/terminology.local.ts`.
- No internal ids or the word "hero" in user-visible text.
- Reported status always sits beside evidence-based status.
- The three measures are never merged, and readiness is never a percentage.
- Agents never approve, accept or set readiness.
- Every demo note uses `DemoNote` and every provenance label uses `ProvenanceBadge`, so the labels toggle keeps working.
- Both label modes pass the browser suite.

---

## 15. Backlog

For the current build order and remaining work, see the [Platform Extensions Plan](Delivery%20Intelligence%20%E2%80%94%20Platform%20Extensions%20Plan.md#development-status) and [phase 2 checklist](../../delivery/phase-2/plan.md). This table tracks the prototype backlog. The platform plan assigns builders for the numbered tasks.

| # | Item | Acceptance | Main files | Model or work package |
|---|---|---|---|---|
| B1 | **Governance mode and requirements validation as evidence** (proposal change 5; built 4 Dec 2026, see section 13. Open: what a relaxed mode may skip) | Deliverable carries a governance mode chosen by the PM, advised by the Risk Lead. Evidence gains a `conditional` result. Ideation & Requirements needs a requirements validation record (Pass, Conditional pass or Fail) before the PM gate. A finding fires when a T3 or T4 deliverable uses a relaxed mode. Screens, slides and tests updated | `lib/types.ts`, `lib/config/pdlc.ts`, `lib/engine/*`, `lib/agents/governance.ts`, workflow and Pod screens | Opus |
| B2 | **Requirements workspace adapter** | A `DataSource` addition that reads team membership, gate decisions and validation results from the requirements workspace export, mapped to `coreTeam`, reviews and evidence. Mock adapter first, with fixtures | `lib/data/*` | Opus |
| B3 | **Read-only Jira source** (in progress) | Sign-in, the normaliser and Postgres sync pass offline checks. Review the local changes, validate sandbox results and verify allowlisted projects through `DbSource`. Synthetic data remains the default | `lib/sync/jira/*`, `lib/db/*` | WP09, WP12 |
| B4 | **Portfolio system source** (in progress) | The CSV importer applies request links and reported status in Postgres on sample extracts. The Jira writer reapplies late links and status history. Review both writers and validate the first approved extract at the firm | `lib/sync/portfolio/*`, `lib/db/*` | WP09, WP10 |
| B5 | **Approved model provider** | A `ModelProvider` behind the scripted agents for drafting only. Every draft still labelled and cited; governance unchanged | `lib/agents/provider.ts` | Opus |
| B6 | **Confirm the Core Four mapping with the central PDLC team** | Gate table in section 13 confirmed or corrected in `lib/config/pdlc.ts`. Tests updated | `lib/config/pdlc.ts` | Sonnet |
| B7 | **Guided demo: a Core Four step** (built 4 Dec 2026) | A step on the By role screen (for example the Risk Lead view) between the lifecycle board and the workflow. Script wording, README table and journey test updated | `lib/config/demo-script.ts`, `e2e/journey.spec.ts` | Sonnet |
| B8 | **Slides for the By role view** (built 4 Dec 2026) | A `role-queue` slide kind and an optional slide in the portfolio pack | `lib/slides/*` | Sonnet |
| B9 | **Pilot evidence placeholders** (built 4 Dec 2026: empty frames; fill `lib/config/pilot.ts` when measured) | Replace placeholder savings figures with empty chart frames until a baseline is measured, then wire in the measured baseline | `components/evidence/*` | Sonnet |
| B10 | **Corporate slide template** | A template-based renderer (for example python-pptx) that fills the official master; see `docs/SLIDES_PLAN.md` section 7 | new service | Opus |
| B11 | **Open in PowerPoint** (built 4 Dec 2026: four packs checked slide by slide, fixes logged in `docs/SLIDES_PLAN.md` section 10) | Deliverable, programme and portfolio packs opened in PowerPoint and checked slide by slide; fixes logged | `lib/slides/render/*` | Sonnet |
| B12 | **Persona hash on the same page** (built 4 Dec 2026, with B13) | Changing `#act-as=` while already on a workflow page switches the persona (today only arrival by navigation does) | `components/workflow/WorkflowScreen.tsx` | Sonnet |
| B13 | **Same-page hash links** (built 4 Dec 2026: every hash-aware screen subscribes through `lib/nav/hash.ts`) | Screens that listen only to `hashchange` also respond to router pushes on the same path | screens with hash support | Sonnet |
| B15 | **Record write path** (section 18) | Replace the "Not sent" step with a real write: Jira for Epics and items, the portfolio system for outcomes. Route each change through the proposal and approval flow so it is audited, re-check `canEditRecord` on the server side, and map the placeholder field ids in `lib/config/record-fields.ts` | `lib/data/*`, `lib/store/actions.ts`, `components/records/*`, `lib/config/record-fields.ts` | Opus |
| B14 | **Another function's data** (section 17; built 4 Dec 2026) | Scope, portfolios and the All portfolios roll-up are built. Load a not-loaded function's portfolios through `DataSource` (for example Treasury & Liquidity under Finance Technology); its switcher entry then filters instead of opening a preview | `lib/data/*`, `lib/store/*`, `lib/config/portfolios.ts`, `components/shell/PortfolioSwitcher.tsx` | Opus |

### Owner answers (4 Dec 2026)
1. **Where a failing test sends the deliverable:** it surfaces at Delivery & Launch, which reruns the tests before launch (`evidenceRechecked` in `lib/config/pdlc.ts`), and the move back goes to Build, Test & Validate. A failure at Build is fixed there and rerun; no move back is offered. Built.
2. **Parent status:** show both. The worst-child status stays, with a size-weighted status beside it (section 9). Built.
3. **Records-cited appendix:** leave it where it is (4 slides in the TD-1001 pack).
4. **Repository visibility:** no change.
5. **Two seats:** one person may hold two core roles. No R17; R15 no longer flags it and reviews are no longer refused. Built.

These answers cover the 4 December review. The outstanding governance question is recorded under B1.

---

## 16. Continuing inside the firm

1. **Import** the repository into the internal GitHub, then run `npm install`, `npm run dev`, and the full check list in section 14.
2. **Internal names:** create `lib/config/terminology.local.ts` from `terminology.local.fallback.ts`. Use it for the portfolio system's real name, the template names, the requirements workspace and its agents, and the Core Four titles if they differ.
3. **Brand:** set the colours, fonts and logo in `app/theme.css`. Slide colours mirror these in `lib/slides/render/theme.ts`, and a test fails if they drift.
4. **Numbers:** set the real estate numbers in `lib/config/estate.ts` (the number of projects on each function's templates).
5. **Brief an AI coding agent** with:
   - "Read `DESIGN.md` sections 13 to 16, `CONTRACTS.md` and `lib/agents/README.md` first";
   - one backlog item and its acceptance;
   - the rules in section 14;
   - "Run every command in section 14 before reporting done".
6. **Record** each change in section 10 and anything that differs from this design in the section for that feature.

---

## 17. Portfolios and scope (switcher added 27 Nov 2026; real portfolios 29 Nov 2026)

A function can hold several portfolios. The synthetic book is grouped into four delivery portfolios, and the portfolio switcher sets the scope every list screen follows.

- **Organisation:** Markets Technology › Risk and Capital Technology › three portfolios: Counterparty & Credit Risk (PF-CCR: counterparty credit risk, price risk controls; 9 deliverables), Market Risk & Capital (PF-MRC: FRTB, stress testing; 8) and Risk Data Platforms (PF-RDP: shared data platform; 5). The Finance Ledger portfolio (PF-LED; 4 deliverables) sits under Finance Technology, next to Treasury & Liquidity Technology, which is not loaded. Owner decisions, 29 Nov 2026: portfolios sit above investment requests; ledger moves to Finance Technology; real filtering; no portfolio lead role; the app opens on Risk and Capital Technology.
- **Model:** `DeliveryPortfolio` (id, ref, name, description, `functionId`) in `PortfolioData.portfolios`, and `InvestmentRequest.portfolioId`. Nothing below the investment request changed. Functions and sub-functions are configuration in `lib/config/portfolios.ts` (`ORG_NODES`); `buildScopeTree` inserts the data portfolios under their `functionId` and works out each node's state (`loaded`, `partial` or `not-loaded`) and its partly-loaded note from the data, never from configuration (B14). A node with work the tree does not model (`others`, e.g. Markets Technology's trading portfolios) is partly loaded at most. Not-loaded nodes carry only round placeholder estate figures (unit-tested).
- **Scope:** `DemoState.scopeId`, set with `actions.setScope` (loaded or partial nodes only). View state: never audited, a full reload or Reset demo returns to Risk and Capital Technology. `useScope()` gives the entry, its path and its deliverable ids; `useScopedSnapshot()` gives data and results narrowed to it (`lib/engine/scope.ts`).
- **Rule: a deliverable's own results never change with the view.** The engine still runs over the whole book. Scope narrows lists and recomputes totals from the records in scope (never averaged); findings are narrowed to the scope; a dependency stays in scope if either end is in it; Plan forecasts and knock-on still count late inputs from other portfolios. Lookups by id (deliverable pages, workflow pages, record panel, links) resolve any record whatever the scope.
- **Figures by scope (default seed):** Risk and Capital Technology 22 deliverables, 5 status disagreements (the landing headline reads "5 of 22"); PF-CCR 9 / 2, PF-MRC 8 / 3, PF-RDP 5 / 0; Finance Technology 4 / 1; All portfolios 26 / 6 (identical to the whole-book summary, unit-tested). Markets Technology shows the same work as Risk and Capital, with a note that its other portfolios are not loaded.
- **Screens:** a scope banner on Portfolio, Hierarchy, Plan, Lifecycle, By role and Global (what is shown, how many deliverables, a partly-loaded note, "Show all of Risk and Capital Technology"). Portfolio: every figure follows the scope, plus a side-by-side table of the portfolios in scope (each opens that scope). Hierarchy: a Portfolio level above investment requests. Plan: rows follow the scope. Lifecycle, By role, Global: lists follow the scope; hubs, people and pods stay whole. Slides: portfolio-level slides follow the scope; deliverable and programme slides resolve any record. The record panel names the record's portfolio. The top bar eyebrow names the scope.
- **Switcher:** the menu is the organisation tree with Loaded, Partly loaded and Not loaded markers. Choosing a loaded or partly loaded node filters the app; a not-loaded node opens the preview (placeholder estate, sources, "Return to …", connection plan). Search keeps a match's parents.
- **Not changed:** the Agent centre and the workflow pages act on the whole book (an agent run's scope is set in the run console); Pilot evidence and About are not scoped.
- **Tests:** `lib/config/portfolios.test.ts`, `lib/engine/scope.test.ts`, `e2e/portfolio-switcher.spec.ts`; `e2e/roles.spec.ts` and `e2e/screens.spec.ts` updated.
- **Loading another function (B14, built 4 Dec 2026):** `DataSource` gains optional `loadable` (node ids it can add on request) and `loadFunction(id)`, which returns only the records `load()` does not have; `mergePortfolio` (`lib/data/merge.ts`) appends them, so loaded records, demo changes included, stay as they are. The synthetic source offers Treasury & Liquidity Technology: one portfolio (PF-TLQ), one investment request, a programme with two projects and four deliverables (TD-3001 to TD-3004), using existing people and pods. It is generated by the same pipeline after the default records, and every default record is identical with or without it (unit-tested), as are the default deliverables' own results. The store's `loadFunction` merges the slice; the action `loadFunction(scopeId)` then shows it. The preview of a node the source can supply has "Load its sample data"; afterwards Treasury and Finance Technology are loaded, All portfolios covers 30 deliverables, and Reset demo or a reload unloads it. Deliverable and workflow pages are built for loadable deliverables too; opened before their function is loaded, they offer to load it. Tests: `lib/data/load-function.test.ts`, `lib/config/portfolios.test.ts`, `e2e/portfolio-switcher.spec.ts`.
- **Next step.** For live data, enforce project access when loading each function from Postgres (WP19 and WP24).

---

## 18. Record panel (visual stub, added 29 Nov 2026)

Click a key (Outcome ref, Epic key, story-level key, sub-task key) to open that record in a side panel with its fields as the source system holds them. Authorised people also get an edit mode, which shows how updating the source from the app would work. Nothing is ever sent.

- **Where:** Hierarchy explorer (keys on Outcome, Epic, story and sub-task rows; `I` on a focused row opens its record, next to the existing `D`) and Plan (keys on Outcome and story rows, and an Epics list in the deliverable side panel). Deep link: `#record=CCR-142` or `#record=OC-1001-2`. Code: `components/records/` (`RecordPanel.tsx`, `RecordFields.tsx`, `model.ts`). The provider is mounted by each screen; the deliverable page keeps its own record drawer (`components/deliverable/records.tsx`).
- **Source named plainly (owner decision 2):** a banner at the top says "Source: Jira" or "Source: Portfolio system", in the hierarchy's boundary colours, and the edit and send buttons name the system ("Edit in Jira", "Send to Portfolio system"). Epics, story-level items and sub-tasks are Jira; outcomes are the portfolio system.
- **Fields:** per level in `lib/config/record-fields.ts`, each with its source field id and whether it can be edited. Custom field ids are placeholders until mapped. Read-only fields (created, updated, parent, acceptance owner) say why in edit mode. Reported RAG is not offered. Findings about the record are listed, and the rule id (for example R9 on Outcome ID) is shown next to the field it concerns.
- **Who can edit (owner decision 1):** the deliverable's Core Four and its delivery lead (the deliverable owner), from `canEditRecord` in `lib/config/permissions.ts`. Never an agent. The panel shows who is viewing, "Can edit" or "View only" with the reason, and a "Viewing as" list of the people who can edit, which switches the same acting person as the workflow page. The presenter can edit TD-1001 and TD-2001 records and only view others.
- **Edits are thrown away (owner decision 3):** edit → review changes (field, now, change to) → send. Send shows "Not sent: this is a prototype" and what would have been sent, then discards the changes. Edits never touch the store, so no figure moves. A guidance line in edit, review and sent states says the changes are thrown away and nothing is written; it always shows, whatever the labels toggle says. Switching to someone who cannot edit, closing the panel or opening another record also discards the draft.
- **Tests:** `lib/config/permissions.test.ts`, `components/records/records.test.ts`, `e2e/record-panel.spec.ts`.
- **Next step:** backlog B15.
