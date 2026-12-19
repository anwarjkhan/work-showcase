# Phase 2: normaliser edge cases, as test cases

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator) |
| Used by | Packet 2.3 (the builder writes one test per case, named by its id, before writing the normaliser) and packet 2.1 (the sample payloads cover every case) |
| Review | The Opus reviewer of packet 2.3 checks each case has a test that fails without the code it covers |

The normaliser is a pure function. It takes what the client fetched (issues, changelogs, sprints, users, statuses) plus the site maps and the directory, and returns database rows, data-quality findings and errors. It never calls Jira or the database. So every case below is a unit test over fixture JSON, with no network and no Postgres.

```ts
normaliseJira(input: NormaliserInput): NormaliserOutput
// NormaliserOutput = { rows: CoreRows; findings: DataQualityFinding[]; errors: SyncError[]; counts: Record<string, number> }
```

## Conventions every case relies on

- **Ids.** A Jira-sourced entity row has `id = 'jira-' + jiraId` and `jira_id = jiraId`. That makes the id stable when an issue moves project and its key changes. A `work_item` row is still keyed by `key`, as phase 1 decided; case N40 covers the key change.
- **People.** An account id resolves to the `person` whose `account_id` matches. Otherwise the normaliser adds a `person` row with `id = 'acct-' + accountId`, the display name from `/user/bulk`, `roles = []`, `title = ''`, `pod_id = null` and `hub_id = config.defaultHubId`, and logs nothing: a new person is normal. An agent account is the exception (N24).
- **Errors** go to `sync_run.errors`. Each has the shape `{ code, issueKey, field, value, message }`, and `value` is the raw value as Jira sent it, cut to 200 characters. An error never stops the run.
- **Findings** go to `sync_run.findings`. They are data-quality findings, with a `DQ` code below. They are not engine rules R1 to R17: the engine runs on the loaded data in phase 3.
- **Provenance** is `reported` on every row the normaliser writes (evidence, and anything else that carries it).
- **Source** is `jira` on every entity row it writes.
- **Column ownership.** The normaliser never writes `investment_request_id`, `reported_rag` or `reported_at`; those belong to the portfolio feed (packet 2.4). `reported_commentary` and `reported_forecast_end` come from Jira only when the feed has no status row for the deliverable (N52).

## Data-quality finding codes

| Code | Raised when |
|---|---|
| `DQ1 epic-claimed-twice` | Two Tech Deliverables' Deliverable IDs both match one Epic's Deliverable ID, or one Deliverable ID is on two Tech Deliverables |
| `DQ2 stage-skip` | A Tech Deliverable's status moved between PDLC stages that are not neighbours |
| `DQ3 unknown-status` | A status id is missing from `status_map` for the issue's workflow |
| `DQ4 parent-cycle` | Following `parent` from an issue comes back to it |
| `DQ5 orphan` | A story-level item or sub-task has no Epic up its parent chain |
| `DQ6 agent-without-reviewer` | Agent-assigned work has no Human Reviewer (rule R10 will also catch it in phase 3; the finding lets the gate count it now) |
| `DQ7 review-out-of-order` | A PDLC Review decision by the Product Manager comes before a required review of the same stage is decided |

## The cases

Each case lists what the input holds and what the output must be. "Error `x`" means exactly one error with that code for that issue and field. Where a case says nothing about findings or errors, there must be none.

### A. Field values

