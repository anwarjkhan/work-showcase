# Sample Jira payloads (fixture book)

Every payload is written from the public Jira Cloud REST v3 and Agile v1 response shapes. No Jira site was called. Every name, email, account id and host is invented (`example.com`).

| File | Endpoint it mimics |
|---|---|
| `fields.json` | `GET /rest/api/3/field` (site A: has `Story Points` and `Story point estimate`, a decoy `Deliverable Id`, and `security`, the issue security level, so the run can check for it: 13.1) |
| `fields-site-b.json` | Same, site B: `Story Points` only (N07), and `security` |
| `statuses.json` | `GET /rest/api/3/status` (every workflow status, plus `Parked` which is in no workflow) |
| `search-page-1.json`, `search-page-2.json` | `POST /rest/api/3/search/jql`, joined by `nextPageToken` |
| `changelogs.json` | `POST /rest/api/3/changelog/bulkfetch`; the file holds `pages`, two responses |
| `sprints.json` | `GET /rest/agile/1.0/board/42/sprint` |
| `users.json` | `GET /rest/api/3/user/bulk`; the file holds `request.accountId` (what was asked for) and `response` (what came back) |
| `directory.json` | Not Jira: the directory the normaliser is given (hubs, people, pods, agent identities) |

## The book

Project `DEMO`. Jira id of `DEMO-n` is `20000 + n`. `index.ts` loads every file with types from `../types.ts`.

| Keys | Holds |
|---|---|
| DEMO-1, DEMO-2 | Theme and Initiative |
| DEMO-3 to DEMO-8 | Tech Deliverables. DEMO-3 is TD-1001 (main), DEMO-4 is TD-1002 (partner, no Initiative), DEMO-5 duplicates TD-1001, DEMO-6 and DEMO-7 carry a bad and a missing Deliverable ID, DEMO-8 is TD-1005 (the clean run for N50) |
| DEMO-10 to DEMO-13 | Epics |
| DEMO-20 to DEMO-39, DEMO-51 to DEMO-55 | Stories (and DEMO-21, a sub-task) |
| DEMO-40 to DEMO-42, DEMO-43 to DEMO-48 | Outcomes and their Acceptance Criteria |
| DEMO-60 to DEMO-67 | PDLC Reviews |
| DEMO-80 to DEMO-83 | Evidence |
| DEMO-90 to DEMO-92 | RAID |
| DEMO-100, DEMO-101 | Dependencies |
| DEMO-110, DEMO-111 | Milestones |

Page 1 of the search holds DEMO-1 to DEMO-49, page 2 holds DEMO-51 and above (and the older copy of DEMO-36, N42).

## Case coverage

