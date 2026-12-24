# Delivery Intelligence

A working, visual prototype of evidence-based delivery reporting over a simplified delivery hierarchy, with governed AI agents. One presenter can drive it in about eight minutes, with a built-in guided demo mode. Everything runs in the browser over synthetic data.

Read [`DESIGN.md`](DESIGN.md) for the specification and [`CONTRACTS.md`](CONTRACTS.md) for how the code is organised and extended.

## 1. Problem

Delivery status is reported by people, one level at a time, and it drifts from what the records show. A deliverable can be reported Green while a test is failing, control evidence is missing and a dependency from another hub is late. Three different questions get answered by one number:

- How much of the planned work is closed?
- How much of what was promised has the business accepted?
- Is there verified evidence that it can be released?

The prototype shows what it looks like when those three are computed separately from the underlying records and always shown side by side, and when agents do the checking and drafting while a named person stays accountable for every change.

## 2. Approach

**What it is.** A static Next.js application with a synthetic portfolio, a rules engine, a set of scripted agents and thirteen routes. It is meant to be imported into another environment and continued.

**What it is not.**

- Synthetic data only. Every name, figure and date is invented. No employer names, logos, internal tools or internal templates appear anywhere.
- No live connections. It does not call Jira, a portfolio system or any model.
- The agents are deterministic scripts that compute over the data and are labelled `Scripted agent`. Nothing here is a model output.
- No persistence. A page refresh returns to the seeded state. Approvals change in-app data only, standing in for a Jira write.
- No money and no headcount.

**The model it demonstrates.**

1. *A simplified delivery hierarchy with a book-of-record boundary.* Investment Request, then Initiative, Programme or Project (moderate and high activity-risk requests only; low risk takes the standalone route), then Technology Deliverable, then Outcome. The portfolio system is the book of record down to and including Outcome, and owns reported RAG at deliverable level and above. Jira holds the work below: Epic, story-level items and sub-tasks.
2. *One deliverable to many Epics.* Each Epic carries a Deliverable ID and belongs to exactly one deliverable. Story-level items carry an Outcome ID, and an outcome can draw work from several Epics of the same deliverable.
3. *Five lifecycle stages.* Ideation and Requirements; Design and Specifications; Risk, Control and Compliance Reviews; Build, Test and Validate; Delivery and Launch. Moves are allowed forward and back between neighbours. Each stage has an agent assist, reviews by the deliverable's Core Four (Product Manager, Tech Lead, In-Business Risk Lead, UX Design Lead: the specialists confirm first, the Product Manager decides the gate last, and only the role holder can decide) and evidence it should leave behind. Before the first gate the requirements are validated (Pass, Conditional pass or Fail), and each deliverable carries a governance mode set by the Product Manager and advised by the Risk Lead; a relaxed mode on T3 or T4 work is flagged. The reviews are illustrative and set in `lib/config/pdlc.ts`; they are not presented as any organisation's official gates.
4. *Three separate measures.* Work completion (closed points over total points), accepted outcomes (every mandatory acceptance accepted by a named human, plus a business acceptance evidence record) and delivery readiness (`ready`, `not ready` or `unknown`, never a percentage). None is derived from another: 100% work completion does not make an outcome accepted, and accepted outcomes do not make a deliverable ready. Evidence-based RAG is computed from sixteen rules and is always shown beside the reported RAG, never in place of it.
5. *Governed agents.* An agent can never approve, accept an outcome or set readiness. Approval needs a named human who is not the item's assignee. The autonomy ceiling follows the work item's risk tier (T1 may auto-apply specifically allowed changes, T2 and T3 propose only, T4 is advisory only). Every run, proposal, approval and refusal is written to the audit trail. Reported RAG can never be changed by an agent or an approval.

**Architecture.**

```
app/ and components/   routes and client screens (Next.js App Router, static export)
lib/store              one in-memory store: reset, approvals, audit trail, demo clock
lib/engine             rollups, rule checks, evidence-based RAG, plan maths (pure functions)
lib/agents             agent definitions, runner, proposals, autonomy rules, ModelProvider seam
lib/data               DataSource interface: SyntheticSource now, a Jira source later
lib/config             terminology, thresholds, demo clock, estate figures, demo script
```

Stack: Next.js 16 (static export), React 19, TypeScript (strict), Tailwind 4, `d3-geo`, `d3-scale`, `d3-shape`, `topojson-client`, `world-atlas`, `motion` and `lucide-react`. Charts are hand-built SVG. All versions are pinned in `package-lock.json`.

## 3. Demonstration

Run it (section 4) and press **Start guided demo** in the top bar. The demo walks the twelve steps below. A slim bar docked at the bottom of the screen shows the point to make, what to do on the screen, and the time against the indicative time for the step. It collapses to a pill (Escape) and a step list lets you jump to any step. The script is data, in [`lib/config/demo-script.ts`](lib/config/demo-script.ts).

The story is carried by two synthetic deliverables:

- **TD-1001, "Counterparty exposure — stress scenario reconciliation"**, three Epics across two hubs, four outcomes. Reported Green; evidence-based Red. 82% work completion, 1 of 4 outcomes accepted, not ready: the reconciliation test is failing, control evidence is missing, a market-data dependency from a hub on another continent is nine days late, and the linked risk has had no update for 23 days.
- **TD-2001, "Limit-monitoring dashboard filters"**, a standalone low-risk deliverable that starts at Ideation and Requirements and is walked through the lifecycle.

