# Phase 2: normaliser edge cases, as test cases

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator) |
| Used by | Packet 2.3 (the builder writes one test per case, named by its id, before writing the normaliser) and packet 2.1 (the sample payloads cover every case) |
| Review | The Opus reviewer of packet 2.3 checks each case has a test that fails without the code it covers |

The normaliser is a pure function. It takes what the client fetched (issues, changelogs, sprints, users, statuses) plus the site maps and the directory, and returns database rows, data-quality findings and errors. It never calls Jira or the database. So every case below is a unit test over fixture JSON, with no network and no Postgres.

```ts
normaliseJira(input: NormaliserInput): NormaliserOutput   // both types are in lib/sync/jira/normalise/types.ts
buildStatusMap(statuses: JiraStatus[]): StatusMapEntry[]  // lib/sync/jira/normalise/status-map.ts
```

## Conventions every case relies on

- **Ids.** A Jira-sourced entity row has `id = 'jira-' + jiraId` and `jira_id = jiraId`. That makes the id stable when an issue moves project and its key changes. A `work_item` row is still keyed by `key`, as phase 1 decided; case N40 covers the key change.
- **People.** An account id resolves to the `person` whose `account_id` matches. Otherwise the normaliser adds a `person` row with `id = 'acct-' + accountId`, the display name from `/user/bulk`, `roles = []`, `title = ''`, `pod_id = null`, `hub_id = null` (Jira does not say where a person sits; corrected 20 December 2026, M5), `account_id = accountId`, `email = null` and `initials` from the first letters of the first and last words of the name, in capitals (`FU` for Former user, one letter for a one-word name). It logs nothing: a new person is normal. An `app` account is the exception: it never becomes a person, whether or not the agent register knows it (N34).
- **Errors** go to `sync_run.errors`. Each has the shape `{ code, issueKey, field, value, message }`, and `value` is the raw value as Jira sent it, cut to 200 whole characters (never through an emoji). A person in a value is an account id, never a name or an email address (S20). An error never stops the run.
- **Findings** go to `sync_run.findings`. They are data-quality findings, with a `DQ` code below. They are not engine rules R1 to R17: the engine runs on the loaded data in phase 3.
- **Provenance** is `reported` on every row the normaliser writes (evidence, and anything else that carries it).
- **Source** is `jira` on every entity row it writes.
- **Column ownership.** The normaliser never writes `investment_request_id`, `reported_rag` or `reported_at`; those belong to the portfolio feed (packet 2.4). `reported_commentary` and `reported_forecast_end` are always in the output; the writer leaves both columns alone when the feed has a status row for the deliverable (packet 2.3, section 5).

## Conventions the cases leave open

C1 to C22 were settled on 19 December 2026. C23 to C32 were added on 20 December 2026, after the [review of the normaliser](review-2.3-normaliser.md), which also corrected C1, C4, C6, C9, C14, C17, C20 and N73. Each of C1 to C22 has a test named by its id. C23 to C32 are tested under the review finding in brackets (`M8 …`, `S11 …`).

