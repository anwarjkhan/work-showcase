# Work packet 32, part 1: section switches

| | |
|---|---|
| Tasks | 32.1 (this design), 32.2 (the list and the rule), 32.3 (the app follows the switches) |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet, a different instance for 32.2 and 32.3 |
| Review | A fresh Opus instance reviews this design before 32.2 starts, and each build after it |
| App folder | `prototypes/delivery-intelligence` |
| Later | Storing switches in the database, the admin tab and enforcement on the server are 32.4 to 32.7 (stage 4) |

## 1. Goal

One list names every screen and every switchable part of the app. One function decides what a person sees. Until the Settings tab exists, the switches are read from a file and a change takes effect at the next build.

Hiding is not access control. In the static build a hidden screen's code and data are still in the files. Say so in the module's comment and in the README.

## 2. The list: `lib/config/sections.ts`

```ts
export interface SectionDefinition {
  id: SectionId;                 // 'global', 'global.map', 'slide.portfolio-rag', 'agent.raid-quality'
  kind: 'screen' | 'part' | 'slide' | 'agent';
  label: string;
  parent: SectionId | null;      // hiding the parent hides this
  needs: SectionId[];            // also hidden when any of these is hidden
  always?: true;                 // can never be switched
  waiting?: 'reviews' | 'proposals'; // holds decisions that must stay reachable
}
```

- **Screens.** Every `RouteId` has one entry with the same id. A type makes a missing one a compile error.
- **Always on:** `portfolio` (Home), `about`, and the new `approvals` screen (section 5), which holds the audit trail. Sign-in, data health and the Settings tab join this group when they are built.
- **Parts.** At least these:

| Entry | Parent | Needs |
|---|---|---|
| `portfolio.disagreements`, `portfolio.programmes`, `portfolio.stages`, `portfolio.findings`, `portfolio.comparison` | `portfolio` | none, except `portfolio.stages`, which needs `lifecycle` |
| `hierarchy.model`, `hierarchy.explorer` | `hierarchy` | none |
| `deliverable.outcomes`, `.work`, `.evidence`, `.raid`, `.milestones`, `.pod`, `.status-report` | `deliverable` | none |
| `plan.dependencies` | `plan` | none |
| `global.map`, `global.list`, `global.regions` | `global` | none |
| `lifecycle.cross-cutting` | `lifecycle` | none |
| `agents.catalogue`, `agents.run` | `agents` | none |
| `roles.seat-gaps` | `roles` | none |
| `guided-demo` | none | none |

- **Headline status is not switchable.** The reported and evidence status, and the disagreement count, always show on Home and on a deliverable. Hiding them would hide bad news.
- **Slides.** One entry for each `SlideKind`, built from `CATALOGUE_LIST`, parent `slides`. `cover`, `contents`, `how-to-read` and `record-index` are always on while `slides` is on. A slide also needs the section it shows: `portfolio-hubs` needs `global`, `portfolio-stages` and `td-pdlc` need `lifecycle`, `role-queue` needs `roles`, `portfolio-quarter`, `node-plan` and `td-plan` need `plan`, `portfolio-brief` and `td-status` need `agents`, every `blueprint-*` needs `blueprint`, and `td-outcomes`, `td-raid` and `td-pod` need the matching deliverable part.
- **Agents.** One entry for each agent in the registry, parent `agents`. This switch and the agent's own setting must both be on for it to run. An agent that is switched off does not run from the PDLC workflow page either.
- Section 3 of the plan also names the write-back queue, estate discovery and settings sections. They get their entry in the task that builds the screen. A test fails on a screen with no entry, so none can be missed.

## 3. The switches: `lib/config/section-switches.ts`

```ts
export type Switch =
  | { state: 'off' }
  | { state: 'preview' }
  | { state: 'chosen'; portfolios: string[] }   // delivery portfolio ids
  | { state: 'on'; except: string[] };

export const SECTION_SWITCHES: Record<'sample' | 'production', Partial<Record<SectionId, Switch>>>;
```

