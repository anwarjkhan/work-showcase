# Delivery Intelligence: threat model and data flow

**Draft 2, for InfoSec review.** Revised 23 December 2026 after the [review](review-12-13-15-design.md) (answers in section 10). It covers the pilot (release R1): reading from Jira Cloud and the portfolio system (PTS), and showing the result to a named pilot group. Writing to Jira, reasoning agents and wider access come later and need this model updated first.

**Nothing in it has been tested with firm data.** Today the product runs on invented data, on a developer's computer, outside the firm's corporate environment. Each control below is marked:

- **Built**: in the code, with tests.
- **Designed**: specified in a work packet, not built.
- **Firm**: needs the firm's platform or a decision from the firm. Each of these is a configurable seam with a stated default (section 9).

## 1. What we need from InfoSec

1. Is this an acceptable basis for the review, and what is missing?
2. How are Jira summaries, descriptions and comments classified? The design assumes confidential.
3. Should the sync's service account be able to see restricted issues, so they can be purged within minutes, or not see them at all? See section 6. The answer sets `purgeDeleted`.
4. How long may raw Jira data, the acceptance files and the scheduler's logs be kept? The proposal is 30 days for raw data.
5. Which hosting, sign-in, secret store and database connection (direct or pooled) must the pilot use?
6. May PTS rows that name a restricted deliverable be kept and shown (T4)?

## 2. How data flows

```mermaid
flowchart LR
  jira["Jira Cloud"]
  pts["PTS extract<br/>CSV files"]
  secrets["Secret store"]
  subgraph server ["App server, firm network"]
    sched["Scheduler<br/>sync:watch or sync:due"]
    sync["Jira sync"]
    imp["PTS importer"]
    app["App and sign-in"]
  end
  db[("Postgres<br/>raw, core, sync")]
  person["Pilot user's browser"]
  laptop["Checker's computer<br/>acceptance JSON and sheet"]
  logs["Scheduler logs"]
  jira -- "1 · read only, HTTPS" --> sync
  pts -- "2 · files" --> imp
  secrets -- "3 · credentials" --> server
  sched -- "starts" --> sync
  sync -- "4" --> db
  imp -- "4" --> db
  db -- "5 · read" --> app
  app -- "6 · HTTPS, signed in" --> person
  jira -- "7 · read only" --> laptop
  pts -- "7" --> laptop
  db -- "7 · read only" --> laptop
  sched -- "8 · counts and codes" --> logs
```

| Flow | Crosses | Holds | State |
| --- | --- | --- | --- |
| 1 | Internet to firm network | Issues, history, links, sprints, names, some emails | Read client built; never yet run on a real site |
| 2 | PTS to the app | Investment requests, reported status, owners' emails | Importer built. How files arrive: firm |
| 3 | Secret store to server | Jira and database credentials | Read from the environment today. Secret store: firm |
| 4, 5 | App to database | Everything stored | Built for a local database |
| 6 | Server to a person | Portfolio screens, slides | Firm. Today's build is static files with no sign-in |
| 7 | Jira, the PTS extract and the database to the person who runs the acceptance check | Differences with real values, owners' names, sampled records | Designed (packet 15). The JSON and the HTML sheet are written outside the repository. The signed sheet goes to the product owner |
| 8 | Scheduler to its log | Time, project, mode, status, counts, error codes. Never a field value, title or message from Jira | Designed (packet 12.2). Where the logs go: firm |

**The static build must never carry firm data.** It sends the whole portfolio to every browser, so nothing in it can be kept from anyone who can open it.

## 3. What is stored

| Data | Where | Why it matters | Kept for |
| --- | --- | --- | --- |
| Full Jira payload for each issue, with description. Linked and parent issues reduced to id, key and type | `raw` | May hold confidential or client information | Proposed 30 days after deletion (firm) |
| Issue history: only status, key and the mapped fields | `raw` | Shows who did what and when | As above |
| Account ids, names, emails where Jira shows them | `raw`, `core` | Personal data | As above |
| PTS rows, with rejected ones | `raw` | Personal and financial planning data | As above |
| Deliverables, evidence, risks, reviews | `core` | Shows control weaknesses and late regulatory work | While the deliverable is live |
| Run records, errors, findings, budget ledger, held slots | `sync` | Errors and findings can name issues | Firm |
| Acceptance JSON and sheet | A person's computer, outside the repository | Real values and owners' names | Until signed off, then the firm's records policy (firm). The signed copy stays with the product owner |
| Scheduler logs | Wherever the firm's scheduler writes standard output | Name projects and times only | Firm |

Attachments are never read. Comments are not requested.