| Step | Screen | Route | Point to make |
|---|---|---|---|
| 1 | Portfolio | `/` | Every number is computed from the underlying records, and in several places reported status and the evidence disagree. |
| 2 | Hierarchy | `/hierarchy` | The portfolio system owns everything down to Outcome; Jira owns the work below it; one deliverable can have several Epics. |
| 3 | Deliverable detail | `/deliverables/td-1001` | TD-1001 is reported Green with 82% of the work done, yet 1 of 4 outcomes is accepted and it is not ready to release. |
| 4 | Global | `/global#hero` | The market-data dependency for TD-1001 comes from a hub on another continent and is nine days late. |
| 5 | Plan | `/plan` | The late dependency pushes the forecast for TD-1001 past what the quarter has committed to. |
| 6 | Lifecycle | `/lifecycle` | The same portfolio sits across five lifecycle stages, with an agent assist at each one and the Core Four confirming before the Product Manager decides the gate. |
| 7 | By role | `/roles#role=risk-lead` | Each of the Core Four sees what is waiting on them; the Risk Lead has TD-2001 to confirm, and a seat filled late is flagged as plainly as an empty one. |
| 8 | PDLC workflow | `/lifecycle/td-2001` | TD-2001 moves forward only when each Core Four role holder has confirmed and the Product Manager approves the gate, and a test that fails before launch sends it back to Build. |
| 9 | Agent centre | `/agents#run-raid-quality` | The agent only proposes; a named person approves, and the findings count drops everywhere the moment they do. |
| 10 | Deliverable detail | `/deliverables/td-1001#status` | The weekly status for TD-1001 is drafted from the records, and every sentence carries a citation you can open. |
| 11 | Blueprint | `/blueprint` | The target template makes the model repeatable: a Deliverable ID on every Epic and an Outcome ID on every story. |
| 12 | Pilot evidence | `/evidence` | What would be measured against a baseline, and the ask: authority to run the pilot. |

Indicative total: about eight and a half minutes. Starting the demo offers to reset first, so every run starts from the same state. **Reset demo** in the top bar ends the guided run and restores the seeded data.

Keyboard in the guided demo: Right, Page Down or N for next; Left, Page Up or P for previous; Escape collapses or expands the bar. Those plain keys act only when focus is on the page body or inside the demo bar, so the tree, tab and timeline widgets keep their arrow keys; from inside a widget use Alt+Right and Alt+Left. Nothing fires while focus is in a text field, select or text area. The state (running, step, collapsed) survives navigation and a reload in `sessionStorage`.

### Screen-by-screen guide

| Route | Screen | What it shows |
|---|---|---|
| `/` | Portfolio | Follows the chosen scope, with a side-by-side table of the portfolios in it. Counts by hierarchy level, the three measures as portfolio figures, reported against evidence-based RAG, the list of status disagreements (each opens its deliverable), health by programme, stage distribution and data freshness. |
| `/hierarchy` | Hierarchy explorer | An expandable tree from Investment Request to story, a band marking the book-of-record boundary, standalone deliverables shown as a distinct route, activity risk per request. Click a key (or press I) to open the record panel: fields, source system and findings, with a prototype edit mode for the Core Four and delivery lead. Full keyboard support. |
| `/deliverables/[id]` | Deliverable detail | Every deliverable has a page. The three measures side by side with the reasons behind readiness; Epics, outcomes with acceptances and who accepted them, work by outcome, the evidence register, RAID, dependencies, findings, the pod (led by a Core Four panel: four seats, each In place, Not named or Joined late, with a Holds two roles marker where one person has two seats, which is allowed), and a drafted weekly status whose citations open the cited record. Hashes: `#status`, `#evidence`, `#outcomes`, `#work`, `#raid`, `#milestones`, `#pod`, `#why`. |
| `/plan` | Plan | A timeline following the hierarchy with year, quarter, month and sprint zoom, today line, milestones (regulatory ones distinct), forecast against plan and the knock-on effect of late dependencies. A side panel opens a deliverable and lists its Epics; Outcome, story and Epic keys open the record panel. |
| `/global` | Global | A world map of 18 delivery hubs on six continents sized and coloured from the data, dependency arcs (late ones distinct), a hub panel, and a list view with the same information. `#hero` opens the focused dependency view. |
| `/lifecycle` | Lifecycle | The five stages as columns with two-way connectors, deliverables placed by stage, agents available per stage, which Core Four roles confirm at each stage (the Product Manager decides the gate), a "Waiting on Risk Lead" or "Gate pending" line and a gap marker on each card, and the human and agent share of work per stage. |
| `/roles` | By role | Pick a Core Four role (and optionally a person in it): what is waiting on that role, what is coming up, and the seat gaps, with an "Open workflow as" button that lands on the workflow with the persona preselected. Counts per role in a header strip. Supports `#role=risk-lead` and `#person=<id>`. |
| `/lifecycle/[id]` | PDLC workflow | One deliverable's run through the stages: run the stage agent, take the Core Four through their confirmations (one row per role, the Product Manager's gate last; the highlighted control switches persona and acts in one click; an empty seat or a person in two seats is shown plainly), record the requirements validation before the first gate (Pass, Conditional pass with its conditions, or Fail), advise on and set the governance mode, simulate evidence arriving, accept criteria, move forward or back. Forward is disabled with the reason shown until every review is approved. Open with `#act-as=<personId>` to preselect the persona. The three measures update live. |
| `/agents` | Agent centre | A catalogue of nine scripted agents with stage, mode and autonomy ceiling; a run console that plays each step; an approval queue with before and after; governance refusals; an audit trail. Hashes such as `#run-raid-quality`, `#status-hero`, `#audit` preselect without running. |
| `/blueprint` | Template blueprint | The current templates beside the target template, issue types mapped to the hierarchy, the new fields, the many-Epics-to-one-deliverable pattern and rollout across the project estate. |
| `/evidence` | Pilot evidence | Baseline against assisted effort, exception counts, draft acceptance and weekly users. Each chart is an empty frame (real axes, no values, tagged "Not measured yet") until the pilot measures it; the figures are filled in [`lib/config/pilot.ts`](lib/config/pilot.ts). The pilot ask. |
| `/about` | About this build | What is computed, scripted, sample or planned, and how to plug in real data and a model. |

