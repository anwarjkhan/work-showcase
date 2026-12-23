/** `resolveProject` and the fingerprint on small hand-made sites (packet 08, section 3). */
import { describe, expect, it } from 'vitest';
import { fingerprintOf, shortIds } from './fingerprint';
import { FINGERPRINT_VERSION } from './match';
import type { RawContext, RawKind, RawScheme, RawSite } from './raw';
import type { ConfigDimension } from './types';
import { resolveProject, sortConfig, type ProjectUses, type ResolvedConfig, type SchemeEntry, type SiteRows } from './resolve';

const TEXT = 'com.atlassian.jira.plugin.system.customfieldtypes:textfield';
const SELECT = 'com.atlassian.jira.plugin.system.customfieldtypes:select';

type MutableSchemes = { [K in RawKind]: Map<string, SchemeEntry<RawScheme[K]>> };
interface World {
  site: SiteRows;
  schemes: MutableSchemes;
  uses: ProjectUses;
}
/** Typed loosely so one helper makes an entry of any kind, read or not. */
const entry = (raw: unknown, name: string | null = null, why: string | null = null) => ({ name, raw, why }) as SchemeEntry<never>;

/** Epic and Story, a Customer Request outside the template, one field Risk Tier, one link type Needs. */
function world(): World {
  const delivery: RawScheme['workflow'] = {
    statuses: [
      { name: 'To do', category: 'TODO' },
      { name: 'Done', category: 'DONE' },
    ],
    transitions: [
      { name: 'Create', type: 'INITIAL', from: [], to: 'To do' },
      { name: 'Finish', type: 'DIRECTED', from: ['To do'], to: 'Done' },
    ],
  };
  const context: RawContext = { id: '500', global: false, issueTypeIds: ['2', '3'], projectIds: ['p1'], options: ['T1', 'T2'] };
  const site: RawSite = {
    'issue-types': [
      { id: '1', name: 'Epic', level: 1 },
      { id: '2', name: 'Story', level: 0 },
      { id: '3', name: 'Customer Request', level: 0 },
    ],
    'link-types': [
      { name: 'Needs', inward: 'is needed by', outward: 'needs' },
      { name: 'Mentions', inward: 'is mentioned by', outward: 'mentions' },
    ],
    fields: [{ id: 'customfield_1', name: 'Risk Tier', custom: SELECT, customId: 1 }],
  };
  return {
    site,
    uses: { 'issue-type-scheme': 'its', 'workflow-scheme': 'ws', 'field-scheme': 'fs', 'issue-type-screen-scheme': 'itss' },
    schemes: {
      'issue-type-scheme': new Map([['its', entry({ issueTypeIds: ['1', '2', '3'] })]]),
      'workflow-scheme': new Map([['ws', entry({ defaultWorkflow: 'Delivery', workflowOf: {} })]]),
      workflow: new Map([['w1', entry(delivery, 'Delivery')]]),
      'field-scheme': new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: [] }] })]]),
      field: new Map([['customfield_1', entry({ ...site.fields[0]!, contexts: [context] })]]),
      'issue-type-screen-scheme': new Map([['itss', entry({ screenSchemeOf: { default: 'ss1' } })]]),
      'screen-scheme': new Map([['ss1', entry({ default: 'sc1', create: null, edit: null })]]),
      screen: new Map([['sc1', entry({ fieldIds: ['customfield_1'] })]]),
    },
  };
}

const resolveOf = (w: World, id = 'p1') => resolveProject(w.site, w.schemes, { id, style: 'company', uses: w.uses });
function resolved(w: World, id?: string) {
  const r = resolveOf(w, id);
  if ('notRead' in r) throw new Error(`not read: ${JSON.stringify(r.notRead)}`);
  return r;
}
const notRead = (w: World) => {
  const r = resolveOf(w);
  if (!('notRead' in r)) throw new Error('it was read');
  return r.notRead;
};

