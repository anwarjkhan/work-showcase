# Review: held slots and standing refusals

Independent review of `fix/held-slots` at `bf77140` (two commits on `phase-2-read-sync`): `429107c`, the fix, and `bf77140`, a longer limit for slow tests. Checked against packet 12-13 section 6.4, decision 21, and the findings M4, S3 and S12 of `review-16.1-17.1.md`. Paths are under `prototypes/delivery-intelligence/`.

## Verdict

**No must-fix. Four should-fix, all fixed in this review.** The four claims hold for everything the app does today. The should-fix findings are one gap no agent can reach yet, one gap no action can reach yet, and wording that sent people to the wrong person.

## The four claims

| Claim | Result |
|---|---|
| 1. No action decides a held review, and no screen offers it | **True for actions.** Only `approveReview` and `returnReview` decide a review, and both pass `reviewChecks`. The Approvals screen still worded a held review as something to confirm (S4) |
| 2. No action makes a held slot look better | **True.** Every write to a run goes through `withRun`: the stage agent, moves, reviews, evidence, simulated work and approved stories. `updateData` elsewhere is used only by `loadFunction`, which appends new records and leaves loaded ones alone. Agents' patches cannot name a run, a review or a stage (`EDITABLE_FIELDS`). A walk of 1,000 random actions (426 accepted) over 40 set-ups never lifted a slot |
| 3. A rejected change is never applied by itself | **True for the same agent only** (S1) |
| 4. The labels-off project runs with labels off on every port | See "Checks" |

Cases the brief names:

- **Stage already `approved`, or a held review outside the current stage:** `canMoveForward` reads the reviews, not the stage's status, so a held review blocks. A passed stage shows as refused or not approved. The random walk covers both.
- **Two held slots in one stage:** each refuses its own holder, and the stage cannot move on.
- **Held slot missing from the new run:** was lost (S2).
- **Superseded proposal:** it carries no decision, so the earlier rejection still counts.
- **Rejection then approval:** the approval counts, as it should. The order was taken from when proposals were made, not decided (S1).
- **Readiness and RAG** do not read runs or reviews. Slides and the by-role screen show the state as held in the run.

## Must fix

None.

## Should fix (all fixed here)

**S1. A rejection covered only the agent that was rejected, and used the wrong order.** `startRun` in `lib/store/actions.ts` matched on agent and change. With the rejected proposal under another agent's name, the same change came back as `auto-applied`. The person refused the change, not the agent (build packet 16-17, 5.5 and case C23). It also took the proposal made last, not the decision made last, so an old proposal rejected after a newer one was approved did not count. No agent reaches this today: only outcome mapping sets `outcomeId`, and only RAID quality sets `mitigationDue`. Fixed: the change alone is matched, and the order is that of `approvals`.

**S2. A held slot, or its `held` mark, was lost if a changed run left it out.** `keepHeld` looked only at slots in the new run. Without the mark, the seat holder could decide the review next. No action does this today. The function is the one guard, and 16.4 will reuse the idea on the server. Fixed: the slot goes back in its place, and the mark stays.

**S3. Whoever waited behind a held review was sent to the wrong person.** The gate said "Waiting on the In-Business Risk Lead (Jordan Ellis) to name the obligations that apply". That person cannot act. The Product Manager reading it is the one who can release the hold. The reason for not moving forward had the same fault. Fixed in `waitingOnSentence` and `canMoveForward`: "The In-Business Risk Lead review is held. The Product Manager or the product owner must release it first."

**S4. The Approvals screen listed a held review as "Confirm as In-Business Risk Lead (Jordan Ellis)".** The reason stood under it, and there was no button, but the heading asked for the act that is refused. Fixed: "The In-Business Risk Lead review is blocked". An empty seat now reads the same way.

## Minor (not changed)

