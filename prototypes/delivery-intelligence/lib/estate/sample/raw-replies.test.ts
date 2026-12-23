/**
 * What the raw replies say, worked out from them alone. `sample.test.ts` checks the model the replies are
 * built from; these tests catch a reply that does not say what the model meant. Nothing here scores anything.
 */
import { describe, expect, it } from 'vitest';
import { assertRequest, createJiraTransport, type AllowedRequest } from '@/lib/sync/jira/transport';
import { E25_BUILD, e26ContextChanged, e26StatusCategory, e26TransitionRemoved, e27UnrelatedField, e31ProjectGone, e36ConfigEdited, e41UnrelatedLinkType, e46FieldOnOneType, removeProject, type Variation } from './cases';
import { buildEstate } from './estate';
import { EXPECTED_BACKLOG, EXPECTED_CONFIGS, EXPECTED_MAPS, EXPECTED_PROJECTS, EXPECTED_SITE_WARNINGS, TEMPLATE_ITEMS } from './expected';
import { createFakeJira } from './fake-fetch';
import { CONFIG_DIMENSIONS } from '../types';
import { CONFIG_IDS, SAMPLE_CLOUD_ID, type BuildOptions, type ConfigModel } from './model';
import { SAMPLE_PROJECTS } from './projects';
import { API, dump, getAll, type Dump, type Obj } from './read-all';
import { CUSTOM_FIELDS, ISSUE_TYPES, WORKFLOWS } from '@/lib/jira/template';

const read = (change: Variation = (e) => e, build?: BuildOptions) => dump(createFakeJira(change(buildEstate()), { build }));
let cached: Promise<Dump> | null = null;
const world = () => (cached ??= read());

const str = (v: unknown) => JSON.stringify(v);
const sorted = (list: string[]) => [...list].sort();
/** The fields that stand for a template field without anyone's approval. Exactly one means it is present. */
const standsFor = (cfg: ConfigModel, key: string) => cfg.fields.filter((f) => ['', '~hyphen', '~number', '~twin', '~spaced'].some((end) => f.field === `${key}${end}`));
const UNREAD = ['CALENDULA', 'DAISY', 'EDELWEISS'];

