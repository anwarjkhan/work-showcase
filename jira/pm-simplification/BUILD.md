# PM Simplification Jira template: admin build guide

Template version 0.3.0. Generated from `prototypes/delivery-intelligence/lib/jira/template.ts` by `npm run jira:template -- guide`. Do not edit by hand; change the template and regenerate.

Build it in a **sandbox site first**, in a company-managed project. Phase 0 of the Jira Cloud data model spec closes when `npm run jira:template -- verify` passes against the sandbox exports and every sandbox test below behaves as written.

## 0. Before you start

- **Plan.** Theme and Initiative are levels above Epic, which needs Jira Premium or Enterprise. On Standard, skip steps for those two types; Initiatives then come from the portfolio CSV (`portfolio_nodes.csv`).
- **Epic level.** The template puts Tech Deliverable at the Epic level beside Epic. Check that your site lets a second type sit at the Epic level (Settings > Work items > Work type hierarchy). If it does not, put Tech Deliverable on its own level between Epic and Initiative and make Epics its children. Tell the developer: the sync then reads the Epic join from the parent as well as the Deliverable ID.
- **Group.** Create the group `delivery-intel-integrations` and put only the integration service accounts in it (CI, release tool). Automation A8 uses it.
- **Names matter.** The sync finds issue types, fields, statuses and link types by name. Use the names below exactly, and keep one of each: a duplicate name fails the check.

## 1. Issue types and hierarchy

Reuse the standard types where your site has them. Add the rest, then place each type at its level.

| Issue type | Level | Parent | New? | Becomes | Purpose |
| --- | --- | --- | --- | --- | --- |
| Theme | Theme level (custom, above Initiative) | (top) | Create | PmNode (level initiative) | Optional top-level grouping. |
| Initiative | Initiative level (custom, above Epic) | Theme | Create | PmNode (level programme or project) | Programme or project that groups Tech Deliverables. |
| Tech Deliverable | Epic level | Initiative | Create | TechDeliverable | The deliverable. Carries the Deliverable ID, the Core Four and the five PDLC stages as its workflow. |
| Epic | Epic level | Initiative | Reuse | Epic key on TechDeliverable.epicKeys; WorkItem | A body of work. Joined to one Tech Deliverable by carrying its Deliverable ID. |
| Story | Story level | Epic, Tech Deliverable | Reuse | WorkItem | Delivery work. |
| New Feature | Story level | Epic, Tech Deliverable | Create | WorkItem | Delivery work that adds a capability. |
| Task | Story level | Epic, Tech Deliverable | Reuse | WorkItem | Bounded work that is not a story. |
| Bug | Story level | Epic, Tech Deliverable | Reuse | WorkItem | A defect found before production. |
| Improvement | Story level | Epic, Tech Deliverable | Create | WorkItem | A change to something that already works. |
| Spike | Story level | Epic, Tech Deliverable | Create | WorkItem | Time-boxed investigation. |
| Production Issue | Story level | Epic, Tech Deliverable | Create | WorkItem | A defect found in production. |
| Outcome | Story level | Tech Deliverable | Create | Outcome | What the deliverable must achieve. Work points at it through the Outcome ID field. |
| RAID | Story level | Tech Deliverable | Create | RaidItem | Risk, assumption, issue or dependency note. |
| Dependency | Story level | Tech Deliverable | Create | Dependency | Something one deliverable provides and another needs by a date. |
| Milestone | Story level | Tech Deliverable | Create | Milestone | A dated point, regulatory or not, delivered by outcomes and work. |
| Evidence | Story level | Tech Deliverable | Create | Evidence | A test result, review or checklist. Created by integrations only. |
| PDLC Review | Story level | Tech Deliverable | Create | PdlcReviewDecision | One Core Four role's decision at one stage. Created by automation, in the stage's order. |
| Work Product | Story level | Tech Deliverable | Create | PdlcWorkProductState | A document or record a PDLC stage expects, with an owner (the Assignee), a status and a link to where it lives. Created by people. |
| Sub-task | Sub-task level | Story, New Feature, Task, Bug, Improvement, Spike, Production Issue | Reuse | WorkItem | Team-level breakdown. |
| Acceptance Criterion | Sub-task level | Outcome | Create | AcceptanceCriterion | One testable criterion of an Outcome, accepted by a named person. |