- **N1.** The mark says "Held: ask the product owner", and the reason beside it says "The Product Manager or the product owner". Packet 6.4 sets the first text, before decision 21. Both are true, but the stage drawer shows only the first. Suggested: "Held: ask the Product Manager or the product owner".
- **N2.** A held review is in no list on the by-role screen. It is not waiting on its seat, so that is right for the seat holder, but nothing there tells the Product Manager that a hold waits for release. The Approvals screen does. Best added with the Release button (build packet 16-17, 5.5).
- **N3.** The stage agent's audit line says "reviews requested" even when a held review was left as it was.
- **N4.** A held work product that is drafted can get a new draft reference from the stage agent. Its state does not improve, so 6.4 is met. Build packet 5.5 is stricter ("put back as it was"), and 16.4 should pick one.
- **N5.** The commit message of `bf77140` speaks of a database test. The comment in `vitest.config.ts` names the estate scan, which is the accurate one.

## Is refusing "return" on a held review right?

**Yes, keep it.** Nothing is lost while the hold stands: the stage cannot move forward, and any named person can still move the work back with a reason, which is recorded. A return made in Jira also still counts, because the sync shows the lower of Jira's state and the held one. A return in the app would put a new decision and a name on a slot whose history is incomplete. The cost is that somebody who wants to refuse has to ask for a release first, or refuse in Jira. The refusal sentence does not mention either way out. This is a product decision, so it is listed as a question for the product owner.

## Does the wording give anything away?

No. The sentences say that a review is held and who can release it. They name no issue and give no cause. Somebody without the seat is told only that the seat is not theirs. The audit entry holds the same sentence and the code `slot-held`.

## The longer limit

Acceptable. The limit goes from 20 to 60 seconds for tests that set none of their own. Eight section test files already set 60 seconds or more. The two tests that measure speed compare a measured time, so they are as strict as before. The cost is that a hung test is reported 40 seconds later.

## Code written in this review

Please have it checked: I wrote it, so I cannot review it.

- `lib/store/actions.ts`: `lastDecided` in `startRun`.
- `lib/agents/workflow.ts`: `keepHeldSlots`, used by `keepHeld`.
- `lib/agents/governance.ts`: `waitingOnSentence`.
- `lib/engine/pdlc.ts`: `HOLD_RELEASERS`, `held` on `outstandingReviews`, the sentence in `canMoveForward`.
- `components/agents/ApprovalsScreen.tsx`: the heading of a blocked review.
- Tests: 7 new. Six are in `lib/agents/held.test.ts` (one is the random walk, 600 actions). One is in `components/workflow/held-review.test.tsx`, whose `mount` helper now takes the screen to show. No existing check was removed.

## Breaks

Each is one line, run against the two held test files, then restored. Every one failed at least one test.

| Break | Tests failed |
|---|---|
| Held check removed from `checkReviewDecision` | 4 |
| `keepHeld` removed from `withRun` | 4 |
| `holderBlocked` not set for a held review | 3 |
| A rejected change no longer waits | 3 |
| Rejection counts for the same agent only | 1 |
| Order of proposals instead of decisions | 1 |
| Missing held slot not put back | 1 |
| Put back at the end, not in its place | 1 |
| Lost mark not restored | 1 |
| Held left out of the waiting sentence | 1 |
| Held left out of the forward sentence | 1 |
| Approvals heading as before | 1 |
| Rank check skipped for work products | 3 |
| Rank check skipped for reviews | 3 |
| Labels-off state names port 4173 again, run on port 4387 | 1 (`e2e/labels-project.spec.ts`, labels-off project: expected `off`, received `on`) |

## Checks

On `5cb1c63`, which holds the code of this review:

- Typecheck and lint: clean.
- Full unit suite with the database `rev_heldr`, `--maxWorkers=3`: 158 files passed, 3,227 tests passed, 2 skipped, in 8 minutes 6 seconds.
- All browser tests of `playwright.config.ts` on port 4387, with a fresh build and system Chrome: 212 passed in 3.6 minutes. That is both projects, so the whole labels-off pass ran on a port other than 4173 with the labels off.
- The labels test reads `data-labels` on the page itself, in both projects, and fails when the stored state names another port. That the setting hides the labels is tested in `labels.spec.ts`.

Not run: the section and previews-off browser suites (`e2e:sections`, `e2e:previews-off`), and the browser suite on a database build (`e2e:db`). No browser test shows a held review, because the made-up book has none. The screens are tested in jsdom.
