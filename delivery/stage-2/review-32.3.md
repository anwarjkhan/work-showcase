# Review 32.3: fixes to section gating

An independent review of 32.3 (section gating, at cd1ee53) found the faults listed below. This note says what was done about each one, which breaks the tests now catch, and what is still open. The specification is `packet-32-sections.md`. The comparison point is the merge base f74e6f6 (`git merge-base codex/stage-1-and-wp11 build/32.3`).

## The rule, and how scope, included portfolios and the whole book fit together

With every switch on, every screen in every scope shows what it showed at the merge base. Hiding a part hides that part and nothing else. It never changes a figure, forecast or status shown somewhere else, and it never makes bad news disappear without a word.

There are three sets:

- **Scope**: the portfolios picked in the switcher (`useScopeId`). It decides which lists and totals a screen shows. It does not decide what a record *is*.
- **Included**: for one entry (a screen, a part, a slide, an agent), the portfolios in which that entry is on (`SectionView.included`, plus `includesUnassigned`). What is in scope but not included is "left out" and is named in a "Leaves out: ..." note.
- **Whole book**: everything loaded. The engine computes on it. A switch never changes what the engine computes.

Every use falls into one of these four groups:

| What | Calculated on | Narrowed to | Where |
|---|---|---|---|
| Engine results, findings, readiness, plan forecasts and knock-on, the plan headline | the whole book | nothing | `computeAll`, `usePlanIndex` (computes on the whole book whatever is switched) |
| Lists and totals of a screen that follows the switcher: Home parts, Plan totals and timeline, Global map and list, Hierarchy, Lifecycle, By role | the whole book | scope ∩ included of the screen or part | `useScope(id)`, `useScopedSnapshot(id)`; the scope banner counts what the screen shows and names what is left out |
| Screens that read the whole book whatever the scope: Agent centre, Pilot evidence, Slides, About, Template blueprint; the dependencies drawn on the Plan; portfolio and programme agent runs | the whole book | the whole book less the portfolios the entry leaves out | `useBookSnapshot(id)`, `useBookOf()`, `bookIdsFor()`, `evaluateForBook()`. Dependencies are judged by the portfolio that **receives** them (`plan.dependencies` there). A wide run reads what both `agent.X` and `agents.run` include. Each of these screens says what it leaves out (`BookLeavesOut`), as the banner does elsewhere |
| A record: a deliverable page, its workflow, a link to it, the pinned navigation items, a slide or agent run about one deliverable | the whole book | nothing: judged by the record's own portfolio | `evaluateForDeliverable()`, `useSectionFor()`, `useDeliverableAllowed()`, `useAgentAllowed()`, `useNavDeliverable()`; a run about one deliverable reads the whole book |

Slides: a slide is judged by its subject (as in the last row). It is built from the whole book less what its own entry leaves out. Its totals and lists of findings come from the scope in use, as with everything on. With nothing left out the slide gets the caller's own context, so everything on gives the slides of the merge base.

Each use was checked against this table. The fixes below are where the code did not match it.

## Findings and what was done

### Must fix

1. **Plan lost late dependencies outside "All portfolios".** `usePlanIndex` judged `plan.dependencies` in the current scope and removed the dependencies whose receiver was outside it. It now computes on the whole book. Whether a dependency is drawn is judged on the whole book by the receiver's portfolio (`dependencyShown`, `inputsShown`). The drawer and the late tile say "N more to portfolios left out of this view" when some are hidden. The programme filter again offers every programme, less those the timeline leaves out altogether.
   Test: `components/sections/merge-base.test.tsx` compares every screen in every scope with everything on (pages, plan drawers, slide packs, navigation) against `merge-base.json`. That file was recorded from the merge base: `components/sections/capture.tsx` and the test were copied into a `git archive` of f74e6f6 and run with `RECORD_MERGE_BASE=1`. `capture.tsx` uses only what both versions have. There are two books: the sample book, and one with td-1017's request taken out of its portfolio, so that deliverables in no portfolio are covered. At cd1ee53 this test failed on the Plan pages and drawers of every scope but All, and on the navigation links of four scopes (findings 1 and 8). Now it passes.
2. **Hiding `plan.dependencies` changed the forecasts.** Dependencies are no longer removed before `computePlanExtras`. Only the connectors, the late tile, the knock-on block, the row marks, the drawer rows and the "Late dependency" key are hidden. The headline counts every knock-on. Test: `plan.test.tsx` (headline, tiles, slips and shifted milestones equal in six scopes; pf-ccr still says 3 of 14, with one regulatory milestone at risk).
3. **"Approve all eligible" approved proposals that were not on screen.** The queue now passes the ids it lists that the person acting may approve (`onBulkApprove(runId, ids)`), and the desk approves only those, never widening them. No other bulk or keyboard approval path exists: the workflow's proposal card and review panel act on one item. Test: `approvals.test.tsx` checks five scopes on Approvals and one exception in the Agent centre. Only the promised number changes, each one is approved, and the audit trail holds exactly those approvals and no refusal. Change in behaviour: a bulk approval no longer tries the ineligible proposals of the run, so it no longer logs a governance refusal for each of them.
4. **A hidden agent was still offered.** The catalogue, the run console (agent list, presets, `#run-` links), the workflow agent panel, the lifecycle board and About now offer only the agents shown (`useShownAgents`, `useAgentAllowed`). The titles count them in words ("Eight scripted agents, one set of rules"). A pending proposal of a hidden agent is still decided in the Agent centre or on Approvals. Test: `agents.test.tsx` covers each of the nine agents.