| Id | Convention |
|---|---|
| C1 | **Which issues become `work_item` rows.** Every issue whose type is in the app's `WorkItemType`: Theme, Initiative, Epic, Tech Deliverable, the story-level types, RAID and Sub-task. Outcome, Acceptance Criterion, PDLC Review, Evidence, Dependency and Milestone issues do not. Type names match in any case, and `Subtask` is Sub-task. An issue of a type the sync does not know gives no rows: finding `DQ8` once for each type and project, with the number of issues, which are also counted under `skipped.unknownType` (M9) |
| C2 | **Refs.** `pm_node.ref` and `outcome.ref` are the issue key. `work_item.deliverable_id` is the Deliverable ID as typed, trimmed (the engine matches it to `deliverable.ref`), and `work_item.outcome_id` is the Outcome ID field's issue key (matched to `outcome.ref`). Every other reference to a deliverable, outcome or node is the row id, `jira-…` |
| C3 | **Owner.** The owner of a node, deliverable, Epic or RAID item, and an Outcome's acceptance owner, is the issue's assignee when that is a person, otherwise null. No error. For a deliverable this is a stand-in: its owner will come from PTS once the PTS workbook carries it (decision 18 in the platform extensions plan) |
| C4 | **A deliverable's pod and hubs.** `pod_id` is the pod of its first Epic, by key, that has a known pod. Its hubs are the hubs of its Epics' pods in Epic key order, without repeats, the first being the lead hub. With no known pod, `pod_id` is null and there is no hub row. A dependency takes each deliverable's lead hub, so its hubs can be empty too. Nothing is put in a default hub: an unknown place must not look like a known one (corrected 20 December 2026, M5) |
| C5 | **References are followed by Jira id.** A parent or linked issue is found by its `id`, never by the key inside the reference. Rows read back from `raw` may still hold an old key (N40) |
| C6 | **A value the table cannot do without.** When a NOT NULL column has no usable value and no case gives a fallback (an Evidence item with no Evidence Kind, Evidence Result, Source System or Source Reference), the row is not written. A missing date no longer drops a row: see C24. Error `missing-required` on that field, counted under `skipped.<name>`. Its `work_item` row, when it has one, is still written |
| C7 | **Children of a deliverable that was not written** (its Deliverable ID is bad, missing or a duplicate). Outcomes, RAID items, dependencies, milestones and evidence under it are not written. Error `unresolved-deliverable` on each, on the field `deliverableId`, counted under `skipped`. The same goes for criteria under an Outcome that was not written |
| C8 | **Sprints.** Id `jira-sprint-<id>`. `index` counts from 1 within the calendar year of the start date, by start date and then id. A sprint with no start or end date is not written, and items in it take `sprint_id = null`. An issue in several sprints takes the active one, otherwise the one with the highest id |
| C9 | **PDLC ids and times.** The run's id is the deliverable's row id. A move is `jira-move-<history id>` and a decision `jira-decision-<history id>`. The run starts when the issue was created, in the stage its first status change moved from, or its present stage if it never changed. When the first change came from a status in no workflow, the first stage is entered at the first change to a stage, and has no entry date when there is none (S15) |
| C10 | **Reviews.** Each stage has one `pdlc_review` row per role it requires (`PDLC_STAGES`), in that order. With no PDLC Review issue the state is `not-requested`. The reviewer is the person in that role's seat, or null |
| C11 | **Stage evidence.** Evidence with a PDLC Stage is listed on that stage of its deliverable's run, ordered by Jira id. Work products are not written yet: their issue type arrives with template 0.3.0, and task 11.5 adds their cases. Until then a Work Product issue is skipped: no rows and no error |
| C12 | **A move by a registered agent** (its account is in the agent register) has the actor kind `agent`, with that identity's `agentId` and id |
| C13 | **Positions.** An entity row's `position` is its index in its sorted array. Rows sort by Jira id; people by id; sprints by their number in Jira, so 2 comes before 10; work items by key. Issue keys sort by project, then by number, so `DEMO-9` comes before `DEMO-10` |
| C14 | **Which statuses are checked.** `DQ3` applies only to the workflows in the status map (PDLC, criterion, risk, dependency, milestone, review). Other issues keep the status name and category as Jira sends them, so a team may rename a status safely. A row whose status is not mapped is still written, with the meaning of its workflow's first status (RAID `open`, dependency `by-date`, milestone `planned`, criterion `open`, review `pending`) and the `DQ3` finding. PDLC is the exception: see N55 and C22. An issue whose status category is missing or is not one of Jira's three is `to-do`, with error `missing-required` or `unknown-option` on `statusCategory` (M8) |
| C15 | **A risk or request that is not filled in yet still shows.** A RAID item with no Severity has `severity = null`, and a Dependency with no Need By has `need_by = null` and, under `by-date`, status `on-track`. No error: both are normal in their first status |
| C16 | **Governance advice needs a person and a mode.** When the advice field is set but its changelog names no person, or Governance Mode is empty, the three advice columns are null. Error `missing-required` on `governanceModeAdvice` |
| C17 | **Accepted or rejected with the proof missing.** A criterion accepted with no changelog entry for the move (the last status change must be the one to its present status), or rejected with no reason or by an `app` account, is written as `open`. Error `missing-required` on `acceptedBy` or `rejectionReason`, or `agent-cannot-accept` for the `app` account |
| C18 | **A review returned with no reason** takes N52's constant as its reason. Error `missing-required` on `returnReason` |
| C19 | **Evidence conditions** are kept only when the result is `conditional`; left-over text on a pass is dropped with no error |
| C20 | **Reviews that do not fit.** A PDLC Review for a role its stage does not require is not written: error `unknown-option` on `reviewRole`, counted under `skipped.pdlcReview`. An empty Review Role or PDLC Stage is `missing-required` on that field (S22). Several Review issues for one stage and role (one opens each time a stage is re-entered) become one review: all decisions in time order, the state from the issue created last. When a person returned an older one after a person last changed the newest (or after it was created), the review is `returned`, with finding `DQ11`. An unapproved Review whose role or stage cannot be read may be a new round: the approvals it may replace (its stage or else the present one, its role or else all) are `pending`, with `DQ11`, until a later readable Review decides. Opening a new Review issue, or moving one back to Pending, clears that role's earlier decision, so `DQ7` works in every round (S13) |
| C21 | **Links to rows that were not written** (an Outcome left out by C7) are left out of `milestone_outcome` with no further error |
| C22 | **A Tech Deliverable that is Closed with no history** takes the last stage. One whose present status has no mapping and that has no mapped history has no stage, so C6 applies, with `DQ3` |
| C23 | **An issue that cannot be read** (M8). An entry with no id, key, type or status, or one that fails half way, is reported with error `unreadable` on `issue` and counted under `skipped.unreadable`. None of its rows are written, and the run goes on. Two issues with one key: the one updated last is used, the other gets `duplicate-ref` on `key`. A NUL or half an emoji, which Postgres refuses, becomes `\uFFFD`. Dates outside the years 1 to 9999 are `invalid-date` |
| C24 | **A record with a gap is kept** (S11). Evidence with no usable Observed At has `observed_at = null`, a Milestone with no usable date has `date = null`, and a RAID item with no usable RAID Kind is a `risk`. Error `missing-required`, `invalid-date` or `unknown-option` on that field. An Outcome with no usable Outcome Status is kept with its criteria and `reported_status = null` (M2) |
| C25 | **Evidence belongs to one deliverable** (M7). With a parent, the parent decides; if it was not written, or is outside the scope, C7 applies whatever the links say. Without a parent, the first linked work item by key decides, then the first Outcome. A link into another deliverable is dropped: error `conflicting-link` on `Evidences`, naming the issues |
| C26 | **Links** (S16). A dependency uses the first Tech Deliverable by key at each end, and evidence one work item and one Outcome. Any other link of that type gets error `unused-link`. A link to an issue outside the projects read gets `out-of-scope`; a Milestone whose links are all outside says so. A dependency from a deliverable to itself is not written: `self-dependency` on `Needs` |
| C27 | **A review is decided by a person** (M3). Its state is `approved` or `returned` only when the last status change is the one to its present status and a person made it. Otherwise it is `pending`, with error `missing-required` on `reviewer`. A decision by an `app` account is not a decision, and it replaces an approval before it. It does not replace a return: a review a person returned stays `returned` until a person changes it, with `missing-required` on `reviewer` |
| C28 | **The history and the status disagree** (S15). The history decides the stage (N55). When its last change went somewhere else than the present status, finding `DQ9` names both |
| C29 | **Outcome ID** (S12). A typed key is matched to the Outcomes read now, then to the keys they had before (from their history, which stays known in every run, and from `previousKeys`). An issue that has the key now comes first. No match: the value stays as typed, with error `unresolved-reference` on `outcomeId` |
| C30 | **Delivered on** (M4). `delivered_on` is the resolution date of a dependency that is `delivered`. A resolution date on any other is not used: error `unexpected-value` on `resolutiondate` |
| C31 | **Other gaps that are reported** (S25). A Core Four seat or Human Reviewer that is not a person: `not-a-person`, the field stays empty. A Tech Deliverable whose parent is not an Initiative: `unexpected-parent` or, outside the projects read, `out-of-scope`, on `parent`. A valid Agent ID with no Assignee Type: `missing-required` on `assigneeType`. An empty summary: the constant `(no summary recorded in Jira)`, with `missing-required` on `summary`. A sprint that no board returned: `DQ10` once for each sprint, with the number of issues (one without dates stays silent, C8) |
| C32 | **Records** (S17). `recordCount` is the number of Jira issues that gave at least one row. People, sprints, stages and the other rows made from them do not count |