## 4. Who might cause harm

- Someone outside the firm, through the hosting, a stolen credential or a tampered dependency.
- A colleague who can use the app but should not see a given project or issue.
- Someone who can edit Jira or a PTS file and wants to change a figure, or place harmful text.
- An administrator or developer with more access than the job needs.
- An AI build agent that makes a mistake or follows text planted in data.

## 5. Threats and controls

Test ids refer to packet 12 and 13 (L, B, J, F, R), packet 15 (A, H) and the existing suites named.

| # | Threat | Controls | Tested by | Gap that remains |
| --- | --- | --- | --- | --- |
| T1 | The Jira credential is stolen | Built: read only from the environment, never from the command line; errors name variables and never values; sent only to one fixed Atlassian address, with no redirects. Firm: secret store, rotation, alerts before expiry | `env.test.ts`, `auth.test.ts`, `client.test.ts` | Anyone who can read the server's environment can read it |
| T2 | The credential is used to change Jira | Built: the sync can send only a fixed list of six read requests. Designed: a test that the list is exactly those six and that no other file in `lib/sync` or `lib/acceptance` calls `fetch`. Firm: the account itself has read access only. The sandbox seed command is a separate writer that refuses any site not marked as a sandbox (T14) | J01, J02, `client.test.ts` | The list protects our code, not a stolen credential. Only the account's own permissions do |
| T3 | A person sees a project they may not see in Jira | Pilot: a named group whose members can already see every project loaded (firm). Later: access mirrored from Jira and enforced in the database | None yet (firm) | The pilot has no access control by project. Group membership must be checked by hand |
| T4 | A restricted issue leaks through a list, a total or a linked issue | Designed (packet 13): left out at load by one JQL builder; checked again on arrival, id lists included; restricted ids known for every configured project; purged everywhere when a level is added, other issues' payloads, history and past findings included; a purge never makes a review or work product look better, and a lowered slot names no one; PTS rows that name a restricted deliverable are kept in the database but dropped before any screen or engine rule sees them (`sync.withheld_ref`, which also covers restricted Initiative keys, and which is empty, so protects nothing, when the account cannot see restricted issues: see packet 13, 6.6) | R01 to R32, A19 | Text in an open issue can mention a restricted one. A key the issue had before, typed later into an open issue, is not recognised. A rise in "records could not be read" or a held slot can hint that something was restricted. **PTS rows that name a restricted deliverable's ref are kept in the database as the PTS sent them**: InfoSec decides (question 6). `sync.withheld_ref` holds hashes of restricted Deliverable IDs, which anyone who can read the database can reverse by trying the `TD-` numbers. With a sync account that cannot see restricted issues and `purgeDeleted` off, a restricted review or work product looks deleted: reconcile marks it deleted and holds its slot, as a purge does, so the gate does not look better (a real deletion is held too, and a person releases it). Side channels: a run's duration grows with a purge, `held_slot.held_at` dates a restriction, and with a Jira that ignores the filter the main search's page count includes restricted issues. The estate scan's counts leave restricted issues out (`level is EMPTY`). Until 13.1 is built and its tests pass, none of this holds |
| T5 | Text from Jira or PTS runs as code in a browser | Built: the interface escapes text, and the only raw HTML is a fixed script for the theme. Designed: the acceptance sheet escapes all text, has no script, and carries a restrictive content security policy | H04, H06 | No content security policy for the app yet. Set it at the host before the pilot |
| T6 | A harmful or broken PTS file | Built: size limit, strict columns, every row checked, rejected rows kept with a reason, a pause before large deletions. Designed: the acceptance check verifies the extract's checksums | Importer tests, A17, A18 | Files are not signed. Who may place them is a firm control |
| T7 | A wrong or partial load is shown as fact | Built: a failed run keeps the last good data; a short list is an error, not a deletion; large deletions wait for a person, and automation never confirms a pause. Designed: a stale label at 15 minutes that no switch can hide; records that could not be read are shown; a comparison with Jira and the PTS, signed by a person | F01 to F14, B16, B18, A01 to A27 | A rule can be wrong on correct data. The acceptance check covers samples |
| T8 | Somebody alters data in the database | Firm: separate accounts for migration, loading and reading; network limits; encryption | None yet (firm) | The code uses one database account today |
| T9 | Somebody denies approving something, or a gate is changed by someone without the right | Designed: an append-only audit trail tied to a signed-in person. A refusal stands until a person changes it; automation never decides a gate. A hold that a purge puts on a review or work product is released only with `sync:held --release`, which needs the name of a person with the right to decide that gate (the deliverable's gate-role seat holder, or `SYNC_PRODUCT_OWNER`) and a reason, and is recorded in the append-only `sync.held_release`. A held slot is marked on screen | R17, R24, normaliser tests of refusals | The audit trail today is in the browser only, and people choose who they act as. It proves nothing yet. **Releasing a hold changes a gate, and until sign-in exists the command cannot check who is typing**: anyone who can run it can name a person with the right. Worse, the product owner is whoever `SYNC_PRODUCT_OWNER` names in the environment of that one command, so anyone who can run it can name **any** live person as the product owner and then release as that person. `sync.held_release` records who released and which right was used (`basis`: `gate-seat` or `product-owner`), so a release on the product-owner right can be checked afterwards. The table refuses update, delete and truncate, and a hold row cannot be deleted without a matching release, but the table's owner can drop those triggers: only the firm's database permissions close that. That is a seam for the firm (section 9), closed by sign-in in stage 3 |
| T10 | A dependency is tampered with | Built: exact versions, a lock file, a licence list. The acceptance sheet adds no dependency. Planned: dependency, secret and static scans in CI | `licences.mjs` | No scan runs in the pipeline today |
| T11 | Secrets or firm data reach the repository | Built: environment files are ignored by Git; a scan of the code and its history (task 01.1). Designed: the acceptance files refuse to be written inside the repository | `repo-scan`, A20, H07 | The repository is a personal one. It must move before any firm data touches it |
| T12 | The sync overloads Jira, or is made to | Built: one request at a time, waits when told to. Designed: an agreed hourly limit with no default, a ledger of reservations, checked before every try, retries included; backfill and reconcile capped at 70% of the hour | B07 to B11, B19, B20, B22, A27 | The limit is not agreed yet, and the point costs are estimates until Atlassian's are confirmed |
| T13 | The app or database is unavailable | Firm: backups, a restore rehearsal, support hours | None yet (firm) | No targets agreed. Delivery can carry on without the app |
| T14 | Firm data reaches a developer's computer | Rule: firm data only in firm environments. Built: the sandbox commands refuse a site not marked as a sandbox. Designed: the acceptance files hold real data by design, so they are written outside the repository with mode 600 | Sandbox seed tests, A20 | The sandbox mark is set by the person running the command. The local database uses a fixed password and listens on every network interface: invented data only. File permissions on Windows are the firm's |
| T15 | A build agent acts on planted text, or makes an unsafe change | Agents hold no production credentials. Every change is reviewed by a different agent, and at the firm by a named engineer | Review records in `delivery/` | No named engineer yet (decision 12) |
| T16 | Data is used to judge individuals | The product shows teams and projects, not rankings of people. Firm: privacy assessment | None (firm) | Core Four names and review times can still be read that way |
| T17 | Injection: into JQL, CSV cells, the sheet's HTML or formulas, or link URLs | Built: project keys must match `^[A-Z][A-Z0-9]{1,9}$`; ids must be safe positive integers. Designed: one JQL builder (`restricted.ts`) for every query, which brackets the scope; the CSV reader handles quotes and line breaks; every sheet cell is escaped and formatted as text; links are built only from a validated `JIRA_SITE_URL` and keys that match the key pattern; document links go through `documentUrl` | R16, A18, H04, H06, H09, `env.test.ts` | Excel's handling of an HTML page cannot be tested here. The sheet is meant to be printed, not opened in Excel |
| T18 | The sync holds locks for ever, or the database cuts it off | Designed: session locks on a dedicated connection, freed with the connection; server-side TCP keepalives, so a lost machine is noticed in about a minute; before each commit the data connection checks that the lock connection still holds every project lock, and `idle_session_timeout` is 0 on both connections; no idle-in-transaction timeout on the data connection (its transaction waits through Jira calls that can last hours), set explicitly to override the database default, and one minute on the lock connection | L05, L10, L11, L12, L17, L18 | Behind a pooler the keepalives protect only the pooler's link. Transaction pooling is refused |

## 6. The restricted-issue choice

| | Account can see restricted issues | Account cannot |
| --- | --- | --- |
| First line of defence | Our filter | Jira |
| When an open issue becomes restricted | Purged at the next sync | Looks deleted: marked deleted that night, and its data kept until retention removes it, unless `purgeDeleted` is on, which purges it that night |
| If our filter fails | A restricted issue could be stored | It could not |

Our recommendation is that the account **cannot** see them, because then a mistake in our code cannot leak one. The filter stays as a second line. The nightly delay then needs accepting, and we suggest turning `purgeDeleted` on (`JIRA_CONFIG.purgeDeleted`, off by default; test R18), so that an issue that disappears is purged rather than kept. **Its cost:** with it on, an issue that was only deleted or archived is purged too. If it is unarchived later, it comes back rebuilt only from what Jira sends then, and the database keeps no trace that it was deleted and came back (packet 13, 6.2 item 10; tests B14 and B15 with it off, R31 with it on).

## 7. Must be true before firm data is loaded

1. The code is in the firm's repository, the scan of its history is reviewed, and a named engineer is accountable.
2. Data is classified, and the privacy assessment is done.
3. The app runs on the firm's hosting, behind its sign-in, limited to the named pilot group.
4. Each member of that group is confirmed able to see every project loaded.
5. Credentials come from the secret store. The Jira account has read access to the pilot projects only.
6. Loading, reading and migration use separate database accounts. Connections and storage are encrypted. The connection is direct or session-pooled.
7. Restricted issues are left out, and the tests for it pass (task 13.1).
8. A content security policy and frame protection are set at the host.
9. Retention is agreed, and deletion is built and tested. **No task in these packets builds the deletion.** It is the firm's: InfoSec sets the periods, and the firm's engineering lead owns the task, which is designed once the periods are known.
10. Dependency and secret scans pass in the firm's pipeline.
11. `JIRA_POINTS_PER_HOUR` and `SYNC_TIME_ZONE` are agreed and set.
12. The acceptance check has been run and its sheet signed by the pilot user and the product owner (15.2). No script can sign it.

## 8. Review again when

Writing to Jira is added (the request list and T2 change then); a reasoning model is used; access goes beyond the pilot group; webhooks open an inbound connection; a new source is added; or an agent platform connects.

## 9. Seams for the firm

The app is built outside the firm for now. Everything that needs the firm is a setting with a stated default:

| Seam | Setting | Default today |
| --- | --- | --- |
| Jira site | `JIRA_CLOUD_ID`, `JIRA_PROJECT_KEYS`, sign-in variables | None: commands refuse |
| Jira browse links on the acceptance sheet | `JIRA_SITE_URL` | Unset: keys without links |
| Hourly Jira budget | `JIRA_POINTS_PER_HOUR` | None: every Jira command refuses |
| Time zone for the nightly reconcile | `SYNC_TIME_ZONE` | None: the scheduler refuses |
| Database connection | `DATABASE_URL`, `SYNC_DB_CONNECTION` | Local Docker database; `direct` |
| Purge of deleted issues | `JIRA_CONFIG.purgeDeleted` | `false` |
| Secret store | Environment variables | `.env` file on the developer's computer |
| Sign-in and hosting | None yet | Static build, no sign-in, invented data only |
| Where signed acceptance sheets are filed | None yet | Kept by the product owner, outside the repository |
| Boards of each project | `JIRA_BOARD_PROJECTS` | Unset: every run reads every board's sprints, with a warning |
| Who may release a held gate | `SYNC_PRODUCT_OWNER`, and the deliverable's gate-role seat holder | No product owner set: only the seat holder may be named. Who is typing is not checked until sign-in exists |
| Section switches | Platform admins only (packet 32) | The freshness label and the held-slot mark cannot be switched off |

## 10. Answer to the review

| Finding | What changed, or why not |
|---|---|
| S22 | Flows 7 (the acceptance check) and 8 (the scheduler and its logs) are in the diagram and the table. "What is stored" lists the acceptance files and the logs, with how long they are kept. T14 covers the acceptance files |
| S23 | New row T17, injection, with its controls and tests |
| S24 | Every control has a "Tested by" column |
| S25 | T4 lists the remaining gaps, and says none of it holds until 13.1 passes. PTS rows that name a restricted deliverable are kept as PTS data, and InfoSec is asked (question 6) |
| S26 | Retention deletion is marked as the firm's, with its owner (7, item 9) |
| Minor 10 | Item 12 in section 7 |
| Also | T18 for the locks and connections (packet 12.1, M1 and M2). Section 9 lists the seams and their defaults. Section 6 recommends turning `purgeDeleted` on with the recommended account choice |

### Second review (b64bb0c)

| Finding | What changed, or why not |
|---|---|
| N14 | T9 now covers releasing a held slot: it needs a named person with the right to decide that gate and a reason, and is recorded append-only. The gap that the command cannot check who is typing until sign-in exists is stated, and it is a seam in section 9. Tested by R24 |
| Also | T4 covers the lowered slot naming no one and the PTS rows kept off every screen through `sync.withheld_ref`, with the hash's limit (N3, N11). T18 states the data connection's timeout of 0 and why (N1). Section 6 states the cost of `purgeDeleted` (N10). Section 9 adds the board map (N8) and who may release a hold (N6) |