- The build reads the profile from `NEXT_PUBLIC_SECTIONS_PROFILE`. Unset means `sample`. Any other unknown value stops the build with a message.
- **An entry with no switch is off.** So a new section starts hidden. In `sample`, a test requires every entry to have one, so nothing disappears by accident. In `production`, existing entries are listed and new ones are left out until the product owner adds them.
- A switch for an `always` entry, an unknown entry id or an unknown portfolio id is an error that names it. The build stops. An unknown id is never ignored, because a misspelt portfolio would otherwise show or hide the wrong thing in silence.

## 4. The rule: `lib/sections/evaluate.ts`, a pure function

```ts
interface Viewer { previews: boolean }            // platform admin or named tester
interface SectionView {
  visible: boolean;
  preview: boolean;                               // visible only because of preview
  included: ReadonlySet<string>;                  // portfolio ids it may show
  leftOut: ReadonlySet<string>;                   // in scope, but not included
  includesUnassigned: boolean;                    // deliverables in no portfolio
  reason: 'on' | 'preview' | 'off' | 'not-for-portfolio' | 'parent' | 'needs';
}
evaluateSection(id, switches, viewer, scopePortfolios, hasUnassigned): SectionView
```

1. `off`: included is empty, for everyone, platform admins too.
2. `preview`: every portfolio in scope when `viewer.previews`, otherwise none.
3. `chosen`: scope portfolios that are on the list. `on`: scope portfolios that are not in `except`.
4. Deliverables that belong to no portfolio are included only by `on` and by `preview` for a previewer.
5. A part's included set is its own set intersected with that of its parent and of everything in `needs`, followed up the chain. `preview` is true if any of them is preview.
6. `visible` is true when `included` is not empty, or `includesUnassigned` and the scope has such deliverables. With an empty scope, `on` is visible, so an empty portfolio shows its usual empty state and not "Not available".
7. `always` entries are visible with the whole scope.
8. Parents and needs must not form a loop. A test proves it for the real list.

A page about one deliverable (`deliverable`, `workflow`) is evaluated with that deliverable's own portfolio, not the scope chosen in the switcher.

In the static build there is no sign-in, so `previews` is false unless the build sets `NEXT_PUBLIC_SECTIONS_PREVIEW=1`. It is never read from the address bar, storage or the demo's "acting as" person.

## 5. Decisions that are waiting

Hiding a screen never hides a decision somebody has to make, and never relaxes a rule, required evidence, an approval or the audit trail.

- A new screen, `approvals` at `/approvals/` ("Approvals and audit"), is always on. It holds the audit trail and run history, reusing the Agent centre's components, and two lists: agent proposals waiting for a named approver, and stage reviews waiting for a Core Four decision.
- It is in the navigation only when `agents` or `workflow` is hidden for the current scope. Otherwise those screens already show the same things.
- Home shows "N decisions waiting", linked to it, when a hidden screen holds any.
- With `agents` hidden, proposals are approved and rejected on this page, under the same governance checks.
- With `workflow` hidden, a deliverable with a review waiting still opens at its workflow address from this page, in a **decision view**: header, required evidence, the review panel and governance messages, and nothing else. A deliverable with no review waiting shows "Not available".
- Hiding an agent or the Agent centre stops new runs. It does not withdraw proposals already made.

## 6. How the app follows the switches (32.3)

1. `useSection(id)` returns the `SectionView` for the current scope; `useSectionFor(id, deliverableId)` does the same for one deliverable.
2. `SectionGate` wraps each page body. Hidden: the page shows "Not available for this portfolio" with a link Home. Not a 404 and not a redirect.
3. Inside a gate, the scope hooks return the scope narrowed to `included`, so counts, rules and totals cover only those portfolios. When `leftOut` is not empty the scope banner says "Leaves out: <names>".
4. **Links.** Every internal link goes through one `SectionLink` component or one `sectionHref` helper that knows its target section. When the target is hidden, a link in text becomes plain text; a button, a tile's link or a menu item is not shown. An ESLint rule refuses `next/link`, `router.push` and literal internal addresses outside those helpers.
5. **Navigation** lists visible screens only. A group with none has no heading. A previewed screen carries a "Preview" badge, in the navigation and in its header.
6. **Parts.** A hidden part leaves no gap, heading or empty card. If a hidden tab was selected, the first visible tab opens. If every tab is hidden, the tab bar goes. With `global.map` hidden, the Global screen opens on the list.
7. **Slides.** The builder, packs, basket, "Add to slides" buttons and `npm run slides` use the same function. A pack leaves hidden slides out and says how many. A basket saved earlier keeps its hidden slides marked "Not available" and never exports them. With `slides` hidden, the basket control goes too.
8. **Guided demo.** Steps on hidden screens are skipped, and the steps are renumbered. With fewer than 2 steps left, the demo control is not shown.
9. An agent's written text may still cite a record. The citation opens the record panel; a link to a hidden screen is not offered there.

