# Sandbox book and expected results, 19 December 2026

Task 09.13 is implemented and tested offline. Codex ran the preview and exercised the write path only through an injected fake transport. Independent review of every write and the product owner's live gate are pending.

## Offline results

The preview plans 65 creates, two Outcome ID edits, ten links and 61 transitions. The tests check that preview makes zero HTTP requests, that the site, confirmation and empty project checks run before writes, and that every edited, linked or transitioned key came from a create response in this run. Redirects are disabled. The read client has no write methods.

The [expected file](../../prototypes/delivery-intelligence/lib/sync/jira/sandbox-book.expected.json) is derived by normalising the entire fixture set at 20 November 2026, 12:00 UTC. It records 40 work items, three deliverables, 18 intentional data errors and one finding for each of DQ1 to DQ7. The test compares all the table and code counts. Compare the first load with this baseline. Later loads count only newly discovered people, and database runs also include request and raw change counts.

## Live limitations to record in the gate pack

- The sandbox must have the template, a project empty and fully visible to the seed account, suitable permissions and test accounts. Configure the optional fixture-to-sandbox account mapping before creating issues. Without it, unmapped people are omitted. Jira chooses authors, generated keys, timestamps and automation effects. Board and sprint setup stays with the administrator.
- The preview uses symbolic keys, field names and transition targets. The script resolves actual field IDs, uses returned issue keys and queries available transitions. It never sends the invalid values listed under `manualCases`. DEMO-6 and DEMO-7 initially use valid placeholder IDs. Inspect the printed instructions and record validator-dependent differences. An impossible calendar date remains an offline case.
- The external parent, parent cycle and overlong multiline summary cannot be copied faithfully. The template cannot represent the Parked detour or reopening a Returned review. The seed follows available workflow paths and reports blocked transitions for manual review. The full fixture baseline can therefore differ from a live load.
- A partial seed leaves its issues in place. There is no rollback or delete endpoint. Inspect the printed key mapping before any further action. A nonempty project fails the next preflight.

Follow the [gate sequence](packet-2.5-sandbox-gate.md#5-the-gate-run-done-by-the-user-recorded-in-the-gate-pack) and compare the PTS command with the [offline import results](build-report-2.3.md#verification).