/** Everything a project has, by name, in a fixed order. Equal text means one configuration. Null when it cannot be read. */
function describeProjects(d: Dump): Map<string, string | null> {
  const typeName = new Map(d.issueTypes.map((t) => [String(t.id), String(t.name)]));
  const typeLevel = new Map(d.issueTypes.map((t) => [String(t.id), t.hierarchyLevel]));
  const status = new Map(d.statuses.map((s) => [String(s.statusReference), `${s.name} [${s.statusCategory}]`]));
  const workflow = new Map(
    d.workflows.map((w) => [
      String(w.name),
      str([
        sorted((w.statuses as Obj[]).map((s) => status.get(String(s.statusReference))!)),
        sorted((w.transitions as Obj[]).map((t) => str([t.type, sorted((t.links as Obj[]).map((l) => status.get(String(l.fromStatusReference))!)), status.get(String(t.toStatusReference))]))),
      ]),
    ]),
  );
  const fieldOf = new Map(d.fields.map((f) => [String(f.id), f]));
  const contextsOf = new Map(d.contexts.map((c) => [c.fieldId, c]));
  const schemeOf = (list: Obj[], key: string, id: string) => list.find((a) => (a.projectIds as string[]).includes(id))![key] as Obj;

  const out = new Map<string, string | null>();
  for (const p of d.projects) {
    if (p.simplified === true) continue;
    const id = String(p.id);
    const its = schemeOf(d.itsAssoc, 'issueTypeScheme', id);
    const types = d.itsMapping.filter((m) => m.issueTypeSchemeId === String(its.id)).map((m) => String(m.issueTypeId));
    const wsId = schemeOf(d.wsAssoc, 'workflowScheme', id).id;
    const ws = d.wsFull.find((w) => w.id === wsId)!;
    if (ws.unreadable !== undefined) {
      out.set(String(p.key), null);
      continue;
    }
    const fs = d.fsAssoc.find((a) => String(a.projectId) === id)!;
    const itss = schemeOf(d.itssAssoc, 'issueTypeScreenScheme', id);
    const screensOf = (type: string) => {
      const mine = d.itssMapping.filter((m) => m.issueTypeScreenSchemeId === String(itss.id));
      const entry = mine.find((m) => m.issueTypeId === type) ?? mine.find((m) => m.issueTypeId === 'default')!;
      const screens = d.screenSchemes.find((s) => String(s.id) === String(entry.screenSchemeId))!.screens as Record<string, number>;
      const on = (which: string) => Object.values(d.screens[String(screens[which] ?? screens.default)]!.fields).flat().map((f) => String(f.id));
      return new Set([...on('create'), ...on('edit')]);
    };
    const screenFields = new Map(types.map((t) => [t, screensOf(t)]));
    const fields = d.fsFields[String(fs.schemeId)]!
      .filter((f) => fieldOf.has(String(f.fieldId)))
      .map((f) => {
        const fid = String(f.fieldId);
        const c = contextsOf.get(fid)!;
        const own = c.projects.filter((m) => m.projectId === id).map((m) => String(m.contextId));
        // The global context counts only for a project with none of its own.
        const use = own.length > 0 ? own : c.projects.filter((m) => m.isGlobalContext === true).map((m) => String(m.contextId));
        const contexts = use.map((cid) => {
          const mapped = c.types.filter((m) => m.contextId === cid);
          const on = mapped.some((m) => m.isAnyIssueType === true) ? ['any'] : sorted(mapped.map((m) => typeName.get(String(m.issueTypeId))!));
          return str([on, sorted(c.options[cid]!.map((o) => String(o.value)))]);
        });
        const field = fieldOf.get(fid)!;
        return str([
          field.name,
          (field.schema as Obj).custom,
          sorted((f.restrictedToWorkTypes as string[]).map((t) => typeName.get(t)!)),
          sorted(contexts),
          sorted(types.filter((t) => screenFields.get(t)!.has(fid)).map((t) => typeName.get(t)!)),
        ]);
      });
    const flow = (t: string) => workflow.get((ws.issueTypeMappings as Record<string, string>)[t] ?? String(ws.defaultWorkflow))!;
    out.set(String(p.key), str([sorted(types.map((t) => str([typeName.get(t), typeLevel.get(t), flow(t)]))), sorted(fields)]));
  }
  return out;
}

