# Review 32.3, third round: the fixes in 6ecd8c9

This round reviews build/32.3 at 6ecd8c9, against `review-32.3-2.md` and the "Second round" section of `review-32.3.md`. Every probe and break ran in copies of the app made with `git archive` (f74e6f6 and 6ecd8c9) in the reviewer's scratch folder. Nothing in the repository was changed except this file.

## Verdict

**Not ready, but close.** MF1, MF2, SF1 and SF2 are fixed, and so is MF3 as I reported it. One must-fix remains: a narrowed run can still put partial figures on a slide labelled "The whole portfolio". It reaches the deck through the executive brief draft, which MF3's fix did not cover. The fix is small.

I was wrong on one point. MF3 case 3 in round two said that TD-1001's slip disappears from the quarter slide when `plan.dependencies` is off for pf-rdp. The fixer is right: the slip is TD-1016's, which is in pf-rdp and rightly left out. TD-1001 keeps its regulatory risk and its knock-on from TD-1016 on the narrowed slide, which I checked again.

## Checks

- `npx vitest run --maxWorkers=4`: 93 files passed, 5 skipped; 1721 passed, 123 skipped.
- `npm run typecheck`, `npx eslint .`, `npm run build` (one after the other): clean.
- `npm run e2e:sections` with system Chrome: 4 passed.
- **The merge-base recording:** I copied the new `capture.tsx` and `merge-base.test.tsx` into a fresh `git archive` of f74e6f6 and ran them with `RECORD_MERGE_BASE=1`. The output is **byte-identical** to the committed `merge-base.json` (1429 keys for the sample book, 467 for the book with unassigned work). The capture now does what the fixer says:
  - mounts pages with effects;
  - records every deliverable tab and every workflow in 4 scopes;
  - records packs and single slides for 14 subjects;
  - records every agent on each kind of scope;
  - records bulk approval by all 87 people;
  - records button states.
- **The capture catches MF1:** I ran it against 95d10f1. It fails as the fixer says: refusals differ for p-xva-nyc-1, p-ledger-dub-1 and p-plat-mum-1, in both books.

## Round-two findings, checked again

| Finding | Status | How it was checked |
|---|---|---|
| MF1 bulk approval with everything on | Fixed | My probe: act as an assignee and press "Approve all eligible (6 of 8)". Now 6 approved, 2 `governance.blocked`, "Refused by governance" reads 2, the same as f74e6f6. Break `pending` → `eligible`: caught by `approvals.test.tsx` and by the merge-base test |
| MF2 Plan drawer | Fixed | `plan` and `plan.timeline` on except pf-rdp, TD-1001's drawer: "from TD-1016" is plain text, no button. Breaks of the drawer guard and of the text branch: both caught |
| MF3 narrowed slides | Fixed as reported | See below. Remaining gap: MF-A |
| SF1 merge-base capture | Fixed | Re-recorded byte for byte; it fails on 95d10f1 |
| SF2 run summaries | Fixed | "15 mismatches across 226 compared fields in the portfolio. Leaves out: Counterparty & Credit Risk." Break: caught |
| m1, m2, m3, m5 | Fixed or as stated | m3: "That programme is not available here." Break: caught |
| m4 lint | Partly fixed | See m-B |

The slide checks for MF3:
- `slide.portfolio-headline` on except pf-ccr: "4 of 17 …" now has the subtitle "The portfolios in view, leaving out Counterparty & Credit Risk".
- `plan.dependencies` on except pf-ccr: the quarter slide is labelled the same way.
- On a narrowed pack, the cover says "some slides leave out …" and the contents slide says "Leaves out: …".
- Breaks of `scopePath`, the cover, the contents slide, the knock-on filter and `refOf`: all caught.

### The fixer's three equivalent breaks

