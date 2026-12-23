# Inventory of rules, data checks and agents

**For model risk.** It lists everything in Delivery Intelligence that judges, scores or recommends, so you can decide what counts as a model and what validation it needs (WP04). It describes the code on branch `codex/stage-1-and-wp11` at commit `4cc26d5` of 23 December 2026, with the fixes made after review, on invented data only.

**In short**

- 17 detection rules, 12 data-quality checks, 4 calculations, 2 other judgements and 9 agents.
- All of them are fixed logic. The same data on the same date always gives the same answer.
- **No machine learning and no language model is used.** The agents fill templates from the data. There is a place to connect a firm-approved model later, and nothing is connected.
- Nothing here changes the status reported in the PTS, approves anything or writes to Jira.

Paths are inside `prototypes/delivery-intelligence`. Numbers such as "14 days" are in [thresholds.ts](../../prototypes/delivery-intelligence/lib/config/thresholds.ts), and the numbers for the forecast are in [constants.ts](../../prototypes/delivery-intelligence/lib/engine/constants.ts). The product team set them. Three tolerances in `thresholds.ts` are judgements too, all 0 days today: how late a dependency may be before R5 treats it as troubled (`dependencyLateDays`), how far the PTS and Jira dates may differ before R8 raises it (`reconciliationDateToleranceDays`), and how late a Core Four member may join before R16 raises it (`coreTeamLateJoinToleranceDays`). **No rule owner has agreed them yet.**

## Detection rules

A critical finding makes the evidence-based status Red. A high one makes it at least Amber. Medium and low findings are shown but do not change it.

| Rule | Raises a finding when | Severity | Code |
|---|---|---|---|
| R1 | A milestone is due within 14 days and under 60% of its linked work is closed | High | [rules-schedule.ts](../../prototypes/delivery-intelligence/lib/engine/rules-schedule.ts) |
| R2 | An Epic is closed while work under it is open | Medium | [rules-work.ts](../../prototypes/delivery-intelligence/lib/engine/rules-work.ts) |
| R3 | A due date has passed and the item is not closed | Medium | [rules-schedule.ts](../../prototypes/delivery-intelligence/lib/engine/rules-schedule.ts) |
| R4 | An open RAID item has no owner, no mitigation date, or no update for 14 days | Medium | [rules-raid.ts](../../prototypes/delivery-intelligence/lib/engine/rules-raid.ts) |
| R5 | A deliverable is reported Green, or has no reported status, while a critical dependency is blocked or late | Critical | [rules-schedule.ts](../../prototypes/delivery-intelligence/lib/engine/rules-schedule.ts) |
| R6 | A dependency is committed for after the date it is needed | High | [rules-schedule.ts](../../prototypes/delivery-intelligence/lib/engine/rules-schedule.ts) |
| R7 | Two open RAID items of one deliverable share at least 60% of the words in their titles | Low | [rules-raid.ts](../../prototypes/delivery-intelligence/lib/engine/rules-raid.ts) |
| R8 | The PTS and a Jira Epic disagree on dates, owner or Deliverable ID, or the Epic does not exist | Medium | [rules-records.ts](../../prototypes/delivery-intelligence/lib/engine/rules-records.ts) |
| R9 | A story-level item has no Outcome ID, or one that matches nothing. RAID items are exempt | Low | [rules-work.ts](../../prototypes/delivery-intelligence/lib/engine/rules-work.ts) |
| R10 | Work assigned to an agent has no named human reviewer | High | [rules-work.ts](../../prototypes/delivery-intelligence/lib/engine/rules-work.ts) |
| R11 | An outcome is not accepted but is reported complete, or reported on track when overdue or with all its work closed | High | [rules-records.ts](../../prototypes/delivery-intelligence/lib/engine/rules-records.ts) |
| R12 | Evidence is older than the latest change to the work it covers | High | [rules-evidence.ts](../../prototypes/delivery-intelligence/lib/engine/rules-evidence.ts) |
| R13 | A required test result is failing | Critical | [rules-evidence.ts](../../prototypes/delivery-intelligence/lib/engine/rules-evidence.ts) |
| R14 | An Epic has no Deliverable ID, or one that does not exist | High | [rules-work.ts](../../prototypes/delivery-intelligence/lib/engine/rules-work.ts) |
| R15 | A Core Four role has no named person | Medium; high for a missing Risk Lead on T3 or T4 | [rules-team.ts](../../prototypes/delivery-intelligence/lib/engine/rules-team.ts) |
| R16 | Work started before the Core Four was complete | Medium | [rules-team.ts](../../prototypes/delivery-intelligence/lib/engine/rules-team.ts) |
| R17 | A T3 or T4 deliverable runs in a relaxed governance mode | High | [rules-team.ts](../../prototypes/delivery-intelligence/lib/engine/rules-team.ts) |

R1 to R16 are tested in [rules.test.ts](../../prototypes/delivery-intelligence/lib/engine/rules.test.ts), R17 in [governance-mode.test.ts](../../prototypes/delivery-intelligence/lib/agents/governance-mode.test.ts).

## Data-quality checks

These run when data is loaded: DQ8 when the portfolio import is read, the others when Jira is synced. They are recorded with the load, and do not change a status. DQ6 and R10 test the same condition, DQ6 when the data is loaded and R10 when the rules run. The codes are listed in `DATA_QUALITY_CODES` in [types.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/types.ts), and a test fails if one has no row here.

