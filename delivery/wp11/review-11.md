# Review of 05.1, 05.2 and 11.1 to 11.5, and the fixes needed

Reviewed by an Opus agent that did not build them, at `f3b0b99`. Complete data gives identical results before and after. Template 0.3.0 passes. Missing values fail until M1 to M3 are fixed. Work Products pass with fixes.

## Must fix

| # | Where | Problem | Required result |
|---|---|---|---|
| M1 | `lib/engine/rules-schedule.ts`, R5 | R5 runs only when the reported status is Green, so a deliverable with **no** reported status and a blocked critical dependency reads Green | R5 also runs when the reported status is missing, worded "has no reported status, but critical dependency …". Evidence is Red. Reported Amber or Red stays as it is |
| M2 | `lib/engine/rag.ts` `workDone`; `lib/engine/forecast.ts` | Open items without points count as finished: Green past the planned end, and a forecast of "complete" | Work is done only when every item is closed. The forecast uses its labelled planned fallback when an open item has no points |
| M3 | `lib/engine/rag.ts` | An open critical incoming dependency with no need-by date reads "no missed dates" and Green | A "too little data" reason names the dependency, so the result is Unknown, never Green. When outcomes have no due date, the Green sentence says so and how many |

## Should fix

| # | Where | Required result |
|---|---|---|
| S4 | `components/portfolio/model.ts`, `lib/slides/compose/slides/portfolio.ts` | When every reported status is present, the headline is word for word what it was at `7352943`. The new wording appears only when one is missing. The slide's total is the whole book |
| S5 | `components/plan/layout.ts`, `PlanScreen.tsx`, `lib/slides/compose/slides/node.ts` | Late and blocked dependencies without a need-by date are counted (from `lateDependencyIds`). Deliverables left off the node plan slide for want of dates are named |
| S6 | `lib/agents/definitions/` `status-reporting`, `release-readiness`, `control-evidence-check`, `raid-quality` | Unrated RAID items are counted as "not rated". A missing risk tier is named in the text and the checklist. A T3 or T4 deliverable with an unrated, unowned RAID item never reads "No field gaps". Skipped proposals are counted and explained |
| S7 | `components/agents/RefPanel.tsx` | Uses `dependencyStatusLabel` |
| S8 | `lib/engine/readiness.ts`, `rules-evidence.ts` R13 | With no risk tier, evidence kinds that **every** tier requires are still checked, so a known failing test stays Red and Not ready |
| S10 | `lib/sync/jira/normalise/status-map.ts` | Status names match whatever their case |
| S15 | Data model spec, lines 87 and 88 | Evidence kinds and results match the code |

## Tests that were missing

Each of these could be broken without a test failing. Add one test for each, and check that it fails when the guard is removed.

1. Each half of `incomplete-assessment` in `rag.ts`
2. R5 "late" wording without a date
3. Forecast's `recent === 0` guard
4. Null severity in `kit.ts` ranking and in a RAID merge (`patches.ts`)
5. Missing tier in the control evidence check
6. Both `!wp.jira` guards: `lib/agents/workflow.ts` and `lib/store/actions.ts`
7. The Global map's `unknown` tone
8. `documentUrl` at render (`bits.tsx`), and links that carry a user name or password
9. "With knock-on: Unknown" on the deliverable plan slide, and the late-input count on the quarter slide
10. Writing `documentLink` in `lib/db/write.ts`

Passed to the normaliser review: an outcome with no weight becomes 0; a deliverable with no pod gets the default hub; evidence without an observed date is dropped.