describe('the raw replies tell the sixteen configurations apart', () => {
  it('gives one description to each configuration letter, and no two letters the same one', async () => {
    const said = describeProjects(await world());
    const byLetter = new Map<string, Set<string>>();
    for (const p of SAMPLE_PROJECTS.filter((x) => !x.team)) {
      const text = said.get(p.key);
      if (UNREAD.includes(p.key)) {
        expect(text, p.key).toBeNull();
        continue;
      }
      expect(text, p.key).toBeTruthy();
      byLetter.set(p.config!, (byLetter.get(p.config!) ?? new Set()).add(text!));
    }
    expect(sorted([...byLetter.keys()])).toEqual([...CONFIG_IDS]);
    for (const [letter, texts] of byLetter) expect(texts.size, `configuration ${letter}`).toBe(1);
    expect(new Set([...byLetter.values()].map((t) => [...t][0])).size).toBe(16);
  });

  it('says the same with every list in another order and other ids (E25)', async () => {
    const other = await read(undefined, E25_BUILD);
    expect(describeProjects(other)).toEqual(describeProjects(await world()));
    const d = await world();
    const ids = (x: Dump) => new Set([x.projects, x.issueTypes, x.itsList, x.workflows, x.statuses, x.fields, x.itss, x.screenSchemes, x.links, x.boards].flat().map((r) => String(r.id)));
    const before = ids(d);
    expect([...ids(other)].filter((id) => before.has(id))).toEqual([]);
    // Lists inside records are turned round too, not only the lists of records.
    const risk = (x: Dump) => x.contexts.find((c) => c.fieldId === String(x.fields.find((f) => f.name === 'Risk Tier')!.id))!;
    const options = (x: Dump) => Object.values(risk(x).options).find((o) => o.length === 4)!.map((o) => o.value);
    expect(options(d)).toEqual(['T1', 'T2', 'T3', 'T4']);
    expect(options(other)).toEqual(['T4', 'T3', 'T2', 'T1']);
    const outcomeTypes = (x: Dump) => {
      const field = x.fields.find((f) => f.name === 'Outcome ID')!;
      const name = new Map(x.issueTypes.map((t) => [String(t.id), t.name]));
      return x.contexts.find((c) => c.fieldId === String(field.id))!.types.map((t) => name.get(String(t.issueTypeId)));
    };
    expect(outcomeTypes(other)).toEqual([...outcomeTypes(d)].reverse());
    const contexts = (x: Dump) => x.contexts.find((c) => c.fieldId === String(x.fields.find((f) => f.name === 'Deliverable ID' && c2(x, f) > 1)!.id))!.contexts.map((c) => c.name);
    const c2 = (x: Dump, f: Obj) => x.contexts.find((c) => c.fieldId === String(f.id))!.contexts.length;
    expect(contexts(other)).not.toEqual(contexts(d));
    expect(sorted(contexts(other).map(String))).toEqual(sorted(contexts(d).map(String)));
  });

  it.each([
    ['E26 status category', e26StatusCategory, 'ALDER'],
    ['E26 transition', e26TransitionRemoved, 'ALDER'],
    ['E26 context', e26ContextChanged, 'ALDER'],
    ['E46 field on one type', e46FieldOnOneType, 'ALDER'],
    ['E36 configuration edited', e36ConfigEdited, 'JASMINE'],
  ] as const)('%s changes what that configuration says and nothing else', async (_name, change, key) => {
    const before = describeProjects(await world());
    const after = describeProjects(await read(change));
    const letter = SAMPLE_PROJECTS.find((p) => p.key === key)!.config;
    for (const p of SAMPLE_PROJECTS.filter((x) => !x.team && !UNREAD.includes(x.key))) {
      expect(after.get(p.key) === before.get(p.key), p.key).toBe(p.config !== letter);
    }
  });

  it('E41 adds a link type and changes nothing a project has', async () => {
    const d = await read(e41UnrelatedLinkType);
    expect(d.links).toHaveLength((await world()).links.length + 1);
    expect(describeProjects(d)).toEqual(describeProjects(await world()));
  });

  it('gives a field one global context at most', async () => {
    for (const c of (await world()).contexts) expect(c.contexts.filter((x) => x.isGlobalContext === true).length, c.fieldId).toBeLessThanOrEqual(1);
  });
});

describe('an id belongs to its record', () => {
  /** Every record's id, under a name that does not depend on ids. */
  const names = (d: Dump) =>
    new Map<string, string>([
      ...d.projects.map((x): [string, string] => [`project ${x.key}`, String(x.id)]),
      ...d.issueTypes.filter((x) => x.scope === undefined).map((x): [string, string] => [`type ${x.name}`, String(x.id)]),
      ...d.itsList.map((x): [string, string] => [`issue type scheme ${x.name}`, String(x.id)]),
      ...d.wsFull.map((x): [string, string] => [`workflow scheme ${x.name}`, String(x.id ?? 'default')]),
      ...d.workflows.map((x): [string, string] => [`workflow ${x.name}`, String(x.id)]),
      ...d.statuses.map((x): [string, string] => [`status ${x.name} ${x.statusCategory}`, String(x.id)]),
      ...d.fields.map((x): [string, string] => [`field ${x.name} ${(x.schema as Obj).custom} ${x.id}`, String(x.id)]),
      ...d.itss.map((x): [string, string] => [`screens ${x.name}`, String(x.id)]),
      ...d.links.map((x): [string, string] => [`link ${x.name}`, String(x.id)]),
      ...d.boards.map((x): [string, string] => [`board ${x.name}`, String(x.id)]),
      ...d.contexts.flatMap((c) => c.contexts.map((x): [string, string] => [`context ${x.id}`, str([c.fieldId, x.name, x.isGlobalContext, c.types.filter((t) => t.contextId === x.id), c.options[String(x.id)]])])),
      ...Object.entries(d.screens).map(([id, x]): [string, string] => [`screen ${id}`, str(x)]),
      ...d.screenSchemes.map((x): [string, string] => [`screen scheme ${x.id}`, str(x)]),
    ]);

  it.each([
    ['E31', e31ProjectGone],
    ['E26 status category', e26StatusCategory],
    ['E26 transition', e26TransitionRemoved],
    ['E26 context', e26ContextChanged],
    ['E27', e27UnrelatedField],
    ['E36', e36ConfigEdited],
    ['E41', e41UnrelatedLinkType],
    ['E46', e46FieldOnOneType],
  ] as const)('%s moves no other record', async (_name, change) => {
    const before = names(await world());
    const after = names(await read(change));
    const idsBefore = new Set([...before.values()]);
    let kept = 0;
    for (const [name, id] of after) {
      if (before.has(name)) {
        expect(id, name).toBe(before.get(name));
        kept += 1;
      } else expect(idsBefore.has(id), `${name} is new, so its id is too`).toBe(false);
    }
    expect(kept).toBeGreaterThan(200);
  });

  it('E31 takes MAPLE away and leaves every other reply as it was', async () => {
    const d = await world();
    const gone = await read(e31ProjectGone);
    const maple = String(d.projects.find((p) => p.key === 'MAPLE')!.id);
    expect(gone.projects.map((p) => p.id)).toEqual(d.projects.map((p) => p.id).filter((id) => id !== maple));
    for (const part of ['issueTypes', 'itsList', 'itsMapping', 'wsFull', 'workflows', 'statuses', 'fields', 'fsFields', 'itss', 'itssMapping', 'screenSchemes', 'screens', 'links'] as const) {
      expect(str(gone[part]) === str(d[part]), part).toBe(true);
    }
    expect(gone.text).not.toContain(maple);
  });

  it('leaves the other workflow schemes as they were when one goes with its only project', async () => {
    const d = await world();
    const left = await read(removeProject('LOVAGE'));
    expect(left.wsFull).toHaveLength(d.wsFull.length - 1);
    for (const w of left.wsFull) expect(w).toEqual(d.wsFull.find((x) => x.id === w.id));
  });
});

