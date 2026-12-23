# Review: fixes to 08.4 and 08.5, and task 08.6 (scores, classes, gaps, maps)

Reviewed by a separate Opus instance on 23 December 2026, on `build/08.6` at `ede9ebb`. I built none of this work. I ran everything myself, wrote my own probes against the sample estate through the real client, transport, database (`rev_085`) and `assess`, and made deliberate breaks. Every file was restored, and `git status` was clean before this file was written. No real Jira site was called.

Paths are under `C:/dev/work-showcase/_build/08.6/prototypes/delivery-intelligence/`. Line numbers are at `ede9ebb`.

## Verdicts

| Part | Verdict |
|---|---|
| (a) Fixes `0454721`, `dc23a93` | **Ready.** M1 to M4, S1 to S3, S5 and R1 to R3 hold under my probes. S4 is only partly fixed (should fix a1) |
| (b) 08.6, `d04d874`, `fccafb7` | **Ready once three should-fix items are fixed.** No must-fix item. Scores, classes, gaps and maps agree with packet sections 4 to 6 and with `expected.ts`. No not-read part led to any class but Not assessed or Incompatible. `reassess` needs no scan |

## What I ran

- **Whole suite, with the database: 104 files, 2,030 tests, all passed** (179 s, `--maxWorkers=4`). `fccafb7` does fix the guard test. Typecheck and lint pass. The build was not run.
- About 40 probe scenarios (scripts in my scratchpad, outside the repository). Details are under each part.
- 14 deliberate one-line breaks on 08.6 and the fixes. 12 were caught and 2 missed (see minor b4).
- `expected.ts`: no change since `4a003e1`. The only sample file changed since then is `scan-harness.ts`. `assess.test.ts` compares the stored rows with `EXPECTED_*` directly (classes, reasons, notes, scores, gaps, maps, set-aside counts, warnings, usage, backlog), and builds none of its expected values from the code. It still referees.

## (a) The fixes to 08.4 and 08.5

### Each finding, tried again

| Finding | Probe | Now |
|---|---|---|
| M1, odd workflow | A loop (`GLOBAL`, no `toStatusReference`) in a workflow nobody uses; the same in the used Delivery workflow; an odd team-managed workflow; a team-managed type with no `hierarchyLevel` | `complete` with the usual class counts. The loop in Delivery is read as a loop, not an error. An unknown transition type (`LOOPED`) makes only that workflow not read: its 41 projects are Not assessed. That is right |
| M2, gone after a delta | A full scan stops, MAPLE is created, a delta sees it, the full scan carries on | MAPLE is not gone. It is Not assessed with a `late-project` unit, and the next scan reads it. Breaking the filter (B9) was caught |
| M3, lost lock | (K1) A loses its lock, B carries the run on and stops on its budget. (K2) B completes | A returns `partial`, `lock-lost`, and writes nothing more. B's run keeps its own state: `partial`/budget in K1, then the next scan carries it on; `complete` with no errors in K2. Dropping the check before a write (B10) was caught |
| M4, pool crash | Every backend of `rev_085` killed while a scan waited on Jira | No crash, and no address printed. The scan returned `lock-lost`. The run row stayed `running`, because it could not be closed, and the next scan carried it on to `complete` |
| S1, short list | 10 of 60 projects with `isLast: true`, with and without `total` | `partial`, `OddAnswer`, nothing marked gone |
| S2, empty answers | Empty issue type scheme mapping, field scheme fields, field list, link types, screen tabs, project mappings | Every case is not read and Not assessed. Empty contexts are not: see should fix a2 |
| S3, delta | UMBEL unlisted in a delta | It keeps its configuration (`cfg-ae87`, with its partner) and its class |
| S4, all refused | All six scheme lists 403 | `failed`, and the good scan stays current. One kind refused: see should fix a1 |
| S5, database fault | Covered by M4. Breaking `isDatabaseFault` (B11) was caught | `partial` |
| R1 to R3 | Unit tests, and B13 on R2 | Fixed. B13 was caught |