describe('resolveProject', () => {
  it('gives names, never ids, and the sources behind them', () => {
    const { resolved: r, sources } = resolved(world());
    expect(r.style).toBe('company');
    expect(r.issueTypes).toEqual([
      { name: 'Customer Request', level: 0 },
      { name: 'Story', level: 0 },
      { name: 'Epic', level: 1 },
    ]);
    expect(r.linkTypes).toEqual([{ name: 'Needs', inward: 'is needed by', outward: 'needs' }]);
    expect(r.workflows.map((x) => x.issueType)).toEqual(['Epic', 'Story']);
    expect(r.workflows[0]).toEqual({
      issueType: 'Epic',
      statuses: [
        { name: 'Done', category: 'done' },
        { name: 'To do', category: 'to-do' },
      ],
      transitions: [{ from: 'To do', to: 'Done', global: false }],
    });
    expect(r.fields).toEqual([
      {
        name: 'Risk Tier',
        kind: SELECT,
        contexts: [{ issueType: 'Story', options: ['T1', 'T2'] }],
        schemeTypes: null,
        screenTypes: ['Epic', 'Story'],
      },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/customfield_|"500"|ss1|sc1/);
    expect(sources.schemes).toEqual({ 'issue-type-scheme': 'its', 'workflow-scheme': 'ws', 'field-scheme': 'fs', 'issue-type-screen-scheme': 'itss' });
    expect(sources.fields).toEqual([{ name: 'Risk Tier', fieldId: 'customfield_1', contextIds: ['500'] }]);
    expect(sources.issueTypes.find((x) => x.name === 'Epic')).toEqual({ name: 'Epic', id: '1', workflowId: 'w1', screenSchemeId: 'ss1', createScreenId: 'sc1', editScreenId: 'sc1' });
    expect(sources.issueTypes.find((x) => x.name === 'Customer Request')).toMatchObject({ id: '3', workflowId: null, screenSchemeId: null });
  });

  it('keeps an issue type outside the template, but compares nothing of it', () => {
    const w = world();
    // Its workflow and screen scheme are not needed, so they can be unread without hiding the project.
    w.schemes.workflow = new Map([...w.schemes.workflow]);
    const r = resolved(w).resolved;
    expect(r.issueTypes.map((x) => x.name)).toContain('Customer Request');
    expect(r.workflows.map((x) => x.issueType)).not.toContain('Customer Request');
    expect(r.fields[0]!.contexts.map((c) => c.issueType)).not.toContain('Customer Request');
  });

  it('uses the scheme default for an issue type with no workflow, and its own workflow when mapped', () => {
    const w = world();
    w.schemes['workflow-scheme'] = new Map([['ws', entry({ defaultWorkflow: 'Delivery', workflowOf: { '1': 'Epics' } })]]);
    w.schemes.workflow = new Map([
      ...w.schemes.workflow,
      ['w2', entry({ statuses: [{ name: 'Open', category: 'IN_PROGRESS' }], transitions: [{ name: 'Any', type: 'GLOBAL', from: [], to: 'Open' }] }, 'Epics')],
    ]);
    const { resolved: r, sources } = resolved(w);
    expect(r.workflows.find((x) => x.issueType === 'Epic')).toEqual({
      issueType: 'Epic',
      statuses: [{ name: 'Open', category: 'in-progress' }],
      transitions: [{ from: null, to: 'Open', global: true }],
    });
    expect(r.workflows.find((x) => x.issueType === 'Story')!.statuses).toHaveLength(2);
    expect(sources.issueTypes.map((x) => [x.name, x.workflowId])).toEqual([
      ['Customer Request', null],
      ['Epic', 'w2'],
      ['Story', 'w1'],
    ]);
  });

  it('leaves out the initial transition, and splits a transition from several statuses', () => {
    const w = world();
    w.schemes.workflow.get('w1')!.raw!.transitions.push({ name: 'Back', type: 'DIRECTED', from: ['Done', 'To do'], to: 'To do' });
    const r = resolved(w).resolved.workflows[0]!;
    expect(r.transitions).toEqual([
      { from: 'Done', to: 'To do', global: false },
      { from: 'To do', to: 'Done', global: false },
      { from: 'To do', to: 'To do', global: false },
    ]);
  });

  it('uses the screen of the issue type, else the default entry, and the default screen for a missing create or edit', () => {
    const w = world();
    w.schemes['issue-type-screen-scheme'] = new Map([['itss', entry({ screenSchemeOf: { default: 'ss1', '1': 'ss2' } })]]);
    w.schemes['screen-scheme'] = new Map([
      ['ss1', entry({ default: 'sc1', create: null, edit: null })],
      ['ss2', entry({ default: 'sc1', create: 'sc2', edit: null })],
    ]);
    w.schemes.screen = new Map([
      ['sc1', entry({ fieldIds: [] })],
      ['sc2', entry({ fieldIds: ['customfield_1'] })],
    ]);
    const { resolved: r, sources } = resolved(w);
    // Epic shows it on its create screen; Story's default screens do not.
    expect(r.fields[0]!.screenTypes).toEqual(['Epic']);
    expect(sources.issueTypes.find((x) => x.name === 'Epic')).toMatchObject({ screenSchemeId: 'ss2', createScreenId: 'sc2', editScreenId: 'sc1' });
    expect(sources.issueTypes.find((x) => x.name === 'Story')).toMatchObject({ screenSchemeId: 'ss1', createScreenId: 'sc1', editScreenId: 'sc1' });
  });

  it('counts a field on the edit screen only, too', () => {
    const w = world();
    w.schemes['screen-scheme'] = new Map([['ss1', entry({ default: 'sc1', create: null, edit: 'sc2' })]]);
    w.schemes.screen = new Map([
      ['sc1', entry({ fieldIds: [] })],
      ['sc2', entry({ fieldIds: ['customfield_1'] })],
    ]);
    expect(resolved(w).resolved.fields[0]!.screenTypes).toEqual(['Epic', 'Story']);
  });

  it('takes the contexts that list the project, else the global one, and keeps options for each issue type', () => {
    const w = world();
    const f = w.schemes.field.get('customfield_1')!.raw!;
    f.contexts = [
      { id: '1', global: true, issueTypeIds: 'any', projectIds: [], options: ['G'] },
      { id: '2', global: false, issueTypeIds: ['1'], projectIds: ['p1'], options: ['A'] },
      { id: '3', global: false, issueTypeIds: ['2'], projectIds: ['p1', 'p2'], options: ['B', 'A'] },
      { id: '4', global: false, issueTypeIds: ['1', '2'], projectIds: ['p9'], options: ['Z'] },
    ];
    const own = resolved(w);
    expect(own.resolved.fields[0]!.contexts).toEqual([
      { issueType: 'Epic', options: ['A'] },
      { issueType: 'Story', options: ['A', 'B'] },
    ]);
    expect(own.sources.fields[0]!.contextIds).toEqual(['2', '3']);
    // A project no context lists gets the global one, for every issue type it has.
    const global = resolved(w, 'p7');
    expect(global.resolved.fields[0]!.contexts.map((c) => [c.issueType, c.options])).toEqual([
      ['Epic', ['G']],
      ['Story', ['G']],
    ]);
    expect(global.sources.fields[0]!.contextIds).toEqual(['1']);
  });

  it('keeps a status category it does not know, as Jira sent it', () => {
    const w = world();
    w.schemes.workflow.get('w1')!.raw!.statuses.push({ name: 'Odd', category: 'UNDEFINED' });
    expect(resolved(w).resolved.workflows[0]!.statuses).toContainEqual({ name: 'Odd', category: 'UNDEFINED' });
  });

  it('orders two identical fields by id, whatever order the site listed them', () => {
    const w = world();
    const listed = [
      { id: 'customfield_2', name: 'Risk Tier', custom: SELECT, customId: 2 },
      { id: 'customfield_1', name: 'Risk Tier', custom: SELECT, customId: 1 },
    ];
    w.site['fields'] = listed;
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: listed.map((x) => ({ id: x.id, onlyTypes: [] })) })]]);
    w.schemes.field.set('customfield_2', entry({ ...listed[0]!, contexts: w.schemes.field.get('customfield_1')!.raw!.contexts }));
    w.schemes.screen = new Map([['sc1', entry({ fieldIds: ['customfield_1', 'customfield_2'] })]]);
    expect(resolved(w).sources.fields.map((f) => f.fieldId)).toEqual(['customfield_1', 'customfield_2']);
  });

  it('keeps a field that has no context for the project, with no contexts', () => {
    const w = world();
    w.schemes.field.get('customfield_1')!.raw!.contexts = [];
    expect(resolved(w).resolved.fields[0]!.contexts).toEqual([]);
  });

  it('treats a field the field scheme lacks as missing, even when its row was not read', () => {
    const w = world();
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [] })]]);
    w.schemes.field = new Map([['customfield_1', entry(null, null, 'Jira refused access (403).')]]);
    expect(resolved(w).resolved.fields).toEqual([]);
  });

  it('keeps the issue types a field scheme limits a field to', () => {
    const w = world();
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: ['1', '3', '99'] }] })]]);
    // The type outside the template and the type the project lacks are dropped.
    expect(resolved(w).resolved.fields[0]!.schemeTypes).toEqual(['Epic']);
  });

  it('keeps two fields with one exact name apart, without ids', () => {
    const w = world();
    w.site['fields'] = [
      { id: 'customfield_1', name: 'Risk Tier', custom: SELECT, customId: 1 },
      { id: 'customfield_2', name: 'Risk Tier', custom: TEXT, customId: 2 },
    ];
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: [] }, { id: 'customfield_2', onlyTypes: [] }] })]]);
    w.schemes.field.set('customfield_2', entry({ ...w.site.fields![1]!, contexts: [{ id: '600', global: true, issueTypeIds: 'any', projectIds: [], options: null }] }));
    const { resolved: r, sources } = resolved(w);
    expect(r.fields.map((f) => f.name)).toEqual(['Risk Tier', 'Risk Tier']);
    expect(new Set(r.fields.map((f) => f.kind)).size).toBe(2);
    // Sources follow the same order, so each entry has its own ids.
    expect(r.fields.map((f, i) => [f.kind, sources.fields[i]!.fieldId])).toEqual(
      r.fields.map((f) => [f.kind, f.kind === SELECT ? 'customfield_1' : 'customfield_2']),
    );
  });

  it('keeps two identical fields as two entries, so one more field changes the fingerprint', () => {
    const w = world();
    const one = fingerprintOf(resolved(w).resolved, '0.3.0');
    w.site['fields'] = [
      { id: 'customfield_1', name: 'Risk Tier', custom: SELECT, customId: 1 },
      { id: 'customfield_2', name: 'Risk Tier', custom: SELECT, customId: 2 },
    ];
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: [] }, { id: 'customfield_2', onlyTypes: [] }] })]]);
    w.schemes.field.set('customfield_2', entry({ ...w.site.fields![1]!, contexts: w.schemes.field.get('customfield_1')!.raw!.contexts }));
    const two = resolved(w);
    expect(two.resolved.fields).toHaveLength(2);
    expect(two.sources.fields.map((f) => f.fieldId)).toEqual(['customfield_1', 'customfield_2']);
    expect(fingerprintOf(two.resolved, '0.3.0')).not.toBe(one);
  });

  it('leaves out a field and a link type that could not stand for the template one', () => {
    const w = world();
    w.site['fields'] = [...w.site.fields!, { id: 'customfield_9', name: 'Cost Centre', custom: SELECT, customId: 9 }];
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: [] }, { id: 'customfield_9', onlyTypes: [] }] })]]);
    const r = resolved(w).resolved;
    expect(r.fields.map((f) => f.name)).toEqual(['Risk Tier']);
    expect(r.linkTypes.map((l) => l.name)).toEqual(['Needs']);
  });

  it('keeps a field that is only similar to a template one', () => {
    const w = world();
    w.site['fields'] = [{ id: 'customfield_1', name: 'Risk Tiers', custom: SELECT, customId: 1 }];
    expect(resolved(w).resolved.fields.map((f) => f.name)).toEqual(['Risk Tiers']);
  });

  describe('a part not read makes the project not read, with the part named', () => {
    it.each<[string, (w: World) => void, string, string, ConfigDimension[]]>([
      ['site issue types', (w: World) => (w.site['issue-types'] = null), 'site', 'issue-types', ['issue-types', 'hierarchy']],
      ['site link types', (w: World) => (w.site['link-types'] = null), 'site', 'link-types', ['links']],
      ['site fields', (w: World) => (w.site['fields'] = null), 'site', 'fields', ['fields']],
      ['issue type scheme', (w: World) => (w.schemes['issue-type-scheme'] = new Map([['its', entry(null)]])), 'issue-type-scheme', 'its', ['issue-types', 'hierarchy']],
      ['workflow scheme', (w: World) => (w.schemes['workflow-scheme'] = new Map([['ws', entry(null, null, 'Jira refused access (403).')]])), 'workflow-scheme', 'ws', ['workflows']],
      ['workflow', (w: World) => (w.schemes.workflow = new Map([['name:Delivery', entry(null, 'Delivery')]])), 'workflow', 'name:Delivery', ['workflows']],
      ['field scheme', (w: World) => (w.schemes['field-scheme'] = new Map()), 'field-scheme', 'fs', ['fields']],
      ['field', (w: World) => (w.schemes.field = new Map([['customfield_1', entry(null)]])), 'field', 'customfield_1', ['fields']],
      ['screen scheme list', (w: World) => (w.schemes['issue-type-screen-scheme'] = new Map([['itss', entry(null)]])), 'issue-type-screen-scheme', 'itss', ['screens']],
      ['screen scheme', (w: World) => (w.schemes['screen-scheme'] = new Map([['ss1', entry(null)]])), 'screen-scheme', 'ss1', ['screens']],
      ['screen', (w: World) => (w.schemes.screen = new Map([['sc1', entry(null)]])), 'screen', 'sc1', ['screens']],
    ])('%s', (_name, change, kind, id, dimensions) => {
      const w = world();
      change(w);
      const parts = notRead(w);
      expect(parts.find((p) => p.kind === kind && p.id === id), JSON.stringify(parts)).toMatchObject({ dimensions });
    });

    it('carries the reason the scan gave', () => {
      const w = world();
      w.schemes['workflow-scheme'] = new Map([['ws', entry(null, null, 'Jira refused access (403).')]]);
      expect(notRead(w)).toEqual([{ kind: 'workflow-scheme', id: 'ws', dimensions: ['workflows'], reason: 'Jira refused access (403).' }]);
    });

    it('names a project with no scheme on record', () => {
      const w = world();
      delete w.uses['field-scheme'];
      expect(notRead(w)).toMatchObject([{ kind: 'field-scheme', id: null, dimensions: ['fields'] }]);
    });

    it('names every part, not the first', () => {
      const w = world();
      w.site['link-types'] = null;
      w.schemes['workflow-scheme'] = new Map([['ws', entry(null)]]);
      w.schemes.screen = new Map([['sc1', entry(null)]]);
      expect(notRead(w).map((p) => p.kind).sort()).toEqual(['screen', 'site', 'workflow-scheme']);
    });

    it('does not turn an unread field of a field the scheme has into an empty list', () => {
      const w = world();
      w.schemes.field = new Map();
      expect('notRead' in resolveOf(w)).toBe(true);
    });

    it('names a workflow the scheme uses that Jira did not list', () => {
      const w = world();
      w.schemes.workflow = new Map();
      expect(notRead(w)).toMatchObject([{ kind: 'workflow', id: 'name:Delivery', dimensions: ['workflows'] }]);
    });

    it('names an issue type the site list lacks', () => {
      const w = world();
      w.schemes['issue-type-scheme'] = new Map([['its', entry({ issueTypeIds: ['1', '77'] })]]);
      expect(notRead(w)).toMatchObject([{ kind: 'issue-type-scheme', id: 'its' }]);
    });

    it('names a screen scheme with no screen at all, and a type with no screen scheme and no default', () => {
      const w = world();
      w.schemes['screen-scheme'] = new Map([['ss1', entry({ default: null, create: null, edit: null })]]);
      expect(notRead(w)).toMatchObject([{ kind: 'screen-scheme', id: 'ss1' }]);
      const v = world();
      v.schemes['issue-type-screen-scheme'] = new Map([['itss', entry({ screenSchemeOf: {} })]]);
      expect(notRead(v)).toMatchObject([{ kind: 'issue-type-screen-scheme', id: 'itss' }]);
    });

    it('is not hidden by an unread part used only by a type outside the template', () => {
      const w = world();
      w.schemes['workflow-scheme'] = new Map([['ws', entry({ defaultWorkflow: 'Delivery', workflowOf: { '3': 'Secret' } })]]);
      expect('resolved' in resolveOf(w)).toBe(true);
    });

    it('names a transition it cannot read', () => {
      const w = world();
      w.schemes.workflow.get('w1')!.raw!.transitions.push({ name: 'Odd', type: 'DIRECTED', from: [], to: 'Done' });
      expect(notRead(w)).toMatchObject([{ kind: 'workflow', id: 'w1' }]);
    });
  });
});