## Data-quality finding codes

| Code | Raised when |
|---|---|
| `DQ1 epic-claimed-twice` | Two Tech Deliverables' Deliverable IDs both match one Epic's Deliverable ID, or one Deliverable ID is on two Tech Deliverables |
| `DQ2 stage-skip` | A Tech Deliverable's status moved between PDLC stages that are not neighbours |
| `DQ3 unknown-status` | A status id is missing from `status_map` for the issue's workflow |
| `DQ4 parent-cycle` | Following `parent` from an issue comes back to it. One finding for each loop, also when an Epic is in it (S14) |
| `DQ5 orphan` | A story-level item or sub-task has no Epic up its parent chain |
| `DQ6 agent-without-reviewer` | Agent-assigned work has no Human Reviewer (rule R10 will also catch it in phase 3; the finding lets the gate count it now) |
| `DQ7 review-out-of-order` | A PDLC Review decision by the Product Manager comes before a required review of the same stage is decided |
| `DQ12 unknown-type` | Issues have a type the sync does not know. One finding for each type and project, naming the first issue and the number (C1) |
| `DQ9 history-mismatch` | A Tech Deliverable's history ends at another status than the one it has (C28) |
| `DQ11 review-in-doubt` | An older Review issue was returned by a person last, or an unreadable Review may replace approvals (C20) |
| `DQ10 sprint-not-read` | Issues are in a sprint that is on no board the sync reads. One finding for each sprint (C31) |

