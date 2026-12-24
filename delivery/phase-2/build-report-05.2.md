# 05.2 — Work Product template verification

Built locally on 19 December 2026 by Codex using the 05.1 worktree's template, guide, tests and field fixtures. Independent review and sandbox sign-off remain open.

- `lib/jira/verify.test.ts` checks the Document Link URL type and rejects a transition directly from To do to Complete.
- The test invokes `node scripts/jira-template.mjs verify --from <folder>` on temporary exports. The 0.3.0 sample returned 0. The simulated 0.2.0 sample returned 1 and named Work Product, Work Product Type and Document Link.
- Updated the Jira Cloud data model spec, `DESIGN.md` and [phase 2 plan](plan.md) for 0.3.0. No Work Product ingestion is included in this task.

All 12 verifier tests passed. Regenerating with `npm run jira:template -- guide` left both the guide and template JSON byte-identical. See [combined checks](build-report-2.4.md#combined-checks) for typecheck, lint, tests and build.

At step B the Jira admin needs to confirm the deployed fields, workflow validators and transition behaviour against a real sandbox export.