### Should fix

5. **A deliverable ready to move forward was not listed once its last gate was approved (workflow hidden).** `waitingDecisions` now also returns `moves`. They are listed on Approvals ("Ready to move forward to ...", "Open to move it") and counted on Home and in the navigation. Test: `approvals.test.tsx` approves a deliverable's last review with the workflow hidden, then finds the row, the count and the navigation item, and moves it.
6. **Workflow text told people to run a hidden agent.** The next step and the empty history no longer ask for an agent whose panel is not shown. Step 1 (run the agent) and step 2 (decide its proposals) are skipped.
7. **`agents.run` left out for one portfolio was ignored.** The console offers, and a wide run reads, only what both `agents.run` and `agent.X` include. A run about one deliverable is judged by its portfolio and reads the whole book.
8. **Navigation targets changed with scope.** The pinned deliverable and workflow are judged by their own portfolio. If they are hidden, the first included one in the scope is used, then the first included one in the book.
9. **No "Leaves out" note on Agents, Evidence, Slides, About and Blueprint.** `BookLeavesOut` was added to each.
10. **The slide builder selected a hidden record.** The first record offered is taken from the filtered list. An address naming a hidden record says "Slides about that record are not available here."
11. **The lint rule was passed by accident.** It was rewritten (`eslint-rules/sections.mjs`) to catch each of the following:
    - `next/link` however it is brought in (with `.js`, dynamic import, `require`, re-export);
    - `useRouter`, `redirect` and `permanentRedirect` from `next/navigation`, so a router under any name or a destructured `push` is refused where it is brought in;
    - writes to `location` and `location.assign` and `replace`;
    - written-out, relative, template and joined internal addresses;
    - a plain `<a>` to `hrefs` or `navHref`, also through a constant.
    It now covers `lib/**/*.tsx` too. It reports nothing on the present code. Tests: `eslint-rules/sections.test.ts` (39).
12. **The approval-queue filter reset on the first run.** State written before any audit event is kept when the first event arrives. Test in `approvals.test.tsx`.
13. **Thin tests.** New files: `plan.test.tsx`, `approvals.test.tsx`, `agents.test.tsx`, `screens.test.tsx`, `slides.test.tsx`, with the helper `live.tsx`. They cover each item the reviewer listed: gates and links, scope and figures (including a small book with a deliverable in no portfolio), agents, approvals, slides, Plan, Global, Roles, pickers, the demo, the Preview marks and the lint rule. The U08 test now presses the button. Run against cd1ee53, 51 of the 90 new tests failed (three were added or strengthened later, while the breaks were run). The 39 that pass there guard behaviour that was already right, and are there to catch the reviewer's breaks.

### Notes

- Text naming hidden agents or screens: the empty approval queue names only the agents that can be run from there, and nothing on Approvals. The Global overview drops "or in the list view" when the list is hidden. The lifecycle board and the deliverable Work tab drop agent text. The By role screen drops "Open the workflow" when the workflow is hidden.
- A book with deliverables in no portfolio is not narrowed with everything on (covered by the merge-base test's second book, and by `screens.test.tsx`).
- `npm run slides`:
  - it says "N slides were left out." when `--kinds` drops hidden kinds;
  - a single hidden kind gets `the slide "X" is not available for that scope in this build, so nothing was written.`;
  - a pack left with only its frame (cover, contents, how to read, record index) is refused. The builder's Export button is disabled with no slides.
  Tested by running the command with slides hidden in the sample table (`slides.test.tsx`).
- A running demo with too few steps left shows only "Guided demo" and Exit, not "Step 1 of 1".
- `lib/config/sections.ts`: `portfolio-preview-plan` is listed under `about`, where it leads.
- The comment in `lib/store/actions.ts` about what a run reads was corrected.
- The decision view's agent panel: the `decisionOnly` condition in `StageWorkspace` was redundant (`workflow.agents` is part of `workflow`, and the decision view opens only when `workflow` is hidden), so it was removed. U09 checks that the panel is not there.

## Deliberate breaks

82 one-line breaks were made, one at a time, each on a copy of the app and each restored. 50 are the reviewer's, with the strings the code has now. The reviewer's `plan-deps-not-narrowed`, `plan-drawer-deps-shown`, `hidden-count-ignores-proposals` and `nav-opens-excluded-pinned` named code that this fix replaced, so breaks of the new code stand in for them (`f1-*`, `f2-*`, `f5-*`, `f8-*`). 32 are breaks of this round's fixes and notes. For each break, the section tests ran first (`components/sections`, `lib/sections`, `lib/config`, `eslint-rules`), then the whole suite if those passed. The script was `mut2.mjs`, kept outside the repository (an adaptation of the reviewer's `rev323/mut.mjs`); three copies of the app ran in parallel.

