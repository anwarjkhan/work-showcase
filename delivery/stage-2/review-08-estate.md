# Review: estate tables, sample estate and shared request code (08.2, 08.3, part of 08.4)

Reviewed by a separate Opus instance on 20 December 2026, on `7c91969`. It wrote its own crawler and scorer from the packet, read only the sample's raw replies, and compared the result with the hand-worked file. It tried 34 deliberate breaks; 13 went unnoticed.

**Verdicts:** tables pass with fixes; sample estate fails until 1 to 3 are fixed; shared request code passes.

The fixes were made by the orchestrator, who also built the tables and the request code. They need a short second look by someone else before 08.5 relies on them.

| # | Finding | What was done |
|---|---|---|
| 1 | Configuration N could not be told from A in the raw replies: two global contexts for Risk Tier | Fixed. N has its own context. A test now describes every project from the raw replies alone and finds 16 configurations |
| 2 | Removing one project gave 44 others a new id, and left another project on the old one | Fixed. An id comes from what the record is, not its place in a list. Tested for eight variations |
| 3 | Workflow statuses came only with an undocumented option | Fixed. They always come, and the option is refused |
| 4 | A map could not be held for a link type or an issue type | Fixed |
| 5 | The fix backlog could not name a screen or a field context | Fixed. New table `gap_target`: each thing to change and the projects on it |
| 6 | A delta that ran during a long full scan would hide the full scan | Fixed. The scan that finished last is current |
| 7 | An old scan could not be deleted once a delta was based on it | Fixed. The delta stays, with no base |
| 8 | A status map was tied to a workflow, though two issue types can differ | Fixed. It is tied to an issue type |
| 9 | The sample did not answer at the address the real client calls, and hid its own refusals | Fixed. It answers there, and `assertNoneRefused()` shows refusals |
| 10 | Five reply shapes differed from the documentation | Fixed, and checked against Atlassian's public API file |
| 11 | E15 did not test calendar dates | Fixed. BEECH is now 365 dates but more than 365 x 24 hours before the scan |
| 12 | E25 left some lists in order | Fixed |
| 13 | D has two faults but E28 described one | Kept, and stated: the gaps on one thing share a backlog row |
| 14 | Wrong ids and wrong expected figures went unnoticed | Fixed. Usage, totals, items, maps and backlog targets are checked against the data |
| 15, 16 | `beforeRequest` is not awaited; a missing score row means "not read" | Said in the code |
| 17 | MINT and NETTLE had a field filled where it has no context | Fixed. Not measured |
| 18 | GENTIAN's 403 is not a documented reply | Kept, and said so in `sample-estate.md` |
| 19 | Backlog row 6 is one of two right fixes | The packet now says which context to name |
| 20 | Gaps in the expected file were free text | Fixed. Each has the item and issue types as the table holds them |

All five suggested packet changes were accepted: global contexts as a fallback only; a site warning for duplicate field names; fields limited to some issue types (new case E46); dimensions with nothing to score; approving listed candidates only.

**The duplicate-name warning matters beyond the sample.** The sync refuses a template field name that two fields on the site share. One stray field with the same name would stop the sync for every project, so the scan now reports it.

After the fixes, 25 deliberate breaks were tried, covering those the reviewer said went unnoticed. All 25 were caught, one of them only after another test was added. A test for calling the request hook before sign-in was added too.

**Not checked:** any real Jira site. Atlassian's public pages say a project can be in only one context of a field, with a newer notice about several that could not be retrieved. The packet's rule is right either way.
