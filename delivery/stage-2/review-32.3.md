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
| Engine results, findings, readiness, plan forecasts and knock-on (on the Plan and on slides) | the whole book | nothing | `computeAll`, `usePlanIndex` (computes on the whole book whatever is switched) |
| Lists and totals of a screen that follows the switcher: Home parts, Plan totals (the headline is part of them) and timeline, Global map and list, Hierarchy, Lifecycle, By role | the whole book | scope ∩ included of the screen or part | `useScope(id)`, `useScopedSnapshot(id)`; the scope banner counts what the screen shows and names what is left out |
| Screens that read the whole book whatever the scope: Agent centre, Pilot evidence, Slides, About, Template blueprint; the dependencies drawn on the Plan; portfolio and programme agent runs | the whole book | the whole book less the portfolios the entry leaves out | `useBookSnapshot(id)`, `useBookOf()`, `bookIdsFor()`, `evaluateForBook()`. Dependencies are judged by the portfolio that **receives** them (`plan.dependencies` there). A wide run reads what both `agent.X` and `agents.run` include. Each of these screens says what it leaves out (`BookLeavesOut`), as the banner does elsewhere |
| A record: a deliverable page, its workflow, a link to it, the pinned navigation items, a slide or agent run about one deliverable | the whole book | nothing: judged by the record's own portfolio | `evaluateForDeliverable()`, `useSectionFor()`, `useDeliverableAllowed()`, `useAgentAllowed()`, `useNavDeliverable()`; a run about one deliverable reads the whole book |

Slides: a slide is judged by its subject (as in the last row). It is built from the whole book less what its own entry leaves out. Its rows, totals and lists of findings come from the scope in use, as with everything on; its forecasts and knock-on come from the whole book (second round). A narrowed slide says what it leaves out. With nothing left out the slide gets the caller's own context, so everything on gives the slides of the merge base.

Each use was checked against this table. The fixes below are where the code did not match it.

## Findings and what was done

### Must fix

1. **Plan lost late dependencies outside "All portfolios".** `usePlanIndex` judged `plan.dependencies` in the current scope and removed the dependencies whose receiver was outside it. It now computes on the whole book. Whether a dependency is drawn is judged on the whole book by the receiver's portfolio (`dependencyShown`, `inputsShown`). The drawer and the late tile say "N more to portfolios left out of this view" when some are hidden. The programme filter again offers every programme, less those the timeline leaves out altogether.
   Test: `components/sections/merge-base.test.tsx` compares every screen in every scope with everything on (pages, plan drawers, slide packs, navigation) against `merge-base.json`. That file was recorded from the merge base: `components/sections/capture.tsx` and the test were copied into a `git archive` of f74e6f6 and run with `RECORD_MERGE_BASE=1`. `capture.tsx` uses only what both versions have. There are two books: the sample book, and one with td-1017's request taken out of its portfolio, so that deliverables in no portfolio are covered. At cd1ee53 this test failed on the Plan pages and drawers of every scope but All, and on the navigation links of four scopes (findings 1 and 8). Now it passes.
2. **Hiding `plan.dependencies` changed the forecasts.** Dependencies are no longer removed before `computePlanExtras`. Only the connectors, the late tile, the knock-on block, the row marks, the drawer rows and the "Late dependency" key are hidden. The headline counts every knock-on. Test: `plan.test.tsx` (headline, tiles, slips and shifted milestones equal in six scopes; pf-ccr still says 3 of 14, with one regulatory milestone at risk).
3. **"Approve all eligible" approved proposals that were not on screen.** The queue now passes the ids it lists that the person acting may approve (`onBulkApprove(runId, ids)`), and the desk approves only those, never widening them. No other bulk or keyboard approval path exists: the workflow's proposal card and review panel act on one item. Test: `approvals.test.tsx` checks five scopes on Approvals and one exception in the Agent centre. Only the promised number changes, each one is approved, and the audit trail holds exactly those approvals and no refusal. (Second round: the queue now passes every pending proposal it lists, as at the merge base, so refusals are logged again; see below.)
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

## Second round

The second review (`review-32.3-2.md`, on 95d10f1) found three faults and two gaps. What was done:

