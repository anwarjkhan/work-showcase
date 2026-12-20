# Repository scan before the code moves (01.1)

**For the engineering lead.** Please review every finding and fill in the decision column. Task 01.1 is done when you have.

**Result: no live secret was found.** Two items of personal data and one private reference need a decision. Real names of people, clients and systems still need searching, with a list only you can supply.

## What was scanned

Every version of every file on every local branch, every commit message and every author: 1,388 file versions and 140 commits on 20 December 2026. The workbook was unpacked and searched. The six pictures were looked at by eye: they show invented names and figures.

To run it again, from `prototypes/delivery-intelligence`:

```
npm run scan:repo
npm run scan:repo -- --terms ../../../real-names.txt
```

Keep the list of real names outside the repository. Matches are never printed: the report shows the place, the length and a fingerprint.

## Needs a decision

| # | Finding | Where | Suggestion | Your decision |
|---|---|---|---|---|
| 1 | The owner's personal email address | Author of the commits | Start the firm's repository from a clean copy, without this history | |
| 2 | A computer user name, in a file path saved by Excel | `PDLC_Jira_Cloud_Configuration_Matrix.xlsx` | Remove it with Excel's Document Inspector, or leave the file behind | |
| 3 | Two of the owner's other projects, named and linked | The extensions plan, the mockup of the account menu and its README. Found by eye | Remove the names before the move, unless the owner is content to share them | |
| 4 | Real people, clients and internal systems | Not searched | Run the scan with your list | |

## Accepted as harmless

26 matches are listed with reasons in `scripts/repo-scan.allow.json`. Please check you agree.

| Matches | What they are |
|---|---|
| Local database password | The password of the throwaway container on a developer's computer. An older one is in the history |
| Invented markers | Fake credentials in tests that prove real ones never leak |
| Page markers | Invented paging values in the Jira fixtures |
| Sign-in address | Atlassian's public address, in a constant whose name contains "token" |
| No-reply address | GitHub's own, on merge commits |

## Limits

- It searches for known shapes. A password written as an ordinary word in a sentence would not be found.
- It reads this computer's copy. Branches that exist only on the server are not covered, so fetch everything first.
- Run the firm's own scanner as well. This one does not replace it.
