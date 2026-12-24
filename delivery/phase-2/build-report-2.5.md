# Sandbox book and expected results, 19 December 2026

Task 09.13 is implemented and tested offline. Codex ran the preview and exercised the write path only through an injected fake transport. An Opus agent that did not build it then reviewed every write. Its findings are fixed below. The product owner's live gate is pending.

## Offline results

The preview plans 65 creates, two Outcome ID edits, ten links and 61 transitions. The tests check that preview makes zero HTTP requests, that the site, confirmation and empty project checks run before writes, and that every edited, linked or transitioned key came from a create response in this run. Redirects are disabled. The read client has no write methods.

The [expected file](../../prototypes/delivery-intelligence/lib/sync/jira/sandbox-book.expected.json) is derived by normalising the entire fixture set at 20 November 2026, 12:00 UTC. That is its `offline` part. It records 40 work items, three deliverables, 18 intentional data errors and one finding for each of DQ1 to DQ7. The test compares all the table and code counts. The `live` part simulates what the seeded project should give once the manual cases are set, with no board read. **Compare the first real load with `live`, not `offline`.** Later loads count only newly discovered people, and database runs also include request and raw change counts.

## Changed after review, 20 December 2026

- The command also needs `--confirm-site <host>`. It asks Jira which site the cloud id belongs to before it reads or writes anything else.
- The project key is quoted in the search, because `EMPTY` and `NULL` are search words and also valid keys.
- Only an answer of 429 is sent again, at most four tries. A lost or unreadable answer stops the run, says that Jira may or may not have acted on it, and names the fixture issue.
- A field the site does not have is reported instead of left out silently.
- N10 is marked offline only, because Jira cannot store an impossible date.
- The expected file now has `offline`, `live` and `manualEffects`, all worked out by the code.
- The portfolio import command no longer prints database errors, which could include rows or the connection text.
- The check that a reference belongs to this run cannot be reached from the present plan. A test instead proves that the plan creates every issue before it uses it. The check stays as a second barrier.
- A Jira user's email address is stored, by design, to match owners in the portfolio extract.

## Live limitations to record in the gate pack

- The sandbox must have the template, a project empty and fully visible to the seed account, suitable permissions and test accounts. Configure the optional fixture-to-sandbox account mapping before creating issues. Without it, unmapped people are omitted. Jira chooses authors, generated keys, timestamps and automation effects. Board and sprint setup stays with the administrator.
- The preview uses symbolic keys, field names and transition targets. The script resolves actual field IDs, uses returned issue keys and queries available transitions. It never sends the invalid values listed under `manualCases`. DEMO-6 and DEMO-7 initially use valid placeholder IDs. Inspect the printed instructions and record validator-dependent differences. An impossible calendar date remains an offline case.
- The external parent, parent cycle and overlong multiline summary cannot be copied faithfully. The template cannot represent the Parked detour or reopening a Returned review. The seed follows available workflow paths and reports blocked transitions for manual review. The full fixture baseline can therefore differ from a live load.
- A partial seed leaves its issues in place. There is no rollback or delete endpoint. Look at the project in a browser and use a new one for the next run: search can lag behind. A nonempty project fails the next preflight.

Follow the [gate sequence](packet-2.5-sandbox-gate.md#5-the-gate-run-done-by-the-user-recorded-in-the-gate-pack) and compare the PTS command with the [offline import results](build-report-2.3.md#verification).
