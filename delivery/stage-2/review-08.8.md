# Review: 08.8, the estate discovery screen

Reviewer: an independent Opus instance that did not build it. Branch `build/08.8`, commit `384a907`, base `a7bbbdd`. Paths are under `prototypes/delivery-intelligence/` unless shown. Database `rev_088r` (fresh). I checked every claim below myself; the build report was not taken as evidence.

**Verdict: not ready to merge.** There are two must-fix items. The full suite fails on the commit as it stands, and the detail panel says "No gap" for usage that was never measured. The rest is sound and close to the packet.

## Must fix

**M1. The full vitest suite fails on this commit: 08.3's guard sees `estate/sample` in two new files.**
`lib/estate/sample/sample.test.ts:737-749` ("the static app never imports it") runs `git grep -l -e 'estate/sample'` over `app components lib scripts e2e` and allows only `lib/estate/sample/`. The import `@/lib/estate/sample-view` contains that text, so the guard fails:
- `components/estate/EstateScreen.tsx:9`
- `components/estate/EstateScreen.test.tsx:10`

Proof: the full run gave `Test Files 1 failed | 131 passed (132)`, `Tests 1 failed | 2773 passed | 1 skipped`. The same test fails when run alone (`npx vitest run lib/estate/sample/sample.test.ts -t "static app never imports"`, 1 failed). The build report says everything passed. The likely cause is that the builder ran the suite before committing: `git grep` sees only tracked files, so the new files were invisible until the commit.

Fix: rename the module so its path no longer contains `estate/sample`, for example `lib/estate/stored-view.ts` with `stored-view.json`, and update the two imports and the paths in `view.sample.test.ts`. Do not loosen the guard: it protects the hand-worked expected file. Keep its file name out of the new code too.

**M2. The usage line in the detail panel says "No gap" when usage was not measured.**
- `lib/estate/view.ts:366` sets `measured: live.length`. That counts projects that are not set aside, not fields that were counted.
- `components/estate/ConfigDetail.tsx:63` then shows "No gap" whenever no usage gap exists.

Packet section 4 says: "With no such issues, or a field that is not present, it is 'not measured', not 0." This is also b5's case. A field made present by an approved map has no count, and the site warning says "not counted", but the panel for that configuration would still say "No gap".

Proof: I added a temporary probe test (deleted afterwards). It opened `cfg-9e9d` from the shipped sample view, where Deliverable ID is a "missing" gap, and expected the usage line to read `Not measured`. It failed with `expected 'No gap' to be 'Not measured'`. In the sample, `cfg-6f6f`, `cfg-9a11`, `cfg-ae87` and `cfg-e48a` are in the same position: their Deliverable ID or Risk Tier field is wrong, ambiguous or missing, and the panel says "No gap".

Fix: carry what was measured into `EstateView`. That could be the `usage_count` rows per project and field, or a count of fields not measured. Then show "Not measured" for those fields, or "No gap among N measured fields; M not measured". Add a component test for the missing-field case and for the approved-map (b5) case.

## Should fix

**S1. "Ready or mappable" can disagree with the Conformant and Mappable shares shown beside it.**
`lib/estate/view.ts:223-224` rounds `[ready, total - ready]` separately. Its comment says the result "agrees with the rounded class shares around it", and that is not true. With one project each in Mappable, Incompatible and Not assessed, the legend shows Mappable 34% and the tile shows 33%.

Proof:
- A temporary probe test rendered exactly that case and failed with `expected 'Ready or mappable33%…' to contain '34%'`.
- A brute-force check over 5-class counts from 0 to 11 found 45,748 disagreeing cases (`rev088-shares.mjs` in the scratch folder).
- The shipped sample happens to agree: 30 + 12 = 42.

Fix: use `shares[conformant] + shares[mappable]`. Then the tile and the legend add up together, and the existing test at `view.test.ts:41` still holds.

