/**
 * A fake Jira for the database tests of the sync: a client over a fetch that answers from the fixture book or from
 * `state.issues`, never from the network. It answers a search for the projects its JQL names, so two runs for two
 * projects can read one list. Used by the run tests and by the child process the kill tests start.
 */
import { createJiraClient } from './client';
import * as fx from './fixtures';
import type { JiraChangelogHistory, JiraIssue, JiraSprint } from './types';

export const CLOUD_ID = '00000000-0000-0000-0000-000000000001';

export interface FakeHooks {
  /** Called before the answer to each kind of request. A hook may wait. */
  before?: (kind: 'field' | 'status' | 'search' | 'changelog' | 'sprint' | 'user') => Promise<void> | void;
}

export function fakeJira(hooks: FakeHooks = {}, clientOptions: { timeoutMs?: number } = {}) {
  const requests: { jql: string; fields: string[] }[] = [];
  const state = {
    requests,
    hooks,
    issues: undefined as JiraIssue[] | undefined,
    fields: structuredClone(fx.fields),
    users: structuredClone(fx.users.response),
    statuses: structuredClone(fx.statuses),
    sprints: structuredClone(fx.sprints),
    histories: [] as { issueId: string; changeHistories: JiraChangelogHistory[] }[],
    /** What each board returns, when they differ. */
    boards: undefined as Record<string, JiraSprint[]> | undefined,
    /** A Jira that ignores the security filter (R03), and one that refuses a query naming `level` (R12), as a site with no issue security may. */
    ignoreLevel: false,
    rejectLevel: false,
    /** A Jira that refuses the search for another reason, as for a project key it does not know (400, not about level). */
    rejectProject: false,
  };
  const client = createJiraClient({
    cloudId: CLOUD_ID,
    ...clientOptions,
    auth: { kind: 'api-token', authorization: async () => 'Basic fake', invalidate: () => false },
    sleep: async () => {},
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String(init?.body ?? '{}'));
      const kind = path.endsWith('/field')
        ? 'field'
        : path.endsWith('/status')
          ? 'status'
          : path.endsWith('/search/jql')
            ? 'search'
            : path.endsWith('/changelog/bulkfetch')
              ? 'changelog'
              : path.endsWith('/sprint')
                ? 'sprint'
                : path.endsWith('/user/bulk')
                  ? 'user'
                  : undefined;
      if (!kind) throw Error('Unexpected endpoint');
      await state.hooks.before?.(kind);
      if (kind === 'field') return Response.json(state.fields);
      if (kind === 'status') return Response.json(state.statuses);
      if (kind === 'search') {
        requests.push(body);
        if (state.rejectProject) return Response.json({ errorMessages: ["The value 'NOPE' does not exist for the field 'project'."] }, { status: 400 });
        if (state.rejectLevel && /\blevel\b/.test(String(body.jql))) return Response.json({ errorMessages: ["Field 'level' does not exist or you do not have permission to view it."] }, { status: 400 });
        const projects = [...String(body.jql).matchAll(/"([A-Z][A-Z0-9]{1,9})"/g)].map((m) => m[1]!);
        const jql = String(body.jql);
        const restricted = (i: JiraIssue) => (i.fields as { security?: unknown }).security != null;
        // The security filter: `level is not EMPTY` gives only restricted issues, `level is EMPTY` only open ones.
        const level = /level is not EMPTY/.test(jql) ? restricted : /level is EMPTY/.test(jql) && !state.ignoreLevel ? (i: JiraIssue) => !restricted(i) : () => true;
        // Like Jira, only the fields asked for come back (`id` and `key` always do).
        const asked: string[] = Array.isArray(body.fields) ? body.fields : [];
        const pick = (i: JiraIssue): JiraIssue =>
          asked.includes('*all') || !asked.length
            ? i
            : ({ ...i, fields: Object.fromEntries(Object.entries(i.fields).filter(([name]) => asked.includes(name))) } as JiraIssue);
        const only = (list: JiraIssue[]) => (projects.length ? list.filter((i) => projects.includes(i.fields.project.key)) : list).filter(level).map(pick);
        if (state.issues) return Response.json({ issues: only(state.issues), isLast: true });
        const page = body.nextPageToken ? fx.searchPage2 : fx.searchPage1;
        return Response.json({ ...page, issues: only(page.issues) });
      }
      if (kind === 'changelog') {
        const page = fx.changelogs.pages[body.nextPageToken ? 1 : 0]!;
        const logs = body.nextPageToken ? page.issueChangeLogs : [...page.issueChangeLogs, ...state.histories];
        return Response.json({ ...page, issueChangeLogs: logs.filter((row) => body.issueIdsOrKeys.includes(row.issueId)) });
      }
      if (kind === 'sprint')
        return Response.json(state.boards ? { ...state.sprints, values: state.boards[path.split('/').at(-2)!] ?? [] } : state.sprints);
      return Response.json(state.users);
    },
  });
  return { state, client };
}
