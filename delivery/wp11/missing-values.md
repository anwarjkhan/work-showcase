# WP11 · Missing values in pilot data

20 December 2026 · Stage 2 · Tasks 11.1 to 11.5 implemented locally, pending independent review

A portfolio reader needs to know what was reported, what the records support and which questions remain open. Keep the raw value, the computed result and the explanation separate. The [platform plan](../../prototypes/delivery-intelligence/Delivery%20Intelligence%20%E2%80%94%20Platform%20Extensions%20Plan.md) tracks the remaining screen and slide checks under 11.4 and Work Product ingestion under 11.5.

## Reading a gap

- **Not recorded** means the source supplied no value. Use muted text without a status colour. Keep a known endpoint, person or status visible even when another field is missing.
- **Unknown** means the available records cannot establish a judgement such as readiness. Give the reason. Keep a known blocker visible.
- **Not computable** means a number lacks a necessary input or a positive denominator. Show the reason where possible. A measured zero is still zero.
- **None**, **unassigned** and **not applicable** are useful when the relationship or state is known. For example, a null parent on a top-level programme is expected. Do not create a missing-data warning for it.
- Keep nulls in storage. Render labels at the point of use. A source may reject malformed input or a missing mandatory key under its existing import rules. This design only relaxes fields that the schema permits to be absent.

## Import contract

Migration `0001` permits the following 21 fields to be null. The [domain types](../../prototypes/delivery-intelligence/lib/types.ts) and [database reader](../../prototypes/delivery-intelligence/lib/db/source.ts) preserve them independently.

| Record | Fields | Treatment |
| --- | --- | --- |
| Investment request (2) | `ownerId`, `theme` | Keep the request, its work and its financial context. Leave the owner and theme unassigned. |
| Programme or initiative (6) | `investmentRequestId`, `ownerId`, `reportedRag`, `reportedAt`, `plannedStart`, `plannedEnd` | Keep the known programme path. Do not assign a request or owner by proximity. Compare a recorded status only against known evidence. Plot a bar only with an ordered date pair. |
| Deliverable (9) | The same six fields, plus `podId`, `riskTier`, `template` | Preserve known people, hubs, team roles and work. A missing pod supplies no roster. Leave the template and tier unset. Omit tier-specific requirements and proposals until the tier is known. |
| Outcome (2) | `dueDate`, `acceptanceOwnerId` | Skip overdue comparisons without a date. A nominated owner and an actual human acceptance are separate facts. |
| RAID item (1) | `severity` | Show no severity colour, sort after ranked items of the same open state and skip severity-based deadlines. Keep ownership and age checks. |
| Dependency (1) | `needBy` | Do not calculate days late or a shifted end. Explicit late, blocked and delivered states still count. Show “Timing unknown” when an on-track default lacks a date. |

Migration `0003_jira_missing_values` adds seven more, for what Jira may leave empty. None is ever given a default.

| Record | Field | Treatment |
| --- | --- | --- |
| Outcome | `weight` | Weighted acceptance is not computable for the deliverable and for every rollup above it: "2 outcomes have no weight". A weight of 0 is a real 0. |
| Outcome | `reportedStatus` | Show “Not recorded”. The outcome stays in the list, is never accepted, and is left out of the comparison of reports with acceptance, which says how many were left out. |
| Evidence | `observedAt` | Show “date not recorded”. It is never current and never passing (held state **undated**), and readiness is **Unknown**. A failing record still counts as failing, and no later pass is assumed to clear it. It sorts last. |
| Milestone | `date` | Show “date not recorded”. It has no place on a timeline, and the plan and the slide notes say how many were not drawn. A planned one prevents a green judgement. A missed one still counts as missed. |
| Dependency | `fromHubId`, `toHubId` | Show “Hub not recorded”. It is not drawn on the map or counted as crossing hubs. It is listed beside the map. |
| Person | `hubId` | Show “Hub not recorded”. The person is counted under no hub and listed beside the map. |

A deliverable whose Epics have no known pod has no hub at all. The Global screen lists it with the other records it cannot place.

Values the sync could not use are in `sync_run.errors` and `sync_run.findings`, and records it left out are in `sync_run.counts` under `skipped.<name>`. The [case file](../phase-2/normaliser-cases.md) defines each code. Task 12.3 shows the count beside the freshness label.

