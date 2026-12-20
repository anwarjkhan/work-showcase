/**
 * The shape test for the sample estate (task 08.3). It checks that the replies look the way
 * Atlassian's descriptions say, that every id joins up, that every class, reason and case is
 * present, that the hand-worked totals add up, and that building twice gives the same bytes.
 *
 * It does not score the estate. The expected figures were worked out by hand and are only
 * checked here for arithmetic and for agreement with the data's own structure.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CUSTOM_FIELDS, ISSUE_TYPES, LINK_TYPES, WORKFLOWS } from '@/lib/jira/template';
import { CONFIG_DIMENSIONS, ESTATE_CLASSES } from '../types';
import { buildSite } from './build';
import { CASES, E25_BUILD, E35_UNLISTED_REQUESTS, e29FiftyOnOneScheme, e31ProjectGone, e32EmptyProjectList, withoutExperimental } from './cases';
import { buildEstate } from './estate';
import {
  EXPECTED_BACKLOG,
  EXPECTED_CLASS_COUNTS,
  EXPECTED_CONFIGS,
  EXPECTED_MAPS,
  EXPECTED_PROJECTS,
  EXPECTED_PROJECTS_SCANNED,
  EXPECTED_SILO_COUNTS,
  NOTE_CODES,
  REASON_CODES,
  TEMPLATE_ITEMS,
} from './expected';
import { createFakeJira } from './fake-fetch';
import { CONFIG_IDS, SAMPLE_ORIGIN, SCAN_AT, SILOS } from './model';
import { PERSONAL_MARKERS, PEOPLE_BY_ID } from './people';
import { SAMPLE_PROJECTS } from './projects';
import { API, dump, get, getAll, type Dump, type Obj } from './read-all';
import { ALLOWED_REQUESTS, FakeJiraRefusal } from './routes';

const estate = buildEstate();
const fake = createFakeJira(estate);
let cached: Promise<Dump> | null = null;
const world = () => (cached ??= dump(fake));

const hasKeys = (o: Obj, keys: string[], where: string) => {
  for (const k of keys) expect(o, `${where} lacks ${k}`).toHaveProperty(k);
};

describe('the replies have the documented shapes', () => {
  it('lists the projects in pages of 100, 60 live and archived', async () => {
    const d = await world();
    expect(d.projects).toHaveLength(60);
    for (const p of d.projects) {
      hasKeys(p, ['self', 'id', 'key', 'name', 'projectTypeKey', 'simplified', 'style', 'isPrivate', 'avatarUrls', 'projectCategory', 'lead'], `project ${p.key}`);
      expect(['classic', 'next-gen']).toContain(p.style);
      hasKeys(p.projectCategory as Obj, ['id', 'name', 'self'], 'category');
      hasKeys(p.lead as Obj, ['accountId', 'displayName', 'self', 'avatarUrls'], 'lead');
    }
    const first = (await get(fake, '/project/search', [['maxResults', '100'], ['status', 'live'], ['status', 'archived']])) as Obj;
    hasKeys(first, ['self', 'maxResults', 'startAt', 'total', 'isLast', 'values'], 'project page');
    expect(first.total).toBe(60);
    expect(first.isLast).toBe(true);
  });

  it('pages: a page of 50 has a next page, and the cap holds', async () => {
    const p = (await get(fake, '/project/search', [['maxResults', '50'], ['status', 'live'], ['status', 'archived']])) as Obj;
    expect(p.isLast).toBe(false);
    expect(p.nextPage).toContain('startAt=50');
    const big = (await get(fake, '/project/search', [['maxResults', '1000']])) as Obj;
    expect(big.maxResults).toBe(100);
    const small = createFakeJira(estate, { limits: { pageCap: 7 } });
    expect((await getAll(small, '/project/search', [['status', 'live'], ['status', 'archived']], 100)).length).toBe(60);
  });

  it('keeps archived projects out unless asked, and flags them', async () => {
    const live = (await getAll(fake, '/project/search')) as Obj[];
    const keys = live.map((p) => p.key);
    expect(keys).not.toContain('HOLLY');
    expect(live).toHaveLength(60 - 3);
    const d = await world();
    const holly = d.projects.find((p) => p.key === 'HOLLY')!;
    expect(holly.archived).toBe(true);
    hasKeys(holly, ['archivedDate', 'archivedBy'], 'archived project');
  });

  it('carries insight on every project but the one with it missing', async () => {
    const d = await world();
    const without = d.projects.filter((p) => p.insight === undefined).map((p) => p.key);
    expect(without).toEqual(['FOXGLOVE']);
    const cedar = d.projects.find((p) => p.key === 'CEDAR')!.insight as Obj;
    expect(cedar).toEqual({ totalIssueCount: 0 });
    expect((d.projects.find((p) => p.key === 'BEECH')!.insight as Obj).lastIssueUpdateTime).toBe('2025-12-20T01:00:00.000+0000');
  });

  it('shapes issue types, schemes and workflows', async () => {
    const d = await world();
    for (const t of d.issueTypes) hasKeys(t, ['id', 'name', 'subtask', 'hierarchyLevel', 'self'], 'issue type');
    for (const s of d.itsList) hasKeys(s, ['id', 'name'], 'issue type scheme');
    for (const m of d.itsMapping) hasKeys(m, ['issueTypeSchemeId', 'issueTypeId'], 'its mapping');
    for (const a of d.itsAssoc) hasKeys(a, ['issueTypeScheme', 'projectIds'], 'its association');
    for (const a of d.wsAssoc) hasKeys(a, ['projectIds', 'workflowScheme'], 'ws association');
    for (const w of d.workflows) {
      hasKeys(w, ['id', 'name', 'version', 'scope', 'statuses', 'transitions', 'created', 'updated'], 'workflow');
      for (const t of w.transitions as Obj[]) {
        hasKeys(t, ['id', 'name', 'type', 'toStatusReference', 'links'], 'transition');
        expect(['INITIAL', 'GLOBAL', 'DIRECTED']).toContain(t.type);
      }
    }
    for (const s of d.statuses) {
      hasKeys(s, ['id', 'name', 'statusCategory', 'statusReference', 'scope'], 'status');
      expect(['TODO', 'IN_PROGRESS', 'DONE']).toContain(s.statusCategory);
    }
  });

  it('shapes fields, contexts, field schemes, screens, links and boards', async () => {
    const d = await world();
    for (const f of d.fields) hasKeys(f, ['id', 'key', 'name', 'schema', 'isLocked'], 'field');
    for (const f of d.fields) hasKeys(f.schema as Obj, ['type', 'custom', 'customId'], 'field schema');
    for (const c of d.contexts) {
      for (const x of c.contexts) hasKeys(x, ['id', 'name', 'description', 'isGlobalContext', 'isAnyIssueType'], 'context');
      for (const x of c.types) hasKeys(x, ['contextId'], 'issue type mapping');
      for (const x of c.projects) hasKeys(x, ['contextId'], 'project mapping');
      for (const list of Object.values(c.options)) for (const o of list) hasKeys(o, ['id', 'value', 'disabled'], 'option');
    }
    for (const a of d.fsAssoc) hasKeys(a, ['projectId', 'schemeId'], 'field scheme association');
    for (const list of Object.values(d.fsFields)) for (const f of list) hasKeys(f, ['fieldId'], 'field scheme field');
    for (const s of d.itss) hasKeys(s, ['id', 'name'], 'issue type screen scheme');
    for (const m of d.itssMapping) hasKeys(m, ['issueTypeScreenSchemeId', 'issueTypeId', 'screenSchemeId'], 'itss mapping');
    for (const s of d.screenSchemes) {
      hasKeys(s, ['id', 'name', 'screens'], 'screen scheme');
      expect(s.screens, 'a screen scheme needs a default screen').toHaveProperty('default');
    }
    for (const s of Object.values(d.screens)) {
      for (const t of s.tabs) hasKeys(t, ['id', 'name'], 'tab');
      for (const list of Object.values(s.fields)) for (const f of list) hasKeys(f, ['id', 'name'], 'screen field');
    }
    for (const l of d.links) hasKeys(l, ['id', 'name', 'inward', 'outward'], 'link type');
    for (const b of d.boards) hasKeys(b, ['id', 'name', 'type', 'self', 'location'], 'board');
    const page = (await get(fake, '/rest/agile/1.0/board', [['maxResults', '10']])) as Obj;
    hasKeys(page, ['maxResults', 'startAt', 'total', 'isLast', 'values'], 'board page');
  });

  it('answers the count with a number, and only for a bounded query', async () => {
    const r = await fake.fetch(`${API}/search/approximate-count`, { method: 'POST', body: JSON.stringify({ jql: 'project = ALDER' }) });
    expect(await r.json()).toEqual({ count: 104 });
    const unbounded = await fake.fetch(`${API}/search/approximate-count`, { method: 'POST', body: JSON.stringify({ jql: 'issuetype = "Epic"' }) });
    expect(unbounded.status).toBe(400);
  });
});

describe('every id joins up', () => {
  it('projects, issue types and schemes', async () => {
    const d = await world();
    const projectIds = new Set(d.projects.map((p) => String(p.id)));
    const typeIds = new Set(d.issueTypes.map((t) => String(t.id)));
    const itsIds = new Set(d.itsList.map((s) => String(s.id)));
    for (const m of d.itsMapping) {
      expect(itsIds.has(String(m.issueTypeSchemeId))).toBe(true);
      expect(typeIds.has(String(m.issueTypeId))).toBe(true);
    }
    for (const a of d.itsAssoc) {
      expect(itsIds.has(String((a.issueTypeScheme as Obj).id))).toBe(true);
      for (const p of a.projectIds as string[]) expect(projectIds.has(p)).toBe(true);
    }
    const teamManaged = new Set(d.projects.filter((p) => p.simplified === true).map((p) => String(p.id)));
    const assigned = new Set(d.itsAssoc.flatMap((a) => a.projectIds as string[]));
    expect(teamManaged.size).toBe(2);
    for (const id of projectIds) expect(assigned.has(id), `project ${id} has an issue type scheme`).toBe(!teamManaged.has(id));
    for (const s of d.itsList) expect(typeIds.has(String(s.defaultIssueTypeId))).toBe(true);
  });

  it('workflow schemes, workflows and statuses', async () => {
    const d = await world();
    const names = new Set(d.workflows.map((w) => String(w.name)));
    expect(names.size).toBe(d.workflows.length);
    const typeIds = new Set(d.issueTypes.map((t) => String(t.id)));
    expect(d.wsFull.filter((w) => w.unreadable === 403)).toHaveLength(3);
    for (const ws of d.wsFull.filter((w) => w.unreadable === undefined)) {
      expect(names.has(String(ws.defaultWorkflow))).toBe(true);
      for (const [typeId, name] of Object.entries(ws.issueTypeMappings as Record<string, string>)) {
        expect(typeIds.has(typeId)).toBe(true);
        expect(names.has(name)).toBe(true);
      }
    }
    const statusRefs = new Set(d.statuses.map((s) => String(s.statusReference)));
    for (const w of d.workflows) {
      const own = new Set((w.statuses as Obj[]).map((s) => String(s.statusReference)));
      for (const r of own) expect(statusRefs.has(r)).toBe(true);
      for (const t of w.transitions as Obj[]) {
        expect(own.has(String(t.toStatusReference))).toBe(true);
        for (const l of t.links as Obj[]) expect(own.has(String(l.fromStatusReference))).toBe(true);
      }
    }
    // The default workflow scheme has no id and arrives inline, in full.
    const inline = d.wsAssoc.filter((a) => (a.workflowScheme as Obj).id === undefined);
    expect(inline).toHaveLength(1);
    expect((inline[0]!.workflowScheme as Obj).defaultWorkflow).toBeTruthy();
    expect(inline[0]!.projectIds).toEqual([estate.projects.length ? d.projects.find((p) => p.key === 'VERBENA')!.id : '']);
    expect((await fake.fetch(`${API}/workflowscheme/default`)).status).toBe(404);
  });

  it('fields, contexts and field schemes', async () => {
    const d = await world();
    const fieldIds = new Set(d.fields.map((f) => String(f.id)));
    const typeIds = new Set(d.issueTypes.map((t) => String(t.id)));
    const projectIds = new Set(d.projects.map((p) => String(p.id)));
    for (const c of d.contexts) {
      expect(fieldIds.has(c.fieldId)).toBe(true);
      const ctxIds = new Set(c.contexts.map((x) => String(x.id)));
      for (const t of c.types) {
        expect(ctxIds.has(String(t.contextId))).toBe(true);
        if (t.issueTypeId !== undefined) expect(typeIds.has(String(t.issueTypeId))).toBe(true);
      }
      for (const p of c.projects) {
        expect(ctxIds.has(String(p.contextId))).toBe(true);
        if (p.projectId !== undefined) expect(projectIds.has(String(p.projectId))).toBe(true);
      }
      for (const x of c.contexts) {
        // Every context says which issue types and which projects it covers.
        expect(c.types.some((t) => t.contextId === x.id)).toBe(true);
        expect(c.projects.some((p) => p.contextId === x.id)).toBe(true);
        expect(x.isAnyIssueType).toBe(c.types.some((t) => t.contextId === x.id && t.isAnyIssueType === true));
      }
    }
    const system = new Set(['summary', 'description', 'assignee']);
    const schemeIds = new Set(Object.keys(d.fsFields));
    for (const a of d.fsAssoc) {
      expect(schemeIds.has(String(a.schemeId))).toBe(true);
      expect(projectIds.has(String(a.projectId))).toBe(true);
    }
    for (const list of Object.values(d.fsFields)) for (const f of list) expect(fieldIds.has(String(f.fieldId)) || system.has(String(f.fieldId))).toBe(true);
    // Several contexts for one field in one project: Deliverable ID has two in configuration A.
    const deliverable = d.fields.find((f) => f.name === 'Deliverable ID' && (f.schema as Obj).custom === 'com.atlassian.jira.plugin.system.customfieldtypes:textfield')!;
    const alder = String(d.projects.find((p) => p.key === 'ALDER')!.id);
    const mine = d.contexts.find((c) => c.fieldId === String(deliverable.id))!;
    expect(mine.projects.filter((p) => p.projectId === alder)).toHaveLength(2);
  });

  it('screens', async () => {
    const d = await world();
    const fieldIds = new Set([...d.fields.map((f) => String(f.id)), 'summary', 'description', 'assignee']);
    const itssIds = new Set(d.itss.map((s) => String(s.id)));
    const screenSchemeIds = new Set(d.screenSchemes.map((s) => String(s.id)));
    for (const a of d.itssAssoc) expect(itssIds.has(String((a.issueTypeScreenScheme as Obj).id))).toBe(true);
    for (const m of d.itssMapping) {
      expect(itssIds.has(String(m.issueTypeScreenSchemeId))).toBe(true);
      expect(screenSchemeIds.has(String(m.screenSchemeId))).toBe(true);
    }
    for (const id of itssIds) expect(d.itssMapping.some((m) => m.issueTypeScreenSchemeId === id && m.issueTypeId === 'default'), `itss ${id} has a default entry`).toBe(true);
    for (const ss of d.screenSchemes) for (const id of Object.values(ss.screens as Record<string, number>)) expect(d.screens[String(id)]).toBeDefined();
    for (const s of Object.values(d.screens)) for (const list of Object.values(s.fields)) for (const f of list) expect(fieldIds.has(String(f.id))).toBe(true);
    // A screen scheme with no create or edit entry exists, so the default screen has to stand in for them.
    expect(d.screenSchemes.some((s) => !('create' in (s.screens as Obj)) && !('edit' in (s.screens as Obj)))).toBe(true);
    expect(d.screenSchemes.some((s) => 'create' in (s.screens as Obj) && 'edit' in (s.screens as Obj))).toBe(true);
    // Some screens have more than one tab.
    expect(Object.values(d.screens).some((s) => s.tabs.length > 1)).toBe(true);
  });

  it('boards and leads', async () => {
    const d = await world();
    const projectIds = new Set(d.projects.map((p) => String(p.id)));
    const personal = d.boards.filter((b) => (b.location as Obj).userAccountId !== undefined);
    expect(personal).toHaveLength(3);
    for (const b of d.boards.filter((x) => !personal.includes(x))) expect(projectIds.has(String((b.location as Obj).projectId))).toBe(true);
    const accountIds = new Set(Object.values(PEOPLE_BY_ID).map((p) => p.accountId));
    for (const p of d.projects) expect(accountIds.has(String((p.lead as Obj).accountId))).toBe(true);
  });
});

describe('every class, reason, configuration and case is there', () => {
  it('has 60 projects across 4 silos sharing 16 configurations', () => {
    expect(SAMPLE_PROJECTS).toHaveLength(60);
    expect(new Set(SAMPLE_PROJECTS.map((p) => p.key)).size).toBe(60);
    expect(new Set(SAMPLE_PROJECTS.map((p) => p.silo))).toEqual(new Set(SILOS.map((s) => s.id)));
    for (const s of SILOS) expect(SAMPLE_PROJECTS.filter((p) => p.silo === s.id)).toHaveLength(EXPECTED_SILO_COUNTS[s.id]);
    expect(new Set(SAMPLE_PROJECTS.map((p) => p.config).filter(Boolean))).toEqual(new Set(CONFIG_IDS));
  });

  it('expects every class and every reason', () => {
    for (const c of ESTATE_CLASSES) expect(EXPECTED_PROJECTS.some((p) => p.class === c), `class ${c}`).toBe(true);
    const used = new Set(EXPECTED_PROJECTS.flatMap((p) => p.reasons));
    for (const r of REASON_CODES) expect(used.has(r), `reason ${r}`).toBe(true);
    for (const r of used) expect((REASON_CODES as readonly string[]).includes(r), `unknown reason ${r}`).toBe(true);
    const notes = new Set([...EXPECTED_PROJECTS.flatMap((p) => p.notes), ...Object.values(EXPECTED_CONFIGS).flatMap((c) => c.notes.filter((n) => n.startsWith('optional')))]);
    for (const n of NOTE_CODES) expect(notes.has(n)).toBe(true);
  });

  it('has the cases E01 to E46, each with its data or its reason', () => {
    for (let i = 1; i <= 46; i++) {
      const id = `E${String(i).padStart(2, '0')}`;
      const c = CASES[id];
      expect(c, id).toBeDefined();
      expect(c!.note.length, `${id} note`).toBeGreaterThan(10);
      if (c!.kind === 'not-data') expect(c!.projects ?? [], id).toEqual([]);
      for (const key of c!.projects ?? []) expect(SAMPLE_PROJECTS.some((p) => p.key === key), `${id}: ${key}`).toBe(true);
      if (c!.kind === 'variation') expect(Object.keys(c!.variations ?? {}).length, id).toBeGreaterThan(0);
    }
    expect(Object.keys(CASES)).toHaveLength(46);
    expect(Object.values(CASES).filter((c) => c.kind === 'not-data').map((c) => c.id)).toEqual(['E30', 'E33', 'E42', 'E44']);
  });

  it('applies each variation without touching the estate it was given', () => {
    const before = JSON.stringify(estate);
    for (const c of Object.values(CASES)) {
      for (const [name, fn] of Object.entries(c.variations ?? {})) {
        const out = fn(estate);
        if (name === 'e31ProjectReturns') expect(JSON.stringify(out), name).toBe(before);
        else expect(JSON.stringify(out), `${c.id} ${name}`).not.toBe(before);
      }
    }
    expect(JSON.stringify(estate)).toBe(before);
    expect(withoutExperimental(estate).experimental).toEqual({ projectStatus: false, insight: false });
  });
});

describe('the hand-worked expected file adds up', () => {
  it('lists the sixty projects once each, as the data does', () => {
    expect(EXPECTED_PROJECTS).toHaveLength(EXPECTED_PROJECTS_SCANNED);
    expect(EXPECTED_PROJECTS.map((p) => p.key).sort()).toEqual(SAMPLE_PROJECTS.map((p) => p.key).sort());
  });

  it('has class counts that add up to the projects scanned', () => {
    const sum = Object.values(EXPECTED_CLASS_COUNTS).reduce((a, b) => a + b, 0);
    expect(sum).toBe(EXPECTED_PROJECTS_SCANNED);
    for (const c of ESTATE_CLASSES) expect(EXPECTED_PROJECTS.filter((p) => p.class === c)).toHaveLength(EXPECTED_CLASS_COUNTS[c]);
  });

  it('puts each project in the configuration the data gives it, except where it cannot be read', () => {
    const unread = new Set(['CALENDULA', 'DAISY', 'EDELWEISS']);
    for (const e of EXPECTED_PROJECTS) {
      const data = SAMPLE_PROJECTS.find((p) => p.key === e.key)!;
      if (unread.has(e.key) || data.team) expect(e.config, e.key).toBeNull();
      else expect(e.config, e.key).toBe(data.config);
    }
    for (const id of CONFIG_IDS) {
      const listed = EXPECTED_CONFIGS[id].projects;
      expect([...listed].sort(), id).toEqual(EXPECTED_PROJECTS.filter((p) => p.config === id).map((p) => p.key).sort());
    }
  });

  it('has each dimension total, item count and rounded-down score consistent', () => {
    for (const id of CONFIG_IDS) {
      for (const d of CONFIG_DIMENSIONS) {
        const x = EXPECTED_CONFIGS[id].dimensions[d];
        expect(x.total, `${id} ${d}`).toBeLessThanOrEqual(x.items);
        expect(Math.floor((100 * x.total) / x.items), `${id} ${d} score`).toBe(x.score);
        expect(x.score === 100, `${id} ${d} says 100 only when everything matches`).toBe(x.total === x.items);
        expect(x.items === TEMPLATE_ITEMS[d] || x.note.length > 0, `${id} ${d} explains why its items differ`).toBe(true);
      }
    }
  });

  it('counts the template items as the working file says', () => {
    const required = ISSUE_TYPES.filter((t) => t.id !== 'theme' && t.id !== 'initiative').map((t) => t.id);
    expect(required).toHaveLength(TEMPLATE_ITEMS['issue-types']);
    expect(CUSTOM_FIELDS).toHaveLength(TEMPLATE_ITEMS.fields);
    expect(LINK_TYPES).toHaveLength(TEMPLATE_ITEMS.links);
    expect(CUSTOM_FIELDS.filter((f) => f.writer === 'people')).toHaveLength(TEMPLATE_ITEMS.screens);
    let workflowItems = 0;
    for (const w of WORKFLOWS) workflowItems += (w.statuses.length + w.transitions.length) * w.issueTypes.filter((t) => required.includes(t)).length;
    expect(workflowItems).toBe(TEMPLATE_ITEMS.workflows);
  });

  it('has configuration classes that follow from the gaps', () => {
    for (const id of CONFIG_IDS) {
      const c = EXPECTED_CONFIGS[id];
      const kinds = new Set(c.gaps.map((g) => g.kind));
      const bad = ['missing', 'wrong', 'ambiguous'].some((k) => kinds.has(k as 'missing'));
      const expected = bad ? 'remediable' : kinds.has('absorbed') ? 'mappable' : 'conformant';
      expect(c.class, id).toBe(expected);
    }
  });

  it('has class counts that agree with the project list and the set-aside counts', () => {
    for (const id of CONFIG_IDS) {
      const c = EXPECTED_CONFIGS[id];
      const aside = EXPECTED_PROJECTS.filter((p) => p.config === id && p.reasons.some((r) => r in c.setAside));
      expect(aside.length, id).toBe(Object.values(c.setAside).reduce((a, b) => a + b, 0));
    }
  });

  it('has usage gaps that follow 2 x filled < total', () => {
    for (const p of EXPECTED_PROJECTS) {
      if (!p.usage) continue;
      for (const g of p.usage.gaps) expect(2 * g.filled, `${p.key} ${g.field}`).toBeLessThan(g.total);
    }
    // The boundary: 49 of 100 is a gap, 50 of 100 is not, 52 of 104 is not.
    expect(EXPECTED_PROJECTS.find((p) => p.key === 'FIR')!.usage!.gaps).toHaveLength(1);
    expect(EXPECTED_PROJECTS.find((p) => p.key === 'FIG')!.usage!.gaps).toHaveLength(0);
    expect(EXPECTED_PROJECTS.find((p) => p.key === 'OAK')!.usage!.gaps.map((g) => g.field)).toEqual(['outcomeId']);
  });

  it('orders the backlog by projects helped, then configuration, and names real things and projects', async () => {
    const site = fake.site();
    EXPECTED_BACKLOG.forEach((row, i) => {
      expect(row.rank).toBe(i + 1);
      expect(site.locators.has(row.thing.locator), row.thing.locator).toBe(true);
      const cfg = EXPECTED_CONFIGS[row.config];
      for (const k of row.helps) expect(cfg.projects).toContain(k);
      for (const k of row.helps) expect(EXPECTED_PROJECTS.find((p) => p.key === k)!.class).toBe('remediable');
      if (i > 0) {
        const prev = EXPECTED_BACKLOG[i - 1]!;
        expect(prev.helps.length >= row.helps.length, `row ${row.rank}`).toBe(true);
        if (prev.helps.length === row.helps.length) expect(prev.config <= row.config).toBe(true);
      }
    });
    // Every Remediable configuration has a row; configuration D has two, as E28 says.
    for (const id of CONFIG_IDS) {
      if (EXPECTED_CONFIGS[id].class === 'remediable') expect(EXPECTED_BACKLOG.some((r) => r.config === id), id).toBe(true);
    }
    expect(EXPECTED_BACKLOG.filter((r) => r.config === 'D')).toHaveLength(2);
    // Each configuration's helped projects are every one of its Remediable projects.
    for (const id of CONFIG_IDS) {
      if (EXPECTED_CONFIGS[id].class !== 'remediable') continue;
      const helped = EXPECTED_BACKLOG.filter((r) => r.config === id).flatMap((r) => r.helps).sort();
      expect(helped, id).toEqual(EXPECTED_PROJECTS.filter((p) => p.config === id && p.class === 'remediable').map((p) => p.key).sort());
    }
    expect(EXPECTED_MAPS.map((m) => m.config)).toEqual(['C', 'F', 'H']);
  });
});

describe('the data tells the story the expected file assumes', () => {
  const cfg = estate.configs;
  const names = (id: keyof typeof cfg, wf: string) => cfg[id].workflows[wf]!.statuses.map((s) => s.name);

  it('A is the template: same issue types, workflows, fields and links', () => {
    expect(cfg.A.types.map((t) => t.name)).toEqual(ISSUE_TYPES.map((t) => t.name));
    for (const w of WORKFLOWS) {
      expect(cfg.A.workflows[w.id]!.statuses.map((s) => [s.name, s.category])).toEqual(w.statuses.map((s) => [s.name, s.category]));
      expect(cfg.A.workflows[w.id]!.transitions.map((t) => [t.from[0], t.to])).toEqual(w.transitions.map((t) => [t.from, t.to]));
    }
    expect(estate.linkTypes.slice(0, 4).map((l) => [l.name, l.inward, l.outward])).toEqual(LINK_TYPES.map((l) => [l.name, l.inward, l.outward]));
    expect(cfg.A.fields.filter((f) => CUSTOM_FIELDS.some((c) => c.key === f.field))).toHaveLength(41);
  });

  it('B has no Theme or Initiative and nothing else different', () => {
    expect(cfg.B.types).toHaveLength(18);
    expect(cfg.B.types.some((t) => t.level >= 2)).toBe(false);
    expect(cfg.B.fields.length).toBe(cfg.A.fields.length);
  });

  it('C, D and E change only the Delivery workflow', () => {
    expect(names('C', 'delivery')).toEqual(['To do', 'In progress', 'Peer Review', 'In test', 'Done']);
    expect(names('D', 'delivery')).toEqual(['To do', 'In progress', 'In test', 'Done']);
    expect(cfg.D.workflows.delivery!.transitions.map((t) => `${t.from[0]}>${t.to}`)).toEqual(['To do>In progress', 'In test>In progress', 'In test>Done', 'In progress>In test']);
    expect(cfg.E.workflows.delivery!.statuses.find((s) => s.name === 'In review')!.category).toBe('done');
    for (const id of ['C', 'D', 'E'] as const) {
      for (const w of Object.keys(cfg.A.workflows)) if (w !== 'delivery') expect(cfg[id].workflows[w]).toEqual(cfg.A.workflows[w]);
    }
  });

  it('F to J, N and P change only the Deliverable ID field or Risk Tier', () => {
    const f = (id: keyof typeof cfg) => cfg[id].fields.map((x) => x.field).filter((k) => k.startsWith('deliverableId'));
    expect(f('F')).toEqual(['deliverableId~hyphen']);
    expect(f('G')).toEqual(['deliverableId~number']);
    expect(f('H')).toEqual(['deliverableId~plural']);
    expect(f('I')).toEqual(['deliverableId~hyphen', 'deliverableId~spaced']);
    expect(f('J')).toEqual(['deliverableId']);
    expect(cfg.J.fields.find((x) => x.field === 'deliverableId')!.contexts.map((c) => c.label)).toEqual(['Tech Deliverable']);
    expect(f('P')).toEqual(['deliverableId', 'deliverableId~twin']);
    const byKey = new Map(estate.fields.map((x) => [x.key, x]));
    expect(byKey.get('deliverableId~hyphen')!.name).toBe('deliverable-id');
    expect(byKey.get('deliverableId~number')!.schemaType).toBe('number');
    expect(byKey.get('deliverableId~plural')!.name).toBe('Deliverable IDs');
    expect(byKey.get('deliverableId~spaced')!.name).toBe('DELIVERABLE ID');
    expect(byKey.get('deliverableId~twin')!.name).toBe(byKey.get('deliverableId')!.name);
    expect(cfg.N.fields.find((x) => x.field === 'riskTier')!.contexts[0]!.options).toEqual(['T1', 'T2', 'T3']);
  });

  it('K, L, M and O change a screen, a type, a transition and an extra type', () => {
    expect(cfg.K.screens['tech-deliverable']!.create).not.toContain('governanceModeAdvice');
    expect(cfg.K.screens['tech-deliverable']!.edit).not.toContain('governanceModeAdvice');
    expect(cfg.A.screens['tech-deliverable']!.edit).toContain('governanceModeAdvice');
    expect(cfg.L.types.map((t) => t.id)).not.toContain('evidence');
    expect(cfg.L.types).toHaveLength(19);
    const evidenceOnly = CUSTOM_FIELDS.filter((x) => (x.on as string[]).every((t) => t === 'evidence')).map((x) => x.key);
    expect(evidenceOnly).toHaveLength(6);
    for (const k of evidenceOnly) expect(cfg.L.fields.some((x) => x.field === k)).toBe(false);
    expect(cfg.L.fields.some((x) => x.field === 'pdlcStage')).toBe(true);
    expect(cfg.M.workflows.pdlc!.transitions.filter((t) => t.global)).toHaveLength(1);
    expect(cfg.O.types.filter((t) => !ISSUE_TYPES.some((x) => x.id === t.id)).map((t) => t.name)).toEqual(['Customer Request']);
  });

  it('keeps Stage Gate Cleared, written by automation, off every create and edit screen', () => {
    for (const id of CONFIG_IDS) for (const s of Object.values(cfg[id].screens)) {
      expect(s.create).not.toContain('stageGate');
      expect(s.edit).not.toContain('stageGate');
    }
    expect(cfg.A.screens['tech-deliverable']!.view).toContain('stageGate');
  });

  it('gives the projects the usage the expected file assumes', () => {
    const p = (k: string) => SAMPLE_PROJECTS.find((x) => x.key === k)!;
    expect(p('FIR').usage.issues.Epic).toBe(100);
    expect(p('FIR').usage.filled!.deliverableId).toEqual({ Epic: 49 });
    expect(p('FIG').usage.filled!.deliverableId).toEqual({ Epic: 50 });
    expect(p('WOAD').usage.issues['Customer Request']).toBe(5);
    expect(p('XERANTH').usage.issues['Customer Request']).toBeUndefined();
    expect(p('HELIOTROPE').usage.hidden).toBe(true);
    expect(Object.values(p('HELIOTROPE').usage.issues).reduce((a, b) => a + b, 0)).toBe(40);
    expect(Object.values(p('OAK').usage.filled!.outcomeId!).reduce((a, b) => a + b, 0)).toBe(44);
    expect(Object.values(p('OAK').usage.filled!.riskTier!).reduce((a, b) => a + b, 0)).toBe(52);
  });

  it('leaves exactly the context and screen holes the expected file lists, and no others', () => {
    // Not scoring: a list of (template field, issue type) pairs that have no context, or that people cannot reach on a create or edit screen.
    const holes = (id: keyof typeof cfg) => {
      const present = new Set(cfg[id].types.map((t) => t.id));
      const noContext: string[] = [];
      const noScreen: string[] = [];
      for (const def of CUSTOM_FIELDS) {
        const own = cfg[id].fields.find((f) => f.field === def.key);
        if (!own) continue;
        for (const t of def.on.filter((x) => present.has(x))) {
          if (!own.contexts.some((c) => c.types === 'any' || c.types.includes(t))) noContext.push(`${def.key}|${t}`);
          const s = cfg[id].screens[t];
          if (def.writer === 'people' && !(s?.create.includes(def.key) || s?.edit.includes(def.key))) noScreen.push(`${def.key}|${t}`);
        }
      }
      return { noContext, noScreen };
    };
    for (const id of CONFIG_IDS) {
      const h = holes(id);
      expect(h.noContext, `${id} contexts`).toEqual(id === 'J' ? ['deliverableId|epic'] : []);
      // Renamed Deliverable ID fields are checked by name elsewhere; their screens are whole.
      expect(h.noScreen, `${id} screens`).toEqual(id === 'K' ? ['governanceModeAdvice|tech-deliverable'] : []);
    }
    // Fields with options in the template: the context lists every one, except Risk Tier T4 in N.
    for (const id of CONFIG_IDS) {
      for (const def of CUSTOM_FIELDS.filter((d) => d.options && d.options.length > 0)) {
        const own = cfg[id].fields.find((f) => f.field === def.key);
        if (!own) continue;
        const have = new Set(own.contexts.flatMap((c) => c.options));
        const missing = def.options!.filter((o) => !have.has(o));
        expect(missing, `${id} ${def.key} options`).toEqual(id === 'N' && def.key === 'riskTier' ? ['T4'] : []);
      }
    }
  });

  it('dates the stale cases by whole UTC days before the scan', () => {
    const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    const days = (key: string) => (day(SCAN_AT) - day(SAMPLE_PROJECTS.find((p) => p.key === key)!.lastUpdated!)) / 86_400_000;
    expect(days('BEECH')).toBe(365);
    expect(days('BIRCH')).toBe(366);
    // Counting hours instead of dates would set BEECH aside.
    expect(Date.parse(SCAN_AT) - Date.parse(SAMPLE_PROJECTS.find((p) => p.key === 'BEECH')!.lastUpdated!)).toBeGreaterThan(365 * 86_400_000);
  });
});

describe('the counts answer as the usage data says', () => {
  const count = async (jql: string) => ((await (await fake.fetch(`${API}/search/approximate-count`, { method: 'POST', body: JSON.stringify({ jql }) })).json()) as { count: number }).count;
  it('counts issues, then those with the field filled', async () => {
    const d = await world();
    const field = d.fields.find((f) => f.name === 'Deliverable ID' && String((f.schema as Obj).custom).endsWith('textfield'))!;
    const id = (field.schema as Obj).customId as number;
    expect(field.id).toBe(`customfield_${id}`);
    expect(await count('project = FIR AND issuetype = "Epic"')).toBe(100);
    expect(await count(`project = FIR AND issuetype = "Epic" AND cf[${id}] is not EMPTY`)).toBe(49);
    expect(await count(`project = FIG AND issuetype = "Epic" AND cf[${id}] is not EMPTY`)).toBe(50);
    expect(await count('project = HELIOTROPE')).toBe(0);
    expect(await count('project = CEDAR')).toBe(0);
    expect(await count('project = ALDER AND issuetype in ("Epic", "Tech Deliverable")')).toBe(14);
    // One seat filled in four, and a field nobody fills.
    const idOf = (name: string) => (d.fields.find((f) => f.name === name)!.schema as Obj).customId as number;
    expect(await count('project = LINDEN AND issuetype = "Tech Deliverable"')).toBe(4);
    expect(await count(`project = LINDEN AND issuetype = "Tech Deliverable" AND cf[${idOf('Risk Lead')}] is not EMPTY`)).toBe(1);
    expect(await count(`project = LINDEN AND issuetype = "Tech Deliverable" AND cf[${idOf('Tech Lead')}] is not EMPTY`)).toBe(4);
    expect(await count(`project = LARCH AND issuetype in ("Epic", "Story", "Task", "Bug") AND cf[${idOf('Pod')}] is not EMPTY`)).toBe(0);
    expect(await count(`project = ALDER AND issuetype in ("Epic", "Story", "Task", "Bug") AND cf[${idOf('Pod')}] is not EMPTY`)).toBe(100);
  });

  it('answers 403 to every count of GENTIAN and to nothing else', async () => {
    const bad = await fake.fetch(`${API}/search/approximate-count`, { method: 'POST', body: JSON.stringify({ jql: 'project = GENTIAN AND issuetype = "Epic"' }) });
    expect(bad.status).toBe(403);
    expect(await count('project = FIG')).toBe(194);
  });

  it('answers 403 on the workflow schemes of the three unreadable projects only', async () => {
    const d = await world();
    const unreadable = fake.site().standingFaults.filter((f) => f.path.includes('/workflowscheme/'));
    expect(unreadable).toHaveLength(3);
    for (const f of unreadable) expect((await fake.fetch(`${SAMPLE_ORIGIN}${f.path}`)).status).toBe(403);
    const ok = d.wsAssoc.filter((a) => (a.workflowScheme as Obj).id !== undefined).length - 3;
    expect(ok).toBeGreaterThan(10);
  });
});

describe('personal data traps (E43)', () => {
  it('puts every marker in the raw replies', async () => {
    const d = await world();
    expect(PERSONAL_MARKERS).toHaveLength(34);
    for (const m of PERSONAL_MARKERS) expect(d.text.includes(m.marker), `${m.kind}: ${m.marker}`).toBe(true);
    expect(new Set(PERSONAL_MARKERS.map((m) => m.kind))).toEqual(new Set(['display-name', 'email', 'avatar', 'board-name', 'board-location']));
  });

  it('keeps account ids out of the markers, and uses only reserved address endings', async () => {
    const d = await world();
    for (const p of Object.values(PEOPLE_BY_ID)) expect(PERSONAL_MARKERS.some((m) => m.marker === p.accountId)).toBe(false);
    const emails = d.text.match(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    for (const e of emails) expect(e.endsWith('@sample.invalid'), e).toBe(true);
    expect(d.text).not.toContain('atlassian.net');
  });

  it('puts personal data in a lead, an archived-by, a workflow scheme modifier and a board', async () => {
    const d = await world();
    const holly = d.projects.find((p) => p.key === 'HOLLY')!;
    expect(JSON.stringify(holly.archivedBy)).toContain('displayName');
    expect(d.wsFull.some((w) => (w.lastModifiedUser as Obj | undefined)?.displayName)).toBe(true);
    expect(d.boards.some((b) => (b.location as Obj).userAccountId !== undefined && (b.location as Obj).projectKey === undefined)).toBe(true);
  });
});

describe('the fake', () => {
  it('lists every allowed request, with one POST', () => {
    expect(ALLOWED_REQUESTS.filter((r) => r.method === 'POST').map((r) => r.template)).toEqual(['/rest/api/3/search/approximate-count']);
    expect(ALLOWED_REQUESTS).toHaveLength(24);
  });

  it('refuses every unlisted request loudly and records it', async () => {
    const f = createFakeJira(estate);
    for (const r of E35_UNLISTED_REQUESTS) {
      await expect(f.fetch(`${SAMPLE_ORIGIN}${r.path}`, { method: r.method }), `${r.method} ${r.path}`).rejects.toBeInstanceOf(FakeJiraRefusal);
    }
    expect(f.calls.every((c) => c.status === 'refused')).toBe(true);
    expect(f.calls).toHaveLength(E35_UNLISTED_REQUESTS.length);
  });

  it('refuses another host, an unknown parameter, a comma list and more than 50 project ids', async () => {
    const f = createFakeJira(estate);
    await expect(f.fetch('https://example.invalid/rest/api/3/issuetype')).rejects.toBeInstanceOf(FakeJiraRefusal);
    await expect(f.fetch(`${API}/issuetype?bogus=1`)).rejects.toBeInstanceOf(FakeJiraRefusal);
    await expect(f.fetch(`${API}/project/search?status=live,archived`)).rejects.toBeInstanceOf(FakeJiraRefusal);
    const many = (await getAll(f, '/project/search')).map((p) => `projectId=${p.id}`);
    expect(many.length).toBeGreaterThan(50);
    await expect(f.fetch(`${API}/issuetypescheme/project?${many.slice(0, 51).join('&')}`)).rejects.toBeInstanceOf(FakeJiraRefusal);
    expect((await f.fetch(`${API}/issuetypescheme/project?${many.slice(0, 50).join('&')}`)).status).toBe(200);
    await expect(f.fetch(`${API}/search/approximate-count`, { method: 'POST', body: JSON.stringify({ jql: 'project = ALDER OR project = FIR' }) })).rejects.toBeInstanceOf(FakeJiraRefusal);
  });

  it('records every call in order', async () => {
    const f = createFakeJira(estate);
    await f.fetch(`${API}/issuetype`);
    await f.fetch(`${API}/issueLinkType`);
    expect(f.calls.map((c) => [c.index, c.method, c.path, c.status])).toEqual([
      [1, 'GET', '/rest/api/3/issuetype', 200],
      [2, 'GET', '/rest/api/3/issueLinkType', 200],
    ]);
    expect(f.callsTo('/rest/api/3/issuetype')).toHaveLength(1);
    f.resetCalls();
    expect(f.calls).toHaveLength(0);
  });

  it.each([401, 403, 404, 429] as const)('can be told to fail a given request with %i', async (status) => {
    const f = createFakeJira(estate);
    f.fail({ method: 'GET', path: '/rest/api/3/issueLinkType', status, retryAfter: 7, times: 1 });
    const bad = await f.fetch(`${API}/issueLinkType`);
    expect(bad.status).toBe(status);
    if (status === 429) expect(bad.headers.get('retry-after')).toBe('7');
    expect((await f.fetch(`${API}/issueLinkType`)).status).toBe(200);
    f.fail({ path: '/rest/api/3/issuetype', status });
    expect((await f.fetch(`${API}/issuetype`)).status).toBe(status);
    expect((await f.fetch(`${API}/issuetype`)).status).toBe(status);
    f.clearFaults();
    expect((await f.fetch(`${API}/issuetype`)).status).toBe(200);
  });

  it('can fail one query only', async () => {
    const f = createFakeJira(estate);
    const fields = await getAll(f, '/field/search', [['type', 'custom']]);
    const first = String(fields[0]!.id);
    f.fail({ path: `/rest/api/3/field/${first}/context`, status: 403 });
    expect((await f.fetch(`${API}/field/${first}/context`)).status).toBe(403);
    expect((await f.fetch(`${API}/field/${String(fields[1]!.id)}/context`)).status).toBe(200);
  });

  it('can change the estate between scans: a project gone, returned, edited', async () => {
    const f = createFakeJira(estate);
    const keys = async () => (await getAll(f, '/project/search')).map((p) => p.key);
    expect(await keys()).toContain('MAPLE');
    f.change(e31ProjectGone);
    expect(await keys()).not.toContain('MAPLE');
    f.change(() => buildEstate());
    expect(await keys()).toContain('MAPLE');
    const before = JSON.stringify((await getAll(f, '/workflows/search', [['expand', 'values.transitions']])).map((w) => w.transitions));
    f.change((e) => {
      e.configs.A.workflows.delivery!.transitions.pop();
      return e;
    });
    const after = JSON.stringify((await getAll(f, '/workflows/search', [['expand', 'values.transitions']])).map((w) => w.transitions));
    expect(after).not.toBe(before);
  });

  it('answers an empty project list when the estate has none, and without experimental fields when told', async () => {
    const f = createFakeJira(e32EmptyProjectList(estate));
    const page = (await get(f, '/project/search')) as Obj;
    expect(page.total).toBe(0);
    expect(page.values).toEqual([]);
    const g = createFakeJira(withoutExperimental(estate));
    const all = await getAll(g, '/project/search', [['status', 'live'], ['status', 'archived'], ['expand', 'insight']]);
    expect(all.some((p) => 'archived' in p || 'insight' in p)).toBe(false);
    expect(all.some((p) => p.key === 'HOLLY')).toBe(false);
  });

  it('builds fifty projects on one workflow scheme for E29', async () => {
    const f = createFakeJira(e29FiftyOnOneScheme(estate));
    const projects = await getAll(f, '/project/search');
    expect(projects).toHaveLength(50);
    const schemes = f.site().workflowSchemes;
    expect(schemes).toHaveLength(1);
    expect(schemes[0]!.projectIds).toHaveLength(50);
  });
});

describe('building twice', () => {
  it('gives identical output', async () => {
    const a = buildSite(buildEstate());
    const b = buildSite(buildEstate());
    const strip = (s: ReturnType<typeof buildSite>) => JSON.stringify({ ...s, usage: [...s.usage], siteFieldByCustomId: [...s.siteFieldByCustomId], fieldIdByKey: [...s.fieldIdByKey], locators: [...s.locators], projectIdOf: [...s.projectIdOf], categoryIds: [...s.categoryIds] });
    expect(strip(a)).toBe(strip(b));
    const second = createFakeJira(buildEstate());
    expect(JSON.stringify(await dump(second))).toBe(JSON.stringify(await world()));
  });

  it('gives the same configuration with other ids and another order (E25), and ASPEN shows it too', () => {
    const plain = buildSite(buildEstate());
    const shuffled = buildSite(buildEstate(), E25_BUILD);
    expect(plain.issueTypes.map((t) => t.name)).not.toEqual(shuffled.issueTypes.map((t) => t.name));
    expect([...plain.issueTypes.map((t) => t.name)].sort()).toEqual([...shuffled.issueTypes.map((t) => t.name)].sort());
    expect(plain.issueTypes.map((t) => t.id)).not.toEqual(shuffled.issueTypes.map((t) => t.id));
    const aspen = plain.projects.find((p) => p.project.key === 'ASPEN')!;
    const alder = plain.projects.find((p) => p.project.key === 'ALDER')!;
    expect(aspen.config!.id).toBe(alder.config!.id);
    expect(aspen.schemes.ws).not.toBe(alder.schemes.ws);
    const names = plain.workflows.map((w) => String(w.name));
    expect(names).toContain('Delivery');
    expect(names).toContain('Delivery (copy 2)');
  });
});

describe('the static app never imports it', () => {
  it('has no file outside lib/estate/sample that mentions it', () => {
    const root = path.resolve(__dirname, '..', '..', '..');
    let found = '';
    try {
      found = execFileSync('git', ['grep', '-l', '-e', 'estate/sample', '--', 'app', 'components', 'lib', 'scripts', 'e2e'], { cwd: root, encoding: 'utf8' });
    } catch {
      // git grep exits 1 when nothing matches.
    }
    const out = found.split('\n').filter(Boolean);
    const outside = out.filter((f) => !f.startsWith('lib/estate/sample/') && f !== 'lib/estate/sample/sample.test.ts');
    expect(outside).toEqual([]);
  });
});