**Caught (74):** `gate-always-shows`, `part-always-shows`, `gate-ignores-deliverable-portfolio`, `nav-push-unguarded`, `link-hide-becomes-text`, `href-ignores-tab-hash`, `href-ignores-agents-run`, `workflow-decision-link-always`, `scope-cache-key-no-section`, `viewkey-no-included`, `book-never-narrowed`, `agents-proposals-not-narrowed`, `agent-run-reads-whole-book`, `agent-run-not-refused`, `agent-run-judged-by-book`, `slide-context-not-narrowed`, `slide-node-judged-by-scope`, `slide-deliverable-judged-by-scope`, `singles-not-filtered`, `basket-hidden-not-marked`, `basket-button-always`, `builder-kinds-unfiltered`, `builder-records-unfiltered`, `add-button-ignores-kind`, `decision-view-only-review`, `approvals-nav-ignores-agents-off`, `decision-view-shows-agents`, `approvals-shows-out-of-scope`, `runhistory-reopen-on-approvals`, `plan-totals-use-screen-scope`, `plan-legend-deps`, `global-hidden-map-stays-map`, `roles-gap-figures-shown`, `deliverable-select-unfiltered`, `workflow-select-unfiltered`, `deliverable-siblings-unfiltered`, `demo-offered-always`, `demo-step9-needs`, `leftout-ignores-parts`, `banner-count-whole-scope`, `preview-badge-nav-gone`, `preview-badge-header-gone`, `switcher-plan-link-hidden-as-text`, `lint-link-off`, `lint-literal-off`, `lint-router-off`, `f1-plan-deps-judged-in-scope`, `f1-plan-deps-by-provider`, `f1-plan-left-elsewhere-silent`, `f2-headline-from-shown-deps`, `f2-timeline-connectors-unfiltered`, `f2-row-marks-unfiltered`, `f3-bulk-takes-whole-run`, `f4-shown-agents-all`, `f4-presets-all-agents`, `f4-title-count-nine`, `f4-workflow-panel-any-agent`, `f4-lifecycle-all-agents`, `f4-about-count-all`, `f5-moves-not-listed`, `f5-moves-not-counted`, `f6-next-step-asks-hidden-agent`, `f7-console-ignores-run-exceptions`, `f7-wide-run-ignores-console`, `f8-nav-pinned-in-scope-only`, `f9-book-leaves-out-silent`, `f10-builder-first-record-unfiltered`, `f10-hash-hidden-record`, `f11-lint-anchor-off`, `f11-lint-location-off`, `n-frame-only-pack-kept`, `n-cli-silent-left-out`, `n-approvals-text-run-agent`, `n-demo-step-1-of-1`.

**Missed at first, then caught by a stronger test (4).** Each was checked again by hand with the break in place, and the file was restored:
- `global-map-model-from-screen`: the test compared the text of the map view, which differs for another reason. It now compares the map card itself.
- `leftout-unassigned-silent`: no test left out deliverables in no portfolio, since an exception keeps them. A test with a switch for chosen portfolios now does.
- `f3-bulk-passes-all-pending`: in every scope tested, the presenter could approve every pending proposal. A test now acts as the assignee of one.
- `f6-history-asks-hidden-agent`: a test now opens td-2001, whose workflow history is empty in the sample book.

**Missed, and they change nothing (4):**
- `demo-next-raw`: `goto` already moves a hidden stored step on to the next shown one (`positionOf`), so Next lands on the same step.
- `demo-overlay-ignores-part`: `offered` already includes `partShown`.
- `f4-hash-any-agent`: the Agent centre also replaces an agent that is not offered with the first one that is.
- `f12-filter-lost-on-first-run`: on both screens the first audit event of a session arrives through the desk's own `write` (the Agent centre clears the effect when it starts a run), and `write` keeps state written before any event.

## Checks

- `npx vitest run --maxWorkers=4`: 1699 passed, 123 skipped (the database tests: `DATABASE_URL` is not set), 0 failed. 98 files.
- `npm run typecheck`, `npm run lint`: clean.
- `npm run build` and `NEXT_PUBLIC_SECTIONS_PROFILE=production npm run build`: both succeed.
- `npm run e2e:sections` (system Chrome through `PW_CHROMIUM_PATH`): 4 passed.
- Main Playwright suite (system Chrome, 3 workers): 210 tests, 204 passed, 6 failed. All six (two agents specs and the guided journey, in both label modes) fail only on Chrome's request for `/favicon.ico` (404). A run with the console message's URL recorded showed that, and nothing else. The builder left no figures for this suite on 32.3. The last recorded run, on 32.2, had 174 passed and 36 failed, 35 of them on the favicon, so this fix adds no failure.

## Open, for the owner

- Sentences about cross-portfolio dependencies ("N more to portfolios left out of this view") do not name the portfolios left out. They were left as they are, as asked.
- An exported slide deck with narrowed figures carries no "Leaves out" note on its slides.
- A `#run-<agent>` link is judged by `agents.run` only. The agent itself is checked when the console opens, which then picks another agent.