### Other nullable and optional fields

| Record | Meaning of an absent value |
| --- | --- |
| People and agent identities | A missing pod or hub supplies no membership or location. The sync never puts a person in a default hub. An absent agent identity gives no named operator. Never substitute a human approver. |
| Requests, nodes and deliverables | No `approvedOn` means no dated approval. A null node parent marks a root. A null deliverable `pmNodeId` uses the standalone route. Keep a missing investment request explicit on either route. A missing `reportedForecastEnd` leaves only the separately labelled calculated forecast. |
| Governance and team | A missing governance record is “Not set”. Omit absent setter, date or advice from attribution. Empty core seats stay unfilled. An absent reviewer, decision, reason or note supplies no approval or explanation. |
| Acceptance criteria | Use the recorded state and the named person. Missing acceptance or rejection actors, times and reasons cannot supply a signature, a date or a reason. A missing timestamp never becomes today. |
| Work items | Follow known deliverable, Epic, parent and outcome links only. Missing assignee, reviewer, owner, pod, hub and sprint fields create no assignment. An item without a tier inherits the deliverable tier if known. Exclude missing points from totals. Skip absent due, start, target and resolution dates in comparisons. Epic bars can use the containing deliverable’s dated window. |
| Evidence | A missing observation time is covered above. A missing outcome, work-item or stage link cannot establish that association. Use the remaining recorded scope. A null recorder denotes a system source. Omitted conditions add no terms. Keep missing evidence IDs, observation times and work-change times out of freshness claims. |
| RAID and dependencies | Missing owner or mitigation date can trigger R4. No commitment means uncommitted. A delivery date or delivered state closes the dependency. Missing RAID and work-item links provide no citation. |
| Workflow, review and activity | Missing entry, exit and completion times give no event or duration. Missing person, reference, decision, draft or run identifiers produce no invented links or attribution. Preserve explicit pending states. Optional reason, note and detail values supply no narrative. |
| Derived rows, metadata and drafts | A root row can lack a parent. Unscoped findings and drafts keep their scope. An absent weighted result or score supplies no rating. Non-synthetic data needs no seed. An omitted generation limit uses the configured default. |

## Measures and rollups

| Question | Calculation with incomplete records |
| --- | --- |
| How much work is complete? | Divide closed estimated story points by all estimated story points. Count unestimated items separately. With no linked work or no positive total, explain why the result cannot be computed. Roll up the underlying totals. |
| How much has been accepted? | Require at least one mandatory criterion, all mandatory criteria accepted by named humans and passing business acceptance evidence for that outcome. Show accepted count and weight. No outcomes, zero total weight or one outcome with no weight makes the weighted result uncomputable. |
| Is release supported? | A failing required record or open critical dependency gives **Not ready**. With no tier, the evidence kinds that every tier requires are still checked, so a known failing test stays **Not ready**. Otherwise an absent tier, missing requirement, stale result or pending result gives **Unknown**. Only a known tier with passing current requirements and no blocker gives **Ready**. |
| Do statuses agree? | A report needs a colour to count as reported and both a colour and date for freshness. Assess evidence independently. Red and amber findings take priority. Insufficient work, no evidence, a missing tier, a missing planned end or an open critical dependency with no need-by date prevents an otherwise green judgement. Work is finished only when every item is closed, so an open item with no points is not finished. A green judgement says how many outcomes have no due date. Compare only known pairs. Show how many were comparable. |
| What rolls up? | Count missing reports separately. A request uses the worst known child report or no report. Nodes keep their own report. Evidence rolls up by worst status, with unknown above green. Exclude unknown evidence and zero weights from a weighted score. An empty denominator gives unknown. |
| What can be scheduled? | A forecast needs a planned end. Use earliest creation for history when the start is absent. Label fallback to plan if estimates (including an open item with no points), throughput or resolution dates cannot support a projection. An undated node passes dated children to the nearest plotted ancestor. A deliverable without a valid window supplies no timeline row or nested Epic bars. A delay projection needs a need-by date and a receiver end. |
| Who owns the work? | Keep unlinked deliverables in All portfolios. A Jira book with missing request links opens there. Named portfolio scopes use recorded links. Never assign a substitute owner, apply a default tier or treat a missing reviewer as approval. |

