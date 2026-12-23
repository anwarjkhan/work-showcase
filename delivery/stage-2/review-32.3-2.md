# Review 32.3, second round: the fixes in 95d10f1

Reviewed on build/32.3 at 95d10f1, against the packet (`packet-32-sections.md`), the first review and the fixer's notes (`review-32.3.md`) and the build report. The merge base is f74e6f6. All probes were test files in copies of the app under the reviewer's scratch folder (a `git archive` of f74e6f6 and one of 95d10f1, each linked to this worktree's `node_modules`). Nothing in the repository was changed apart from this file.

## Verdict

**Not ready.** Most of the 13 findings are fixed, and the checks pass. Three faults remain that the packet does not allow:

- With everything on, bulk approval no longer records the governance refusals that the merge base recorded.
- With `plan` off for one portfolio, the Plan drawer still opens that portfolio's deliverables.
- Narrowed portfolio slides show partial figures under the label "The whole portfolio", and the quarter slide recomputes forecasts without the left-out portfolios. That is finding 2 again, this time in the slides.

## Checks run

- `npx vitest run --maxWorkers=4`: 93 files passed, 5 skipped (database). 1699 passed, 123 skipped, 0 failed.
- `npm run typecheck`, `npm run lint`, `npm run build`, run one after the other: all clean.
- `npm run e2e:sections` with system Chrome (`PW_CHROMIUM_PATH`): 4 passed.
- **Merge-base recording re-made:** `capture.tsx` and `merge-base.test.tsx` copied into a `git archive` of f74e6f6 and run with `RECORD_MERGE_BASE=1`. The output is byte-identical to the committed `components/sections/merge-base.json`. So the recording is honest: it is what it claims to be.
- **Wider "everything on" comparison** (a reviewer probe, run on f74e6f6 and on 95d10f1 and compared). It covers 3,641 keys:
  - scopes all, pf-ccr, finance and markets;
  - every deliverable with each of its 7 tab hashes, mounted with effects;
  - every workflow page;
  - Global with and without `#hero`, Hierarchy and Slides;
  - packs and every single slide for portfolio, blueprint, 12 nodes, 26 deliverables and 10 outcomes;
  - every agent on portfolio, deliverable and programme scopes;
  - bulk approval as 25 people.

  Everything was identical. The only difference found anywhere with everything on is MF1 below, which needed a person who is the assignee of a proposal.

## The 13 findings, one by one

| # | Fixed? | How it was checked |
|---|---|---|
| 1 Plan lost late dependencies | Yes | Merge-base test, plus the wider probe on drawers and Plan in 4 more scopes |
| 2 Hiding `plan.dependencies` changed forecasts | On the Plan screen, yes. **On slides, no** | See MF3: the portfolio-quarter slide still recomputes on a narrowed book |
| 3 Bulk approval of off-screen proposals | Yes, but the fix changed behaviour with everything on | See MF1 |
| 4 Hidden agent offered | Yes | Probe: each of the 9 agents off, then off for pf-ccr. Agents, two workflows, a deliverable, Lifecycle and Home were rendered and their buttons, options, links and tabs searched: nothing offered |
| 5 Ready-to-move not listed | Yes | Probe: `moves` holds only deliverables whose forward move is allowed. The last stage never counts. It does not change with the persona acting |
| 6 Workflow text names a hidden agent | Yes | Not broken by the probe |
| 7 `agents.run` per portfolio ignored | Yes | With `agents.run` off for pf-ccr, the console does not offer pm-ccr, and the store refuses it. The refusal text is wrong (minor m3) |
| 8 Navigation target changed with scope | Yes | Merge-base nav pages in 8 scopes |
| 9 No "Leaves out" note on whole-book screens | Yes on the screens. Still missing on slides (MF3) and on agent run summaries (SF2) | |
| 10 Builder selected a hidden record | Yes | |
| 11 Lint rule passed by accident | Yes, for what it lists. Gaps remain (m4) | Evasion file run through `eslint` |
| 12 Queue filter reset on first run | Yes | |
| 13 Thin tests | Better. The merge-base test covers less than it says (SF1), and MF1 to MF3 have no tests | |

## Must fix

### MF1. With everything on, "Approve all eligible" no longer records refusals

- **Where:** `components/agents/ApprovalQueue.tsx:163` passes only `eligible.map((p) => p.id)`. `components/agents/useApprovalDesk.ts:115` then tries only those.
- **Input:** sample build, everything on, scope All.
  1. Run RAID quality and Dependency discovery on the portfolio.
  2. Act as the assignee of one pending proposal (`setActingAs(pending.find(p => p.assigneeId).assigneeId)`).
  3. In the Agent centre, press "Approve all eligible (6 of 8)".
- **Wrong result:**

  | | `proposal.approved` | `governance.blocked` | "Refused by governance" tile | Refusal sentence on the 2 cards |
  |---|---|---|---|---|
  | Merge base f74e6f6 | 6 | 2 | 2 | Yes |
  | 95d10f1 | 6 | 0 | 0 | No |

  This breaks the round's own rule: with every switch on, nothing differs from the merge base. It also changes the audit trail, and packet section 5 says a switch never relaxes it. The fixer's note presents this as an intended change. It is a regression for every ordinary user. The merge-base test did not catch it because it records no interaction (SF1).
- **Fix:** pass the ids of the proposals the group lists that are still pending (`pending.map((p) => p.id)`), not the eligible ones. The desk already refuses ids it was not given, so finding 3 stays fixed: off-screen proposals are still never touched. Change the two `approvals.test.tsx` expectations of "no refusal" to "one refusal for each ineligible proposal listed, and none for proposals that are not listed". Add this click to the merge-base capture.

### MF2. The Plan drawer opens the plan of a deliverable whose portfolio has `plan` (or `plan.timeline`) hidden

- **Where:** `components/plan/PlanDrawer.tsx:135`. Every incoming or outgoing row whose other end is plotted gets a button, `onSelect(other.id)`. Then `components/plan/PlanScreen.tsx:343` opens `PlanDrawer` for any `selectedId`, with no check on what the timeline includes.
- **Input:** `plan` on except pf-rdp (or `plan.timeline` on except pf-rdp), scope All. TD-1016 is correctly absent from the timeline.
  1. Open TD-1001's drawer.
  2. Press "from TD-1016" (dep-01, pf-rdp to pf-ccr).
- **Wrong result:** the full drawer of TD-1016 (pf-rdp) opens: "Stressed market-data extract service, Reported Red / Evidence Red, Work completion 97%, Epics in Jira DAT-100, DAT-101 ...", plus its forecast and milestones. That is a screen hidden for that portfolio, shown in full.
- **Fix:** in `depRow`, when the other deliverable is not included by `plan.timeline`, judged by its own portfolio (`deliverableIncluded(data, timelineBook, id)`), show its ref as plain text, not as a button. Also guard `PlanDrawer` (or `reveal`) so that it renders nothing for an id the timeline does not include. Add a test: the input above, the drawer of TD-1001, no button for TD-1016.

### MF3. Narrowed slides hide figures under "The whole portfolio", and the quarter slide recomputes forecasts without the left-out book

- **Where:**
  - `lib/sections/slides.ts:57-63`: `contextFor` gives a portfolio slide `data` narrowed with `scopeData`.
  - `lib/slides/compose/packs.ts:75-89`: `envFor` calls `slideEnv(narrowed)`, so plan forecasts and knock-on are recomputed on the narrowed book.
  - `lib/slides/extract/scope.ts:120`: the label is still "The whole portfolio".
  - The deck carries no "Leaves out" note anywhere.
- **Inputs and wrong results** (scope All, `buildSlides({ kind: 'portfolio' }, [kind], ctx)`, which the builder, the packs and Export all use):
  1. `slide.portfolio-headline` on except pf-ccr. The slide reads "4 of 17 deliverables disagree with their evidence", under "The whole portfolio". Home, the RAG slide of the same deck and the truth are 6 of 26. Headline status is the one thing the packet says must not be hidden in silence.
  2. `plan.dependencies` on except pf-ccr, which is meant only to stop drawing dependencies. The portfolio-quarter slide reads "Q1 2027: 4 due, 1 forecast to slip, **0 regulatory risks**". With everything on it reads "10 due, 1 forecast to slip, 1 regulatory risk". TD-1001's regulatory milestone at risk disappears from a slide labelled "The whole portfolio".
  3. `plan.dependencies` on except pf-rdp. The quarter slide reads "7 due, **0 forecast to slip**", where everything on reads 1. The slip is TD-1001's (pf-ccr): it comes from dep-01, a late input from pf-rdp, and it vanishes because the forecast is recomputed without pf-rdp. The Plan screen in the same build still shows the slip, so this is finding 2 again, in the slides.
- **Fix:**
  - Compute plan forecasts and knock-on for slides on the whole book, as `usePlanIndex` now does, and narrow only the rows and totals. For example, pass the whole-book `computePlanExtras` result into `slideEnv`.
  - Make every narrowed slide say what it leaves out: a scope label such as "All portfolios, leaving out Counterparty & Credit Risk" in `scopeLabel`, or a footer line, and a line on the contents slide.
  - Tests: the three inputs above. Forecasts on the quarter slide must equal everything-on for the deliverables shown, and the label must name the left-out portfolio.

  The fixer's second note ("An exported slide deck with narrowed figures carries no 'Leaves out' note") understates this. The deck is the one output that leaves the app. In it, partial figures are presented as the whole portfolio, and in case 3 they are also wrong for the portfolios that are included.

## Should fix

### SF1. The merge-base test covers less than "every screen in every scope"

- **Where:** `components/sections/capture.tsx`.
  - Line 114: pages are drawn with `renderToStaticMarkup`, so no effect runs. Hash tabs, `#hero` and anything else set in an effect are never seen.
  - Line 118: deliverable and workflow pages are captured only in the first scope (`risk-capital`).
  - Only the default tab of a deliverable is captured.
  - Packs: only the portfolio pack. There are no node, deliverable, outcome or blueprint packs, and no single slides.
  - No interaction is captured: no bulk approval, no run of a deliverable or programme scope, no slide basket.
  - Button states (disabled) and non-anchor targets are not fingerprinted.
- **Result:** MF1 passes the test. The recording itself is honest (re-recorded byte for byte from f74e6f6).
- **Fix:** extend the capture along the lines of the reviewer's probe, which currently passes on everything except MF1:
  - mount with `render`;
  - all tabs, in 4 or more scopes;
  - every pack and single slide for a sample of subjects;
  - every agent on each scope kind;
  - bulk approval as an assignee.

  Re-record from f74e6f6, as the file's own comment says.

### SF2. Narrowed agent runs describe themselves as covering the whole portfolio

- **Where:** `lib/store/actions.ts:217-218` narrows what a wide run reads. The agents' summaries, written in `lib/agents/definitions/*`, still say "in the portfolio". Run history shows them on Approvals (always on) and in the Agent centre.
- **Input:** `agent.release-readiness` on except pf-rdp. Run Release readiness on the portfolio.
- **Wrong result:** "7 ready, 3 not ready, 11 unknown in the portfolio". With everything on it is "8 ready, 3 not ready, 15 unknown". Portfolio reconciliation behaves the same way: "19 mismatches across 277 compared fields in the portfolio", against 22 across 347. Findings and proposals for the portfolios included are otherwise unchanged (checked for 7 agents).
- **Fix:** when `readable` is smaller than the book, store the left-out names on the run, and append "Leaves out: ..." to its summary and to the run history row.

## Minor

- **m1.** `components/plan/PlanScreen.tsx:140`: the headline is built from `summary`, which is narrowed by `plan.totals`. With `plan.totals` on except pf-ccr in All, it reads "2 of 8 commitments", not 5 of 22. That may be intended, since the totals part is hidden for pf-ccr. But the table in `review-32.3.md` says the Plan headline is "the whole book, narrowed to nothing". Make the document and the code agree.
- **m2.** `components/plan/PlanDrawer.tsx:231-240`:
  - When a deliverable's own inputs are hidden, the incoming block disappears with no "N more" note.
  - When every outgoing dependency is hidden but the inputs are shown, the block is titled "Outgoing dependencies (0)" with an empty list above the "N more" note.
  - These sentences do not name the portfolios left out either (owner note 1). That note is no more serious than stated.
- **m3.** `lib/agents/registry.ts:58`: a programme run refused because its portfolio is left out by `agents.run` or `agent.X` says "That programme does not exist." Only a direct store call or a stale preset reaches it, because the console filters its choices. It should say that the programme is not available here.
- **m4.** `eslint-rules/sections.mjs` does not report any of these:
  - `window.open(hrefs.plan())`;
  - `history.pushState(null, '', hrefs.plan())` and `window.history.replaceState(...)`;
  - `<form action={hrefs.plan()}>`;
  - `<area href={hrefs.plan()}>`.

  Each opens or shows an internal address without the section check. None is in the code today.
- **m5.** Owner note 3 (`#run-<agent>` judged by `agents.run` only): as stated. The Agent centre replaces an agent that is not offered, so nothing hidden runs.

## The fixer's three notes for the owner

1. Unnamed portfolios in "N more to portfolios left out of this view": as minor as stated (m2).
2. No "Leaves out" note on exported slides: **more serious than stated** (MF3). The figures are labelled "The whole portfolio", headline status can shrink, and plan forecasts on the quarter slide are wrong for the portfolios that are included.
3. `#run-` links judged by `agents.run` only: as stated (m5).