### The fixer's decisions

- **A lost lock ends `partial` and leaves the run alone: agree.** The run belongs to whoever holds the lock. K1 and K2 show the run that took over keeps its own state, and nothing is lost. One small window is left: the lock is checked at the start of each transaction, on another connection than the one holding it. A takeover between that check and the commit could still let one transaction through (minor a3).
- **A database fault ends `partial`: agree.** What was saved is valid, and the 08, 40 and 57 classes are faults outside our code. A unique violation (23505) staying `failed` is right. When even closing fails, the row stays `running` and is carried on, as M4 shows.
- **A 401 when carrying on stays `failed`: agree.** It is the packet's rule.

### Should fix

**a1. A scan in which one whole kind of scheme was refused still becomes the current view.**
`lib/estate/scan.ts:661-664` fails a scan only when none of the four kinds was read.
- Input: after a good scan, `GET /workflowscheme/project` answers 403.
- Result: `complete`. 51 projects are Not assessed and 9 Incompatible, and this scan replaces the good one as current.
- Fix: fail, or end `partial`, when any one of the four assignment kinds was refused for every company-managed project. Otherwise one lost permission blanks the view, which S4 meant to prevent.

**a2. Contexts that the project mapping names but the context list leaves out are read as "no context".**
`lib/estate/scan.ts:730-757`. The check runs one way only: a listed context that no mapping places is odd, but a mapping entry for an unlisted context is ignored.
- Input: `/field/{id}/context` returns an empty page while `projectmapping` still names its contexts.
- Result: `complete`. 47 projects are Remediable, with "missing context" gaps on every field.
- Fix: treat any context id in `projectmapping` or `issuetypemapping` that is not in the context list as `OddAnswer`, which makes that field not read. When all three lists are empty, a field with no context is real, and Remediable is right.

### Minor

- **a3.** The lock check and the write share a transaction but not the lock's connection. See the decision above. A check with `pg_try_advisory_xact_lock` on a second key, or writes on the lock connection, would close the window.

## (b) 08.6 against packet 08, sections 4, 5, 6 and 11

### Not read never becomes another class

- I injected 15 single faults, picked at random from every GET the scan sends plus the count POST, as 403, 404 or 500: project mappings, issue type mappings, contexts, options, screens, tabs, workflow schemes, field schemes, and the counts.
- For each project I checked three things:
  - If the loader named a not-read part, or there was a `counts` or `late-project` unit, or the issue count was null, the class was Not assessed, unless `incompatibleReasons` fires on facts that were read.
  - Otherwise, the class was neither Not assessed nor Incompatible.
- **Violations: 0.** The S2 empty-answer probes gave the same result. A not-read usage count leaves the class alone and reports "not measured", as section 4 says.
- Breaking the not-read rule (B1) was caught.

### `reassess` needs no scan

- An approval of H's suggestion (`Deliverable ID -> Deliverable IDs`, similar) was inserted.
- `reassess(db, runId)` then sent no requests and made JASMINE Mappable. The counts went to remediable 20 and mappable 9, as `assess.test.ts` expects.
- It refuses a scan that is not complete.

### The builder's doubts

1. **An extra status where global transitions are allowed makes a configuration Mappable.** This follows the packet as written: section 4 gives such a status 0.75, the score of an absorbed difference, and section 6 makes "every difference absorbed, at least one" Mappable. My probe (`Parked` added to Epic, Task, Spike and Sub-task) gives workflows 147 of 148 and Mappable. Keep it, and have the packet say so in section 6. The reason text is wrong for it, though (minor b2).
2. **Approvals lapse when a configuration vanishes only because its projects were not read: disagree.** See should fix b1.
3. **Notes stored in `reasons` with a `note:` prefix: agree.** Codes cannot clash with `ClassReason`, and no schema change was needed. 08.7 must filter on the prefix, and the build report says so.
4. **One field's different problems are separate gaps: agree.** Section 10 sends them to different things: the field scheme, the context, the screen. The field still scores one item, its lowest, as section 4 says.