describe('sortConfig', () => {
  it('sorts by value, not by locale', () => {
    const c: ResolvedConfig = { style: 'company', issueTypes: [{ name: 'a', level: 0 }, { name: 'B', level: 0 }, { name: 'ä', level: 0 }, { name: 'Z', level: 0 }], workflows: [], fields: [], linkTypes: [] };
    expect(sortConfig(c).issueTypes.map((x) => x.name)).toEqual(['B', 'Z', 'a', 'ä']);
  });
});

describe('fingerprintOf', () => {
  const base = (): ResolvedConfig => resolved(world()).resolved;
  const same = (a: ResolvedConfig, b: ResolvedConfig) => expect(fingerprintOf(a, '0.3.0')).toBe(fingerprintOf(b, '0.3.0'));
  const differ = (a: ResolvedConfig, b: ResolvedConfig) => expect(fingerprintOf(a, '0.3.0')).not.toBe(fingerprintOf(b, '0.3.0'));

  it('is 64 hex characters', () => {
    expect(fingerprintOf(base(), '0.3.0')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('does not change with the order of any list', () => {
    const a = base();
    const b = structuredClone(a);
    b.issueTypes.reverse();
    b.workflows.reverse();
    for (const w of b.workflows) {
      w.statuses.reverse();
      w.transitions.reverse();
    }
    for (const f of b.fields) {
      f.contexts.reverse();
      f.screenTypes.reverse();
      for (const c of f.contexts) c.options?.reverse();
    }
    b.linkTypes.reverse();
    same(a, b);
  });

  it('does not change with ids, scheme names or descriptions: they are not in a resolved configuration', () => {
    const w = world();
    const other = world();
    other.uses = { 'issue-type-scheme': 'its2', 'workflow-scheme': 'ws2', 'field-scheme': 'fs2', 'issue-type-screen-scheme': 'itss2' };
    other.schemes['issue-type-scheme'] = new Map([['its2', entry({ issueTypeIds: ['1', '2', '3'] }, 'Renamed')]]);
    other.schemes['workflow-scheme'] = new Map([['ws2', entry({ defaultWorkflow: 'Delivery', workflowOf: {} }, 'Renamed')]]);
    other.schemes['field-scheme'] = new Map([['fs2', entry({ fields: [{ id: 'customfield_1', onlyTypes: [] }] }, 'Renamed')]]);
    other.schemes['issue-type-screen-scheme'] = new Map([['itss2', entry({ screenSchemeOf: { default: 'ss1' } }, 'Renamed')]]);
    other.schemes.workflow = new Map([['w77', w.schemes.workflow.get('w1')!]]);
    same(resolved(w).resolved, resolved(other).resolved);
  });

  it('changes with a status category', () => {
    const a = base();
    const b = structuredClone(a);
    b.workflows[0]!.statuses[0]!.category = 'in-progress';
    differ(a, b);
  });

  it('changes with a transition, its direction and whether it is global', () => {
    const a = base();
    const removed = structuredClone(a);
    removed.workflows[0]!.transitions.pop();
    differ(a, removed);
    const global = structuredClone(a);
    global.workflows[0]!.transitions[0] = { from: null, to: 'Done', global: true };
    differ(a, global);
  });

  it('changes with a status name, exactly: Peer review is not Peer Review', () => {
    const a = base();
    a.workflows[0]!.statuses[0]!.name = 'Peer review';
    const b = structuredClone(a);
    b.workflows[0]!.statuses[0]!.name = 'Peer Review';
    differ(a, b);
  });

  it('changes with a field name, kind, option, context type or screen type', () => {
    const a = base();
    const edits: Array<(c: ResolvedConfig) => void> = [
      (c) => (c.fields[0]!.name = 'Risk tier'),
      (c) => (c.fields[0]!.kind = TEXT),
      (c) => c.fields[0]!.contexts[0]!.options!.pop(),
      (c) => c.fields[0]!.contexts.pop(),
      (c) => (c.fields[0]!.schemeTypes = ['Epic']),
      (c) => c.fields[0]!.screenTypes.pop(),
    ];
    for (const edit of edits) {
      const b = structuredClone(a);
      edit(b);
      differ(a, b);
    }
  });

  it('changes with an issue type outside the template, its level, and a link type of the template', () => {
    const a = base();
    const extra = structuredClone(a);
    extra.issueTypes.push({ name: 'Another', level: 0 });
    differ(a, extra);
    const level = structuredClone(a);
    level.issueTypes[0]!.level = 1;
    differ(a, level);
    const link = structuredClone(a);
    link.linkTypes[0]!.inward = 'is needed for';
    differ(a, link);
  });

  it('changes with the style, the template version and the format version', () => {
    const a = base();
    expect(fingerprintOf(a, '0.3.0')).not.toBe(fingerprintOf(a, '0.4.0'));
    expect(fingerprintOf(a, '0.3.0')).not.toBe(fingerprintOf(a, '0.3.0', FINGERPRINT_VERSION + 1));
    differ(a, { ...a, style: 'team' });
  });

  it('does not change when an unrelated field or link type is on the site', () => {
    const w = world();
    const before = fingerprintOf(resolved(w).resolved, '0.3.0');
    w.site['fields'] = [...w.site.fields!, { id: 'customfield_9', name: 'Cost Centre', custom: SELECT, customId: 9 }];
    w.site['link-types'] = [...w.site['link-types']!, { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }];
    expect(fingerprintOf(resolved(w).resolved, '0.3.0')).toBe(before);
  });
});

describe('one configuration, one fingerprint (review R1 to R3)', () => {
  const print = (w: World) => fingerprintOf(resolved(w).resolved, '0.3.0');
  const workflow = (w: World) => w.schemes.workflow.get('w1')!.raw!;

  it('reads a field scheme that names every compared type as one that names none (R1)', () => {
    const w = world();
    const before = print(w);
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: ['1', '2'] }] })]]);
    expect(resolved(w).resolved.fields[0]!.schemeTypes).toBeNull();
    expect(print(w)).toBe(before);
    // A type outside the template does not count, either way.
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: ['1', '2', '3'] }] })]]);
    expect(print(w)).toBe(before);
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: ['1', '3'] }] })]]);
    expect(resolved(w).resolved.fields[0]!.schemeTypes).toEqual(['Epic']);
  });

  it('counts two transitions with the same ends once (R2)', () => {
    const w = world();
    const before = print(w);
    workflow(w).transitions.push({ name: 'Reject', type: 'DIRECTED', from: ['To do'], to: 'Done' });
    expect(resolved(w).resolved.workflows[0]!.transitions).toEqual([{ from: 'To do', to: 'Done', global: false }]);
    expect(print(w)).toBe(before);
    workflow(w).transitions.push({ name: 'Any', type: 'GLOBAL', from: [], to: 'Done' }, { name: 'Again', type: 'GLOBAL', from: [], to: 'Done' });
    expect(resolved(w).resolved.workflows[0]!.transitions).toHaveLength(2);
  });

  it('keeps a similar field name only with the template kind; same words and an alias whatever the kind (R3)', () => {
    const add = (name: string, custom: string) => {
      const w = world();
      const f = { id: 'customfield_2', name, custom, customId: 2 };
      w.site.fields = [...w.site.fields!, f];
      w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: [] }, { id: 'customfield_2', onlyTypes: [] }] })]]);
      w.schemes.field.set('customfield_2', entry({ ...f, contexts: [] }));
      return w;
    };
    const before = print(world());
    expect(print(add('Risk Tiers', TEXT))).toBe(before);
    expect(resolved(add('Risk Tiers', SELECT)).resolved.fields.map((f) => f.name).sort()).toEqual(['Risk Tier', 'Risk Tiers']);
    expect(resolved(add('risk-tier', TEXT)).resolved.fields.map((f) => f.name).sort()).toEqual(['Risk Tier', 'risk-tier']);
  });

  it('reads a transition with no end as a loop', () => {
    const w = world();
    workflow(w).transitions.push({ name: 'Again', type: 'DIRECTED', from: ['Done'], to: null }, { name: 'Refresh', type: 'GLOBAL', from: [], to: null });
    expect(resolved(w).resolved.workflows[0]!.transitions).toHaveLength(3);
    expect(resolved(w).resolved.workflows[0]!.transitions).toEqual(
      expect.arrayContaining([
        { from: null, to: null, global: true },
        { from: 'Done', to: 'Done', global: false },
        { from: 'To do', to: 'Done', global: false },
      ]),
    );
  });
});