describe('the replies are what Atlassian documents', () => {
  it('sends each id as the type the documentation gives', async () => {
    const d = await world();
    const all = (list: Obj[], key: string, type: 'string' | 'number') => {
      expect(list.length).toBeGreaterThan(0);
      for (const x of list) expect(typeof x[key], key).toBe(type);
    };
    for (const list of [d.projects, d.issueTypes, d.itsList, d.workflows, d.statuses, d.fields, d.itss, d.links]) all(list, 'id', 'string');
    for (const list of [d.screenSchemes, d.boards, d.wsFull.filter((w) => w.name !== 'Default Workflow Scheme')]) all(list, 'id', 'number');
    for (const key of ['issueTypeSchemeId', 'issueTypeId']) all(d.itsMapping, key, 'string');
    for (const key of ['issueTypeScreenSchemeId', 'issueTypeId', 'screenSchemeId']) all(d.itssMapping, key, 'string');
    for (const key of ['projectId', 'schemeId']) all(d.fsAssoc, key, 'number');
    for (const a of [...d.itsAssoc, ...d.wsAssoc, ...d.itssAssoc]) for (const id of a.projectIds as unknown[]) expect(typeof id).toBe('string');
    for (const s of d.screenSchemes) for (const id of Object.values(s.screens as Obj)) expect(typeof id).toBe('number');
    for (const s of Object.values(d.screens)) all(s.tabs, 'id', 'number');
    for (const c of d.contexts) {
      all(c.contexts, 'id', 'string');
      for (const m of [...c.types, ...c.projects]) expect(typeof m.contextId).toBe('string');
    }
  });

  it('gives each status its category, and only Reset comes from any status', async () => {
    const d = await world();
    const category = (name: string) => sorted(d.statuses.filter((s) => s.name === name).map((s) => String(s.statusCategory)));
    expect(category('To do')).toEqual(['TODO']);
    expect(category('In progress')).toEqual(['IN_PROGRESS']);
    expect(category('Peer Review')).toEqual(['IN_PROGRESS']);
    expect(category('Done')).toEqual(['DONE']);
    expect(category('In review')).toEqual(['DONE', 'IN_PROGRESS']); // E04
    const global = d.workflows.flatMap((w) => (w.transitions as Obj[]).filter((t) => t.type === 'GLOBAL').map((t) => `${w.name}: ${t.name}`));
    expect(global).toEqual(['PDLC (config M): Reset']);
    for (const w of d.workflows) expect((w.transitions as Obj[]).filter((t) => t.type === 'INITIAL')).toHaveLength(1);
  });

  it('sends the statuses with every page of workflows, and refuses an expand option nobody documents', async () => {
    const f = createFakeJira(buildEstate());
    expect((await (await f.fetch(`${API}/workflows/search?maxResults=1`)).json()) as Obj).toHaveProperty('statuses');
    await expect(f.fetch(`${API}/workflows/search?expand=statuses`)).rejects.toThrow('not an expand option');
  });

  it('gives a live project no archived flag, and the mappings of a workflow scheme with its association', async () => {
    const d = await world();
    for (const p of d.projects) expect('archived' in p, String(p.key)).toBe(['HOLLY', 'VETCH', 'DAISY'].includes(String(p.key)));
    for (const a of d.wsAssoc) {
      const ws = a.workflowScheme as Obj;
      expect(ws).toHaveProperty('defaultWorkflow');
      expect(ws).toHaveProperty('issueTypeMappings');
      if (ws.id !== undefined) expect(ws).not.toHaveProperty('lastModifiedUser');
    }
  });

  it('answers 400 to more than 100 from a field scheme', async () => {
    const f = createFakeJira(buildEstate());
    const id = f.site().fieldSchemes[0]!.id;
    const project = f.site().projects[0]!.id;
    for (const path of [`/config/fieldschemes/${id}/fields?`, `/config/fieldschemes/projects?projectId=${project}&`]) {
      expect((await f.fetch(`${API}${path}maxResults=101`)).status).toBe(400);
      expect((await f.fetch(`${API}${path}maxResults=100`)).status).toBe(200);
    }
  });

  it('lists issue types that belong to one team-managed project, under names the template uses', async () => {
    const d = await world();
    const scoped = d.issueTypes.filter((t) => t.scope !== undefined);
    expect(sorted(scoped.map((t) => String(t.name)))).toEqual(['Epic', 'Epic', 'Story', 'Story']);
    const team = d.projects.filter((p) => p.simplified === true).map((p) => String(p.id));
    for (const t of scoped) expect(team).toContain(String(((t.scope as Obj).project as Obj).id));
    for (const m of d.itsMapping) expect(scoped.some((t) => t.id === m.issueTypeId)).toBe(false);
  });
});

