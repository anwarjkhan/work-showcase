/** `loadConfigurations` on the sample estate, through a real scan and a real database (packet 08, sections 3 and 11). */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { shortIds } from './fingerprint';
import { loadConfigurations, type LoadedEstate } from './load';
import { e26ContextChanged, e26StatusCategory, e26TransitionRemoved, e27UnrelatedField, e31ProjectGone, e41UnrelatedLinkType, e46FieldOnOneType, E25_BUILD, type Variation } from './sample/cases';
import { EXPECTED_PROJECTS } from './sample/expected';
import { CONFIG_IDS, type BuildOptions, type ConfigId } from './sample/model';
import { createFakeJira } from './sample/fake-fetch';
import { buildEstate } from './sample/estate';
import { scanHarness } from './sample/scan-harness';

type Snapshot = { loaded: LoadedEstate; keyOf: Map<string, string> };

describe.skipIf(!process.env.DATABASE_URL)('the configurations of a scan', () => {
  const h = scanHarness('load');
  // One scan for every test that only reads. The harness empties the tables before each test, so the results are kept here.
  const shots: Record<string, Snapshot> = {};

  async function snapshot(name: string, change?: Variation, build?: BuildOptions) {
    const fake = createFakeJira(change ? change(buildEstate()) : buildEstate(), { requireAuth: true, build });
    const { runId, status } = await h.scan(fake);
    expect(status).toBe('complete');
    const keyOf = new Map([...fake.site().projectIdOf].map(([key, id]) => [id, key]));
    shots[name] = { loaded: await loadConfigurations(h.db, runId), keyOf };
  }

  beforeAll(async () => {
    await snapshot('base');
    await snapshot('e25', undefined, E25_BUILD);
    await snapshot('e26status', e26StatusCategory);
    await snapshot('e26transition', e26TransitionRemoved);
    await snapshot('e26context', e26ContextChanged);
    await snapshot('e27', e27UnrelatedField);
    await snapshot('e41', e41UnrelatedLinkType);
    await snapshot('e46', e46FieldOnOneType);
    await snapshot('e31', e31ProjectGone);
  }, 600_000);

  const keysOf = (s: Snapshot, ids: Array<{ projectId: string }>) => ids.map((p) => s.keyOf.get(p.projectId)!).sort();
  /** Configuration letter to the fingerprint the projects of the expected file share. */
  const byLetter = (name: string) => {
    const s = shots[name]!;
    const out = new Map<ConfigId, string>();
    for (const e of EXPECTED_PROJECTS) {
      if (e.config === null) continue;
      const group = s.loaded.configurations.find((c) => keysOf(s, c.projects).includes(e.key));
      if (!group) continue;
      if (out.has(e.config) && out.get(e.config) !== group.fingerprint) throw new Error(`${e.key} is not with the rest of ${e.config}`);
      out.set(e.config, group.fingerprint);
    }
    return out;
  };

  it('groups the projects as the hand-worked file does (E01, E37)', () => {
    const s = shots.base!;
    const expected = new Map<ConfigId, string[]>();
    for (const e of EXPECTED_PROJECTS) if (e.config !== null) expected.set(e.config, [...(expected.get(e.config) ?? []), e.key]);
    // E21: ASPEN, on copies of every scheme, is in A with the rest.
    expect(s.loaded.configurations.map((c) => keysOf(s, c.projects)).sort()).toEqual(CONFIG_IDS.map((id) => [...expected.get(id)!].sort()).sort());
    expect(new Set(s.loaded.configurations.map((c) => c.fingerprint)).size).toBe(16);
    const placed = s.loaded.configurations.reduce((n, c) => n + c.projects.length, 0);
    expect(placed + s.loaded.notRead.length + s.loaded.teamManaged.length).toBe(60);
  });

  it('gives no configuration to a project with config null in the expected file', () => {
    const s = shots.base!;
    const none = EXPECTED_PROJECTS.filter((e) => e.config === null).map((e) => e.key);
    expect(none.sort()).toEqual(['ARNICA', 'CALENDULA', 'DAISY', 'EDELWEISS', 'ZEDOARY']);
    const inGroups = s.loaded.configurations.flatMap((c) => keysOf(s, c.projects));
    for (const key of none) expect(inGroups).not.toContain(key);
    expect(s.loaded.teamManaged.map((id) => s.keyOf.get(id)).sort()).toEqual(['ARNICA', 'ZEDOARY']); // E13
    expect(s.loaded.notRead.map((n) => s.keyOf.get(n.projectId)).sort()).toEqual(['CALENDULA', 'DAISY', 'EDELWEISS']); // E17, E18, E38
  });

  it('names the unreadable workflow scheme, and only that (E17, E18, E38, E39)', () => {
    const s = shots.base!;
    for (const key of ['CALENDULA', 'DAISY', 'EDELWEISS']) {
      const parts = s.loaded.notRead.find((n) => s.keyOf.get(n.projectId) === key)!.parts;
      expect(parts, key).toHaveLength(1);
      expect(parts[0], key).toMatchObject({ kind: 'workflow-scheme', dimensions: ['workflows'] });
      expect(parts[0]!.reason).toContain('403');
    }
    // E39: a project whose counts were not read still has its configuration.
    const inA = s.loaded.configurations.find((c) => keysOf(s, c.projects).includes('ALDER'))!;
    expect(keysOf(s, inA.projects)).toEqual(expect.arrayContaining(['FOXGLOVE', 'GENTIAN', 'HELIOTROPE']));
  });

  it('keeps archived projects in their configuration, and the extra type apart (E12, E14)', () => {
    const s = shots.base!;
    const a = s.loaded.configurations.find((c) => keysOf(s, c.projects).includes('HOLLY'))!;
    expect(keysOf(s, a.projects)).toContain('ALDER');
    const o = s.loaded.configurations.find((c) => keysOf(s, c.projects).includes('WOAD'))!;
    expect(keysOf(s, o.projects)).toEqual(['WOAD', 'XERANTH']);
    expect(o.resolved.issueTypes.map((x) => x.name)).toContain('Customer Request');
    // Nothing else about it is different: it has the same fields and workflows as A.
    expect(o.resolved.fields).toEqual(a.resolved.fields);
    expect(o.resolved.workflows).toEqual(a.resolved.workflows);
    expect(o.fingerprint).not.toBe(a.fingerprint);
  });

  it('gives each configuration a short name that no other starts with', () => {
    const { configurations } = shots.base!.loaded;
    const short = shortIds(configurations.map((c) => c.fingerprint));
    for (const c of configurations) {
      expect(c.shortId).toBe(short.get(c.fingerprint));
      expect(c.shortId).toMatch(/^cfg-[0-9a-f]{4,}$/);
      expect(configurations.filter((o) => o.fingerprint.startsWith(c.shortId.slice(4)))).toHaveLength(1);
    }
  });

  it('keeps the ids behind a part, outside the fingerprint (sources)', () => {
    const s = shots.base!;
    const d = s.loaded.configurations.find((c) => keysOf(s, c.projects).includes('YARROW'))!;
    // E28: one configuration on two workflow schemes.
    const schemesOf = (key: string) => d.projects.find((p) => s.keyOf.get(p.projectId) === key)!.sources.schemes['workflow-scheme'];
    expect(schemesOf('YARROW')).toBe(schemesOf('ZINNIA'));
    expect(schemesOf('ANISE')).toBe(schemesOf('BASIL'));
    expect(schemesOf('YARROW')).not.toBe(schemesOf('ANISE'));
    // VERBENA's scheme is the Default Workflow Scheme, which has no id.
    const n = s.loaded.configurations.find((c) => keysOf(s, c.projects).includes('VERBENA'))!;
    expect(n.projects.find((p) => s.keyOf.get(p.projectId) === 'VERBENA')!.sources.schemes['workflow-scheme']).toBe('default');
    const sources = d.projects[0]!.sources;
    expect(sources.fields.length).toBe(d.resolved.fields.length);
    expect(sources.fields.every((f) => /^customfield_\d+$/.test(f.fieldId) && f.contextIds.length > 0)).toBe(true);
    const delivery = sources.issueTypes.find((x) => x.name === 'Story')!;
    expect(delivery.workflowId).toMatch(/^\d+$|^[\w-]+$/);
    expect(delivery.createScreenId).not.toBeNull();
  });

  it('keeps Deliverable ID contexts by issue type, and Risk Tier options for the project that has its own (J, N)', () => {
    const s = shots.base!;
    const of = (key: string) => s.loaded.configurations.find((c) => keysOf(s, c.projects).includes(key))!.resolved.fields;
    const epicContexts = (key: string) => of(key).find((f) => f.name === 'Deliverable ID')!.contexts.map((c) => c.issueType).sort();
    expect(epicContexts('ALDER')).toEqual(['Epic', 'Tech Deliverable']);
    expect(epicContexts('MINT')).toEqual(['Tech Deliverable']); // E10
    const risk = (key: string) => of(key).find((f) => f.name === 'Risk Tier')!.contexts.find((c) => c.issueType === 'Epic')!.options;
    expect(risk('ALDER')).toEqual(['T1', 'T2', 'T3', 'T4']);
    expect(risk('UMBEL')).toEqual(['T1', 'T2', 'T3']); // N: its own context beats the global one
    expect(of('ALDER').find((f) => f.name === 'Pod')!.contexts.every((c) => c.options!.length === 3)).toBe(true);
  });

  it('keeps both fields named exactly Deliverable ID, apart (E45), and the near names (E05, E07, E09)', () => {
    const s = shots.base!;
    const of = (key: string) => s.loaded.configurations.find((c) => keysOf(s, c.projects).includes(key))!;
    const p = of('YUCCA');
    expect(p.resolved.fields.filter((f) => f.name === 'Deliverable ID')).toHaveLength(2);
    expect(p.projects[0]!.sources.fields.filter((f) => f.name === 'Deliverable ID').map((f) => f.fieldId)).toHaveLength(2);
    expect(of('ELDER').resolved.fields.map((f) => f.name)).toContain('deliverable-id');
    expect(of('JASMINE').resolved.fields.map((f) => f.name)).toContain('Deliverable IDs');
    expect(of('LOVAGE').resolved.fields.map((f) => f.name)).toEqual(expect.arrayContaining(['deliverable-id', 'DELIVERABLE ID']));
    expect(of('HEATH').resolved.fields.find((f) => f.name === 'Deliverable ID')!.kind).toContain('float');
  });

  it('shows the screens: Governance Mode Advice on a create or edit screen, or on none (K, E11)', () => {
    const s = shots.base!;
    const types = (key: string, field: string) => s.loaded.configurations.find((c) => keysOf(s, c.projects).includes(key))!.resolved.fields.find((f) => f.name === field)!.screenTypes;
    expect(types('ALDER', 'Governance Mode Advice')).toEqual(['Tech Deliverable']);
    expect(types('ORACH', 'Governance Mode Advice')).toEqual([]);
    expect(types('ALDER', 'Stage Gate Cleared')).toEqual([]);
  });

  it('keeps a missing Evidence type out (L) and the global transition (M)', () => {
    const s = shots.base!;
    const of = (key: string) => s.loaded.configurations.find((c) => keysOf(s, c.projects).includes(key))!.resolved;
    expect(of('QUINCE').issueTypes.map((x) => x.name)).not.toContain('Evidence');
    expect(of('QUINCE').workflows.map((w) => w.issueType)).not.toContain('Evidence');
    expect(of('SAGE').workflows.find((w) => w.issueType === 'Tech Deliverable')!.transitions).toContainEqual({ from: null, to: 'Ideation & Requirements', global: true });
  });

  it('puts every template link type in every configuration, and no other (E41)', () => {
    const s = shots.base!;
    for (const c of s.loaded.configurations) expect(c.resolved.linkTypes.map((l) => l.name).sort()).toEqual(['Delivers', 'Evidences', 'Needs', 'Provides']);
  });

  it('does not change a fingerprint with order or ids (E25)', () => {
    // The same estate built again with every list turned round and other ids.
    expect(byLetter('e25').size).toBe(16);
    expect([...byLetter('e25')].sort()).toEqual([...byLetter('base')].sort());
    expect(shots.e25!.loaded.configurations.map((c) => c.shortId).sort()).toEqual(shots.base!.loaded.configurations.map((c) => c.shortId).sort());
  });

  it('changes a fingerprint with a status category, a removed transition, or a context (E26)', () => {
    const a = byLetter('base').get('A')!;
    const three = ['e26status', 'e26transition', 'e26context'].map((n) => byLetter(n).get('A')!);
    expect(new Set([a, ...three]).size).toBe(4);
    for (const n of ['e26status', 'e26transition', 'e26context']) expect(shots[n]!.loaded.configurations).toHaveLength(16);
  });

  it('does not change a fingerprint for an unrelated field or link type (E27, E41)', () => {
    expect([...byLetter('e27')]).toEqual([...byLetter('base')]);
    expect([...byLetter('e41')]).toEqual([...byLetter('base')]);
  });

  it('changes a fingerprint when the field scheme gives Risk Tier to Epics only (E46)', () => {
    const was = byLetter('base');
    const now = byLetter('e46');
    expect(now.get('A')).not.toBe(was.get('A'));
    const a = shots.e46!.loaded.configurations.find((c) => c.fingerprint === now.get('A'))!;
    expect(a.resolved.fields.find((f) => f.name === 'Risk Tier')!.schemeTypes).toEqual(['Epic']);
    // Other configurations keep their own, so they are told apart from A.
    expect(now.get('B')).toBe(was.get('B'));
  });
  it('leaves out a project that has gone (E31)', () => {
    const s = shots.e31!;
    const all = [...s.loaded.configurations.flatMap((c) => keysOf(s, c.projects)), ...s.loaded.notRead.map((n) => s.keyOf.get(n.projectId)!), ...s.loaded.teamManaged.map((id) => s.keyOf.get(id)!)];
    expect(all).toHaveLength(59);
    expect(all).not.toContain('MAPLE');
  });

  it('refuses a scan made with other matching rules', async () => {
    const { runId } = await h.scan(createFakeJira(buildEstate(), { requireAuth: true }));
    const before = await loadConfigurations(h.db, runId);
    // The template version of the run is in every fingerprint.
    await h.db.update(t.estateScanRun).set({ templateVersion: '0.4.0' }).where(eq(t.estateScanRun.id, runId));
    const other = await loadConfigurations(h.db, runId);
    expect(other.configurations).toHaveLength(before.configurations.length);
    expect(other.configurations.filter((c) => before.configurations.some((b) => b.fingerprint === c.fingerprint))).toEqual([]);
    await h.db.update(t.estateScanRun).set({ fingerprintVersion: 999 }).where(eq(t.estateScanRun.id, runId));
    await expect(loadConfigurations(h.db, runId)).rejects.toThrow(/matching rules version 999/);
    await expect(loadConfigurations(h.db, '00000000-0000-4000-8000-000000000000')).rejects.toThrow(/no scan/);
  }, 120_000);
});