describe('what the scan could not read of a list', () => {
  it('makes a project not read when its scheme names a site issue type in an odd shape, and says why', () => {
    const w = world();
    w.site['issue-types'] = w.site['issue-types']!.filter((x) => x.id !== '1');
    w.site.unreadIssueTypes = new Map([['1', 'hierarchyLevel not in the expected form']]);
    expect(notRead(w)).toEqual([{ kind: 'site', id: 'issue-types', dimensions: ['issue-types', 'hierarchy'], reason: 'Issue type 1: hierarchyLevel not in the expected form' }]);
  });

  it('makes a project not read when its field scheme has a field the site list gave in an odd shape', () => {
    const w = world();
    w.schemes['field-scheme'] = new Map([['fs', entry({ fields: [{ id: 'customfield_1', onlyTypes: [] }, { id: 'customfield_7', onlyTypes: [] }] })]]);
    w.schemes.field.set('customfield_7', entry(null, 'Pod', 'schema not in the expected form'));
    expect(notRead(w)).toEqual([{ kind: 'field', id: 'customfield_7', dimensions: ['fields'], reason: 'schema not in the expected form' }]);
    // A field the site list does not have, and the scan has no row of, is another field: a system one, say.
    w.schemes.field.delete('customfield_7');
    expect(resolved(w).resolved.fields).toHaveLength(1);
  });
});