describe('the counts', () => {
  const fake = createFakeJira(buildEstate());
  const ask = async (jql: string) => {
    const r = await fake.fetch(`${API}/search/approximate-count`, { method: 'POST', body: str({ jql }) });
    return r.status === 200 ? ((await r.json()) as { count: number }).count : r.status;
  };

  it('take a project and issue types by id as well as by name', async () => {
    const d = await world();
    const type = (name: string) => d.issueTypes.find((t) => t.name === name && t.scope === undefined)!.id;
    const fir = d.projects.find((p) => p.key === 'FIR')!.id;
    expect(await ask(`project = ${fir} AND issuetype in (${type('Epic')}, ${type('Story')})`)).toBe(160);
    expect(await ask(`project = ${d.projects.find((p) => p.key === 'GENTIAN')!.id}`)).toBe(403);
    expect(await ask('project = 12345')).toBe(400);
  });

  /** The usage the expected file gives each project, read back through the count queries. */
  it('agree with every usage figure of the expected file', async () => {
    const d = await world();
    const letters = new Map(SAMPLE_PROJECTS.map((p) => [p.key, p.config]));
    const site = fake.site();
    for (const p of EXPECTED_PROJECTS.filter((x) => x.usage)) {
      const model = site.estate.configs[letters.get(p.key)!];
      const gaps: Obj[] = [];
      const notMeasured: string[] = [];
      for (const key of ['deliverableId', 'outcomeId', 'riskTier', 'pod', 'core.product-manager', 'core.tech-lead', 'core.risk-lead', 'core.ux-lead']) {
        const def = CUSTOM_FIELDS.find((f) => f.key === key)!;
        const mine = standsFor(model, key);
        const on = (key === 'deliverableId' ? ['epic'] : (def.on as string[])).filter((t) => mine[0]?.contexts.some((c) => c.types === 'any' || c.types.includes(t)));
        const names = on.map((t) => `"${ISSUE_TYPES.find((x) => x.id === t)!.name}"`).join(', ');
        const custom = mine.length === 1 ? (d.fields.find((f) => f.id === site.fieldIdByKey.get(mine[0]!.field))!.schema as Obj).customId : null;
        const total = custom && names ? ((await ask(`project = ${p.key} AND issuetype in (${names})`)) as number) : 0;
        if (total === 0) notMeasured.push(key);
        else {
          const filled = (await ask(`project = ${p.key} AND issuetype in (${names}) AND cf[${custom}] is not EMPTY`)) as number;
          if (2 * filled < total) gaps.push({ field: key, filled, total });
        }
      }
      expect({ gaps, notMeasured }, p.key).toEqual(p.usage);
    }
  });

  it('find nothing for a field the issue type has no context for', async () => {
    const d = await world();
    const site = fake.site();
    const custom = (d.fields.find((f) => f.id === site.fieldIdByKey.get('deliverableId'))!.schema as Obj).customId;
    expect(await ask(`project = MINT AND issuetype = "Epic" AND cf[${custom}] is not EMPTY`)).toBe(0);
    expect(await ask(`project = MINT AND issuetype = "Tech Deliverable" AND cf[${custom}] is not EMPTY`)).toBe(4);
  });
});