A portfolio switcher under the wordmark in the left navigation sets the scope every list screen follows. The app opens on Risk and Capital Technology (under Markets Technology), which holds three portfolios; Finance Technology holds the Finance Ledger portfolio; All portfolios shows everything loaded. Choosing a loaded scope filters the screens and recomputes their totals from the records in scope; a function that is not loaded opens a labelled preview and never changes the data. A deliverable's own results are the same in every scope.

Every scripted, simulated, sample or placeholder element carries a provenance badge: `Sample data`, `Computed from data`, `Scripted agent`, `Portfolio system (reported)`, `Planned`, `Simulated evidence`.

## 4. Running locally

Requires npm and a long-term-support release of Node: 22 (22.22 or later) or 24 (24.15 or later). Odd-numbered releases such as Node 25 work but make `npm install` print `EBADENGINE` warnings from the test tooling. Works on Windows, macOS and Linux.

```bash
npm install          # install the pinned versions from the lockfile
npm run dev          # development server on http://localhost:3000
npm run build        # static export to out/
npm start            # serve out/ on http://127.0.0.1:3000
```

Checks:

```bash
npm run typecheck    # Next route types, then tsc --noEmit (strict)
npm run lint         # ESLint
npm test             # Vitest: data, engine, agents, governance, store, config
npm run e2e          # builds, serves out/ on port 4173, runs the Playwright browser tests
```

- The application is fully static. It has no server code and makes no network request at build time or run time, to any host. The fonts are bundled from npm packages and the map geometry is embedded (`world-atlas`). The browser tests assert that no request leaves the machine.
- The browser tests use the Chromium that Playwright already has. Do not run `playwright install` on a restricted machine; if the browser is somewhere else, set `PW_CHROMIUM_PATH` to its executable (for example `/opt/pw-browsers/chromium`). They run at 1920 wide, and the route checks also run at 1366.
- The demo clock is fixed at 8 March 2027, so every screen shows the same thing on every run.

### Database (phase 1)

By default the app does not use a database (see "Data source and clock" below). Phase 1 adds a Postgres 16 schema (`lib/db`), a writer that loads a snapshot into it, and `DbSource`, which reads it back; the contract test proves the round trip is identical to the synthetic source. The static export builds without a database. Docker is needed only for the database tests.

The [missing-value guide](../../delivery/wp11/missing-values.md) covers incomplete records on every route and in slide exports. Run `npm test -- sparse work-products` for the focused checks. The Postgres suite also checks all 21 nullable fields and replays Jira Work Product changes.

Run `npm run db:migrate` before using an existing database with this version. Migration `0002` adds Work Product issue keys, owners and document links. After a sync, open a deliverable’s workflow to inspect the products for each stage. A completed document does not count as passing release evidence.

```bash
npm run db:up        # Postgres 16 in Docker on localhost:55432 (set DI_DB_PORT to use another port)
npm run db:seed      # apply the migrations, then load the synthetic book (add: -- --functions treasury)
npm run test:db      # database and sync integration tests on a disposable database
npm run db:down      # stop the container
```

Copy `.env.example` to `.env` to set `DATABASE_URL` (the default matches `docker-compose.yml`; if you change the port, change it in both). `npm test` skips the database tests with a message when `DATABASE_URL` is not set. After a change to `lib/db/schema`, run `npm run db:generate` and commit the new migration; never edit a generated migration.

### Import a sample portfolio extract

Use a fresh local Postgres database and set `DATABASE_URL` as above. Run these commands from `prototypes/delivery-intelligence`. Keep imports separate from `db:seed`, which replaces the snapshot. The sample book and imports use overlapping references.

```bash
npm run db:migrate
npm run import:portfolio -- lib/sync/portfolio/fixtures/pts-20261126-1730
npm run import:portfolio -- lib/sync/portfolio/fixtures/pts-20261127-0900
```

The first extract contains ten requests. The second removes one and updates the reported status for TD-1001. An empty directory of people produces `unknown-email` warnings and leaves owners unset. The importer stores links and status history even if the corresponding Jira issues have yet to arrive. Jira sync reapplies those assignments when their targets arrive. A portfolio extract alone cannot populate the full application.

Use `--json <file>` to save the result outside the extract folder. If that file cannot be written, the command says so and ends with code 1, but the import stands.

An extract is rejected when every row of a file fails its checks, or when more than five rows and over 10% of a file do (`maxRejectedRows` and `maxRejectedShare` in `lib/config/portfolio-feed.ts`). Nothing is loaded, and the corrected extract can use the same id. Below that limit the good rows load. The counts name the loaded rows, and `skipped.<file>` the others.

More than 10% missing from any supplied snapshot file pauses the load. Inspect the listed references before rerunning the same command with `--confirm-deletions <extract-id>`. Only the listed deletions are accepted: anything new pauses again. A row that fails a check keeps its loaded record, and a row whose reference cannot be read stops all deletions from that file. An extract that uses a reference of the synthetic book is refused. A missing optional nodes file leaves existing nodes in place. The [phase 2 plan](../../delivery/phase-2/plan.md) lists the remaining checks.

### Jira sync and sandbox checks

Run these commands from `prototypes/delivery-intelligence` with Node 22.15 or newer. The seed preview works offline with no credentials or database.

```bash
npm run jira:sandbox-seed -- --dry-run --project DEMO
npm test -- lib/sync/jira/sandbox-book.test.ts lib/sync/jira/run.test.ts
```

The preview prints logical field names, placeholder issue keys and transitions. Its [expected results](lib/sync/jira/sandbox-book.expected.json) have three parts: `offline` is the complete fixture book, `live` is what a seeded sandbox should give once the manual cases are set, and `manualEffects` lists the figures that differ while a manual case is not set. Compare a real load with `live`. Some invalid values, history and relationships need manual checks. See the [sandbox report](../../delivery/phase-2/build-report-2.5.md) for limitations.

