# Governance templates

**For the product owner.** Three sheets to fill in before the pilot (WP06). The tables here are the blank forms. Keep the working copy in one workbook or one Confluence page that the whole pilot team can open, and name the person who keeps the master copy (the product owner, unless you decide otherwise). Do not fill in these Markdown tables in the repository. Each starts with how to fill it in and one example row in *italics*, which you replace. All names in the examples are invented.

## 1. Decision log

Add a row when a decision changes scope, cost, dates, risk or who is responsible. Never edit a decided row: add a new one that replaces it.

| Column | What to write |
|---|---|
| No. | The next number. Continue the numbering in the extensions plan, which ends at 18 |
| Date decided | The day it was decided, for example 14 Jan 2027. Blank while open |
| Question | What had to be decided, as a question |
| Decision | What was chosen, in one or two sentences. Blank while open |
| Why | The main reason, and the option you turned down |
| Decided by | The one person who had the final say |
| Raised on | The day the question was first asked. It shows how long a question has been open |
| Raised by | The person who asked it |
| Needed by | For an open question: the date after which work is held up |
| Affects | Work packages or releases, for example WP12 or release R1 (not detection rule R1) |
| Status | Open, Decided or Replaced by (number) |

| No. | Raised on | Raised by | Date decided | Question | Decision | Why | Decided by | Needed by | Affects | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| *19* | *7 Jan 2027* | *A. Patel* | *14 Jan 2027* | *Which two Jira projects are in the pilot?* | *The exposure and margin projects* | *Both use the template and share one sponsor. The reporting project was turned down because it is mid-migration* | *J. Smith, sponsor* | | *Release R1* | *Decided* |
| | | | | | | | | | | |

## 2. Responsibilities

One row for each thing that needs doing or deciding. Write people's names, not team names.

| Column | What to write |
|---|---|
| Does it | Who does the work. Can be several people |
| Answers for it | The **one** person who has the final say and is answerable for the result |
| Asked first | Whose view is needed before it is decided |
| Told after | Who needs to know the result |

| Activity or decision | Does it | Answers for it | Asked first | Told after |
|---|---|---|---|---|
| *Choose the pilot projects* | *A. Patel* | *J. Smith* | *Pilot project leads* | *Steering group* |
| Release go or no-go | | | | |
| Approve changes to the code | | | | |
| Agree or change a rule's threshold | | | | |
| Change the Jira template | | | | |
| Decide who may see pilot data | | | | |
| Decide the firm's position on models and agents | | | | |
| Switch a section on for a portfolio | | | | |
| Fix data-quality findings in Jira | | | | |
| Answer pilot users' questions | | | | |

Check before you finish: every row has exactly one name under "Answers for it". For "Approve changes to the code", "Agree or change a rule's threshold" and "Decide who may see pilot data", the name under "Does it" is the person who makes the change or request, and the name under "Answers for it" is the person who approves it. The two must be different people.

## 3. Baseline timings

Measure how long things take **before** the pilot, so you can show whether it helped. The same people should time the same tasks again after eight weeks of use.

**How to measure**

1. Pick at least 5 people who do the task, from both pilot projects.
2. Each times the task 3 times, on real work. Estimates from memory don't count.
3. Count hands-on time only. Leave out waiting for other people.
4. Write minutes as whole numbers.
5. Task D waits for a dependency to go late, so it cannot be timed on demand. Record the times you have, even if that is fewer than 3 for a person or fewer than 5 people, and say so in Notes. Do not invent or estimate the rest.

| Column | What to write |
|---|---|
| Date | The day it was timed |
| Person | Initials, or a number if you prefer not to name people |
| Role | For example Product Manager, delivery lead |
| Task | One letter from the task list below |
| Minutes | Hands-on time |
| Deliverables covered | How many the pack or check covered, so sizes can be compared. Write 1 for tasks B and C, and leave it blank for task D |
| Notes | Anything unusual, for example "first time doing it" |

| Letter | Task | Starts when | Ends when |
|---|---|---|---|
| A | Prepare a programme status pack | You open the first source | The pack is ready to send |
| B | Check whether a reported status matches the facts for one deliverable | You open the deliverable | You could defend the answer |
| C | Gather the evidence for one stage review | You start looking | All required evidence is listed, or known to be missing |
| D | Find who is holding up a late dependency | You notice it is late | You know whom to call |

| Date | Person | Role | Task | Minutes | Deliverables covered | Notes |
|---|---|---|---|---|---|---|
| *11 Jan 2027* | *AP* | *Delivery lead* | *A* | *145* | *12* | *Two sources disagreed* |
| | | | | | | |

**Counts to take once, on the same day**

| Measure | How to count it | Date | Number |
|---|---|---|---|
| Status surprises | In the last 3 months, count the deliverables whose last reported status before a steering meeting was Green and which were Red at that meeting or in the week after. Take the status from the steering packs or from the PTS history | | |
| Open data-quality findings | Count all data-quality findings (every DQ code) for the pilot projects after the first sync and the first portfolio import. They are saved with each sync run and import run. No screen shows them yet, so ask the engineering lead for the list from those runs | | |
| Reviews decided with evidence | Of the last 20 stage reviews, how many had all required evidence linked | | |

**Summary to fill in at the end.** For each task use the middle value when all times are put in order, not the average, because one very slow case would distort it.

| Task | People timed | Times recorded | Middle value before | Middle value after 8 weeks | Target, set by the sponsor |
|---|---|---|---|---|---|
| A | | | | | |
| B | | | | | |
| C | | | | | |
| D | | | | | |