describe('the expected file agrees with the replies', () => {
  it('names the issue types of each field gap as the template does', () => {
    const name = new Map(ISSUE_TYPES.map((t) => [t.id as string, t.name]));
    for (const id of CONFIG_IDS) {
      for (const g of EXPECTED_CONFIGS[id].gaps.filter((x) => x.dimension === 'fields')) {
        const def = CUSTOM_FIELDS.find((f) => f.name === g.item)!;
        expect(g.issueTypes, `${id} ${g.item}`).toEqual(id === 'J' ? ['Epic'] : def.on.map((t) => name.get(t)));
      }
    }
  });

  it('loses in each total what its gaps cost, and nothing more', () => {
    for (const id of CONFIG_IDS) {
      const c = EXPECTED_CONFIGS[id];
      for (const dimension of CONFIG_DIMENSIONS) {
        const lost = c.gaps
          .filter((g) => g.dimension === dimension)
          // A workflow is scored once for each issue type that uses it.
          .reduce((sum, g) => sum + (g.kind === 'absorbed' ? 0.25 : 1) * (dimension === 'workflows' ? g.issueTypes.length : 1), 0);
        expect(c.dimensions[dimension].items - c.dimensions[dimension].total, `${id} ${dimension}`).toBe(lost);
      }
    }
  });

  it('counts the items each configuration has', () => {
    const { configs } = buildEstate();
    for (const id of CONFIG_IDS) {
      const cfg = configs[id];
      const has = new Set(cfg.types.map((t) => t.id));
      const applies = CUSTOM_FIELDS.filter((f) => f.on.some((t) => has.has(t)));
      const workflows = WORKFLOWS.flatMap((w) => w.issueTypes.filter((t) => has.has(t) && t !== 'theme' && t !== 'initiative').map(() => w)).reduce((sum, w) => {
        const mine = cfg.workflows[w.id]!;
        const found = new Set(mine.statuses.map((s) => (s.name === 'Peer Review' ? 'In review' : s.name)));
        const rename = (n: string) => (n === 'Peer Review' ? 'In review' : n);
        const wanted = w.transitions.filter((t) => found.has(t.from) && found.has(t.to));
        const extra = mine.transitions.filter((t) => t.global || !w.transitions.some((x) => x.from === rename(t.from[0]!) && x.to === rename(t.to)));
        return sum + w.statuses.length + wanted.length + extra.length;
      }, 0);
      expect({ fields: EXPECTED_CONFIGS[id].dimensions.fields.items, screens: EXPECTED_CONFIGS[id].dimensions.screens.items, workflows: EXPECTED_CONFIGS[id].dimensions.workflows.items }, id).toEqual({
        fields: applies.length,
        screens: applies.filter((f) => f.writer === 'people' && standsFor(cfg, f.key).length === 1).length,
        workflows,
      });
    }
    expect(EXPECTED_CONFIGS.A.dimensions.workflows.items).toBe(TEMPLATE_ITEMS.workflows);
  });

  it('puts each backlog row on a thing its projects use', () => {
    const site = createFakeJira(buildEstate()).site();
    const schemeKind: Record<string, 'its' | 'ws' | 'fs'> = { 'issue-type-scheme': 'its', 'workflow-scheme': 'ws', 'field-scheme': 'fs' };
    for (const row of EXPECTED_BACKLOG) {
      const id = site.locators.get(row.thing.locator)!;
      const projects = row.helps.map((k) => site.projects.find((p) => p.project.key === k)!);
      const kind = schemeKind[row.thing.kind];
      if (kind) for (const p of projects) expect(p.schemes[kind], `row ${row.rank} ${p.project.key}`).toBe(row.thing.locator);
      else if (row.thing.kind === 'field-context') {
        const c = site.contexts.find((x) => x.id === id)!;
        for (const p of projects) expect(c.projectIds, `row ${row.rank}`).toContain(p.id);
      } else {
        expect(row.thing.kind).toBe('screen');
        expect(row.thing.locator).toMatch(new RegExp(`^screen:${row.config}:`));
        expect(site.screens.some((s) => s.id === id)).toBe(true);
      }
    }
  });

  it('gives each suggested map the match its two names have', async () => {
    const d = await world();
    const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const m of EXPECTED_MAPS) {
      const found = m.item === 'status' ? d.statuses : d.fields;
      expect(found.some((x) => x.name === m.found), m.found).toBe(true);
      expect(m.match === 'same-words', m.found).toBe(plain(m.found) === plain(m.template));
      expect(m.absorbed, m.found).toBe(m.match !== 'similar');
      expect(m.issueTypes, m.found).toEqual(m.item === 'status' ? ['Story', 'New Feature', 'Improvement'] : []);
    }
  });

  it('counts the fields that share a template name across the site', async () => {
    const template = new Set(CUSTOM_FIELDS.map((f) => f.name));
    const count = new Map<string, number>();
    for (const f of (await world()).fields) count.set(String(f.name), (count.get(String(f.name)) ?? 0) + 1);
    const twice = [...count].filter(([n, c]) => template.has(n) && c > 1).map(([item, fields]) => ({ code: 'duplicate-field-name', item, fields }));
    expect(twice).toEqual(EXPECTED_SITE_WARNINGS);
  });
});

