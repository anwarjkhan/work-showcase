# Build report 08.3: the sample estate

Built by a Sonnet instance on 20 December 2026. A separate agent reviews it.

## What was built

A made-up Jira site of 60 projects in 4 silos (15 each), sharing 16 configurations (A to P), in `prototypes/delivery-intelligence/lib/estate/sample/`. Nothing in the static app imports it, and a test checks that.

- `build.ts` turns the estate into raw replies shaped as Atlassian's public API descriptions say. It does it for every endpoint in section 2 of the packet: pages, project ids read 50 at a time, the default schemes (including the Default Workflow Scheme, given inline with no id), the default `default` entries on screens, several contexts for one field, archived projects, and projects with the experimental `insight` missing.
- `routes.ts` and `fake-fetch.ts` give a fake `fetch`. It answers only those requests, and throws on anything else: another host, an unlisted path or method, a parameter the endpoint does not take, a list written with commas, more than 50 project ids, an unbounded query. It records every call. It can be told to fail a request with 401, 403, 404, 429 (with a wait time), once or always, and the estate can be changed between scans (a project gone, returned, edited).
- `configs.ts`, `projects.ts`, `people.ts`, `estate.ts`: the data. Configuration A is the template (0.3.0) built from `lib/jira/template.ts`. Each other letter is A with one change.
- `cases.ts`: a name for each of E01 to E46: a project, a variation function, or a value. E30, E33, E42 and E44 cannot be data and say why.
- `expected.ts`: the hand-worked results. `delivery/stage-2/sample-estate.md` shows the working.
- `people.ts`: 34 personal data markers (names, emails, avatar addresses, three personal boards). All addresses end in `.invalid`.
- `sample.test.ts`: 55 tests.

## Not scored by a program

The expected figures were worked out by hand and typed in. The tests only check arithmetic (a total and its rounded-down score, a sum of counts), that the data says what the working assumes (for example that configuration D has no `In review`), and that the template's item counts (18, 18, 41, 144, 4, 29) match the working.

## Choices the packet left open

Sixteen are written out in section 2 of the working file. The ones most likely to matter to the code:

- A transition touching a status that a map absorbed counts 1; the 0.75 is on the status only.
- A status with the right name and wrong category scores 0 and its transitions still count.
- A transition the template does not have, or one from any status, is one extra item at 0.
- A field is "present" for the screens dimension when it resolved to exactly one candidate, even with the wrong kind. Missing, similar-only, ambiguous and duplicate fields have no screens item.
- The fingerprint covers every issue type, so the extra type of configuration O makes it its own configuration.
- A project whose scheme cannot be read has no configuration letter.
- Reason codes are mine.
- The site holds two statuses named In review, which Jira would not allow, so that one estate has every class.

## Checks

- Fifteen things were broken one at a time in the data or the builder (a count changed, a status category key dropped, a transition pointing nowhere, a wrong page total, a context that lost its projects, an email dropped, the default scheme given an id, ids made random, a duplicate key, the fake not recording, the 50-id limit lifted and others). The tests failed on fourteen. The fifteenth (letting a team-managed project have a scheme) changed nothing, because the project list already gives such a project no configuration, so it was not a real break. Each file was restored.
- Typecheck, lint, the full test run and the build were run separately. Results are in the final message.
- The repository scan finds nothing in the new files.

## Not done

- The estate has no deleted projects, and the fake does not answer a `status=deleted` search with any.
- Orders other than `key` and `name` for the project search are refused.
- Link-type defects are a variation (`withoutLinkType`), not part of the whole estate, because link types belong to the site.