| Check | Raises a finding when | Code |
|---|---|---|
| DQ1 | One Epic or Deliverable ID is claimed by two deliverables | [work.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/work.ts) |
| DQ2 | A deliverable skipped a lifecycle stage | [pdlc.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/pdlc.ts) |
| DQ3 | A Jira status is not in the status map | [context.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/context.ts) |
| DQ4 | Issues are each other's parent, in a loop | [work.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/work.ts) |
| DQ5 | Story-level work has no Epic above it | [work.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/work.ts) |
| DQ6 | Work assigned to an agent has no human reviewer | [work.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/work.ts) |
| DQ7 | The Product Manager decided a gate before the required reviews | [pdlc.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/pdlc.ts) |
| DQ8 | Two investment requests claim the same target (portfolio import) | [validate.ts](../../prototypes/delivery-intelligence/lib/sync/portfolio/validate.ts) |
| DQ9 | A deliverable's history disagrees with its status, and the history decides the stage | [pdlc.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/pdlc.ts) |
| DQ10 | Issues are in a sprint that is on no board the sync reads | [work.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/work.ts) |
| DQ11 | A review is in doubt, so approvals it may replace are shown as pending or the review as returned | [pdlc.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/pdlc.ts) |
| DQ12 | An issue has a type the sync does not know, and is left out | [work.ts](../../prototypes/delivery-intelligence/lib/sync/jira/normalise/work.ts) |

## Calculations

| Calculation | What it does | Judgement inside it | Code |
|---|---|---|---|
| Evidence-based status | Red, Amber, Green or Unknown for a deliverable, always shown beside the reported status | Which severities count; a report over 14 days old makes Amber; a parent takes its worst child, with a size-weighted view beside it | [rag.ts](../../prototypes/delivery-intelligence/lib/engine/rag.ts) |
| Three measures | Work completion, outcome acceptance and release readiness, never combined into one score | Points are trusted as a measure of size | [measures.ts](../../prototypes/delivery-intelligence/lib/engine/measures.ts) |
| Readiness | Compares the evidence held with what the risk tier requires | The list of evidence for each tier | [readiness.ts](../../prototypes/delivery-intelligence/lib/engine/readiness.ts) |
| Forecast end | Projects the finish from points closed in the last 42 days | The gates for having enough history: 28 days, 25% complete and 5 recent closed items. A slip over 120 days is shown as low confidence. The numbers are in [constants.ts](../../prototypes/delivery-intelligence/lib/engine/constants.ts) | [forecast.ts](../../prototypes/delivery-intelligence/lib/engine/forecast.ts) |

## Other judgements

| Judgement | What it does | Judgement inside it | Code |
|---|---|---|---|
| Order of deliverables on the executive timeline | Decides which deliverables an executive sees first when there are too many to show | Fixed weights: slipping 4, knock-on delay 2, evidence-based Red 1; then the earlier planned end | [portfolio-more.ts](../../prototypes/delivery-intelligence/lib/slides/compose/slides/portfolio-more.ts) |
| Suggestion to move a deliverable back a stage | Recommends sending a deliverable back one stage. A person decides | Offered only when failing required evidence was produced by an earlier stage | [pdlc.ts](../../prototypes/delivery-intelligence/lib/engine/pdlc.ts) |

## Agents

| Agent | What it does | What it can change | Code |
|---|---|---|---|
| Requirements structuring | Drafts stories and acceptances for a thin Epic from templates | Proposes new stories | [requirements-structuring.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/requirements-structuring.ts) |
| Outcome mapping | Suggests the outcome for unmapped work, from shared words and neighbouring items | Proposes an Outcome ID | [outcome-mapping.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/outcome-mapping.ts) |
| Control evidence check | Lists missing evidence and fields for the risk tier | Nothing | [control-evidence-check.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/control-evidence-check.ts) |
| Release readiness | Builds the readiness checklist | Nothing | [release-readiness.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/release-readiness.ts) |
| RAID quality | Finds missing owners and dates, and likely duplicates | Proposes an owner, a date or a merge | [raid-quality.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/raid-quality.ts) |
| Dependency discovery | Finds dependencies the plan does not record, from names and shared words | Proposes a dependency | [dependency-discovery.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/dependency-discovery.ts) |
| Portfolio reconciliation | Compares the PTS with Jira | Nothing | [portfolio-reconciliation.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/portfolio-reconciliation.ts) |
| Status reporting | Drafts the weekly status, citing a record for each sentence | Nothing. A person uses the draft | [status-reporting.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/status-reporting.ts) |
| Executive briefing | Drafts a brief across the portfolio | Nothing. A person uses the draft | [executive-briefing.ts](../../prototypes/delivery-intelligence/lib/agents/definitions/executive-briefing.ts) |

**Limits on agents** ([governance.ts](../../prototypes/delivery-intelligence/lib/agents/governance.ts))

- A named person who is not the item's assignee must approve a proposal.
- The exception is T1, the lowest risk tier, where certain listed changes can apply on their own. For T4 an agent can only advise.
- An agent can never approve a review, accept an outcome, record evidence, set readiness or change the reported status.

Today an approved change exists only in the demo in the user's browser. It reaches neither Jira nor a database.

## Where a wrong answer could matter

1. **The evidence-based status** may be read as the official one. The reported status is always shown beside it.
2. **Thresholds** decide what turns Amber or Red, and nobody at the firm has agreed them.
3. **Word matching** in R7, outcome mapping and dependency discovery can miss things or suggest wrong ones. It only ever proposes.
4. **Missing data** must show as Unknown. A review in December 2026 found three cases where it could show as Green; the fixes are in [review-11.md](../wp11/review-11.md), M1 to M3.
5. **The forecast** assumes the recent pace continues.

## What we ask of model risk

1. Which of these, if any, are models or tools under the firm's policy?
2. What validation does each need, and how long will it take?
3. Who should own the thresholds?
4. What must be in place before a language model is connected?