describe('shortIds', () => {
  const fp = (start: string) => start.padEnd(64, '0');

  it('gives one fingerprint four characters', () => {
    expect([...shortIds([fp('abcdef')])]).toEqual([[fp('abcdef'), 'cfg-abcd']]);
  });

  it('gives no fingerprint nothing', () => {
    expect(shortIds([]).size).toBe(0);
  });

  it('lengthens only the ones that clash, each by its own length', () => {
    const ids = shortIds([fp('abcd1'), fp('abcd2'), fp('abcd2f'), fp('ffff')]);
    expect(ids.get(fp('ffff'))).toBe('cfg-ffff');
    expect(ids.get(fp('abcd1'))).toBe('cfg-abcd1');
    expect(ids.get(fp('abcd2'))).toBe('cfg-abcd20');
    expect(ids.get(fp('abcd2f'))).toBe('cfg-abcd2f');
  });

  it('goes beyond five characters when the clash is longer', () => {
    const ids = shortIds([fp('123456789a'), fp('123456789b')]);
    expect([...ids.values()]).toEqual(['cfg-123456789a', 'cfg-123456789b']);
  });

  it('is unique, whatever the order', () => {
    const list = [fp('aaaa1'), fp('aaaa2'), fp('aaab'), fp('aaaa1')];
    const forward = shortIds(list);
    const backward = shortIds([...list].reverse());
    expect([...forward]).toEqual([...backward].sort()); // same pairs
    expect(forward.size).toBe(3);
    expect(new Set(forward.values()).size).toBe(3);
    for (const [full, short] of forward) expect(full.startsWith(short.slice(4))).toBe(true);
  });
});
