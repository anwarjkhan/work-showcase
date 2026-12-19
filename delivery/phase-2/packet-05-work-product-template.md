# Work packet 05: template 0.3.0 with the Work Product issue type

| | |
|---|---|
| Stage | 2 in the platform extensions plan's build order |
| Designed by | Opus (orchestrator) |
| Build model | 05.1 Opus; 05.2 Sonnet, after 05.1 |
| Review | A fresh Opus instance that did not build either part |
| App folder | `prototypes/delivery-intelligence` |
| Depends on | Nothing. Task 11.5 (reading work products into the app) comes later and is not part of this packet |

## 1. Goal

Give work products a home in Jira (decision 14, 19 December 2026). Each PDLC stage expects named work products, listed in `lib/config/pdlc.ts`. Each one becomes its own Jira issue under its Tech Deliverable, with an owner and a status, linking to the document where it lives.

## 2. The design (fixed)

**Issue type.** id `work-product`, name `Work Product`, level 0, not standard, parent `tech-deliverable` only, `mapsTo` `PdlcWorkProductState`. It is not delivery work: keep it out of `WORK_ITEM_TYPES` and `STORY_LEVEL_WORK`.

**Fields.** Two new ones, both written by people, both only on `work-product`:

| Key | Name | Kind | Notes |
|---|---|---|---|
| `workProductType` | Work Product Type | select | Options are the work product labels from `PDLC_STAGES`, in stage order, built from that config and never typed out. Maps to `PdlcWorkProductState.id` |
| `documentLink` | Document Link | `url`, a new field kind | Web address of the document, board or repository. Maps to `PdlcWorkProductState.ref` |

- New field kind `url`: schema key `com.atlassian.jira.plugin.system.customfieldtypes:url`, label `URL`.
- **No PDLC Stage field on this type.** The type already decides the stage, so a second field could only contradict it. The guide says which stage each option belongs to. A test proves every work product id and label is unique across the stages; if one ever repeats, this design has to change.
- The owner is the built-in Assignee.

**Workflow.** id `work-product`, name `Work Product`, no global transitions:

| Status | Category | Reads as |
|---|---|---|
| To do | to-do | `missing` |
| Drafted | in-progress | `drafted` |
| Complete | done | `complete` |

| Transition | From | To | Rule |
|---|---|---|---|
| Draft | To do | Drafted | none |
| Complete | Drafted | Complete | Validator. Fields required: Assignee and Document Link |
| Reopen | Complete | Drafted | none |

Create rule, a validator: field required, Work Product Type.

**Left out on purpose.** No automation and no new gate: the PDLC gate stays with the Core Four reviews. People create the issues. An expected product with no issue reads as missing, which is true.

**Sandbox tests.** Add T18 (create without a type: refused), T19 (complete without a link: refused) and T20 (no direct move from To do to Complete).

**Version.** `0.3.0`. Add a line to `SPEC_CHANGES`.

## 3. Task 05.1 (Opus)

1. Change `lib/jira/template.ts` as above.
2. Keep the sync working. `lib/config/jira.ts` treats every template field as required, so the merged field tests fail until the sample sites have the new fields. Add both to `lib/sync/jira/fixtures/fields.json` and `fields-site-b.json`, with ids unused in either file and the same shape as their neighbours. Do not relax `isRequiredField` or any test.
3. In `lib/jira/guide.ts`: show which stage each Work Product Type option belongs to, and check that any hard-coded sentence about Evidence is still true. Regenerate with `npm run jira:template -- guide`; never edit the output by hand.
4. Add template tests: the options equal the config in order; ids and labels are unique across stages; the type is not counted as delivery work; the three statuses, the transitions and the link rule are as above.

Do not change the fixture issues, the normaliser, `lib/types.ts` or the database schema.

## 4. Task 05.2 (Sonnet)

1. Verifier tests for the new type, the `url` field kind (wrong kind fails) and the workflow (a To do to Complete shortcut fails).
2. Run the real `verify` command on a sample export folder built in a temporary directory: a site matching 0.3.0 exits 0, and a site still on 0.2.0 exits 1 and names the missing type and both fields.
3. Update the issue type, field and workflow tables in the Jira Cloud data model spec, the Jira template line in `DESIGN.md`, and the template version in `delivery/phase-2/plan.md`.

## 5. Done when

`npm test`, `npm run typecheck`, `npm run lint` and `npm run build` pass (typecheck and build never together), and regenerating the guide changes nothing. The Jira admin's agreement and the real sandbox check come in step B, at the firm.

## 6. Rules for the builder

- Work only in your own worktree and commit only to its branch. Never push.
- Never call a Jira site. No real hostnames, ids, emails or tokens in any file.
- Never weaken a test to make it pass. If this packet is wrong or unclear, say so in your report.
- Run vitest from a path with a capital drive letter (`/C/dev/...`).
- Your report lists what changed, each command with its result, and anything you were unsure of.