| Id | Given | Expect |
|---|---|---|
| N01 | Tech Deliverable with Deliverable ID `" TD-1001 "` (spaces) | `deliverable.ref = 'TD-1001'`, no error |
| N02 | Tech Deliverable with Deliverable ID `td-1001` (lower case) | No `deliverable` row. Error `invalid-pattern` on `deliverableId`. Counted under `skipped.deliverable` |
| N03 | Tech Deliverable with no Deliverable ID | No `deliverable` row. Error `missing-required` on `deliverableId`. Its `work_item` row (type `tech-deliverable`) is still written, with `deliverable_id = null` |
| N04 | Risk Tier option whose value is `Tier 4` (an option renamed in the site) | `risk_tier = null`, error `unknown-option` on `riskTier` naming the value |
| N05 | Select field sent as `{ value: 'T3', id: '10021' }` (Jira's normal shape) and, on another issue, as `null` | `'T3'` on the first; `null` on the second with no error, because an empty field is not invalid |
| N06 | Pod option `Pod Zeta` with no pod in the directory | `pod_id = null`, `hub_id = null`, error `unknown-pod` |
| N07 | Story Points under the field name `Story Points` on one site and `Story point estimate` on another (two runs, two field maps) | `points` read from whichever field the map resolved; a site that has both takes `Story point estimate` |
| N08 | Points `0`, points `2.5`, points `-1` | `0` and `2.5` kept. `-1` becomes `null` with error `out-of-range` |
| N09 | Agent ID `Code-Bot` (fails `^[a-z][a-z0-9-]{2,63}$`) | Treated as absent (see N23). Error `invalid-pattern` on `agentId` |
| N10 | Due date `2026-02-30` (Jira will not store it, but a bad import can) | `due = null`, error `invalid-date` |
| N11 | Date-time field `Observed At` as `2026-11-03T10:00:00.000+0100` | `observed_at` is `2026-11-03T09:00:00.000Z`, so stored in UTC |
| N12 | Summary of 300 characters with an emoji and a line break | Stored unchanged; nothing is trimmed except leading and trailing whitespace |
| N13 | Labels `['b', 'a', 'a']` | `labels = ['b', 'a']`: duplicates are dropped and order is kept |
| N14 | Paragraph field (RAG Commentary) sent as Atlassian Document Format with two paragraphs and a bullet list | Plain text: paragraphs joined by a blank line, list items as `- ` lines. No markup survives |

### B. Hierarchy and joins

| Id | Given | Expect |
|---|---|---|
| N20 | Tech Deliverable TD-1001; Epics E1 and E2 carry Deliverable ID `TD-1001` | Two `deliverable_epic` rows, ordered by Epic key, `position` 0 and 1 |
| N21 | Epic E3 carries Deliverable ID `TD-1001`, and a second Tech Deliverable also carries `TD-1001` | Only the first Tech Deliverable by `jira_id` becomes a `deliverable`. The second gets error `duplicate-ref`. Finding `DQ1` names both issue keys |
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
| N33 | Assignee Type `human` but assignee `accountType: 'app'` | The field wins: `human`. Error `assignee-type-conflict`, because a person-only rule could then pass for a bot |
| N34 | Assignee Type `agent`, Agent ID absent, assignee is an `app` account not in the register | `assignee_type = 'agent'`, `assignee_id = null`, error `unknown-agent` |
| N35 | Agent-assigned story with no Human Reviewer | `reviewer_id = null`, finding `DQ6` |
| N36 | Unassigned story | `assignee_type = 'human'`, `assignee_id = null`. No error |
| N37 | Accepted By on a criterion is an `app` account | `accepted_by_id = null`, error `agent-cannot-accept`. The criterion state still follows its status (N61) |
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
| N55 | A move to a status that is not in `status_map` | Move dropped, finding `DQ3` with the status id and name. `current_stage` comes from the last mapped status |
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
| N63 | Criterion Accepted but Accepted By empty | `accepted_by_id` = transition author when that author is a person (not an `app` account). Otherwise the criterion is written as `open`, with error `missing-required`, so database check 1 holds |
| N64 | PDLC Review sub-task: Review Role Tech Lead, PDLC Stage Design, moved Pending, Returned, Pending, Approved | Two decisions in time order: `returned` with its Return Reason, then `approved`. Review state `approved` |
| N65 | PDLC Review whose Review Role names the Product Manager, decided before the Tech Lead review of the same stage | Decisions kept as recorded. Finding `DQ7` |
| N66 | Evidence with Evidence Result `conditional` and no Evidence Conditions | `result 'pending'`, error `missing-required` on `evidenceConditions`. A conditional pass without conditions is not a pass (database check 6) |
| N67 | Evidence linked by `Evidences` to a story and an Outcome | `work_item_key` and `outcome_id` both set. Deliverable resolved through the story's Epic |
| N68 | Evidence with no `Evidences` link and no deliverable to resolve | Not written. Error `unresolved-deliverable` |
| N69 | RAID with RAID Kind `dependency` | `raid_item` row with kind `dependency`. No `dependency` row is invented from it |
| N70 | Dependency issue with `Provides` from TD-1001 and `Needs` from TD-1002 | `from_deliverable_id` TD-1001, `to_deliverable_id` TD-1002, hubs from each deliverable's lead hub, `origin 'reported'`. Status from the workflow: `Blocked` is `blocked`, `Delivered` is `delivered`, and any other status is worked out from Need By, Committed and the run date (`late` when the run date is past Need By, `at-risk` when Committed is after Need By, otherwise `on-track`) |
| N71 | Dependency with a `Provides` link but no `Needs` link | Not written. Error `missing-link` naming `Needs` |
| N72 | Milestone `Delivers` links from an Outcome and from two stories | `milestone_outcome` with one row and `milestone_work_item` with two, ordered by key |
| N73 | Outcome Weight empty | `weight = 0` and error `missing-required`. Zero weight already has a meaning in the engine (`zero-weight`), so the gap shows up on screen as well as in the log |

### G. Volume and determinism

| Id | Given | Expect |
|---|---|---|
| N80 | The full sample payload set from packet 2.1, normalised twice | Deep-equal outputs. Every row array is sorted by its key, so nothing depends on the order of the input |
| N81 | The same set with the issues shuffled | The same output as N80 |
| N82 | 10,000 generated stories under 50 Epics | Finishes in under 2 seconds on CI |

## What the review checks

- There is one test per case, and the test name starts with its id (`N53 …`).
- Each test fails if the code for that case is removed. The reviewer samples five cases and checks this.
- No case was quietly dropped or changed. If the builder believes a case is wrong, the build report says so, and the case is changed only after Opus agrees.