- **MF1, bulk approval with everything on.** The queue again passes every pending proposal its group lists (`pending`, not `eligible`). The desk tries only those ids, so a proposal that is not listed is still never touched (finding 3). Ineligible listed proposals are refused and logged as at the merge base, with the refusal sentence on each card. Tests (`approvals.test.tsx`): one refusal for each listed proposal that could not be approved, none for any other; and the bulk clicks are now in the merge-base capture (see SF1). That capture fails on 95d10f1 (refusals for three people) and passes now.
- **MF2, the Plan drawer.** `usePlanIndex` has `planShown(id)`, judged by `plan.timeline` (and so `plan`) for the deliverable's own portfolio. The drawer renders nothing for an id that is not shown. A dependency row to such a deliverable shows its ref as text, not a button. `reveal` refuses it, and the knock-on button to it is disabled. Tests (`plan.test.tsx`): TD-1001's drawer, with `plan` and then `plan.timeline` on except pf-rdp, lists dep-01 from TD-1016 as text with no button to it. With everything on, the button is there and opens TD-1016. The drawer, rendered alone for TD-1016, draws nothing with pf-rdp left out.
- **MF3, narrowed slides.** A narrowed slide context now carries the whole book (`narrowed.planBook`) and the names left out. `slideEnv` takes forecasts and knock-on from the whole book, and keeps only the knock-on rows of the deliverables the slide shows. A knock-on from a portfolio left out names its provider (`env.refOf`). Every narrowed slide says what it leaves out. The subtitle reads "The portfolios in view, leaving out ..." for a portfolio slide, and "<path> · leaving out ..." otherwise, also on slides with a subtitle of their own. The contents slide of a pack says "Leaves out: ...". The cover (a fixed slide, never narrowed itself) adds "some slides leave out ..." to its subtitle. With everything on nothing changes, which the merge-base capture checks for every pack and single slide of 14 subjects in two scopes.
  One reading of the review differs. In its case 3 (`plan.dependencies` on except pf-rdp), the slip that disappears is TD-1016's, which is in pf-rdp and rightly left out. TD-1001 does not slip. What TD-1001 does get from pf-rdp is a knock-on on its regulatory milestone (dep-01). The test checks that this regulatory risk and its "knock-on from TD-1016" stay, and that the slide names Risk Data Platforms as left out.
- **SF1, the merge-base capture.** `capture.tsx` now mounts every page with effects (`render`), so hash tabs and `#hero` count. It records the following:
  - every screen in 8 scopes, and Global with `#hero`;
  - every deliverable page with each of its 7 tab hashes and the default, and every workflow page, in 4 scopes;
  - the plan drawer of every deliverable in every scope;
  - every pack and single slide for 14 subjects in 2 scopes;
  - every agent on the portfolio, a programme and three deliverables;
  - "Approve all eligible" pressed in the Agent centre by each of the 87 people.
  Each page also gets a fingerprint of its buttons, form controls and whether each can be used. `merge-base.json` was recorded again from a `git archive` of f74e6f6: 1429 keys for the sample book and 467 for the book with unassigned work, with no slide errors.
- **SF2, agent runs on a narrowed book.** When a run reads less than the book, its summary (in the run history and the audit trail) ends with "Leaves out: <names>." With everything on nothing changes (the capture covers every agent).
- **Minor:**
  - m1: the document now says what the code does. The Plan headline is part of the totals and follows `plan.totals`, and its knock-on count comes from the whole book.
  - m2: with every outgoing dependency hidden, the drawer no longer draws an empty list above the "N more" note. Not changed: when a deliverable's own portfolio hides `plan.dependencies`, its incoming block is not drawn and no note is added. That is the part hidden for that deliverable's own portfolio, which the packet says draws nothing.
  - m3: a programme left out of a run is refused with "That programme is not available here."
  - m4: the lint rule now refuses `window.open`, `history.pushState` and `history.replaceState` to an address from `hrefs`. It also refuses `<form action>` and `<area href>` to one. It allows today's two `replaceState` calls, which change the fragment in place. Tests were added to `eslint-rules/sections.test.ts` (48 now).
  - m5: unchanged, as the review says.

### Breaks, second round

Each break was run on a copy of the app, with every file restored after it. There were 20 automatic breaks: 15 were caught. The 5 misses:

- **The empty outgoing list (m2).** A test was added: td-1002's drawer with `plan.dependencies` on except pf-mrc. That break was then caught by hand.
- **A slide with its own subtitle that does not name what it leaves out.** The only such slide in the kit is the cover, and the cover is never narrowed itself, so this branch cannot run today. The cover now names what its pack leaves out, and that has a test, which catches its break by hand.
- **Equivalent: `reveal` without its guard.** The drawer refuses the id anyway (that break is caught).
- **Equivalent: narrowed slides computing forecasts on the narrowed book.** In this book the plan reads the dependency records, which `scopeData` keeps when either end is in view. The portfolio pack was compared under 16 narrowings (4 portfolios × `plan`, `plan.dependencies`, `plan.timeline`, `slides`), and it came out byte for byte the same. The whole-book branch stays, so slides cannot drift from the Plan screen.
- **Equivalent: a run summary that always computes what is left out.** With nothing left out, the list is empty.

The merge-base capture fails on 95d10f1 for MF1 (refused / refusedIds for p-ledger-dub-1, p-plat-mum-1 and p-xva-nyc-1), and passes now.

### Checks, second round

- vitest (`--maxWorkers=4`): 93 files passed, 5 skipped; 1721 tests passed, 123 skipped.
- `npm run typecheck`: clean.
- `npx eslint .`: clean.
- `npm run build` and `NEXT_PUBLIC_SECTIONS_PROFILE=production npm run build`: both built.
- `e2e:sections`: 4 passed.
