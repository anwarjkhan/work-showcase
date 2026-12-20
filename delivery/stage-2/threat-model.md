# Delivery Intelligence: threat model and data flow

**Draft 1, for InfoSec review.** It covers the pilot (release R1): reading from Jira Cloud and the portfolio system (PTS), and showing the result to a named pilot group. Writing to Jira, reasoning agents and wider access come later and need this model updated first.

**Nothing in it has been tested with firm data.** Today the product runs on invented data, on a developer's computer. Each control below is marked:

- **Built**: in the code, with tests.
- **Designed**: specified, not built.
- **Firm**: needs the firm's platform or a decision from the firm.

## 1. What we need from InfoSec

1. Is this an acceptable basis for the review, and what is missing?
2. How are Jira summaries, descriptions and comments classified? The design assumes confidential.
3. Should the sync's service account be able to see restricted issues, so they can be purged within minutes, or not see them at all? See section 6.
4. How long may raw Jira data be kept? The proposal is 30 days.
5. Which hosting, sign-in and secret store must the pilot use?

## 2. How data flows

```mermaid
flowchart LR
  jira["Jira Cloud"]
  pts["PTS extract<br/>CSV files"]
  secrets["Secret store"]
  subgraph server ["App server, firm network"]
    sync["Jira sync"]
    imp["PTS importer"]
    app["App and sign-in"]
  end
  db[("Postgres<br/>raw, core, sync")]
  person["Pilot user's browser"]
  jira -- "1 · read only, HTTPS" --> sync
  pts -- "2 · files" --> imp
  secrets -- "3 · credentials" --> server
  sync -- "4" --> db
  imp -- "4" --> db
  db -- "5 · read" --> app
  app -- "6 · HTTPS, signed in" --> person
```

| Flow | Crosses | Holds | State |
| --- | --- | --- | --- |
| 1 | Internet to firm network | Issues, history, links, sprints, names, some emails | Read client built; never yet run on a real site |
| 2 | PTS to the app | Investment requests, reported status, owners' emails | Importer built. How files arrive: firm |
| 3 | Secret store to server | Jira and database credentials | Read from the environment today. Secret store: firm |
| 4, 5 | App to database | Everything stored | Built for a local database |
| 6 | Server to a person | Portfolio screens, slides | Firm. Today's build is static files with no sign-in |

**The static build must never carry firm data.** It sends the whole portfolio to every browser, so nothing in it can be kept from anyone who can open it.

## 3. What is stored

| Data | Where | Why it matters |
| --- | --- | --- |
| Full Jira payload for each issue, with description | `raw` | May hold confidential or client information |
| Issue history | `raw` | Shows who did what and when |
| Account ids, names, emails where Jira shows them | `raw`, `core` | Personal data |
| PTS rows, with rejected ones | `raw` | Personal and financial planning data |
| Deliverables, evidence, risks, reviews | `core` | Shows control weaknesses and late regulatory work |
| Run records, errors, findings | `sync` | Can name issues |

Attachments are never read. Comments are not requested.

## 4. Who might cause harm

- Someone outside the firm, through the hosting, a stolen credential or a tampered dependency.
- A colleague who can use the app but should not see a given project or issue.
- Someone who can edit Jira or a PTS file and wants to change a figure, or place harmful text.
- An administrator or developer with more access than the job needs.
- An AI build agent that makes a mistake or follows text planted in data.

## 5. Threats and controls

