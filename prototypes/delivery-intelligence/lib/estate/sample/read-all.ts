/**
 * Reads every reply of the fake, for the tests of the sample estate. It is not the scanner: it has no rules,
 * no limits and no scoring, and the scanner must not be built from it.
 */
import type { FakeJira } from './fake-fetch';
import { SAMPLE_ORIGIN } from './model';

export type Obj = Record<string, unknown>;
export const API = `${SAMPLE_ORIGIN}/rest/api/3`;

export async function get(fake: FakeJira, p: string, params: Array<[string, string]> = []): Promise<unknown> {
  const url = new URL(p.startsWith('/rest/agile') ? `${SAMPLE_ORIGIN}${p}` : `${API}${p}`);
  for (const [k, v] of params) url.searchParams.append(k, v);
  const r = await fake.fetch(url.toString());
  if (r.status !== 200) throw new Error(`${p}: ${r.status}`);
  return r.json();
}

/** Reads every page of a list reply. */
export async function getAll(fake: FakeJira, p: string, params: Array<[string, string]> = [], pageSize = 100): Promise<Obj[]> {
  const out: Obj[] = [];
  for (let startAt = 0; ; ) {
    const page = (await get(fake, p, [...params, ['startAt', String(startAt)], ['maxResults', String(pageSize)]])) as { values: Obj[]; isLast: boolean; maxResults: number };
    out.push(...page.values);
    if (page.isLast) return out;
    startAt += page.values.length;
  }
}

const chunks = <T>(list: T[], n: number): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export interface Dump {
  projects: Obj[];
  issueTypes: Obj[];
  itsList: Obj[];
  itsMapping: Obj[];
  itsAssoc: Obj[];
  wsAssoc: Obj[];
  wsFull: Obj[];
  workflows: Obj[];
  statuses: Obj[];
  fields: Obj[];
  contexts: Array<{ fieldId: string; contexts: Obj[]; types: Obj[]; projects: Obj[]; options: Record<string, Obj[]> }>;
  fsAssoc: Obj[];
  fsFields: Record<string, Obj[]>;
  itss: Obj[];
  itssMapping: Obj[];
  itssAssoc: Obj[];
  screenSchemes: Obj[];
  screens: Record<string, { tabs: Obj[]; fields: Record<string, Obj[]> }>;
  links: Obj[];
  boards: Obj[];
  text: string;
}

/** Reads everything the fake can say, the way the packet's table says to ask. Not a crawler: no rules, no scoring. */
export async function dump(fake: FakeJira): Promise<Dump> {
  const projects = await getAll(fake, '/project/search', [['status', 'live'], ['status', 'archived'], ['expand', 'insight,lead']]);
  const ids = projects.map((p) => String(p.id));
  const assoc = async (p: string) => (await Promise.all(chunks(ids, 50).map((c) => getAll(fake, p, c.map((i): [string, string] => ['projectId', i]))))).flat();
  const itsAssoc = await assoc('/issuetypescheme/project');
  const fsAssoc = await assoc('/config/fieldschemes/projects');
  const itssAssoc = await assoc('/issuetypescreenscheme/project');
  const wsAssoc: Obj[] = [];
  for (const c of chunks(ids, 50)) {
    const r = (await get(fake, '/workflowscheme/project', c.map((i): [string, string] => ['projectId', i]))) as { values: Obj[] };
    wsAssoc.push(...r.values);
  }
  const issueTypes = (await get(fake, '/issuetype')) as Obj[];
  const itsList = await getAll(fake, '/issuetypescheme');
  const itsMapping = await getAll(fake, '/issuetypescheme/mapping');
  const wsFull: Obj[] = [];
  for (const a of wsAssoc) {
    const ws = a.workflowScheme as Obj;
    if (ws.id === undefined) wsFull.push(ws);
    else {
      const r = await fake.fetch(`${API}/workflowscheme/${ws.id}`);
      wsFull.push(r.status === 200 ? ((await r.json()) as Obj) : { ...ws, unreadable: r.status });
    }
  }
  const workflows: Obj[] = [];
  const statuses: Obj[] = [];
  for (let startAt = 0; ; ) {
    const page = (await get(fake, '/workflows/search', [['expand', 'values.transitions'], ['startAt', String(startAt)], ['maxResults', '25']])) as { values: Obj[]; statuses: Obj[]; isLast: boolean };
    workflows.push(...page.values);
    for (const s of page.statuses) if (!statuses.some((x) => x.id === s.id)) statuses.push(s);
    if (page.isLast) break;
    startAt += page.values.length;
  }
  const fields = await getAll(fake, '/field/search', [['type', 'custom']]);
  const contexts: Dump['contexts'] = [];
  for (const f of fields) {
    const fid = String(f.id);
    const ctxs = await getAll(fake, `/field/${fid}/context`);
    const types = await getAll(fake, `/field/${fid}/context/issuetypemapping`);
    const prj = await getAll(fake, `/field/${fid}/context/projectmapping`);
    const options: Record<string, Obj[]> = {};
    for (const c of ctxs) options[String(c.id)] = await getAll(fake, `/field/${fid}/context/${c.id}/option`);
    contexts.push({ fieldId: fid, contexts: ctxs, types, projects: prj, options });
  }
  const fsFields: Record<string, Obj[]> = {};
  for (const a of fsAssoc) {
    const sid = String(a.schemeId);
    if (!fsFields[sid]) fsFields[sid] = await getAll(fake, `/config/fieldschemes/${sid}/fields`);
  }
  const itss = await getAll(fake, '/issuetypescreenscheme');
  const itssMapping = await getAll(fake, '/issuetypescreenscheme/mapping');
  const screenSchemes = await getAll(fake, '/screenscheme');
  const screens: Dump['screens'] = {};
  for (const ss of screenSchemes) {
    for (const sid of Object.values(ss.screens as Record<string, number>)) {
      const k = String(sid);
      if (screens[k]) continue;
      const tabs = (await get(fake, `/screens/${k}/tabs`)) as Obj[];
      const f: Record<string, Obj[]> = {};
      for (const t of tabs) f[String(t.id)] = (await get(fake, `/screens/${k}/tabs/${t.id}/fields`)) as Obj[];
      screens[k] = { tabs, fields: f };
    }
  }
  const links = ((await get(fake, '/issueLinkType')) as { issueLinkTypes: Obj[] }).issueLinkTypes;
  const boards = await getAll(fake, '/rest/agile/1.0/board');
  const all = { projects, issueTypes, itsList, itsMapping, itsAssoc, wsAssoc, wsFull, workflows, statuses, fields, contexts, fsAssoc, fsFields, itss, itssMapping, itssAssoc, screenSchemes, screens, links, boards };
  return { ...all, text: JSON.stringify(all) };
}