**Only the product owner runs the commands below against Jira.** Follow the [sandbox setup and review steps](../../delivery/phase-2/plan.md#4-setup-for-the-live-gate-and-pilot). Put credentials and scope in the ignored `.env` file using `.env.example`. Set `JIRA_SITE_KIND=sandbox` for the sandbox directory. Optional `JIRA_SANDBOX_ACCOUNTS` is a JSON object mapping fixture account IDs to sandbox IDs. Unmapped user fields are omitted during seeding.

The seed command writes to an empty sandbox project only. It checks the site kind and the exact cloud ID, then asks Jira which site that ID belongs to and stops unless it is the one you named with `--confirm-site`. Run it as a person, not an app account: the template's automation reverts an acceptance made by an app account. Jira writes cannot be rolled back as a group. If a run stops part way, open the project in a browser, then start again with a new empty project.

```bash
npm run jira:sandbox-seed -- --project <KEY> --confirm-sandbox <cloud-id> --confirm-site <your-site.atlassian.net>
```

**`sync:jira:dry` reads Jira over the network.** It runs the normaliser without a database. The other sync commands read Jira and update Postgres. Use one migrated database per site, separate from the synthetic snapshot and database test suites. These share deliverable IDs with the fixture book.

```bash
npm run sync:jira:dry -- --json dry.json
npm run db:migrate
npm run sync:jira -- --mode backfill --json backfill.json
npm run sync:jira -- --mode incremental
npm run sync:jira -- --mode reconcile
SYNC_TIME_ZONE=Europe/London npm run sync:watch
```

The incremental search reads each project back to its own cursor, plus five minutes. It uses a relative date, so time zones do not matter. Reconcile fails on an empty list. It pauses when a project loses every issue, or more than five issues and over 10% of its live issues. A run in any mode fails when a status of the template is not on the site. It pauses when more than five records and over 10% of one table would disappear although their issues are still in Jira, for example after an issue type was renamed. This covers PDLC reviews and work products too, and records deleted in the same run do not count towards the 10%. A run also pauses, whatever the count, when it would leave a table with no live records although the table had some: for example after every deliverable of a small pilot was retyped, or when a reconcile finds every RAID item or milestone deleted in Jira. Records that go only with their deliverable, or because their issue was deleted in Jira by this run, count. A smaller loss that leaves records in every table does not stop the run, but the command prints it and the run lists it as `records-retired` (or `deliverable-retired`) with the table and the issue keys. Look at these: a few in every run add up. Check permissions and the Jira settings, and review the printed keys. Then repeat the run in the same mode with `--confirm-deletions <paused-run-id>`. Additional losses require a new review. When a board returns no sprints, the stored sprints that no other board returned are kept, and the run names them. People from Jira follow the name that Jira shows. Keep JSON reports private as they can contain field values.

**Scheduled sync.** `npm run sync:watch` looks every minute at what is due and runs it. `npm run sync:due` does one such tick and ends, for an outside scheduler. Use one of the two, not both. For each project: an incremental 10 minutes after the last one, a reconcile each night from 02:00 in `SYNC_TIME_ZONE`, and a backfill when the project is not loaded or its backfill is unfinished. A failed run is retried after 1, 2, 4 and 8 minutes and then every 10; a reconcile stops after its fifth failure of a night; a refused sign-in stops all runs for an hour. After two incremental runs in a row end on the points limit, the schedule runs a catch-up backfill from the project's cursor. The schedule never passes `--confirm-deletions`. A log line holds counts and error codes only. A project that was loaded before this version has no backfill position, so the schedule backfills it once.

**Points limit.** Every command that calls Jira needs `JIRA_POINTS_PER_HOUR`. A run reserves points in `sync.budget_use` before it sends requests: up to 10% of the hour for an incremental and 25% for other modes, which together may use at most 70% of the hour. A run that cannot reserve, or that uses up the limit, ends `failed` with the code `budget`. A run that Jira itself stops (its `X-RateLimit-Remaining` header leaves no room) ends `failed` with `jira-limit`: the schedule then runs nothing for any project until Jira's `X-RateLimit-Reset` time (at most an hour), or after 1, 2, 4 and 8 minutes and then every 10 when Jira gives none, and such stops never start a catch-up. The cost of each request in `lib/config/jira.ts` is a **placeholder estimate**. A dry run records its use when `DATABASE_URL` is set, and says when it does not.

**Backfill in steps.** A backfill saves its position and goes on from there after a failure, a restart or a budget stop. While it is unfinished, the other modes of that project are refused. Its last step builds the records; if that step pauses, nothing runs for the project until a person runs `--mode backfill --confirm-deletions <paused-run-id>`. A backfill by hand without it reads from Jira again. A manual backfill of a loaded project asks for `--yes`, because it stops that project's other syncs until it ends; `--project <key>` limits any manual run to one project.

**One run per project, on two connections.** Each Jira run takes its own two connections from the pool: one holds a session lock for every project of the run until the run ends (and writes the run's record), the other runs the data transaction. A second run for a project that is running is not queued: it is *refused*, prints "Another Jira sync is running for <project>", exits with code 1, and writes no record and makes no request. A run that was killed leaves its record as `running` until the next run for the same project marks it `failed` with the error `interrupted`. The server notices a lost client in about a minute (TCP keepalives set per connection), so a lost machine does not hold a lock for hours.

`SYNC_DB_CONNECTION` is `direct` (the default) or `session-pooler`. With any other value, such as `transaction-pooler`, every sync command refuses to start: session advisory locks need a direct connection or session pooling. Behind a pooler the keepalives protect only the pooler's link, so set the pooler's own client timeout.

**Restricted issues are never stored.** Every search asks only for issues with no security level (`... AND level is EMPTY`). Each run first asks Jira which issues in scope do have one (`level is not EMPTY`, fields `id`, `key`, `security` and the Deliverable ID only) and keeps their ids, keys and Deliverable IDs in memory, never in a file or a row. An issue that arrives with a level anyway is dropped. A stored issue that gains one is purged from every table, with its links, its history, the places other rows name it and past runs' findings, before the run writes anything else. A portfolio row that names a restricted deliverable or Initiative stays in the portfolio tables but is not applied; `sync.withheld_ref` holds only a hash of its target. If Jira refuses `level` (a site without issue security may), the run fails and says so: it never searches without the filter. A site that does not report the `security` field also fails.

**A held slot.** When a purged issue was behind a review or work product, the slot shows no better than it did before the purge, names no reviewer, owner or link, and the workflow screen shows "Held: ask the product owner". Only the deliverable's product manager (the gate role) or the product owner named in `SYNC_PRODUCT_OWNER` releases a hold, with a reason of at least 10 characters. Every release is kept in `sync.held_release` with who released it and which right was used (`basis`: `gate-seat` or `product-owner`); the table refuses an update, a delete and a truncate, and a hold cannot be deleted without a recorded release. The next run then shows the slot as Jira shows it. **Until sign-in exists (stage 3) the command cannot check who is typing**: `--by` is taken on trust, and the product owner is whoever `SYNC_PRODUCT_OWNER` names in the environment of that command, so anyone who can run it can release a hold. Check releases on the `product-owner` basis afterwards.

A review or work product issue that a reconcile finds gone (deleted, or restricted for a sync account that cannot see it) holds its slot too, as a purge does, so the gate never looks better for it. A real deletion is released the same way.

A search that Jira refuses with a 400 fails the run. When the answer names the field `level`, the message says the site may have no issue security; any other 400 (a project key that does not exist or is not visible, say) gets a plain search failure. The run never searches without the filter.

```bash
npm run sync:held
npm run sync:held -- --release TD-1001 build-test-validate tech-lead --by person-id --reason "Checked with InfoSec"
```

With `purgeDeleted: true` in `lib/config/jira.ts` (an InfoSec setting, off by default), a reconcile purges the issues it would mark deleted instead. An issue that comes back is rebuilt only from what Jira sends then.

**Deploying a version that has migration `sync_run_projects`: stop the sync first** (stop `sync:watch`, or the scheduler that calls `sync:due`), then run `npm run db:migrate`, then start it again. The migration marks every run that is `running` as `failed` (`interrupted`), because old records name no project, so it would also mark a run that is live during the deploy.

### Acceptance check

```bash
npm run accept:check -- --extract <the PTS extract folder last imported> --json <a new file outside the repository>
```

It reads Jira and the PTS extract again, with its own code, and compares them with the database: counts, every mapped field of a sample (`--seed <text>` repeats a sample, `--all` takes every record), and the field map. It only reads; its only rows are its own budget reservations, so it needs `JIRA_POINTS_PER_HOUR` like every Jira command, and the sync must have run in the last 24 hours. The console shows totals only. Exit code 0 for pass, 2 for pass with exceptions, 1 otherwise. **The JSON file holds real data**: it refuses a path inside the repository or a file that exists. It is written with mode 600, which Windows ignores: keep it in a folder only you can read, and on Windows file permissions are the firm's job.

```bash
npm run accept:sheet -- --from <the --json file> --out <a folder outside the repository>
```

It turns the JSON into a self-contained HTML page, `acceptance-<extract id>-<checked at>.html`, to print on paper or to PDF. The pilot user fills in the "Matches?", "Comment" and "Agreed action" boxes by hand, and signs the Summary with the product owner. Every printed page carries the result, the sync run ids and the first 12 characters of the JSON file's SHA-256. The page has no script and loads nothing. With `JIRA_SITE_URL` set (`https://<host>`, no path or port), "Where to look in Jira" is a link. **The sheet holds real data, like the JSON**: the command refuses an `--out` folder inside the repository and a sheet that is already there; keep both outside the repository. **The signed sheet goes back to the product owner**, who keeps it with the JSON it came from. The sheet is meant to be printed, not opened in Excel: its cells are marked as text so that a value starting with `=` is not a formula, but how Excel treats the page is not tested.

### Estate scan

The scan reads how every Jira project is set up, to see how far each is from the template. It only reads: the code can send the requests `--dry-run` lists and no others. When everything is read, the scan compares each project with template 0.3.0 (scores in seven dimensions, gaps, suggested maps, site warnings, and a class for every configuration and project) and ends `complete`. A scan that stops part-way stays `partial`, and the last complete one stays in view. A suggested map never applies itself: a person approves it, and the classes are then worked out again from the stored rows with `reassess` in `lib/estate/assess.ts`, with no new scan. The approval screen is a later task.

```bash
npm run estate:scan -- --full --dry-run       # checks the settings; no Jira, no database
npm run estate:scan -- --full                 # every project
npm run estate:scan -- --delta                # projects, and schemes not seen before
npm run estate:scan -- --project DEMO --json scan.json
npm run estate:scan -- --help                 # every option, the settings and the exit codes
```

The command takes only these options. Credentials come from the environment: any other argument, a token included, is refused, and the command does not repeat it. But npm prints the command line it runs and the shell keeps it in its history, so a token typed there must be revoked (`npm run -s` hides npm's line, not the history). `--json` takes a file name ending in `.json`. The scan's lock needs a direct connection or session pooling, so like the other sync commands it refuses to start when `SYNC_DB_CONNECTION` is anything but `direct` (the default) or `session-pooler`, in a dry run too. `--dry-run` calls neither Jira nor the database, and exits 0 only when the settings can be used. Any run that is not `complete` exits 1.

**Only the product owner runs it against Jira.** It has its own settings, `JIRA_DISCOVERY_*` in `.env.example`, and never uses the sync's. The account must see every project and its settings. A project hidden from it looks empty, so the scan leaves it as not assessed when its counts disagree.

`JIRA_DISCOVERY_SCOPES` lists the scopes the token was given. The scan refuses to start when the list is empty or holds anything but `read:` scopes. This checks what you wrote there, **not what the token can really do**. Check the token itself when you make it.

A run sends at most 5,000 requests (`lib/config/estate-scan.ts`). If it stops part-way, run the same command within 7 days to carry on, also after the database connection was lost. What Jira refuses, or answers in a shape that cannot be used, is listed as not read, and the scan goes on. A scan in which no scheme at all could be read fails and leaves the last complete scan in view. A delta cannot notice an edit inside a scheme it already knows, so run a full scan every week. Names, emails and descriptions of people are not stored, except the account id of a project's lead.

### Data source and clock

Two build-time switches, read from the environment or `.env` (see `.env.example`):

| Variable | Values | Default |
|---|---|---|
| `DATA_SOURCE` | `synthetic` (the seeded generator), `db` (a snapshot of Postgres) | `synthetic` |
| `APP_CLOCK` | `demo` (fixed 8 Mar 2027), `real` (the present) | `demo` for `synthetic`, `real` for `db` |

The app is a static export with no server, so the browser never talks to Postgres. With `DATA_SOURCE=db`, `npm run build` first runs `npm run snapshot`, which reads the database through `DbSource` and writes `.snapshot/bundle.ts` and `.snapshot/meta.json` (git-ignored). The build then bundles that snapshot in place of the generator. If the database is unreachable or empty the build stops before Next starts, and no snapshot is written. An unknown value for either variable fails the build and names the allowed ones.

```bash
npm run db:up && npm run db:seed          # a database to read (DATABASE_URL, as above)
DATA_SOURCE=db NEXT_PUBLIC_SECTIONS_PROFILE=production npm run build   # snapshot, then build from it (a db build must name its section profile)
npm run e2e:db                            # the browser suite against a db build: seeds, DATA_SOURCE=db, profile sample, APP_CLOCK=demo
```

With `APP_CLOCK=real` the static HTML is rendered with the clock at the snapshot's `generatedAt`; once the page is open the clock moves to the present, and is re-read every 5 minutes. A database seeded from the synthetic book gives the same data as the generator, so a `db` build with `APP_CLOCK=demo` renders every screen as the synthetic build does, except the source label in the sidebar and the About page. A `db` build is a snapshot: fresh data means a new build.

`npm run snapshot -- --on-request treasury` (or `SNAPSHOT_ON_REQUEST=treasury`) holds a function back from the loaded book and offers it as a loadable slice, as the synthetic build does; the default is none, so real data loads everything. The snapshot refuses a function no portfolio belongs to, and one that owns the hero or workflow deliverable. `e2e:db` uses this for every function the synthetic book offers on request.

**The database tests reseed it.** `npm run test:db` and `npm test` with `DATABASE_URL` set rewrite, and in places empty, the database `DATABASE_URL` names. Point it at a development database, then run `npm run db:seed` before a `db` build.

**How fresh the data is.** The top bar of every screen shows a freshness label, in words with an icon. Jira data is as of the **start** of its last successful run (anything changed after that may be missing). Each project counts: the oldest gives the time, a project that has never loaded makes it "Jira, not loaded (CARD)", and a project whose backfill waits for a confirmation is named in "waiting for a person (PAY)" while the others still give the time and go stale. The words give the data's time, in the computer's local time, not an age: "Jira, as of 09:04", then from exactly 15 minutes "Jira, stale: as of 09:04 (PAY)", with the date when it is not today; the tooltip has the age. The portfolio feed is as of its extract and turns stale at 26 hours. The label adds "last sync failed", "over the hourly limit" (a `budget` or `jira-limit` stop) or "waiting for a person" for runs after the last good one, naming their projects, also before anything has loaded. It says "clock problem" when the data is dated more than a minute after the computer's clock. When the last good runs could not read some records, it adds "3 records could not be read", which opens their issue keys and error codes, nothing more. It is worked out in the browser from the built as-of, so a static build goes stale on its own; the label sets one timer for the next change and announces a change to stale once to screen readers. With sample data the label shows nothing (the sample keeps its own "Sample data" marks) and is never called stale. No section switch hides the label, and nor does Labels off.

**Access control.** In `db` mode the snapshot, and so `out/`, can hold real Jira data once the sync has loaded it. Serve a `db` build's `out/` only behind access control, and never commit `.snapshot/` or `out/`.

### Labels on/off

A small tag button in the top bar, next to the theme switch, hides the explanatory layer for a crisper screen when you present it yourself. Default is **Labels on** (fully labelled, safe when someone runs the demo alone). Its tooltip and accessible name say "Labels on" or "Labels off"; **Shift+L** toggles it (ignored while focus is in an input, select or text area), and the Start guided demo popover has a matching "Labels on" checkbox. The choice is `data-labels="on|off"` on `<html>`, set before first paint and kept in `localStorage` (`di-labels`); **Reset demo** resets data only and leaves it alone.

With labels off these are hidden completely, not shrunk: provenance badges (Scripted agent, Simulated evidence, Simulated step, Planned, Computed from data, Sample data, reported), the page provenance pills in the top bar (replaced by one quiet "Prototype" marker), provenance columns and rows in tables and record panels, and explanatory notes, disclaimers and keyboard-hint lines. Notes are written with `DemoNote` (`components/ui`) and badges carry `di-demo-label`; one CSS rule in `app/globals.css` does the hiding. Section descriptions, status pills (RAG, readiness, severity, review state), figures, the guided demo bar, the sidebar line "Synthetic data for demonstration only" and the "Not measured yet" tags and page notice on Pilot evidence are content and always show. Exported slides are unaffected. A unit test fails if a known demo-note phrase is written outside `DemoNote`; the browser suite runs once with labels on and once with them off.

### Section switches

`lib/config/sections.ts` lists every screen and switchable part; `lib/config/section-switches.ts` says which are on; `lib/sections/evaluate.ts` is the one rule that decides what is visible. The profile is `NEXT_PUBLIC_SECTIONS_PROFILE`: `sample` (everything on; the default for a synthetic build), `production` (must be named for a `db` build; every entry starts off) or `test` (browser tests, synthetic data only). Any other value, or unset with `DATA_SOURCE=db`, stops the build. `NEXT_PUBLIC_SECTIONS_PREVIEW=1` lets the build show preview sections; nothing else can. An entry with no switch is off. A change takes effect at the next build.

**Hiding is not access control.** In the static build a hidden screen's code and data are still in the files that are served. The switches decide what the app shows; they do not keep anyone from reading the files. Every screen, part, link, slide and demo step follows the switches (task 32.3): a hidden screen's address shows "Not available", a hidden part is not drawn, no link is offered to either, totals and slides leave out portfolios an entry does not include (the scope banner says "Leaves out: ..."), and the guided demo skips steps whose screen or part is hidden. A decision that waits is never hidden: the Approvals screen (`/approvals/`, always on, holding the audit trail) lists waiting proposals and reviews, and a hidden workflow opens a decision view while a review waits. Links go through `SectionLink` and `useSectionNav` (`components/sections`); a lint rule (`eslint-rules/sections.mjs`, in `app/`, `components/` and `lib/**/*.tsx`) refuses `next/link` however it is brought in, the Next router and `redirect`, writes to `window.location`, screen addresses written out (whole, relative or built from pieces) and a plain `<a>` to an address from `hrefs` elsewhere. With every switch on, every screen shows what it showed before the switches existed; `components/sections/merge-base.test.tsx` checks this. `npm run slides` follows the switches. It refuses when `slides` is hidden, when the one slide named with `--kinds` is hidden, and when a pack has no slide with content left. It says how many slides were left out. Browser tests for the switches: `npm run e2e:sections` (builds with the `test` profile).

### What the browser tests cover (`e2e/`)

- Every route loads inside the shell with no console error, no failed request, no request leaving the machine and no horizontal overflow, at 1920 and 1366, including both dynamic routes for the two story deliverables and one other.
- Both themes on the portfolio screen, and the choice surviving a reload.
- Labels on/off: nothing labelled is visible on any route with labels off, the "Prototype" marker and sidebar line stay, the toggle (button, Shift+L, tooltip, demo popover checkbox) works, the choice survives a reload and Reset demo. The rest of the suite runs again with labels off (`chromium-1920-labels-off` project).
- The guided journey: start, all twelve steps by keyboard (and back), the keyboard rules, collapse, reload, reset.
- The main storyline (Green reported, Red by evidence, 82%, 1 of 4, Not ready) and a weekly status in which every sentence is cited, with a citation opening its record.
- Agent centre: run, approve, refusal as the item's assignee, and reset restoring the findings count, an empty queue and an empty audit trail.
- An approval in the Agent centre clearing a finding on a named deliverable's page, and reset bringing it back.
- The workflow walk-through to Ready by following the highlighted control (Core Four confirmations then the Product Manager's gate at every stage, a gate attempt refused while a confirmation is outstanding, the test failing at the pre-launch rerun and the move back to Build), then reset; an empty Core Four seat shown plainly; the `#act-as` persona link; the governance mode on TD-1008 (refused for the Risk Lead, set by the Product Manager, R17 cleared, reset restores it); and a Conditional pass on the requirements validation unblocking the first gate.
- By role: each role tab, counts and lists against the workflow logic, the Open workflow as button, the `#role` and `#person` hashes, seat gaps.
- Plan zooms and side panel, the focused dependency view and list view on Global, and the three Epics under the main storyline deliverable on Hierarchy.
- Slides: the TD-1001 pack, the basket (three slides from three screens, reorder, export, Reset clears it), the builder by hash and search, and pack dialogs, each checked by opening the downloaded file.

## Slides

The application turns what it already knows into editable PowerPoint, in two ways. **Single slides** are one view (a deliverable's verdict, an outcome's acceptance state, the portfolio's status disagreements). **Packs** are a complete, ordered deck for one scope. Both are built from the same data and engine results the screens show, as native tables, charts and text, so a slide and its screen never disagree. Specifications are deterministic: the same state and clock give the same deck.

**Where the buttons are**

- The small slides icon (*Add to slides*) sits on the portfolio headline, reported-against-evidence card, disagreements list, programme table, stage card and findings card; on programme, project and deliverable rows of the hierarchy explorer; on the deliverable page (verdict, readiness, the active tab, "Why the evidence says this", weekly status) and on each outcome; on the plan summary, the global region strip, the lifecycle board and the By role screen. Pressing it announces "Added to slides (n)".
- The **Slides** control in the top bar shows the basket count and opens a drawer: live previews, reorder with up and down buttons, remove, a deck name, *Open in builder* and *Export .pptx*. The basket lives in session storage and Reset demo clears it.
- *Export pack* buttons open a small dialog with the pack's options: on the deliverable header, each outcome, programme and project rows, and the portfolio headline.

**The builder** is `/slides`: choose a scope type and a record (searchable), then a pack or "Pick slides", set options, check the live preview and export. It reads hashes on load and when they change: `#scope=deliverable:td-1001`, `#scope=pm-node:pm-ccr&pack=programme`, `#scope=outcome:<id>`, `#scope=portfolio`, and `#basket` for the basket's slides.

**From the command line** (Node 22.15 or later, no browser):

```
npm run slides -- --scope deliverable:td-1001
npm run slides -- --scope pm-node:pm-ccr --pack programme
npm run slides -- --scope portfolio --no-agent-narrative
npm run slides -- --scope portfolio --role-queue
npm run slides -- --scope deliverable:td-1001 --kinds td-verdict,td-plan
```

Files are written to `out/slides/` (replaced by `npm run build`) and named `<scope ref>-<pack>-pack-<as-at date>.pptx`, for example `TD-1001-deliverable-pack-2027-03-08.pptx`.

**Packs**

| Pack | Contents |
|---|---|
| Outcome | cover, outcome summary, acceptance, work, evidence, how to read, records cited |
| Technology Deliverable | cover, contents, verdict, readiness evidence, outcomes, findings, plan, RAID, lifecycle position, pod, how it maps to the work tracker, weekly status, decisions, how to read, records cited. Options: an outcome summary per outcome; omit the agent narrative |
| Project | cover, contents, overview, deliverables, disagreements, plan, risks and dependencies, decisions, how to read, records cited. Options: append verdict slides (none, disagreeing, all); table row cap |
| Programme | as Project, for programmes and initiatives |
| Portfolio | cover, contents, status disagreements, reported against evidence, disagreeing deliverables, programmes, this quarter, lifecycle, regions, findings, executive brief, decisions, how to read, records cited. Options: omit the agent brief; add the Core Four queues after the lifecycle slide (the By role view, off by default); table row cap |

**Guardrails.** Every slide carries a footer ("Prototype · synthetic data · as at 8 Mar 2027", or the source systems and extraction date for real data) that cannot be turned off, and the builder and basket show it. Reported status always sits beside evidence-based status. The three measures stay separate and readiness is never a percentage. A measure that cannot be computed says so with its reason. Agent drafts are labelled as scripted. The Pilot evidence charts are not exportable. No slide text contains an internal id.

**Corporate template.** The look is matched in `lib/slides/render/theme.ts`; the library cannot open an existing `.potx`. To use the corporate master, open the generated deck, select all slides and paste them into a file built on the template with "Use destination theme". A template-based renderer would need a small server and its own approval (see `docs/SLIDES_PLAN.md` section 7).

## 5. Project structure

```
app/                    routes (page.tsx per route), theme.css (all colours and fonts), globals.css
components/shell/       frame: navigation, top bar, theme switch, labels toggle, reset, provenance badge
components/ui/          shared primitives (see components/ui/README.md)
components/charts/      hand-built SVG charts
components/<screen>/    portfolio, hierarchy, deliverable, plan, global, lifecycle, workflow,
                        agents, blueprint, evidence, about
components/demo/        guided demo: top-bar control, docked overlay, state in sessionStorage
lib/config/             terminology.ts, story.ts, pdlc.ts, risk-tiers.ts, thresholds.ts, estate.ts,
                        blueprint.ts, routes.ts, clock.ts, demo-script.ts
lib/data/               source.ts (DataSource), synthetic/ (seeded generator)
lib/engine/             measures, readiness, rules R1 to R17, evidence-based RAG, plan maths
lib/agents/             nine scripted agents, governance, playback, ModelProvider (see its README)
lib/store/              store, selector hooks, actions, indexes
e2e/                    Playwright browser tests
scripts/                next wrapper (telemetry off, network guard), static file server
```

## 6. Extending it

[`CONTRACTS.md`](CONTRACTS.md) says how a screen plugs into the store, actions, terminology and theme. [`DESIGN.md`](DESIGN.md) section 8 lists the steps after import. In short:

1. **Internal names.** Copy `lib/config/terminology.local.fallback.ts` to `lib/config/terminology.local.ts` (git-ignored) and override only the labels you need: systems, templates, levels, statuses. Every label in the interface comes from `terms`, so nothing else changes. Restart the dev server after creating the file.
2. **Brand.** Set colours, fonts and the logo in `app/theme.css`. All colours are variables there; components use theme tokens only.
3. **Estate numbers.** Set the real figures in `lib/config/estate.ts` (blueprint rollout) and the template content in `lib/config/blueprint.ts`. Replace the placeholders on the Pilot evidence screen with the measured baseline.
4. **Real data.** Implement `JiraSource` against the `DataSource` interface in `lib/data/source.ts` (read-only first), and read it through a snapshot (`scripts/snapshot.mjs`). Screens read through the store and the engine, so they do not change. A source can also offer functions on request (`loadable`, `loadFunction`): the synthetic source does this for Treasury & Liquidity Technology, which the switcher preview can load.
5. **A model.** Implement a `ModelProvider` (see `lib/agents/provider.ts`) against the approved platform. It would take over the wording only; facts and citations stay computed. Return it from `activeProvider()` behind a configuration flag.
6. **Thresholds, rules and tiers.** `lib/config/thresholds.ts` (rule thresholds and severities), `risk-tiers.ts` (required evidence and autonomy per tier) and `pdlc.ts` (stages, reviews, evidence).
7. **The demo.** Edit `lib/config/demo-script.ts`. Text may use the tokens `{heroRef}`, `{heroTitle}`, `{flowRef}` and `{flowTitle}`, filled from the data; ids of the two story deliverables are in `lib/config/story.ts`.

## 7. Limitations

- Synthetic data. The numbers, names and dates carry no real information, and the portfolio is generated by a seeded script.
- Agents are scripted and deterministic. They show the shape of governed agent work, not model quality. Changing the data changes their output; nothing is learned.
- Approvals update the in-app store only. There is no write-back, no authentication and no role enforcement: the presenter acts as a named sample approver and can switch persona to show a refusal.
- No persistence. Reload returns to the seeded state; the guided-demo position is the only thing kept, per browser tab.
- Test results arrive through a labelled "simulate evidence arriving" control. Nothing is executed.
- The review roles and evidence requirements are illustrative, not an organisation's gates.
- The Pilot evidence figures are placeholders. The blueprint's estate numbers are round synthetic figures.
- Designed for a 1920-wide screen and checked at 1366. It is not built for phones or tablets.
- Next steps are the list in section 6: a read-only Jira source, an approved model provider, internal terminology and measured pilot figures.

## 8. Sharing status

Synthetic data and generic names only. It has not yet been reviewed for sharing: the owner should check it for ownership, confidentiality and employer-policy issues before it goes beyond the owner, and should search the whole folder for any internal name before import. See [`docs/sharing-guidelines.md`](../../docs/sharing-guidelines.md) in the repository root.