| Case | Oddity | Fixture file | Issue or entry |
|---|---|---|---|
| N01 | Deliverable ID with spaces | search-page-1.json | DEMO-3 (Deliverable ID `" TD-1001 "`) |
| N02 | Deliverable ID in lower case | search-page-1.json | DEMO-6 (`td-1004`) |
| N03 | No Deliverable ID | search-page-1.json | DEMO-7 |
| N04 | Risk Tier option `Tier 4` | search-page-1.json | DEMO-27 |
| N05 | Select as `{ value, id }`, and as null | search-page-1.json | DEMO-20 (T3); DEMO-28 (null) |
| N06 | Pod with no directory entry | search-page-1.json | DEMO-26 (`Pod Zeta`) |
| N07 | `Story Points` against `Story point estimate` | fields.json, fields-site-b.json, search-page-1.json | DEMO-20 carries both fields (estimate 3, Story Points 5). Site A has both fields, site B only `Story Points` |
| N08 | Points 0, 2.5 and -1 | search-page-1.json | DEMO-23 (0); DEMO-22 (2.5); DEMO-24 (-1) |
| N09 | Agent ID `Code-Bot` | search-page-1.json | DEMO-29 |
| N10 | Due date `2026-02-30` | search-page-1.json | DEMO-25 |
| N11 | Observed At with a +0100 offset | search-page-2.json | DEMO-82 |
| N12 | 300-character summary with emoji and line break | search-page-2.json | DEMO-55 |
| N13 | Labels `b, a, a` | search-page-1.json | DEMO-20 |
| N14 | RAG Commentary as ADF: two paragraphs and a bullet list | search-page-1.json | DEMO-3 |
| N20 | Two Epics for one Tech Deliverable | search-page-1.json | DEMO-10, DEMO-11 carry `TD-1001` |
| N21 | Second Tech Deliverable claims `TD-1001` | search-page-1.json | DEMO-3 (first by jira id) and DEMO-5 (duplicate); Epics DEMO-10 and DEMO-11 also carry the id |
| N22 | Epic carries an id no deliverable has | search-page-1.json | DEMO-13 (`TD-9999`) |
| N23 | Sub-task under story under Epic | search-page-1.json | DEMO-21 under DEMO-20 under DEMO-10 |
| N24 | Story under an Epic that is not in scope | search-page-2.json | DEMO-51 (parent `OTHER-5`) |
| N25 | Story with no parent | search-page-2.json | DEMO-52 |
| N26 | Two issues that are each other's parent | search-page-2.json | DEMO-53 and DEMO-54 |
| N27 | Epic under Initiative under Theme | search-page-1.json | DEMO-1 (Theme), DEMO-2 (Initiative), DEMO-3 and DEMO-10 to DEMO-13 under it |
| N28 | Tech Deliverable with no Initiative | search-page-1.json | DEMO-4 |
| N30 | Assignee Type `agent` with a matching Agent ID | search-page-1.json | DEMO-30 |
| N31 | Assignee Type empty, `app` account in the register | search-page-1.json | DEMO-31 |
| N32 | Assignee Type empty, `atlassian` account | search-page-1.json | DEMO-32 |
| N33 | Assignee Type `human` on an `app` account | search-page-1.json | DEMO-33 |
| N34 | Assignee Type `agent`, no Agent ID, unregistered `app` account | search-page-1.json | DEMO-34 |
| N35 | Agent-assigned story with no Human Reviewer | search-page-1.json | DEMO-35 |
| N36 | Unassigned story | search-page-1.json | DEMO-36 |
| N37 | Accepted By is an `app` account | search-page-1.json, changelogs.json | DEMO-47; history 73040 |
| N38 | Account that `/user/bulk` does not return | search-page-1.json, users.json | DEMO-38 (assignee `5b10ac8d82e05b22cc7d4ef1`, listed in `request.accountId` and absent from `response.values`) |
| N39 | Directory name differs from the Jira display name | search-page-1.json, users.json, directory.json | DEMO-39 (assignee Ada: Jira `Ada E. (Contractor)`, directory `Ada Example`) |
| N40 | Key change between two runs | search-page-1.json, search-page-2.json | Built in the test: re-key DEMO-20 (jira id 20020) as `XYZ-3` for run 2. Milestone DEMO-110 and evidence DEMO-80, DEMO-81 and DEMO-82 point at it |
| N41 | Reconcile run carries `inScopeJiraIds` | - | No payload: the test varies the run mode |
| N42 | Same issue twice in one input | search-page-1.json, search-page-2.json | DEMO-36: newer copy on page 1 (`updated` 2026-11-10), older copy on page 2 (`updated` 2026-11-01) |
| N50 | Ideation, Design, Risk & control: two forward moves between neighbours | changelogs.json | DEMO-8 (TD-1005): histories 70201 (Ideation to Design) and 70202 (Design to Risk & control), status Risk & control, nothing else odd |
| N51 | Back move with a Return Reason | changelogs.json | DEMO-3 history 70002 |
| N52 | Back move with no Return Reason | changelogs.json | DEMO-3 history 70005 |
| N53 | Ideation straight to Risk & control | changelogs.json | DEMO-4 history 70101 (a later history, 70102, moves it on to Build) |
| N54 | Move by an unregistered automation account | changelogs.json | DEMO-3 history 70007 |
| N55 | Move to a status in no workflow (`Parked`) | statuses.json, changelogs.json | DEMO-3 histories 70011 and 70012 |
| N56 | Status change to `Closed` | changelogs.json | DEMO-4 history 70104 |
| N57 | More than 1000 histories on one issue | - | Generated in the test |
| N58 | Two status changes with one `created` timestamp | changelogs.json | DEMO-3 histories 70013 and 70014 (70014 is listed first in the file) |
| N59 | Governance Mode set, then changed by someone else | changelogs.json | DEMO-3 histories 70008 (Ada, 3 Mar) and 70009 (Eli, 5 Mar) |
| N60 | Tech Lead seat changed | changelogs.json | DEMO-3 histories 70004 (1 Feb) and 70006 (9 Feb). Risk Lead and the other seats never change |
| N61 | Criterion Open then Accepted | search-page-1.json, changelogs.json | DEMO-43; history 73001 |
| N62 | Criterion Rejected with a reason | search-page-1.json, changelogs.json | DEMO-44; history 73010 |
| N63 | Criterion Accepted with Accepted By empty | search-page-1.json, changelogs.json | DEMO-45 (author is a person, history 73020); DEMO-46 (author is an app account, history 73030) |
| N64 | Review Pending, Returned, Pending, Approved | search-page-2.json, changelogs.json | DEMO-60; histories 71001 to 71003 |
| N65 | Product Manager review decided before a required review | changelogs.json | DEMO-64 (history 71010, 10 Feb) before DEMO-60 (history 71001, 15 Feb); both stage Design |
| N66 | Conditional evidence with no conditions | search-page-2.json | DEMO-80 |
| N67 | Evidence linked to a story and an Outcome | search-page-2.json | DEMO-81 (links to DEMO-20 and DEMO-40) |
| N68 | Evidence with no link and no parent | search-page-2.json | DEMO-83 |
| N69 | RAID of kind `dependency` | search-page-2.json | DEMO-90 |
| N70 | Dependency with `Provides` and `Needs` | search-page-2.json | DEMO-100 (Provides from DEMO-3, Needs from DEMO-4) |
| N71 | Dependency with `Provides` and no `Needs` | search-page-2.json | DEMO-101 |
| N72 | `Delivers` links from an Outcome and two stories | search-page-2.json | DEMO-110 (from DEMO-40, DEMO-20, DEMO-22) |
| N73 | Outcome with no Weight | search-page-1.json | DEMO-42 |
| N80 | Whole payload set, normalised twice | all files | The whole set |
| N81 | Whole payload set, issues shuffled | all files | The whole set |
| N82 | 10,000 stories under 50 Epics | - | Generated in the test |

N41, N57 and N82 need no payload or are generated in their tests. N80 and N81 run over the whole set.