describe('through the real transport', () => {
  const allowed: AllowedRequest[] = [{ method: 'GET', label: 'link types', pattern: /^\/rest\/api\/3\/issueLinkType$/ }];
  const jira = (fake: ReturnType<typeof createFakeJira>, list = allowed) =>
    createJiraTransport({ cloudId: SAMPLE_CLOUD_ID, auth: { kind: 'api-token', authorization: async () => 'Basic eA==', invalidate: () => false }, fetch: fake.fetch, sleep: async () => undefined }, list);

  it('answers at the gateway address', async () => {
    const fake = createFakeJira(buildEstate(), { requireAuth: true });
    const r = await jira(fake).request<{ issueLinkTypes: Obj[] }>({ method: 'GET', path: '/rest/api/3/issueLinkType' });
    expect(r.issueLinkTypes).toEqual((await world()).links);
    expect(fake.calls.map((c) => c.path)).toEqual(['/rest/api/3/issueLinkType']);
    fake.assertNoneRefused();
  });

  it('shows a refusal the transport would report as a network error', async () => {
    const fake = createFakeJira(buildEstate());
    const open: AllowedRequest[] = [{ method: 'GET', label: 'statuses', pattern: /^\/rest\/api\/3\/status$/ }];
    expect(() => assertRequest(open, 'GET', '/rest/api/3/status')).not.toThrow();
    await expect(jira(fake, open).request({ method: 'GET', path: '/rest/api/3/status' })).rejects.toThrow('network error');
    expect(() => fake.assertNoneRefused()).toThrow('/rest/api/3/status');
  });

  it('refuses another site on the same gateway', async () => {
    const fake = createFakeJira(buildEstate());
    await expect(fake.fetch('https://api.atlassian.com/ex/jira/00000000-0000-4000-8000-000000000001/rest/api/3/issueLinkType')).rejects.toThrow('not the sample site');
    expect(await getAll(fake, '/project/search')).not.toHaveLength(0);
  });
});
