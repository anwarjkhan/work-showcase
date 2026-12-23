# Repository scan before the code moves (01.1)

**For the engineering lead.** Please review every finding and fill in the decision column. Task 01.1 is done when you have.

**Result: no live secret was found.** Two items of personal data and one private reference need a decision. Real names of people, clients and systems still need searching, with a list only you can supply.

## What was scanned

Every version of every file on every branch, tag and remote-tracking ref this computer holds, every commit message and every author: 2,105 file versions and 231 commits on 23 December 2026, on commit `4cc26d5` and the local branches (before the commit that holds the fixes after review; run the scan again for the exact figures). Office files (.xlsx, .docx, .pptx and their template and macro forms) are unpacked, with files embedded inside them, and Word text split across runs is joined. Any part that cannot be read as text, and any damaged office file, is listed as not read. The six pictures were looked at by eye: they show invented names and figures.

To run it again, from `prototypes/delivery-intelligence`:

```
npm run scan:repo
npm run scan:repo -- --terms ../../../real-names.txt
```

Keep the list of real names outside the repository. Matches are never printed: the report shows the place, the length and a fingerprint.

## Needs a decision

| # | Fingerprint | Finding | Where | Suggestion | Your decision |
|---|---|---|---|---|---|
| 1 | `aac5c60f446c` | The owner's personal email address | Author of the commits | Start the firm's repository from a clean copy, without this history | |
| 2 | `daeaac23ab4e` | The home-folder name in a file path saved by Excel. It is the owner's own computer account name, so it is the owner's personal data too | `PDLC_Jira_Cloud_Configuration_Matrix.xlsx` | Remove it with Excel's Document Inspector, or leave the file behind | |
| 3 | none (found by eye) | Two of the owner's other projects, named and linked | The extensions plan, the mockup of the account menu and its README. Found by eye | Remove the names before the move, unless the owner is content to share them | |
| 4 | none | Real people, clients and internal systems | Not searched | Run the scan with your list | |

## Accepted as harmless

31 matches are listed with reasons in `scripts/repo-scan.allow.json`. Each entry names the files where the value is accepted, and the case counts, so the same value in another file, or in other capitals, is reported. Please check you agree.

| Matches | What they are |
|---|---|
| Local database password | The password of the throwaway container on a developer's computer, accepted only in the setup files, the CI workflow and the build reports that quote it. An older one is in the history |
| Invented markers | Fake credentials in tests that prove real ones never leak. This includes fingerprint `523742fde9a6`, an invented password in `lib/estate/env.test.ts`, added on 23 December 2026 in commit `0454721` and at the tip of the local branches `build/08.4`, `build/08.5` and `build/08.6`. The line was read and it is plainly invented. If those branches move on, this entry may go stale and the scan will say so |
| Page markers | Invented paging values in the Jira fixtures |
| Sign-in address | Atlassian's public address, in a constant whose name contains "token" |
| No-reply address | GitHub's own, on merge commits |

## Limits

- It searches for known shapes. A password written as an ordinary word in a sentence would not be found.
- It reads this computer's copy. Branches that exist only on the server are not covered, so fetch everything first.
- It reads only what git holds. Files that are untracked or ignored (for example `.env`, scratch notes, `.snapshot/` and `out/`), unreachable objects and reflogs are not scanned. If the code moves as a copied folder, all of these go with it. The move must be a fresh clone or a push of the branches, never a copy of the folder.
- It searches for names of values it knows. Secrets written as `PASS=`, `PWD=` or `*_KEY=`, unquoted YAML such as `password: value`, and phone numbers without a leading `+` are not found. Annotated tag messages, notes and ref names are not read.
- Run the firm's own scanner as well. This one does not replace it.
