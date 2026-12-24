/**
 * A fake Jira for the database tests of the sync: a client over a fetch that answers from the fixture book or from
 * `state.issues`, never from the network. It answers a search for the projects its JQL names, so two runs for two
 * projects can read one list. Used by the run tests and by the child process the kill tests start.
 */
import { createJiraClient } from './client';
import * as fx from './fixtures';
import type { JiraChangelogHistory, JiraIssue, JiraSprint } from './types';
import { createRunMeter } from './budget';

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
    /** Issues per search page of `issues`; unset gives them all in one. */
    pageSize: undefined as number | undefined,
    /** When set, `updated >= "-<m>m"` is honoured, counted back from this instant. */
    clock: undefined as (() => number) | undefined,
    /** A search whose page says more follows and gives no token: a list cut short. */
    cutShort: false,
    /** The boards whose sprints were asked for, in order. */
    sprintBoards: [] as number[],
    /** Extra response headers, such as the rate-limit ones. */
    headers: undefined as Record<string, string> | undefined,
  };
  // Each client has its own meter, which serves one run at a time: runs at once over one fake take one client each.
  const makeClient = () => createJiraClient({
    meter: createRunMeter(),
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
        const number = (i: JiraIssue) => Number(i.key.slice(i.key.lastIndexOf('-') + 1));
        const afterId = /\bid > (\d+)/.exec(jql);
        const afterKey = /\bkey > "[A-Z0-9]+-(\d+)"/.exec(jql);
        const since = /updated >= "-(\d+)m"/.exec(jql);
        const wanted = (i: JiraIssue) =>
          (!afterId || Number(i.id) > Number(afterId[1])) &&
          (!afterKey || number(i) > Number(afterKey[1])) &&
          (!since || !state.clock || Date.parse(i.fields.updated) >= state.clock() - Number(since[1]) * 60000);
        const order = /ORDER BY id/.test(jql) ? (i: JiraIssue) => Number(i.id) : /ORDER BY key/.test(jql) ? number : undefined;
        const only = (list: JiraIssue[]) => {
          const found = (projects.length ? list.filter((i) => projects.includes(i.fields.project.key)) : list).filter((i) => level(i) && wanted(i));
          return (order ? [...found].sort((a, b) => order(a) - order(b)) : found).map(pick);
        };
        const answer = (body: unknown) => Response.json(body, { headers: state.headers });
        // Only the id list of a reconcile is cut.
        if (state.cutShort && asked.length === 2 && asked.includes('security')) return answer({ issues: [], isLast: false });
        if (state.issues) {
          const all = only(state.issues);
          const start = Number(body.nextPageToken ?? 0);
          const size = state.pageSize ?? all.length;
          const more = start + size < all.length;
          return answer({ issues: all.slice(start, start + size), isLast: !more, ...(more ? { nextPageToken: String(start + size) } : {}) });
        }
        const page = body.nextPageToken ? fx.searchPage2 : fx.searchPage1;
        return Response.json({ ...page, issues: only(page.issues) });
      }
      if (kind === 'changelog') {
        const page = fx.changelogs.pages[body.nextPageToken ? 1 : 0]!;
        const logs = body.nextPageToken ? page.issueChangeLogs : [...page.issueChangeLogs, ...state.histories];
        return Response.json({ ...page, issueChangeLogs: logs.filter((row) => body.issueIdsOrKeys.includes(row.issueId)) });
      }
      if (kind === 'sprint') state.sprintBoards.push(Number(path.split('/').at(-2)));
      if (kind === 'sprint')
        return Response.json(state.boards ? { ...state.sprints, values: state.boards[path.split('/').at(-2)!] ?? [] } : state.sprints);
      return Response.json(state.users);
    },
  });
  const client = makeClient();
  return { state, client, another: makeClient };
}
