# Review of the normaliser (09.7, 09.8), and the fixes needed

Reviewed at `cf6811f` by an Opus agent that did not build it: 92 probes, 300 random orders and 53 deliberate breaks. The output does not depend on input order. The changed test counts were justified. **It must not read real Jira data until the must-fix rows are done:** some missing values still read as good news.

Paths are under `lib/sync/jira/normalise/` unless shown. "Report" means an error or finding that names the issue. Decisions by the orchestrator are in the last column.

## Must fix

| # | Where | Problem | Required result |
|---|---|---|---|
| M1 | `records.ts`, case N73, `lib/engine/acceptance.ts` | An outcome with no usable weight becomes 0, so acceptance can read 100% while it is open | Store null. Weighted acceptance is "not computable: n outcomes have no weight". Negative or non-number weights are `out-of-range` and null. A typed 0 stays 0. Correct N73 |
| M2 | `records.ts` | An outcome with no status, or an unknown one, vanishes with its criteria, and acceptance reads 100% | Keep the outcome and its criteria, status null ("not recorded"), and report it. It never counts as accepted |
| M3 | `pdlc.ts` | A review approved by automation, an agent or with no history shows as approved | `approved` or `returned` only with a named person's decision behind it. Otherwise `pending`, and report it |
| M4 | `records.ts` | A blocked dependency with a resolution date counts as delivered | `deliveredOn` only when the status is delivered. Report a resolution date on any other |
| M5 | `work.ts`, `context.ts`, convention C4 | No known pod means London | No hub row. Dependency hubs and a person's hub may be empty. The Global screen's "unassigned" list shows them. Correct C4 |
| M6 | `work.ts` | When the first of two deliverables with one id cannot be staged, the second silently takes its id and Epics | Claim the id before the stage is worked out. Report the duplicate every time |
| M7 | `records.ts` | Evidence can join two deliverables, or move to another one when its parent was not written | The parent wins. A conflicting link is dropped and reported. If the parent was not written, C7 applies |
| M8 | Several | One odd issue can throw, or make the database refuse the run | Guard each issue: report it and go on. Cut text by whole characters. An unknown status category becomes to-do **and is reported** |
| M9 | `context.ts`, `work.ts` | An issue of an unknown type is dropped with no trace | Match names in any case. Accept "Subtask". Count and report each type the sync does not know, once for each type and project, with the number of issues. Add this to C1 |

## Should fix

| # | Required result |
|---|---|
| S10 | Rich text keeps cells, rows, list items and inner blocks apart, and prints the text of mentions, dates, links, emoji and status labels |
| S11 | Evidence with no Observed At and a milestone with no date are **kept**, date null and shown as "date not recorded", and reported. Evidence without a date never counts as current or passing; a failing one still counts as failing. A Missed milestone still counts as missed. A RAID item with no kind is kept as a risk and reported |
| S12 | An outcome's old keys are looked up in every run, so a typed Outcome ID still works on the second run. A dead reference is reported |
| S13 | Opening a new review issue clears the earlier decision, so DQ7 works in a second round |
| S14 | One DQ4 for a loop that runs through an Epic |
| S15 | A finding when the history ends at another stage than the issue. A stage's start date is right when the first change came from an unmapped status |
| S16 | Report extra links that are not used, a dependency from a deliverable to itself (and drop it), and links outside the scope. A milestone whose links are all outside says so |
| S17 | `recordCount` counts only records that come from a Jira issue |
| S20 | Error values hold an account id, never a name or email |
| S22 | A review with no role is `missing-required` |
| S25 | Report these too: a seat or Human Reviewer held by a bot; a sprint not in the boards read; a deliverable whose parent is a Theme or outside the scope; an Agent ID with no Assignee Type; an empty summary |

Left as they are: dates follow UTC (19); the middle stage after a return over two stages (21).

## Tests

Strengthen the cases the review called weak: N33, N40, N65, N70, C14, C16 and C20. Then add a test for each line the review could break unnoticed:

- `context.ts`: the three bot checks, a bad issue removed from the index, a bad history date
- `records.ts`: errors for a missing Outcome Status, RAID Kind, PDLC Stage and bad Observed At; equal-date limits; `deliveredOn`; evidence through an outcome; milestone Met and Missed; recorded-by; mitigation date; RAID status
- `work.ts`: lead hub, outside-scope check, Outcome ID key change, loop guard, Initiative check
- `pdlc.ts`: review reset, bot decision error, newest-review sort, advice without a mode, unmapped review, recording a decision for DQ7

## Screens

Every value that can now be empty must be shown in words on each screen, slide, agent text and export that uses it, as in [missing values](../wp11/missing-values.md). Update that file. The complete sample book must give exactly the same results as before. Records the sync could not use are counted beside the freshness label (task 12.3).