**S2. No browser check of the ordinary build, where previews are off.**
Turning on `NEXT_PUBLIC_SECTIONS_PREVIEW=1` in `playwright.sections.config.ts:25` does not weaken any existing e2e check (see Verified). But now no browser test builds with previews off, so "hidden means hidden" for the preview rests on component tests alone.

I checked it by hand. After a plain `npm run build`:
- `out/estate/index.html` holds `not-available` and none of "Projects scanned", "Conformance by silo" or "Export gap report".
- `out/index.html`, `out/about/` and `out/plan/` have no `/estate/` link and no "Administration" heading.

Consider a build-output check that does the same, or a second small e2e project.

**S3. A rejected rescan is not handled.**
`components/estate/EstateScreen.tsx:111` calls `void actions?.rescan?.()`. A rejected rescan becomes an unhandled rejection with nothing on screen, unlike approve, which shows an alert. The rescan button also takes `loading={busy}` from the approval state. This matters only for the future server build.

## Nits

- `components/estate/EstateScreen.test.tsx:154-156`: `const spy = vi.fn()` is never wired to anything, so `expect(spy).not.toHaveBeenCalled()` proves nothing. The `aria-disabled` check above it is what counts.
- `components/estate/EstateScreen.test.tsx:68`: the "headline figures" assertion builds a number from glued digits (`projectsScanned * 10 ** len + setAside`). It works, but it is hard to read. Testing the value and the caption separately would be clearer.
- `components/estate/EstateScreen.tsx:143`: the caption says "1 projects need no Jira change" for one project. The legend already handles singular and plural.
- `lib/config/sections.ts:339-351`: several prefixes overlap. `estate-score-detail-` is inside `estate-score-`, `estate-silo-projects-` is inside `estate-silo-`, and `estate-class-` already covers the explicit `estate-class-bar` and `estate-class-legend`. This is harmless.
- Next step for a Conformant configuration says "None: it matches the template". The mockup says "Enable in settings". This is a fair change, because nothing here switches a project on, but it is not listed among the deviations.
- `setAsideRows` (`lib/estate/view.ts`) groups by the first reason only, so a project that is both archived and stale shows one reason.
- `lib/estate/view.sample.test.ts:26` is `skipIf(!DATABASE_URL)`. Drift of `sample-view.json` is caught only by a run with a database. This is acceptable for a database test, but worth knowing.
- No Withdraw on an approved map. The packet does not ask for one; 08.7 has it on the server.

## Verified

**Checks** (from `/C/dev/...`, never typecheck and build together, one database run at a time):

| Check | Result |
|---|---|
| `npx tsc --noEmit -p .` | clean |
| `npx eslint .` | clean |
| `vitest run --maxWorkers=3`, database `rev_088r` | 1 failed (M1), 2,773 passed, 1 skipped |
| `npm run build`, alone | clean; `/estate` is static |
| `lib/data/bundle.test.ts` "holds no pg or Drizzle code", after the build | passed |
| `grep` for `pg-protocol` or `drizzle-orm` in `out/_next/static/chunks` | none |
| `npm run e2e:sections` | 6 passed: 4 existing, 2 new |

**Probes** (one line each, test seen failing, restored; the tree is clean):

| Break | Caught by |
|---|---|
| `sample-view.json`: one `finishedAt` changed | `view.sample.test.ts` "is the file the static app ships", with the "out of date: UPDATE_ESTATE_VIEW=1" message |
| `view-load.ts`: `targets` sort removed | same test, failed on two runs in a row. The sort is needed, so determinism really rests on it |
| `EstateScreen.tsx`: `SectionGate id="estate"` made `"about"` | two section-entry tests: hidden for an ordinary viewer, and off even for a previewer |
| `ConfigDetail.tsx`: Approve shown for any state, not only `suggested` | "an approved map … has no Approve button" |
| Builder's break: `sharesOf` loop stops at once | 7 tests in `view.test.ts` and `EstateScreen.test.tsx` |
| `sharesOf` tie order reversed | "three thirds" and "headline shares … agree". The tie rule is pinned |