## Findings

Keep each rule independent. Missing data can be the finding itself. Otherwise skip only the comparison that lacks an input.

| Rule | Behaviour |
| --- | --- |
| R1 | Use linked work, or all deliverable work when the milestone specifies no links. Use item count when no positive estimates exist. Skip when no work resolves. |
| R2 | Flag a closed Epic with known open children. Unresolved links supply no children. |
| R3 | An open item needs a due date to be overdue. |
| R4 | Flag an open RAID item with no resolvable owner, no mitigation date or a stale update. Severity is independent. |
| R5 | Require a green report, or no reported status, and a troubled critical incoming dependency. With no reported status the finding says so. A reported amber or red is left as it is. A recorded late or blocked state suffices without a date. Omit the number of days. |
| R6 | Compare only an open dependency with both a committed date and a need-by date. |
| R7 | Compare titles of open RAID items within a deliverable. Missing owner, date or severity does not exclude a title. |
| R8 | Compare each owner or date pair only when both values exist. Keep contradictory links and missing listed Epics actionable. |
| R9 | Flag eligible story-level work with a missing or unresolved outcome ID. Honour configured exemptions. |
| R10 | Flag an agent assignment without a resolvable named human reviewer. |
| R11 | Without acceptance, a complete report still triggers. An on-track report needs a passed due date or at least one linked item with all linked work closed. |
| R12 | Require a current record and a later known change to covered work before calling evidence stale. |
| R13 | Require a test that the tier mandates, and an actual failing result. With no tier, the test counts because every tier requires it. A missing result alone cannot fail a test. |
| R14 | Flag an Epic with a missing or unresolved deliverable ID. |
| R15 | Check named core roles independently of pod ownership. Use base severity when no tier is recorded. |
| R16 | Require proof that work started. Check for unfilled roles or known late joiners at that point. |
| R17 | Require a recorded relaxed mode and an explicitly flagged tier. Omit unknown setter or advice details. |

## Screen coverage

Portfolio and Deliverable detail were selected for 11.3 so the same gap can be followed from the headline to its source. The other routes, navigation and slides are covered by 11.4. The browser checks use a simulated Jira book.

| Route | Expected behaviour | Task |
| --- | --- | --- |
| Portfolio `/` | Show missing reports separately, preserve totals and avoid claiming agreement when there are no comparable pairs. The headline keeps its original wording whenever every deliverable has a reported status. | 11.3 |
| Deliverable `/deliverables/[id]` | Keep the verdict, all six tabs, linked records and weekly draft usable. Label missing metadata, partial dates, unknown readiness and unmeasurable delays. | 11.3 |
| Hierarchy `/hierarchy` | Keep unlinked work discoverable. Separate missing reports from unknown evidence on rows and rollups. | 11.4 |
| Plan `/plan` | Explain unplotted work, preserve dated descendants and distinguish a fallback date from a forecast. Count late and blocked dependencies that have no need-by date, and name deliverables left off the node slide for want of dates. | 11.4 |
| Lifecycle `/lifecycle` | Keep stage counts independent of template and tier. Identify unknown reviews and missing evidence. | 11.4 |
| Workflow `/lifecycle/[id]` | Show recorded milestones, people, decisions and conditions only. Keep incomplete gates open. | 11.4 |
| Evidence `/evidence` | Explain missing requirements and timestamps. Keep failing, stale, pending and absent records distinct. | 11.4 |
| Global `/global` | Preserve unassigned work without mapping it to a fictitious hub. List deliverables, dependencies and people with no hub under “Hub not recorded”. Omit unsupported delay figures. | 11.4 |
| Agents `/agents` | Count and explain skipped proposals. Count RAID items with no severity as not rated. Name a missing risk tier in checklists. Keep citations resolvable and label gaps in reports, histories and approvals. | 11.4 |
| Slides `/slides` and exported packs | Use the same words, denominators and dates in preview, downloaded slides, speaker notes and charts. Check empty panels and labels for clipping. | 11.4 |
| Roles `/roles` | Identify vacant seats, unknown owners and absent reviewers without granting permissions. | 11.4 |
| About `/about` and Blueprint `/blueprint` | Keep static guidance available. Label missing source metadata and omit invalid links. | 11.4 |
| Shared shell | Check scope, search, navigation, reset and guided links with no demo presenter or demo record. | 11.4 |