## The cases

Each case lists what the input holds and what the output must be. "Error `x`" means exactly one error with that code for that issue and field. Where a case says nothing about findings or errors, there must be none.

### A. Field values

| Id | Given | Expect |
|---|---|---|
| N01 | Tech Deliverable with Deliverable ID `" TD-1001 "` (spaces) | `deliverable.ref = 'TD-1001'`, no error |
| N02 | Tech Deliverable with Deliverable ID `td-1001` (lower case) | No `deliverable` row. Error `invalid-pattern` on `deliverableId`. Counted under `skipped.deliverable`. Its `work_item.deliverable_id` keeps the value as typed (C2), which matches no deliverable |
| N03 | Tech Deliverable with no Deliverable ID | No `deliverable` row. Error `missing-required` on `deliverableId`. Its `work_item` row (type `tech-deliverable`) is still written, with `deliverable_id = null` |
| N04 | Risk Tier option whose value is `Tier 4` (an option renamed in the site) | `risk_tier = null`, error `unknown-option` on `riskTier` naming the value |
| N05 | Select field sent as `{ value: 'T3', id: '10021' }` (Jira's normal shape) and, on another issue, as `null` | `'T3'` on the first; `null` on the second with no error, because an empty field is not invalid |
| N06 | Pod option `Pod Zeta` with no pod in the directory | `pod_id = null`, `hub_id = null`, error `unknown-pod` |
| N07 | Story Points under the field name `Story Points` on one site and `Story point estimate` on another (two runs, two field maps) | `points` read from whichever field the map resolved; a site that has both takes `Story point estimate` |
| N08 | Points `0`, points `2.5`, points `-1` | `0` and `2.5` kept. `-1` becomes `null` with error `out-of-range` |
| N09 | Agent ID `Code-Bot` (fails `^[a-z][a-z0-9-]{2,63}$`) | Treated as absent, so a registered `app` assignee then decides (N31), and an unregistered one is N34. Error `invalid-pattern` on `agentId` |
| N10 | Due date `2026-02-30` (Jira will not store it, but a bad import can) | `due = null`, error `invalid-date` |
| N11 | Date-time field `Observed At` as `2026-11-03T10:00:00.000+0100` | `observed_at` is `2026-11-03T09:00:00.000Z`, so stored in UTC |
| N12 | Summary of 300 characters with an emoji and a line break | Stored unchanged; nothing is trimmed except leading and trailing whitespace |
| N13 | Labels `['b', 'a', 'a']` | `labels = ['b', 'a']`: duplicates are dropped and order is kept |
| N14 | Paragraph field (RAG Commentary) sent as Atlassian Document Format with two paragraphs and a bullet list | Plain text: blocks (paragraphs and lists) joined by one blank line, list items as `- ` lines with no blank line between them. No markup survives. Table rows are lines and cells are parted by ` \| `; a list in a list sits under its item; the text of mentions, dates, links, emoji and status labels is printed (S10) |

### B. Hierarchy and joins

| Id | Given | Expect |
|---|---|---|
| N20 | Tech Deliverable TD-1001; Epics E1 and E2 carry Deliverable ID `TD-1001` | Two `deliverable_epic` rows, ordered by Epic key, `position` 0 and 1 |
| N21 | Epic E3 carries Deliverable ID `TD-1001`, and a second Tech Deliverable also carries `TD-1001` | Only the first Tech Deliverable by `jira_id` becomes a `deliverable`. The second gets error `duplicate-ref`. Finding `DQ1` names the two Tech Deliverables' keys and no others. The first keeps its claim on the ID and its Epics even when it was not written (no stage, or a bad date), so the second never takes them in silence (M6) |
| N22 | Epic E4 carries `TD-9999` and no Tech Deliverable has it | No `deliverable_epic` row. E4's `work_item.deliverable_id = 'TD-9999'` (kept so engine rule R14 can report the dangling ID). No error: R14 owns it |
| N23 | Sub-task S under story T under Epic E1 (TD-1001) | `S.epic_key = E1`, `S.parent_key = T`, `T.parent_key = E1`, and both resolve their deliverable through E1. On story-level items and sub-tasks, `work_item.deliverable_id` stays as the Deliverable ID field had it (normally null); the resolved deliverable is used for the outcome, evidence and RAID joins |
| N24 | Story whose parent is an Epic not in scope (another project) | `epic_key` = that Epic's key; the deliverable is unresolved; no finding (out of scope is not an orphan) |
| N25 | Story with no parent | `epic_key = null`, finding `DQ5` |
| N26 | Two issues each listing the other as parent (a corrupt import) | Both written with their `parent_key`, `epic_key = null`, one finding `DQ4` naming both and no `DQ5` for them (a cycle is reported once, as a cycle), and no infinite loop (a test timeout of 1 second proves it) |
| N27 | Epic under an Initiative, and the Initiative under a Theme | `pm_node` rows for the Initiative (`level 'initiative'`) and the Theme. The Theme becomes `level 'programme'` (the model has no theme level; this mapping is in `lib/config/jira.ts` and the review checks it). `deliverable.pm_node_id` is the Tech Deliverable's parent Initiative |
| N28 | Tech Deliverable with no parent Initiative | `pm_node_id = null` (the standalone route). No error |

### C. Assignees, agents and people

| Id | Given | Expect |
|---|---|---|
| N30 | Assignee Type `agent`, Agent ID `code-assist`, matching an agent identity | `assignee_type = 'agent'`, `assignee_id` = that identity's id |
| N31 | Assignee Type empty, assignee account with `accountType: 'app'` whose account id matches an agent identity | `assignee_type = 'agent'`, `assignee_id` = that identity (the spec's fallback) |
| N32 | Assignee Type empty, assignee `accountType: 'atlassian'` | `assignee_type = 'human'`, `assignee_id` = the person |
| N33 | Assignee Type `human` but assignee `accountType: 'app'` | The field wins: `human`. Error `assignee-type-conflict` on `assigneeType`, because a person-only rule could then pass for a bot |
| N34 | Assignee Type `agent`, Agent ID absent, assignee is an `app` account not in the register | `assignee_type = 'agent'`, `assignee_id = null`, error `unknown-agent` on `agentId` |
| N35 | Agent-assigned story with no Human Reviewer | `reviewer_id = null`, finding `DQ6` |
| N36 | Unassigned story | `assignee_type = 'human'`, `assignee_id = null`. No error |
| N37 | Accepted By on a criterion is an `app` account | The criterion is written as `open` with `accepted_by_id = null`, and error `agent-cannot-accept`, because database check 1 refuses an accepted criterion with no accepter (as N63). (Corrected 19 December 2026) |
| N38 | An account `/user/bulk` does not return (deleted user) | Person row added with `name = 'Former user'` and a stable id. No error |
| N39 | A person already in the directory whose display name in Jira differs | The directory row is not changed: names come from the directory |

### D. Key changes and deletes

| Id | Given | Expect |
|---|---|---|
| N40 | Run 1 has story `ABC-7` (jira id 501). In run 2 the same jira id comes back as `XYZ-3`, and a milestone and an evidence record point at `ABC-7` | One `work_item` row, key `XYZ-3`. Every reference in the output (`parent_key`, `epic_key`, `milestone_work_item`, `evidence.work_item_key`, `deliverable_epic.epic_key`) says `XYZ-3`. The output lists `keyChanges: [{ jiraId: 501, from: 'ABC-7', to: 'XYZ-3' }]` so the writer can update rows it does not rewrite |
| N41 | An issue in the database is missing from a reconcile run's id list | The normaliser does not decide this: reconcile passes the list of in-scope ids and the writer soft-deletes. The test checks the output carries `inScopeJiraIds` only for a reconcile run |
| N42 | The same issue twice in one input (the 5-minute overlap of an incremental run) | One row. The copy with the later `updated` wins |

### E. PDLC from the changelog

`status_map` maps each PDLC workflow status id to a stage. The stage order is `PDLC_STAGES`.

| Id | Given | Expect |
|---|---|---|
| N50 | Changelog: created in Ideation & Requirements, then to Design, then to Risk & control (each a neighbour of the one before) | `pdlc_run` for the deliverable, `current_stage` Risk & control. Two `pdlc_move` rows, both `forward`, `at` from the history `created`, `by` = the history author as a human actor. Stage states: Ideation `approved` with entered and exited set, Design `approved`, Risk & control `in-progress` with `exited_at = null`, Build & test and Launch `not-started` |
| N51 | Design back to Ideation, with Return Reason set in the same history entry | One `back` move with `reason` = that text. Ideation `in-progress` again, Design `returned` |
| N52 | A back move with no Return Reason in that history | Move kept with `reason = ''`. Error `missing-required` on `returnReason`. The database's check 3 needs a non-empty reason, so the empty string is replaced by `'(no reason recorded in Jira)'`. That text is a constant, and the test checks it |
| N53 | Ideation & Requirements straight to Risk & control | One `forward` move, finding `DQ2` naming both stages, and Design stays `not-started` |
| N54 | A move by an automation (author `accountType: 'app'` not in the agent register) | Actor `{ kind: 'system' }` |
| N55 | A move to a status that is not in `status_map` | Move dropped, finding `DQ3` with the status id and name. `current_stage` comes from the last mapped status, and the changelog decides it whenever it holds a mapped move. The next move to a mapped status starts from that last mapped stage, so Risk to Parked to Build is one move, Risk to Build; coming back to the same stage is no move |
| N56 | Status change to `Closed` | No move (Closed is not a stage). The run's `updated_at` is the close time. Every stage up to the last stays as it was |
| N57 | Changelog over the bulk-fetch page limit (more than 1000 histories) | All histories used. The client pages them (packet 2.2); the normaliser test feeds the joined list and checks the move count |
| N58 | Two status changes with the same `created` timestamp | Ordered by history id, so the result is the same on every run |
| N59 | Governance Mode set by the Product Manager on 3 Mar, then changed by someone else on 5 Mar | `governance_mode` = the current value. `governance_set_by_id` = the author of the latest change, `governance_set_on` = its date. No error: phase 2 records who set it; rule G7 is the app's, not the sync's |
| N60 | Core Four field Tech Lead set on 1 Feb, changed to another person on 9 Feb | Seat holds the second person, `joined_at = '2026-02-09'`. A seat that has never changed takes the issue's `created` date |

### F. Reviews, criteria, evidence, RAID, dependencies and milestones

| Id | Given | Expect |
|---|---|---|
| N61 | Acceptance Criterion moved Open, then Accepted | `state 'accepted'`, `accepted_by_id` from Accepted By, `accepted_at` = the transition time from the changelog |
| N62 | Criterion Rejected with Rejection Reason | `state 'rejected'`, `rejected_by_id` = transition author, `rejection_reason` set |
| N63 | Criterion Accepted but Accepted By empty | `accepted_by_id` = transition author when that author is a person (not an `app` account). Otherwise the criterion is written as `open`, with error `missing-required`, so database check 1 holds. No error when the author is used |
| N64 | PDLC Review sub-task: Review Role Tech Lead, PDLC Stage Design, moved Pending, Returned, Pending, Approved | Two decisions in time order: `returned` with its Return Reason, then `approved`. Review state `approved` |
| N65 | PDLC Review whose Review Role names the Product Manager, decided before the Tech Lead review of the same stage | Decisions kept as recorded. Finding `DQ7` |
| N66 | Evidence with Evidence Result `conditional` and no Evidence Conditions | `result 'pending'`, error `missing-required` on `evidenceConditions`. A conditional pass without conditions is not a pass (database check 6) |
| N67 | Evidence linked by `Evidences` to a story and an Outcome | `work_item_key` and `outcome_id` both set. Deliverable resolved through the story's Epic |
| N68 | Evidence with no `Evidences` link and no deliverable to resolve | Not written. Error `unresolved-deliverable` on `deliverableId` |
| N69 | RAID with RAID Kind `dependency` | `raid_item` row with kind `dependency`. No `dependency` row is invented from it |
| N70 | Dependency issue with `Provides` from TD-1001 and `Needs` from TD-1002 | `from_deliverable_id` TD-1001, `to_deliverable_id` TD-1002, hubs from each deliverable's lead hub, `origin 'reported'`. Status from the workflow: `Blocked` is `blocked`, `Delivered` is `delivered`, and any other status is worked out from Need By, Committed and the run date (`late` when the run date is past Need By, `at-risk` when Committed is after Need By, otherwise `on-track`). On the Need By day itself it is not late |
| N71 | Dependency with a `Provides` link but no `Needs` link | Not written. Error `missing-link` naming `Needs` |
| N72 | Milestone `Delivers` links from an Outcome and from two stories | `milestone_outcome` with one row and `milestone_work_item` with two, ordered by key |
| N73 | Outcome Weight empty | `weight = null` and error `missing-required`. Weighted acceptance is then not computable ("1 outcome has no weight"). A negative weight, or one that is not a number, is also null, with error `out-of-range`. A typed 0 stays 0. (Corrected 20 December 2026: the case said `weight = 0`, which let acceptance read 100% while an outcome was open) |

### G. Volume and determinism

| Id | Given | Expect |
|---|---|---|
| N80 | The full sample payload set from packet 2.1, normalised twice | Deep-equal outputs. Every row array is sorted by its key, so nothing depends on the order of the input |
| N81 | The same set with the issues shuffled | The same output as N80 |
| N82 | 10,000 generated stories under 50 Epics | Finishes in under 2 seconds on CI |

### H. Held slots after a restricted issue is purged (task 13.1)

A held slot (`heldSlots` on the input, from `sync.held_slot`) has a ceiling: the state the slot had in core just before a purge took away an issue behind it. The normaliser shows the lower of the computed state and the ceiling. Reviews rank returned < not-requested = pending < approved; work products rank missing < drafted < complete. A lowered slot names no one.

| Id | Given | Expect |
|---|---|---|
| N83 | A held review with ceiling `returned`, and a newer round of the same stage and role approved by a person | State `returned`; `reviewer_id` null; no `approved` decision row for the slot. A `returned` decision row from a visible issue stays |
| N84 | A held review with ceiling `pending`, and an older round of the same slot approved by a person | State `pending`; `reviewer_id` null; no `approved` decision row for the slot |
| N85 | A held work product with ceiling `drafted`, and a visible claim that is `Complete` with an owner and a link | State `drafted`; `owner_id` and `document_link` null; the claim's `issue_key` stays |
| N86 | A deliverable whose parent (an Initiative or programme node) was removed as restricted, so the payload has no `parent` | `pm_node_id` null and no error about the parent |
| N87 | A held slot whose computed state is not above its ceiling (ceiling `pending`, computed `returned`; ceiling `drafted`, computed `drafted`) | The computed state, with its reviewer, owner, link and decision rows unchanged |

### I. Assignee cases the list did not cover (added 24 December 2026 at 15.1 review, by the orchestrator)

Where the cases were silent, the sync's behaviour at the time stands (review 15.1, S4). The acceptance check (packet 15) follows the same rule.

| Id | Given | Expect |
|---|---|---|
| N88 | Added 24 December 2026 at 15.1 review, by the orchestrator. Assignee Type empty, assignee account with `accountType: 'app'`, on an issue that is not story-level or a sub-task (an Epic, say) | `assignee_type = 'human'`, `assignee_id = null`: N31's fallback applies to story-level items and sub-tasks only. No error |
| N89 | Added 24 December 2026 at 15.1 review, by the orchestrator. Assignee Type `agent`, a valid Agent ID that matches no agent identity, and an assignee account that is a registered agent | `assignee_type = 'agent'`, `assignee_id = null`: a valid Agent ID decides, and the account is not used. Error `unknown-agent` on `agentId` |

## What the review checks

- There is one test per case and per convention, and the test name starts with its id (`N53 …`, `C4 …`).
- Each test fails if the code for that case is removed. The reviewer samples five cases and checks this.
- No case was quietly dropped or changed. If the builder believes a case is wrong, the build report says so, and the case is changed only after Opus agrees.