- **`reveal` without its guard: equivalent.** The drawer's own guard refuses the id, and no button leads to a hidden id any more. One more break of the same kind was also missed: taking `disabled` off the knock-on button in `PlanScreen.tsx:221`. It is equivalent for the same reason, since `reveal` refuses. The only visible difference is a button that looks active and does nothing.
- **Forecasts on the narrowed book: equivalent for the engine as it is.** `dependencyKnockOn` (`lib/engine/plan.ts:48-80`) reads only the dependency record and its receiver, and is not transitive. `scopeData` keeps a dependency when either end is in view. So the narrowed book gives the same knock-on for every receiver shown. The claim holds for the engine and not just for this book. But the whole-book branch in `slideEnv` is untested by construction: if knock-on ever passes through a left-out deliverable, nothing would catch it. Minor m-C.
- **Run summary computing what is left out with nothing left out: equivalent.** The list is empty, and `withLeftOut` returns the summary unchanged.

## Must fix

### MF-A. A narrowed executive brief goes on the deck as "The whole portfolio"

- **Where:**
  - The draft is written by the run in `lib/store/actions.ts:217-220`. The run reads `readable`, but only the run summary gets "Leaves out" (lines 265 and 293). The draft and its title do not.
  - The slide gate (`lib/sections/slides.ts:57-68`) judges `portfolio-brief` by `slide.portfolio-brief` and its needs (`agent.executive-briefing`). It does not know that the draft was made from a narrowed book.
- **Input:** `agents.run` on except pf-ccr; everything else on; scope All.
  1. Run Executive briefing on the portfolio from the console.
  2. Build the portfolio-brief slide (builder, pack or `npm run slides`).
- **Wrong result:**
  - The draft is titled "Executive brief: the portfolio, 8 Mar 2027" and opens "27 work items closed in the last 7 days". With everything on it opens "45 work items closed". So pf-ccr is missing.
  - The slide's subtitle is "The whole portfolio" and the slide says nothing of what is left out.
  - The run summary in the history does say "Leaves out: Counterparty & Credit Risk", but the deck carries no trace of it.
  - The same happens with any narrowing of the console, `agents.run` "chosen" included, that does not also narrow `slide.portfolio-brief`.
  - With `agent.executive-briefing` itself on except pf-ccr, the slide does say "leaving out Counterparty & Credit Risk", so only the console route leaks.
- **Fix:**
  - Store the left-out names on the draft (`draft.leftOut`) when `readable` is smaller than the book, and put them in its title ("Executive brief: the portfolios in view, leaving out …").
  - Have the brief slide add the draft's left-out names to `env.leftOut`, so its subtitle, the cover and the contents slide say so.
  - Test the input above.

## Should fix

None.

## Minor

- **m-A, `lib/slides/render/pptx.ts:84`.** The subtitle band is one line, 0.36 in high, with `fit: 'none'`. A node slide narrowed by several portfolios has the longest subtitle: its path, then " · leaving out" and the names. That subtitle may overflow the band in PowerPoint. I did not measure it. Worth one look at a node pack with two portfolios left out.
- **m-B, `eslint-rules/sections.mjs`.** None of the following is reported:
  - a bare `open(hrefs.plan())`;
  - `const w = window; w.open(hrefs.plan())`;
  - `<button formAction={hrefs.plan()}>`.

  None of these is in the code today.
- **m-C, `lib/slides/extract/common.ts:137-145`.** The whole-book forecast branch is equivalent today (see above), so no test can fail on it. A comment there should say that it guards a future, transitive knock-on. Alternatively, a test with a stubbed engine could pin it.
- **m-D, `components/plan/PlanScreen.tsx:221`.** Removing the knock-on button's `disabled` is not caught. It is harmless while `reveal` refuses, but a test that checks the button is disabled would keep the intent.
- **m-E, wording.** When only unassigned work is left out, the subtitle reads "The portfolios in view, leaving out deliverables in no portfolio". It is correct but awkward. "All portfolios in view, without deliverables in no portfolio" would read better. Optional.

## Breaks this round

I made 11 one-line breaks on the copy of 6ecd8c9, each restored afterwards. For each, I ran `components/sections`, `lib/sections` and `lib/slides`.

- **Caught (10):** drawer guard, dependency-row text, knock-on filter in `slideEnv`, `scopePath` wording, cover subtitle, contents line, run summary "Leaves out", `refOf` from the whole book, bulk `pending` → `eligible`, programme message.
- **Missed (1):** the knock-on button's `disabled`, which is equivalent (m-D).