## 7. Cases

32.2 writes one test for each S case first. 32.3 writes one for each U case.

| Id | Given | Expect |
|---|---|---|
| S01 | A `RouteId` with no entry | Type error, and the list test fails |
| S02 | `global` off; viewer previews | Hidden, reason `off` |
| S03 | `global` on, `global.map` off | Screen visible, map hidden, list visible |
| S04 | `global` off, `global.map` on | Map hidden, reason `parent` |
| S05 | `global.map` on except A; scope A | Map hidden, `not-for-portfolio`; screen visible |
| S06 | As S05; scope A and B | Map visible, included B, left out A |
| S07 | `plan` chosen A; scope B | Hidden |
| S08 | `plan` chosen A; scope A, B and C | Included A, left out B and C |
| S09 | `plan` preview; ordinary viewer, then previewer | Hidden, then visible with `preview` true |
| S10 | `plan` on except A, and slide `portfolio-quarter` chosen A; scope A and B | Slide hidden, because the sets do not meet |
| S11 | `lifecycle` off | `portfolio.stages`, `portfolio-stages` and `td-pdlc` hidden, reason `needs` |
| S12 | Unassigned deliverables; `plan` chosen A, then on | Left out, then included |
| S13 | Scope with no portfolio at all; `plan` on | Visible |
| S14 | An entry with no switch, in `production` | Off |
| S15 | A switch for `portfolio` or `approvals`; an unknown entry; an unknown portfolio | Each an error that names it |
| S16 | The real list | No loops; every parent and need exists; every slide kind and agent has an entry |
| S17 | Profile `staging` | The build stops and names the value |
| S18 | A chosen list that is empty | Hidden for everyone |
| S19 | `agents` preview and `agent.raid-quality` on; ordinary viewer | The agent does not run |
| U01 | Each switchable screen hidden in turn | No link to its address on any other page, except from `approvals` for a waiting decision; its own address shows "Not available"; no page errors |
| U02 | Each part hidden in turn | Its test id is absent, with no empty card or heading, and no page errors |
| U03 | `global.map` off for one portfolio | Hidden in that portfolio, present in another, and in All portfolios without the first one's figures and with the "Leaves out" note |
| U04 | `slides` off | No builder, basket, "Add to slides" button or pack button; the command refuses with a message |
| U05 | `portfolio-rag` off | Left out of the portfolio pack, which says 1 slide was left out; the contents slide does not list it |
| U06 | A saved basket that holds a slide hidden since | Marked, and not exported |
| U07 | `roles` off | The guided demo skips that step and its numbering has no gap |
| U08 | `agents` off with a proposal waiting | Home shows the count; it can be approved at `/approvals/`, and governance still refuses the wrong person |
| U09 | `workflow` off with a review waiting | It can be decided in the decision view, and required evidence is still enforced |
| U10 | `agents` off | Engine results, rule findings and readiness are identical to those with it on |
| U11 | Everything on (profile `sample`) | Every existing test passes unchanged, and the approvals screen is not in the navigation |
| U12 | A hidden tab in the address (`#pod`) | The first visible tab opens |

## 8. Done when

Every case has a passing test named by its id. U01 and U02 loop over the list itself, so a new entry is tested without extra work. Typecheck, lint, unit tests, build and the browser tests pass. The figures on the sample book are unchanged.