## Jira Work Products

The [Work Product template](../phase-2/packet-05-work-product-template.md) defines a document as an issue under a Tech Deliverable. Each expected product has one slot in a stage, identified by the configured Work Product Type label. The import uses the parent Jira ID and the label. The issue summary, current stage and status category cannot override them.

[Migration 0002](../../prototypes/delivery-intelligence/lib/db/migrations/0002_jira_work_products.sql) adds nullable issue key, owner and document URL columns to the existing product table. Use `npm run db:migrate` on the intended database before the next sync. Existing internal references keep their original meaning. The normaliser builds all 14 expected slots per accepted deliverable in configuration order. A three-deliverable book therefore has 42 slots even when no documents have been created. Never add these rows to story counts, estimates or evidence totals.

| Jira record | Stage result |
| --- | --- |
| No issue or To do | Missing. Show the Jira key when an issue exists. |
| Drafted, including a reopened issue | Drafted. Preserve available owner and link. |
| Complete with a human assignee and valid document URL | Complete. The workflow displays the owner, issue key and link. |
| Complete without a human owner or usable URL | Record a sync error. Leave the slot missing and retain the valid details. |
| Unmapped workflow status | Raise DQ3 and leave the slot missing. |
| Conflicting issues for one slot | Report each duplicate and withhold completion until the conflict is resolved. |
| Unresolved parent or unrecognised type | Report the issue and skip the association. |

Only HTTP and HTTPS links without embedded credentials are displayed. Sync never follows a document link. PowerPoint notes identify the issue, product state, owner and whether a link exists. They omit the URL. Imported products keep their Jira state during local review simulations.

**Readiness checks.** The Core Four still decide the stage gates. Test results and release evidence remain separate from document status. In the Postgres fixture, TD-1001 with three completed Build products and a failing required test stays **Not ready**, including after a product reopens. In a T1 case, a completed Release checklist with no passing checklist evidence leaves readiness **Unknown**. The incremental sync of the final passing evidence changes it to **Ready**.

## Local verification and review

From `prototypes/delivery-intelligence`, run `npm test -- sparse work-products` for the [route checks](../../prototypes/delivery-intelligence/components/sparse-routes.test.tsx), [PowerPoint and preview checks](../../prototypes/delivery-intelligence/lib/slides/compose/sparse.test.tsx), [product cases](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/work-products.test.ts), [engine cases](../../prototypes/delivery-intelligence/lib/engine/sparse.test.ts) and [screen and draft cases](../../prototypes/delivery-intelligence/components/deliverable/sparse.test.tsx). The [database tests](../../prototypes/delivery-intelligence/lib/db/source.test.ts) exercise all 21 nulls together. The [sync tests](../../prototypes/delivery-intelligence/lib/sync/jira/run.test.ts) read back a simulated Jira import and compute its results. Use a disposable migrated Postgres database for these tests.

Checks run on 19 and 20 December 2026

| Check | Local result |
| --- | --- |
| Migrated Postgres 16, full suite | 1,335 tests passed across 73 files. Type checking and lint also passed. |
| Simulated Jira backfill through Postgres to a static export | 19 pages built. The rendered Portfolio and three Deliverable pages contained “Not recorded” and no raw nulls, undefined values, invalid dates or non-finite numbers. |
| Browser preview | All 17 application URLs loaded in Edge at 1366 × 768 with no horizontal page overflow. The hierarchy expanded to all three deliverables. The workflow showed one linked document, one draft and one product awaiting an owner. |
| PowerPoint | The sparse fixture covered the slide catalogue, HTML previews, native PowerPoint output, chart data and speaker notes. Manual review in desktop PowerPoint remains open. |
| Synthetic book at 8 March 2027 | Serialised `computeAll` results matched before and after. The default build produced 73 pages. |

Independent review, the real sandbox gate and pilot user checks remain open.