## 2. Custom fields

Create each field once, with one context limited to the issue types listed. Select lists get exactly these options, in this order. "Who writes it" decides the screens in step 5.

| Field | Type | Issue types (context) | Options or format | Who writes it | Maps to |
| --- | --- | --- | --- | --- | --- |
| Deliverable ID | Short text (single line) | Tech Deliverable, Epic | Matches ^TD-\d+$ | People | TechDeliverable.ref; Epic join |
| Outcome ID | Short text holding an issue key | Story, New Feature, Task, Bug, Improvement, Spike, Production Issue |  | People | WorkItem.outcomeId |
| Template | Select list (single choice) | Tech Deliverable | rapid; advanced; target | People | TechDeliverable.template |
| Risk Tier | Select list (single choice) | Tech Deliverable, Epic, Story, New Feature, Task, Bug, Improvement, Spike, Production Issue | T1; T2; T3; T4 | People | riskTier |
| Activity Risk | Select list (single choice) | Initiative, Tech Deliverable | low; moderate; high | People | InvestmentRequest.activityRisk |
| Reported RAG | Select list (single choice) | Tech Deliverable, Initiative | red; amber; green | Portfolio feed only | reportedRag |
| RAG Commentary | Paragraph (multi-line) | Tech Deliverable |  | People | reportedCommentary |
| Forecast End | Date picker | Tech Deliverable |  | People | reportedForecastEnd |
| Product Manager | User picker (single user) | Tech Deliverable |  | People | TechDeliverable.coreTeam['product-manager'] (joinedAt from the field's change history) |
| Tech Lead | User picker (single user) | Tech Deliverable |  | People | TechDeliverable.coreTeam['tech-lead'] (joinedAt from the field's change history) |
| Risk Lead | User picker (single user) | Tech Deliverable |  | People | TechDeliverable.coreTeam['risk-lead'] (joinedAt from the field's change history) |
| UX Design Lead | User picker (single user) | Tech Deliverable |  | People | TechDeliverable.coreTeam['ux-lead'] (joinedAt from the field's change history) |
| Governance Mode | Select list (single choice) | Tech Deliverable | standard; light | People | TechDeliverable.governance.mode (setById and setOn from the field's change history) |
| Governance Mode Advice | Select list (single choice) | Tech Deliverable | standard; light | People | TechDeliverable.governance.advice (personId and on from the field's change history) |
| Stage Gate Cleared | Select list (single choice) | Tech Deliverable | Ideation & Requirements; Design & Specifications; Risk, Control & Compliance Reviews; Build, Test & Validate; Delivery & Launch | Automation only | Not read; enforces the gate in Jira |
| Pod | Select list (single choice) | Epic, Story, New Feature, Task, Bug, Improvement, Spike, Production Issue | Your pods, one option each | People | podId (hub from the pod table) |
| Assignee Type | Select list (single choice) | Story, New Feature, Task, Bug, Improvement, Spike, Production Issue, Sub-task | human; agent | People | assigneeType |
| Agent ID | Short text (single line) | Story, New Feature, Task, Bug, Improvement, Spike, Production Issue, Sub-task | Matches ^[a-z][a-z0-9-]{2,63}$ | People | assigneeId when the assignee is an agent |
| Human Reviewer | User picker (single user) | Story, New Feature, Task, Bug, Improvement, Spike, Production Issue, Sub-task |  | People | reviewerId |
| Weight | Number | Outcome |  | People | Outcome.weight |
| Outcome Status | Select list (single choice) | Outcome | on-track; at-risk; off-track; complete | People | Outcome.reportedStatus |
| Mandatory | Checkboxes (one option) | Acceptance Criterion | Mandatory | People | AcceptanceCriterion.mandatory |
| Accepted By | User picker (single user) | Acceptance Criterion |  | Automation only | acceptedById |
| Rejection Reason | Paragraph (multi-line) | Acceptance Criterion |  | Transition screen | rejectionReason |
| Review Role | Select list (single choice) | PDLC Review | Product Manager; Tech Lead; Risk Lead; UX Design Lead | Automation only | PdlcReviewDecision.roleId |
| PDLC Stage | Select list (single choice) | PDLC Review, Evidence | Ideation & Requirements; Design & Specifications; Risk, Control & Compliance Reviews; Build, Test & Validate; Delivery & Launch | Automation only | stageId |
| Return Reason | Paragraph (multi-line) | PDLC Review, Tech Deliverable |  | Transition screen | PdlcReviewDecision.reason; PdlcMove.reason |
| Evidence Kind | Select list (single choice) | Evidence | requirements-validation; requirements-sign-off; design-review; control-assessment; test-result; business-acceptance; release-checklist | Integrations only | Evidence.kind |
| Evidence Result | Select list (single choice) | Evidence | pass; conditional; fail; pending | Integrations only | Evidence.result |
| Evidence Conditions | Paragraph (multi-line) | Evidence |  | People | Evidence.conditions |
| Source System | Select list (single choice) | Evidence | portfolio-system; work-tracker; test-harness; document-store; control-register; release-tool; in-app | Integrations only | Evidence.source |
| Source Reference | Short text (single line) | Evidence |  | Integrations only | Evidence.sourceRef |
| Observed At | Date time picker | Evidence |  | Integrations only | Evidence.observedAt |
| RAID Kind | Select list (single choice) | RAID | risk; assumption; issue; dependency | People | RaidItem.kind |
| Severity | Select list (single choice) | RAID, Dependency | critical; high; medium; low | People | severity |
| Need By | Date picker | Dependency |  | People | Dependency.needBy |
| Committed | Date picker | Dependency |  | People | Dependency.committed |
| Critical | Checkboxes (one option) | Dependency | Critical | People | Dependency.critical |
| Regulatory | Checkboxes (one option) | Milestone | Regulatory | People | Milestone.regulatory |
| Work Product Type | Select list (single choice) | Work Product | Problem statement; Outcomes with owners; Stories with acceptances; Solution design; Work mapped to outcomes; Test approach; Control mapping; Risk assessment; Built increment; Test results; Validation report; Business acceptance; Release checklist; Launch note | People | PdlcWorkProductState.id |
| Document Link | URL | Work Product |  | People | PdlcWorkProductState.ref |

**Outcome ID.** Jira Cloud has no built-in single-issue picker. Use a Short text field holding the Outcome's key (the check accepts it), or an approved app's issue picker if your site has one.

**Work Product Type.** The option decides the PDLC stage, so a Work Product has no PDLC Stage field. Each option belongs to one stage:

| Stage | Work Product Type options |
| --- | --- |
| Ideation & Requirements | Problem statement; Outcomes with owners; Stories with acceptances |
| Design & Specifications | Solution design; Work mapped to outcomes; Test approach |
| Risk, Control & Compliance Reviews | Control mapping; Risk assessment |
| Build, Test & Validate | Built increment; Test results; Validation report |
| Delivery & Launch | Business acceptance; Release checklist; Launch note |

System fields the sync reads; put them on the screens of the types that use them:

- **Start date**: plannedStart. Built-in in sites with Plans; otherwise create it as a Date picker.
- **Due date**: plannedEnd, due; RAID mitigation due.
- **Story point estimate**: WorkItem.points. Named "Story Points" in some sites. The sync accepts either.
- **Sprint**: WorkItem.sprintId.
- **Assignee**: assigneeId; RAID owner; review decider. Also the owner of a Work Product.

## 3. Statuses and workflows

Create the statuses with the category shown; the sync reads the category, so teams may rename a status later without breaking progress figures, but the category must stay. Then build each workflow with exactly these transitions and no others. Only the Task workflow may keep an "any status" transition.

### PDLC workflow

Issue types: Tech Deliverable.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Ideation & Requirements | To Do | PdlcStageId 'ideation-requirements' |
| Design & Specifications | In Progress | PdlcStageId 'design-specifications' |
| Risk, Control & Compliance Reviews | In Progress | PdlcStageId 'risk-control-compliance' |
| Build, Test & Validate | In Progress | PdlcStageId 'build-test-validate' |
| Delivery & Launch | In Progress | PdlcStageId 'delivery-launch' |
| Closed | Done | Run complete |

On **Create**: Field required: Deliverable ID. (validator) Regular expression check: Deliverable ID matches ^TD-\d+$. (validator)

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Advance to Design | Ideation & Requirements | Design & Specifications | Field required: Stage Gate Cleared. Automation sets it only when the Product Manager approves the Requirements gate, after Risk Lead and UX Design Lead. Fields required: Product Manager, Tech Lead, Risk Lead, UX Design Lead. All four Core Four seats are named before the deliverable leaves the first stage (rules R15 and R16). | validator, validator |
| Advance to Risk & control | Design & Specifications | Risk, Control & Compliance Reviews | Field required: Stage Gate Cleared. Automation sets it only when the Product Manager approves the Design gate, after Tech Lead and UX Design Lead. | validator |
| Return to Requirements | Design & Specifications | Ideation & Requirements | Return Reason is asked for and required. | transition-screen |
| Advance to Build & test | Risk, Control & Compliance Reviews | Build, Test & Validate | Field required: Stage Gate Cleared. Automation sets it only when the Product Manager approves the Risk & control gate, after Risk Lead. | validator |
| Return to Design | Risk, Control & Compliance Reviews | Design & Specifications | Return Reason is asked for and required. | transition-screen |
| Advance to Launch | Build, Test & Validate | Delivery & Launch | Field required: Stage Gate Cleared. Automation sets it only when the Product Manager approves the Build & test gate, after Tech Lead. | validator |
| Return to Risk & control | Build, Test & Validate | Risk, Control & Compliance Reviews | Return Reason is asked for and required. | transition-screen |
| Close | Delivery & Launch | Closed | Field required: Stage Gate Cleared. Automation sets it only when the Product Manager approves the Launch gate, after Tech Lead. | validator |
| Return to Build & test | Delivery & Launch | Build, Test & Validate | Return Reason is asked for and required. | transition-screen |

### Outcome workflow

Issue types: Outcome.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Defined | To Do |  |
| In delivery | In Progress |  |
| Awaiting acceptance | In Progress |  |
| Accepted | Done |  |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Start delivery | Defined | In delivery |  |  |
| Request acceptance | In delivery | Awaiting acceptance |  |  |
| Back to delivery | Awaiting acceptance | In delivery |  |  |
| Accept | Awaiting acceptance | Accepted | If any mandatory Acceptance Criterion under the outcome is not Accepted, move it back to Awaiting acceptance and comment. | automation |

### Criterion workflow

Issue types: Acceptance Criterion.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Open | To Do | CriterionState 'open' |
| Accepted | Done | CriterionState 'accepted' |
| Rejected | Done | CriterionState 'rejected' |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Accept | Open | Accepted | Set Accepted By to the person who moved it. If that account is an app (agent) account, move it back to Open, clear Accepted By and comment. | automation |
| Reject | Open | Rejected | Rejection Reason is asked for and required. | transition-screen |
| Reopen | Rejected | Open |  |  |

### Delivery workflow

Issue types: Story, New Feature, Improvement.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| To do | To Do |  |
| In progress | In Progress |  |
| In review | In Progress |  |
| In test | In Progress |  |
| Done | Done |  |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Start | To do | In progress | Field required: Outcome ID. | validator |
| Submit for review | In progress | In review |  |  |
| Start test | In review | In test |  |  |
| Rework | In review | In progress |  |  |
| Fail test | In test | In progress |  |  |
| Done | In test | Done | At Risk Tier T2, T3 or T4: if no linked Evidence item has Evidence Result pass, move it back to In test and comment. | automation |

### Task workflow

Issue types: Theme, Initiative, Epic, Task, Spike, Sub-task.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| To do | To Do |  |
| In progress | In Progress |  |
| Done | Done |  |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Start | To do | In progress |  |  |
| Done | In progress | Done |  |  |
| Reopen | Done | In progress |  |  |

### Defect workflow

Issue types: Bug, Production Issue.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Raised | To Do |  |
| Triaged | To Do |  |
| Fixing | In Progress |  |
| Verified | In Progress |  |
| Closed | Done |  |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Triage | Raised | Triaged |  |  |
| Start fix | Triaged | Fixing |  |  |
| Verify | Fixing | Verified |  |  |
| Fix failed | Verified | Fixing |  |  |
| Close | Verified | Closed | If no linked Evidence item of kind test-result has Evidence Result pass, move it back to Verified and comment. | automation |

### Risk workflow

Issue types: RAID.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Identified | To Do | RaidStatus 'open' |
| Assessed | In Progress | RaidStatus 'open' |
| Mitigating | In Progress | RaidStatus 'mitigating' |
| Closed | Done | RaidStatus 'closed' |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Assess | Identified | Assessed | Fields required: Assignee (the owner) and Severity. | validator |
| Start mitigation | Assessed | Mitigating | Field required: Due date (the mitigation due date). | validator |
| Close | Mitigating | Closed |  |  |
| Close without mitigation | Assessed | Closed |  |  |
| Reopen | Closed | Assessed |  |  |

### Dependency workflow

Issue types: Dependency.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Requested | To Do | DependencyStatus from dates (on-track, at-risk or late) |
| Committed | To Do | DependencyStatus from dates |
| In progress | In Progress | DependencyStatus from dates |
| Blocked | In Progress | DependencyStatus 'blocked' |
| Delivered | Done | DependencyStatus 'delivered' |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Commit | Requested | Committed | Fields required: Committed and Need By. | validator |
| Start | Committed | In progress |  |  |
| Deliver | In progress | Delivered |  |  |
| Block | In progress | Blocked |  |  |
| Block | Committed | Blocked |  |  |
| Unblock | Blocked | In progress |  |  |

### Milestone workflow

Issue types: Milestone.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Planned | To Do | 'planned' |
| Met | Done | 'met' |
| Missed | Done | 'missed' |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Met | Planned | Met |  |  |
| Missed | Planned | Missed |  |  |
| Replan | Missed | Planned | Field required: Due date (the new date). | validator |

### Evidence workflow

Issue types: Evidence.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Recorded | Done |  |

No transitions: an Evidence item is created in Recorded and stays there. Its result is a field.

### Review workflow

Issue types: PDLC Review.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| Pending | To Do | ReviewState 'pending' |
| Approved | Done | decision 'approved' |
| Returned | Done | decision 'returned' |

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Approve | Pending | Approved | Only the assignee (the seat holder automation assigned) may move it. | condition |
| Return | Pending | Returned | Only the assignee may move it. Return Reason is asked for and required. | condition, transition-screen |

### Work Product workflow

Issue types: Work Product.

| Status | Category | Sync reads it as |
| --- | --- | --- |
| To do | To Do | WorkProductState 'missing' |
| Drafted | In Progress | WorkProductState 'drafted' |
| Complete | Done | WorkProductState 'complete' |

On **Create**: Field required: Work Product Type. (validator)

| Transition | From | To | Rule | How |
| --- | --- | --- | --- | --- |
| Draft | To do | Drafted |  |  |
| Complete | Drafted | Complete | Fields required: Assignee (the owner) and Document Link. | validator |
| Reopen | Complete | Drafted |  |  |

**How, in the tables above.** *validator*: a transition validator, so Jira refuses the move. *condition*: a transition condition, so the button is hidden. *transition-screen*: the transition shows a screen with the field and a Field required validator. *automation*: a rule in step 6 moves the item back and comments; Jira cannot block these natively. *structure*: there is no such transition.

## 4. Issue link types

| Link type | Outward | Inward | From | To | Maps to |
| --- | --- | --- | --- | --- | --- |
| Provides | provides | is provided by | Tech Deliverable | Dependency | Dependency.from |
| Needs | needs | is needed by | Tech Deliverable | Dependency | Dependency.to |
| Evidences | evidences | is evidenced by | Evidence | Epic, Story, New Feature, Task, Bug, Improvement, Spike, Production Issue, Sub-task, Outcome | Evidence.workItemKey, Evidence.outcomeId |
| Delivers | delivers | is delivered by | Outcome, Story, New Feature, Task, Bug, Improvement, Spike, Production Issue | Milestone | milestone_outcome, milestone_work_item |

A Dependency is linked twice: the deliverable that provides it ("provides") and the one that needs it ("needs").

## 5. Screens

One screen scheme per issue type. Create and edit screens carry the fields people write; view screens add the read-only ones. Fields written by automation, integrations or the portfolio feed go on **no** create or edit screen, which also stops edits through the REST API.

| Issue type | Create and edit | View only |
| --- | --- | --- |
| Theme | (system fields only) |  |
| Initiative | Activity Risk | Reported RAG |
| Tech Deliverable | Deliverable ID, Template, Risk Tier, Activity Risk, RAG Commentary, Forecast End, Product Manager, Tech Lead, Risk Lead, UX Design Lead, Governance Mode, Governance Mode Advice | Reported RAG, Stage Gate Cleared |
| Epic | Deliverable ID, Risk Tier, Pod |  |
| Story | Outcome ID, Risk Tier, Pod, Assignee Type, Agent ID, Human Reviewer |  |
| New Feature | Outcome ID, Risk Tier, Pod, Assignee Type, Agent ID, Human Reviewer |  |
| Task | Outcome ID, Risk Tier, Pod, Assignee Type, Agent ID, Human Reviewer |  |
| Bug | Outcome ID, Risk Tier, Pod, Assignee Type, Agent ID, Human Reviewer |  |
| Improvement | Outcome ID, Risk Tier, Pod, Assignee Type, Agent ID, Human Reviewer |  |
| Spike | Outcome ID, Risk Tier, Pod, Assignee Type, Agent ID, Human Reviewer |  |
| Production Issue | Outcome ID, Risk Tier, Pod, Assignee Type, Agent ID, Human Reviewer |  |
| Outcome | Weight, Outcome Status |  |
| RAID | RAID Kind, Severity |  |
| Dependency | Severity, Need By, Committed, Critical |  |
| Milestone | Regulatory |  |
| Evidence | Evidence Conditions | PDLC Stage, Evidence Kind, Evidence Result, Source System, Source Reference, Observed At |
| PDLC Review | (system fields only) | Review Role, PDLC Stage |
| Work Product | Work Product Type, Document Link |  |
| Sub-task | Assignee Type, Agent ID, Human Reviewer |  |
| Acceptance Criterion | Mandatory | Accepted By |

Transition screens: **Return Reason** on every "Return to" transition and on PDLC Review "Return"; **Rejection Reason** on Criterion "Reject".

## 6. Automation rules

Run them as the automation actor. Comments start with "[Delivery Intelligence]" so people and the sync can tell them apart.

### A1. Open the first review of a stage

- **When:** Work item transitioned (Tech Deliverable), to any PDLC stage status
- **If:** Issue type is Tech Deliverable
- **Then:** Clear Stage Gate Cleared. Create one PDLC Review under the deliverable for the first role of the new stage (for Requirements: Risk Lead), with Review Role and PDLC Stage set, assigned to the user in that role's seat field. If that seat is empty, comment on the deliverable naming the empty seat instead.
- **Why:** Every review is decided by the holder of that Core Four role, in the stage's order.

### A2. Open the next review in order

- **When:** Work item transitioned (PDLC Review), to Approved
- **If:** Review Role is not Product Manager
- **Then:** Look up the next role for this stage in the review order (table below) and create its PDLC Review under the same deliverable, assigned to that seat. One person holding two seats gets two reviews, one after the other.
- **Why:** Specialist confirmations come first; the Product Manager's gate decision is always last.

### A3. Clear the gate when the Product Manager approves

- **When:** Work item transitioned (PDLC Review), to Approved
- **If:** Review Role is Product Manager; PDLC Stage equals the parent deliverable's current status
- **Then:** Set Stage Gate Cleared on the parent Tech Deliverable to the PDLC Stage of the review.
- **Why:** The forward transition's validator requires Stage Gate Cleared, so a deliverable moves forward only after the gate decision.

### A4. Accepted By is a person

- **When:** Work item transitioned (Acceptance Criterion), to Accepted
- **Then:** If the initiator's account type is app: transition back to Open, clear Accepted By and comment "[Delivery Intelligence] An agent cannot accept a criterion." Otherwise set Accepted By to the initiator.
- **Why:** Acceptance is always by a named person, never an agent.

### A5. Outcome accepted only when its mandatory criteria are

- **When:** Work item transitioned (Outcome), to Accepted
- **If:** Related work items (sub-tasks) of type Acceptance Criterion with Mandatory ticked: any not in status Accepted
- **Then:** Transition back to Awaiting acceptance and comment naming the open criteria.
- **Why:** An outcome is accepted when every mandatory criterion is.

### A6. Done needs passing evidence at T2 and above

- **When:** Work item transitioned (Story, New Feature, Improvement), to Done
- **If:** Risk Tier is T2, T3 or T4; No linked work item (link Evidences) has Evidence Result pass
- **Then:** Transition back to In test and comment.
- **Why:** Evidence before Done at higher risk tiers.

### A7. Defect closes on a passing test

- **When:** Work item transitioned (Bug, Production Issue), to Closed
- **If:** No linked Evidence item with Evidence Kind test-result and Evidence Result pass
- **Then:** Transition back to Verified and comment.
- **Why:** A defect is closed by a verifying test.

### A8. Evidence comes from integrations only

- **When:** Work item created (Evidence)
- **If:** Initiator is not in the group delivery-intel-integrations
- **Then:** Add the label evidence-not-from-integration and comment. The sync treats such evidence as untrusted.
- **Why:** Hand-typed evidence overstates readiness.

### A9. Agent work names a person and an agent

- **When:** Field value changed: Assignee Type, Assignee, Human Reviewer or Agent ID
- **If:** Assignee Type is agent; Human Reviewer is empty or Agent ID is empty
- **Then:** Comment naming the missing field and add the label agent-work-incomplete.
- **Why:** Every agent-assigned item has an accountable person and an attributable agent.

### A10. Deliverable ID is well formed

- **When:** Work item created or Field value changed: Deliverable ID (Epic)
- **If:** Deliverable ID is not empty and does not match ^TD-\d+$
- **Then:** Comment and add the label bad-deliverable-id. The sync keeps the value out and logs it.
- **Why:** Epics join their deliverable only through a valid Deliverable ID.

Review order per stage, for A1 and A2 (left to right; the last is the gate decision):

| Stage | Reviews in order |
| --- | --- |
| Ideation & Requirements | Risk Lead → UX Design Lead → Product Manager |
| Design & Specifications | Tech Lead → UX Design Lead → Product Manager |
| Risk, Control & Compliance Reviews | Risk Lead → Product Manager |
| Build, Test & Validate | Tech Lead → Product Manager |
| Delivery & Launch | Tech Lead → Product Manager |

## 7. Check the sandbox

Signed in to the sandbox as an admin, open each URL in the browser and save the response as the file named, all in one folder outside the repository:

| File | URL (after https://YOUR-SITE.atlassian.net) |
| --- | --- |
| issuetypes.json | /rest/api/3/issuetype |
| fields.json | /rest/api/3/field |
| statuses.json | /rest/api/3/status |
| linktypes.json | /rest/api/3/issueLinkType |
| workflows.json | /rest/api/3/workflows/search?expand=values.transitions&maxResults=50 |

Then, in `prototypes/delivery-intelligence`: `npm run jira:template -- verify --from <that folder>`. It reads the files only; it never calls Jira. Select options, field contexts, screens and automation are not in these exports, so the sandbox tests cover them.

### Sandbox tests

| # | Do | Expect |
| --- | --- | --- |
| T1 | Create a Tech Deliverable with Deliverable ID "TD-9001" under an Initiative. | Created at the Epic level under the Initiative; status Ideation & Requirements; A1 opens a Risk Lead review. |
| T2 | Try to create a Tech Deliverable with Deliverable ID "9001". | Refused by the create validator (regular expression). |
| T3 | Leave the UX Design Lead seat empty and try Advance to Design. | Refused: field required. |
| T4 | Fill all four seats. Approve the Risk Lead review as someone other than its assignee. | No Approve button (condition). |
| T5 | Approve the Risk Lead review as its assignee. | A2 opens the UX Design Lead review; Stage Gate Cleared stays empty. |
| T6 | Try Advance to Design before the Product Manager approves. | Refused: Stage Gate Cleared required. |
| T7 | Approve the UX Design Lead review, then the Product Manager review. | A3 sets Stage Gate Cleared; Advance to Design succeeds; A1 clears the gate and opens the Tech Lead review. |
| T8 | Name one person as both Tech Lead and Product Manager; walk the Design stage. | That person gets the Tech Lead review, then the Product Manager review, in turn. |
| T9 | Try to move a deliverable from Design straight to Build. | No such transition (structure). |
| T10 | Return to Requirements without a reason. | Refused: Return Reason required. |
| T11 | Accept an Acceptance Criterion using an app (agent) account. | A4 moves it back to Open and comments. |
| T12 | Accept an Outcome with a mandatory criterion still Open. | A5 moves it back to Awaiting acceptance. |
| T13 | Move a T3 Story to Done with no passing evidence linked. | A6 moves it back to In test. |
| T14 | Start a Story with no Outcome ID. | Refused: field required. |
| T15 | Create an Evidence item as yourself (not the integration account). | A8 labels it evidence-not-from-integration. |
| T16 | Commit a Dependency without a Committed date. | Refused: field required. |
| T17 | Open a Tech Deliverable's edit screen. | Reported RAG and Stage Gate Cleared are shown read-only or not at all; neither can be edited. |
| T18 | Try to create a Work Product under a Tech Deliverable with no Work Product Type. | Refused: field required. |
| T19 | Move a Work Product to Drafted, set its Assignee, leave Document Link empty and try Complete. | Refused: field required. |
| T20 | Try to move a Work Product from To do straight to Complete. | No such transition (structure). |

## 8. Where this departs from the spec

- PDLC Review is a story-level type under the Tech Deliverable, not a sub-task: Jira does not allow sub-tasks under Epic-level issues.
- Review Role has 4 options (the Core Four), not 6.
- The Core Four are four user fields on the Tech Deliverable (needed for R15 and R16 before any review exists); joinedAt comes from each field's change history.
- The PDLC gate is enforced by a hidden Stage Gate Cleared field that automation sets and clears, plus a field-required validator. Review order is enforced by automation creating each review only after the one before it is approved.
- "depends on" becomes two link types, Provides and Needs, so a dependency's direction is explicit.
- Added: Outcome Status (Outcome.reportedStatus has no other home), Source Reference on Evidence, Return Reason, Rejection Reason, a Milestone workflow and a one-status Evidence workflow.
- Theme, Initiative and Epic use the Task workflow; Sub-task uses the Task workflow.
- Gates that Jira cannot block natively (Outcome acceptance, evidence before Done, defect closure, agent acceptance) are automation rules that move the item back and comment. The engine flags the same conditions regardless.
- Added: a Work Product type under the Tech Deliverable, with Work Product Type, Document Link and its own workflow. It has no PDLC Stage field, because the type decides the stage.