**Determinism.** `view-load.ts` sorts `targets` (position, kind, external id, project), `thingNames`, `projects` (key, id) and `configurations` (short id). Each key is unique within a scan. `gaps` come back ordered by position from `export-load.ts:17`, `suggestions` are sorted by `listSuggestions`, `runId` is nulled, and the scan times come from the fixed sample clock.

**Rules.**
- **Hidden means hidden.** The component test hides headings, figures, a project name and the nav link from an ordinary viewer, and the gate probe proves it bites. In the static build output, the hidden screen shows only "Not available" and no other page links to it. The new "Administration" group appears only when a route in it is shown (`SideNav.tsx:53` filters groups by visible routes): 0 matches in `out/index.html`. The screen title and group name still appear in the top bar at `/estate/` itself, which is the existing pattern for every hidden screen (`TopBar.tsx`).
- **Automation never approves.** The only call to `approve` is the click handler, `EstateScreen.tsx:80`. There is no effect, and no approval on reload. After "not the scan shown" the screen reloads and asks the person to look again. It does not retry (`EstateScreen.tsx:85-88`, tested).
- **A refusal stands.** Any other refusal is shown as an alert, without a reload or a retry.
- **Platform-admin capability.** The section is `preview` in `sample` (`section-switches.ts:63`), has no entry in `production`, and `test` inherits the preview. `validate.test.ts` pins this, and the builder's break of preview to on is caught there.

**Q3, the preview flag in e2e.** `NEXT_PUBLIC_SECTIONS_PREVIEW=1` only changes entries whose state is `preview` (`lib/sections/evaluate.ts:59-60`). In the `test` profile the only one is `estate`. The existing checks are about `evidence: OFF`, `plan.dependencies: OFF`, `global.map` except `pf-ccr`, and the always-on Approvals, so none of them is weakened. All 4 still pass. See S2 for what is no longer covered in a browser.

**Packet section 10 and mockup 05.**
- Layout: the "Sample data" badge, then site warnings above the results, with the duplicate name first and usage-not-measured last as its own badge (b5). Then three headline tiles; a class bar and legend with five classes, Not assessed included, each with projects and configurations; the configuration table with the mockup's five dimensions, Biggest gap and Next step; and silo shares with counts.
- Detail panel: seven dimensions (with M2 on usage), gaps with the thing to change and its project count, suggested maps with Suggested or Approved, the match kind, "May be the same" for similar, and projects.
- Rescan and Approve are disabled with `aria-disabled` and a visible note. Export gives `gaps.csv` and `fix-backlog.csv` from 08.9's `exportFiles`, identical to the export from the tables (`view.sample.test.ts`). The e2e test downloads one. Template 0.3.0 is shown.

**Deviations, judged.**
- New `admin` group, "Administration": acceptable. It fits "for platform admins", and it hides with the screen.
- Derived Biggest gap and Next step: acceptable and tested (see the Conformant nit).
- A configuration counts as Incompatible only when every one of its projects is: right. A configuration never has that class itself (packet section 6). The table shows "–" for its scores, and the panel shows projects only (tested on a changed copy; the sample has no such configuration). A configuration with a mix of Incompatible and Not-assessed projects keeps its own class and scores. That is defensible, because its configuration was read.
- "Set aside and not assessed" table: right. It includes set-aside projects that do have a configuration, and its totals match the Incompatible plus Not-assessed counts (tested).
- No "next scan" or "synced N min ago": right, because those belong to 12.3.

**Client bundle and `NOT_SWITCHABLE`.**
- `view.ts` imports only `export.ts` (type imports) and `types.ts`, which has no imports. `view-load.ts`, the only Drizzle user, is imported by tests alone. The bundle check passed after the build.
- The `ESTATE` reason in `NOT_SWITCHABLE` is right: the screen has no parts, so every block goes with the screen. The source scan in `sections.test.ts` passes.