### Should fix

**b1. An approval lapses for good when its configuration is only not read for one scan.**
`lib/estate/assess.ts:203-209`.
- Input: H's map is approved. A scan then gets 403 on H's workflow scheme, so JASMINE and KALE are Not assessed. The next scan reads everything again.
- Result: the map gets `lapsedAt` in the 403 scan. In the good scan H is back with the same fingerprint, and Remediable. The person's approval is gone.
- Section 7 says approved maps lapse when the fingerprint *changes*. Not reading a configuration is not a change.
- Fix: lapse a map only when its fingerprint is missing and none of the projects last seen in it is now not read, gone, unlisted or late. Simpler: lapse only fingerprints whose projects were all resolved into other fingerprints.

**b2. One approval the scorer was not offered stops every scan of the site.**
`lib/estate/score.ts:88` takes an approved candidate from all of the configuration's names. `:321` then throws when that candidate has no workflow.
- Input: in a configuration that lacks Bug, approve Bug -> `Customer Request` (a type outside the template, so it has no resolved workflow).
- Result: `The resolved configuration has no workflow for Customer Request.` In `assess` this is not a `JiraError`, so every later scan of the site ends `failed` ("unexpected"), and `reassess` throws too.
- Section 5 says only a listed candidate can be approved. Nothing enforces it before 08.7 writes rows.
- Fix: honour an approval only when its candidate is one this configuration's matching lists (the suggestions). Ignore any other, and add a warning. Never throw from scoring on data from people.

**b3. Usage counts issue types the field scheme does not give the field.**
`lib/estate/usage.ts:38`.
- Input: E46-like, where the field scheme limits Risk Tier to Epic.
- Result: usage is still counted on all nine of Risk Tier's template types. Issues of types without the field cannot have it filled, so a low-usage gap appears beside the association gap, about the same cause.
- Fix: leave out types not in `schemeTypes` when it is not null.

### Minor

- **b2 (minor).** The reason text for `differences-absorbed` is "Every difference is absorbed by a map." (`classify.ts:91`). A configuration that is Mappable only by an extra status needs no map. Reword it as "Every difference is absorbed, and no Jira change is needed".
- **b4.** Two breaks were missed:
  - Letting a global transition satisfy required transitions where the template forbids globals (`score.ts`, `(!template.noGlobalTransitions && globalTo.has(to))`). No test has a global transition to a status whose required transition is missing. The class does not change, because the global transition is itself wrong, but the workflow score does. A unit test would catch it.
  - `reassess` with `lapse: true` is equal in every test, since its fingerprints never change. That break is harmless.
- **b5.** After an approval, `reassess` can make a new usage field present, such as a similar Deliverable ID. Its usage stays unmeasured until the next scan, because nothing was counted. Say so on the screen, or have 08.7 offer a scan.

### Things that held

- Item rules:
  - Absent required types are one gap and are skipped elsewhere. Optional types are noted.
  - Hierarchy is scored only for present types.
  - A field scores its lowest part. Options are checked only with the right kind, and an empty template list accepts any.
  - Duplicates are wrong, ambiguity absorbs nothing, and exact names are claimed first.
  - Wrong-category statuses score 0 and their transitions still count. Transitions touching a missing status are skipped.
  - The links rule checks name and words together.
  - The screens rule counts only fields people write.
  - Percentages round down. Breaking that (B8) was caught.
- Classes:
  - Incompatible comes first, and only on facts that were read.
  - Count mismatch and an unread count give Not assessed.
  - Extra-type issues make a Conformant project Mappable (B2 caught) and are added as a reason otherwise.
- Gaps: one problem is one gap across issue types (B6 caught). Targets per project, E28's shared row, and stable positions all hold.
- Usage: 49 of 100 is a gap and 50 of 100 is none (B7 caught).
- Lapsing on a full or delta scan works (B5 caught). A `--project` scan does not lapse maps.