| # | Threat | Controls | Gap that remains |
| --- | --- | --- | --- |
| T1 | The Jira credential is stolen | Built: read only from the environment, never from the command line; errors name variables and never values; sent only to one fixed Atlassian address, with no redirects. Firm: secret store, rotation, alerts before expiry | Anyone who can read the server's environment can read it |
| T2 | The credential is used to change Jira | Built: the sync can send only a fixed list of read requests. Firm: the account itself has read access only | The list protects our code, not a stolen credential. Only the account's own permissions do |
| T3 | A person sees a project they may not see in Jira | Pilot: a named group whose members can already see every project loaded (firm). Later: access mirrored from Jira and enforced in the database | The pilot has no access control by project. Group membership must be checked by hand |
| T4 | A restricted issue leaks through a list, a total or a linked issue | Designed: left out at load, checked twice, purged when a level is added (packet 12 and 13) | Text in an open issue can mention a restricted one |
| T5 | Text from Jira or PTS runs as code in a browser | Built: the interface escapes text, and the only raw HTML is a fixed script for the theme. Designed: formula-safe exports | No content security policy yet. Set it at the host before the pilot |
| T6 | A harmful or broken PTS file | Built: size limit, strict columns, every row checked, rejected rows kept with a reason, a pause before large deletions | Files are not signed. Who may place them is a firm control |
| T7 | A wrong or partial load is shown as fact | Built: a failed run keeps the last good data; a short list is an error, not a deletion; large deletions wait for a person. Designed: a stale label at 15 minutes; a comparison with Jira and PTS | A rule can be wrong on correct data. The pilot's acceptance check covers samples |
| T8 | Somebody alters data in the database | Firm: separate accounts for migration, loading and reading; network limits; encryption | The code uses one database account today |
| T9 | Somebody denies approving something | Designed: an append-only audit trail tied to a signed-in person | The audit trail today is in the browser only, and people choose who they act as. It proves nothing yet |
| T10 | A dependency is tampered with | Built: exact versions, a lock file, a licence list. Planned: dependency, secret and static scans in CI | No scan runs in the pipeline today |
| T11 | Secrets or firm data reach the repository | Built: environment files are ignored by Git. Designed: a scan of the code and its history (task 01.1) | The repository is a personal one. It must move before any firm data touches it |
| T12 | The sync overloads Jira, or is made to | Built: one request at a time, waits when told to. Designed: an agreed hourly limit, checked before each request | The limit is not agreed yet |
| T13 | The app or database is unavailable | Firm: backups, a restore rehearsal, support hours | No targets agreed. Delivery can carry on without the app |
| T14 | Firm data reaches a developer's computer | Rule: firm data only in firm environments. Built: the sandbox commands refuse a site not marked as a sandbox | That mark is set by the person running the command. The local database uses a fixed password and listens on every network interface: invented data only |
| T15 | A build agent acts on planted text, or makes an unsafe change | Agents hold no production credentials. Every change is reviewed by a different agent, and at the firm by a named engineer | No named engineer yet (decision 12) |
| T16 | Data is used to judge individuals | The product shows teams and projects, not rankings of people. Firm: privacy assessment | Core Four names and review times can still be read that way |

## 6. The restricted-issue choice

| | Account can see restricted issues | Account cannot |
| --- | --- | --- |
| First line of defence | Our filter | Jira |
| When an open issue becomes restricted | Purged at the next sync | Looks deleted: marked deleted that night, and its data kept until retention removes it |
| If our filter fails | A restricted issue could be stored | It could not |

Our recommendation is that the account **cannot** see them, because then a mistake in our code cannot leak one. The filter stays as a second line. The nightly delay then needs accepting, or the purge extending to every deleted issue.

## 7. Must be true before firm data is loaded

1. The code is in the firm's repository, the scan of its history is reviewed, and a named engineer is accountable.
2. Data is classified, and the privacy assessment is done.
3. The app runs on the firm's hosting, behind its sign-in, limited to the named pilot group.
4. Each member of that group is confirmed able to see every project loaded.
5. Credentials come from the secret store. The Jira account has read access to the pilot projects only.
6. Loading, reading and migration use separate database accounts. Connections and storage are encrypted.
7. Restricted issues are left out, and the tests for it pass (task 13.1).
8. A content security policy and frame protection are set at the host.
9. Retention is agreed, and deletion is tested.
10. Dependency and secret scans pass in the firm's pipeline.

## 8. Review again when

Writing to Jira is added; a reasoning model is used; access goes beyond the pilot group; webhooks open an inbound connection; a new source is added; or an agent platform connects.
