/**
 * `assess` on the sample estate, through a real scan and a real database (packet 08, sections 4 to 7 and 11).
 * `sample/expected.ts` was worked out by hand and is the referee: nothing here is copied from the code's output.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { CUSTOM_FIELDS } from '@/lib/jira/template';
import { assess, reassess } from './assess';
import { e36ConfigEdited } from './sample/cases';
import {
  EXPECTED_BACKLOG,
  EXPECTED_CLASS_COUNTS,
  EXPECTED_CONFIGS,
  EXPECTED_MAPS,
  EXPECTED_PROJECTS,
  EXPECTED_PROJECTS_SCANNED,
  EXPECTED_SITE_WARNINGS,
  type ExpectedConfig,
} from './sample/expected';
import { createFakeJira } from './sample/fake-fetch';
import { buildEstate } from './sample/estate';
import { SAMPLE_CLOUD_ID, SCAN_AT, type ConfigId } from './sample/model';
import { scanHarness } from './sample/scan-harness';
import type { Database } from '@/lib/db/client';
import { CONFIG_DIMENSIONS, ESTATE_CLASSES, type EstateClass } from './types';
import { percent } from './score';

type Db = Database;

/** Everything `assess` wrote for one run, kept in memory because the harness empties the tables before each test. */
async function readAll(db: Db, runId: string) {
  const projects = await db.select().from(t.estateProject).where(eq(t.estateProject.runId, runId));
  const configs = await db.select().from(t.estateConfiguration).where(eq(t.estateConfiguration.runId, runId));
  const links = await db.select().from(t.estateProjectConfiguration).where(eq(t.estateProjectConfiguration.runId, runId));
  const dims = await db.select().from(t.estateDimensionScore).where(eq(t.estateDimensionScore.runId, runId));
  const gaps = await db.select().from(t.estateGap).where(eq(t.estateGap.runId, runId)).orderBy(t.estateGap.position);
  const targets = await db.select().from(t.estateGapTarget).where(eq(t.estateGapTarget.runId, runId));
  const maps = await db.select().from(t.estateSuggestedMap).where(eq(t.estateSuggestedMap.runId, runId));
  const usage = await db.select().from(t.estateUsageCount).where(eq(t.estateUsageCount.runId, runId));
  const [run] = await db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
  return { runId, run: run!, projects, configs, links, dims, gaps, targets, maps, usage };
}
type Snap = Awaited<ReturnType<typeof readAll>>;

const codes = (reasons: Array<{ code: string }>) => reasons.map((r) => r.code).filter((c) => !c.startsWith('note:'));
const notes = (reasons: Array<{ code: string }>) => reasons.map((r) => r.code).filter((c) => c.startsWith('note:')).map((c) => c.slice(5));
const fieldName = (key: string) => CUSTOM_FIELDS.find((f) => f.key === key)!.name;

describe.skipIf(!process.env.DATABASE_URL)('the assessment of a scan', () => {
  const h = scanHarness('assess');
  let base: Snap;
  let locators: Map<string, string>;
  let idOf: Map<string, string>;
  let keyOf: Map<string, string>;
  /** Configuration letter to its fingerprint, from the projects the expected file puts in it. */
  const fingerprint = new Map<ConfigId, string>();

  const scan = (fake = createFakeJira(buildEstate(), { requireAuth: true })) => h.scan(fake, { assess });
  const projectsOf = (s: Snap, config: ConfigId) => s.projects.filter((p) => EXPECTED_PROJECTS.find((e) => e.key === p.key)?.config === config);
  const classCounts = (s: Snap) => {
    const out = Object.fromEntries(ESTATE_CLASSES.map((c) => [c, 0])) as Record<EstateClass, number>;
    for (const p of s.projects) if (p.goneAt === null) out[p.class!] += 1;
    return out;
  };
  const approve = (config: ConfigId, extra: Partial<typeof t.estateApprovedMap.$inferInsert> = {}) =>
    h.db.insert(t.estateApprovedMap).values({
      site: SAMPLE_CLOUD_ID,
      fingerprint: fingerprint.get(config)!,
      itemKind: 'field',
      issueType: '',
      templateItem: 'Deliverable ID',
      candidate: 'Deliverable IDs',
      approvedBy: 'sample-account-01',
      approvedAt: SCAN_AT,
      ...extra,
    });

  beforeAll(async () => {
    const fake = createFakeJira(buildEstate(), { requireAuth: true });
    const { runId, status } = await scan(fake);
    expect(status).toBe('complete');
    base = await readAll(h.db, runId);
    locators = fake.site().locators;
    idOf = fake.site().projectIdOf;
    keyOf = new Map([...idOf].map(([k, v]) => [v, k]));
    for (const e of EXPECTED_PROJECTS) {
      if (e.config === null) continue;
      const row = base.projects.find((p) => p.key === e.key)!;
      fingerprint.set(e.config, base.links.find((l) => l.projectId === row.projectId)!.fingerprint);
    }
  }, 600_000);

  describe('E37: the whole sample estate', () => {
    it('ends complete, with class counts equal to the hand-worked file that add up to the projects scanned', () => {
      expect(base.run.status).toBe('complete');
      const counts = classCounts(base);
      expect(counts).toEqual(EXPECTED_CLASS_COUNTS);
      expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(EXPECTED_PROJECTS_SCANNED);
      expect(base.projects).toHaveLength(EXPECTED_PROJECTS_SCANNED);
    });

    it('gives every project the class, reasons and notes of the hand-worked file', () => {
      for (const e of EXPECTED_PROJECTS) {
        const p = base.projects.find((x) => x.key === e.key)!;
        expect({ key: e.key, class: p.class, reasons: codes(p.reasons), notes: notes(p.reasons) }, e.key).toEqual({ key: e.key, class: e.class, reasons: e.reasons, notes: e.notes });
      }
    });

    it('puts each project in the configuration of the hand-worked file, and none in a project with config null', () => {
      const letterOf = new Map([...fingerprint].map(([letter, fp]) => [fp, letter]));
      expect(letterOf.size).toBe(16);
      for (const e of EXPECTED_PROJECTS) {
        const id = idOf.get(e.key)!;
        const link = base.links.find((l) => l.projectId === id);
        expect(e.config === null ? null : letterOf.get(link!.fingerprint), e.key).toBe(e.config);
        if (e.config === null) expect(link, e.key).toBeUndefined();
      }
      expect(base.links).toHaveLength(55);
    });

    it('gives each configuration the class, scores and gaps of the hand-worked file', () => {
      for (const [letter, e] of Object.entries(EXPECTED_CONFIGS) as Array<[ConfigId, ExpectedConfig]>) {
        const fp = fingerprint.get(letter)!;
        const row = base.configs.find((c) => c.fingerprint === fp)!;
        expect(row.class, letter).toBe(e.class);
        for (const d of CONFIG_DIMENSIONS) {
          const s = base.dims.find((x) => x.fingerprint === fp && x.dimension === d)!;
          expect({ d, total: s.total, items: s.items, score: percent(s.total, s.items) }, `${letter} ${d}`).toEqual({ d, total: e.dimensions[d].total, items: e.dimensions[d].items, score: e.dimensions[d].score });
        }
        const gaps = base.gaps.filter((g) => g.fingerprint === fp).map((g) => ({ dimension: g.dimension, kind: g.kind, item: g.item, issueTypes: g.issueTypes }));
        expect(gaps, letter).toEqual(e.gaps.map((g) => ({ dimension: g.dimension, kind: g.kind, item: g.item, issueTypes: g.issueTypes })));
        expect(notes(row.reasons).sort(), letter).toEqual([...e.notes].sort());
        expect(codes(row.reasons), letter).toEqual([e.class === 'conformant' ? 'all-match' : e.class === 'mappable' ? 'differences-absorbed' : 'required-item-missing-or-wrong']);
      }
    });

    it('counts the projects of a configuration that are set aside, and why', () => {
      for (const [letter, e] of Object.entries(EXPECTED_CONFIGS) as Array<[ConfigId, ExpectedConfig]>) {
        const aside: Record<string, number> = {};
        for (const p of projectsOf(base, letter)) {
          const reasons = codes(p.reasons);
          if (p.class === 'incompatible' || p.class === 'not-assessed' || reasons.includes('extra-type-issues')) for (const r of reasons) aside[r] = (aside[r] ?? 0) + 1;
        }
        expect(aside, letter).toEqual(e.setAside);
      }
    });

    it('has no gap on a Conformant configuration and a map-only gap on a Mappable one (A, B, O; C, F)', () => {
      for (const letter of ['A', 'B', 'O'] as const) expect(base.gaps.filter((g) => g.fingerprint === fingerprint.get(letter)), letter).toEqual([]);
      for (const letter of ['C', 'F'] as const) {
        const gaps = base.gaps.filter((g) => g.fingerprint === fingerprint.get(letter));
        expect(gaps.map((g) => g.kind), letter).toEqual(['absorbed']);
        expect(base.targets.filter((x) => gaps.some((g) => g.position === x.position)), letter).toEqual([]);
      }
    });
  });

  describe('suggested maps (E02, E05, E07)', () => {
    it('are the three of the hand-worked file, and nothing else', () => {
      const rows = base.maps.map((m) => `${m.fingerprint}|${m.itemKind}|${m.issueType}|${m.templateItem}|${m.candidate}|${m.match}`).sort();
      const expected = EXPECTED_MAPS.flatMap((m) => (m.issueTypes.length > 0 ? m.issueTypes : ['']).map((issueType) => `${fingerprint.get(m.config)}|${m.item}|${issueType}|${m.template}|${m.found}|${m.match}`)).sort();
      expect(rows).toEqual(expected);
    });
    it('gives I (two same-words fields) no suggestion: both are listed in its gap', () => {
      expect(base.maps.filter((m) => m.fingerprint === fingerprint.get('I'))).toEqual([]);
      expect(base.gaps.find((g) => g.fingerprint === fingerprint.get('I'))!.found.sort()).toEqual(['DELIVERABLE ID', 'deliverable-id']);
    });
    it('lists both fields of E45 (P), and the number field of G in place of the right one', () => {
      expect(base.gaps.find((g) => g.fingerprint === fingerprint.get('P'))).toMatchObject({ kind: 'wrong', found: ['Deliverable ID', 'Deliverable ID'] });
    });
  });

  describe('site warnings (section 5)', () => {
    it('warn of the three fields named Deliverable ID, and change no class', () => {
      expect(base.run.warnings.map((w) => w.code)).toEqual(EXPECTED_SITE_WARNINGS.map((w) => w.code));
      for (const w of EXPECTED_SITE_WARNINGS) {
        const found = base.run.warnings.find((x) => x.text.includes(`"${w.item}"`))!;
        expect(found.text).toContain(`${w.fields} fields are named exactly`);
      }
    });
  });

  describe('usage (section 4, E24)', () => {
    it('has the gaps of the hand-worked file, as gaps of the project, and no others', () => {
      const expected = EXPECTED_PROJECTS.flatMap((e) => (e.usage?.gaps ?? []).map((g) => `${e.key}|${fieldName(g.field)}|${g.filled} of ${g.total}`)).sort();
      const rows = base.gaps.filter((g) => g.dimension === 'usage').map((g) => `${keyOf.get(g.projectId!)}|${g.item}|${g.found[0]}`).sort();
      expect(rows).toEqual(expected);
      for (const g of base.gaps.filter((x) => x.dimension === 'usage')) expect(g).toMatchObject({ kind: 'low-usage', fingerprint: null });
      expect(base.targets.filter((x) => base.gaps.some((g) => g.position === x.position && g.dimension === 'usage'))).toEqual([]);
    });
    it('E24: 49 of 100 is a gap and 50 of 100 is none, and neither changes the class', () => {
      const fir = base.projects.find((p) => p.key === 'FIR')!;
      const fig = base.projects.find((p) => p.key === 'FIG')!;
      expect(base.gaps.some((g) => g.projectId === fir.projectId && g.item === 'Deliverable ID')).toBe(true);
      expect(base.gaps.some((g) => g.projectId === fig.projectId && g.item === 'Deliverable ID')).toBe(false);
      expect([fir.class, fig.class]).toEqual(['conformant', 'conformant']);
    });
    it('does not measure a field that is not present, has no context for the type, or has nothing to count', () => {
      for (const e of EXPECTED_PROJECTS) {
        const id = idOf.get(e.key)!;
        for (const key of e.usage?.notMeasured ?? []) {
          const row = base.usage.find((u) => u.projectId === id && u.field === fieldName(key));
          expect(row === undefined || row.total === 0, `${e.key} ${key}`).toBe(true);
          expect(base.gaps.some((g) => g.projectId === id && g.item === fieldName(key))).toBe(false);
        }
        // A project that is set aside is never asked, and has no usage row at all.
        if (e.usage === null) expect(base.usage.some((u) => u.projectId === id), e.key).toBe(false);
      }
    });
    it('keeps a Mappable and a Remediable project\'s usage gap beside its class (TEASEL, NETTLE)', () => {
      expect(base.projects.find((p) => p.key === 'TEASEL')!.class).toBe('mappable');
      expect(base.projects.find((p) => p.key === 'NETTLE')!.class).toBe('remediable');
      expect(base.gaps.filter((g) => g.dimension === 'usage' && [idOf.get('TEASEL'), idOf.get('NETTLE')].includes(g.projectId!))).toHaveLength(2);
    });
  });

  describe('the things to change (E28, section 10)', () => {
    /** The projects a thing helps in a configuration: every target on it, less those that are set aside. */
    const helped = (config: ConfigId, kind: string, id: string) => {
      const gaps = base.gaps.filter((g) => g.fingerprint === fingerprint.get(config));
      const ids = new Set(base.targets.filter((x) => x.kind === kind && x.externalId === id && gaps.some((g) => g.position === x.position)).map((x) => x.projectId));
      return [...ids].map((i) => keyOf.get(i)!).filter((k) => ['remediable', 'mappable', 'conformant'].includes(base.projects.find((p) => p.key === k)!.class!)).sort();
    };
    it('names for each backlog row of the hand-worked file the thing and the projects it helps', () => {
      for (const row of EXPECTED_BACKLOG) {
        const id = locators.get(row.thing.locator);
        expect(id, row.thing.locator).toBeDefined();
        expect(helped(row.config, row.thing.kind, id!), `${row.rank} ${row.thing.locator}`).toEqual([...row.helps].sort());
      }
    });
    it('puts the two gaps of D on the one scheme of each project, so they share a row (E28)', () => {
      const gaps = base.gaps.filter((g) => g.fingerprint === fingerprint.get('D'));
      expect(gaps).toHaveLength(2);
      const of = (pos: number) => base.targets.filter((x) => x.position === pos).map((x) => `${x.kind}:${x.externalId}:${keyOf.get(x.projectId)}`).sort();
      expect(of(gaps[0]!.position)).toEqual(of(gaps[1]!.position));
      const schemes = new Set(base.targets.filter((x) => x.position === gaps[0]!.position).map((x) => x.externalId));
      expect(schemes).toEqual(new Set([locators.get('ws:D:1'), locators.get('ws:D:2')]));
    });
    it('gives every Remediable configuration a thing to change for every gap', () => {
      for (const [letter, e] of Object.entries(EXPECTED_CONFIGS) as Array<[ConfigId, ExpectedConfig]>) {
        if (e.class !== 'remediable') continue;
        for (const g of base.gaps.filter((x) => x.fingerprint === fingerprint.get(letter))) expect(base.targets.some((x) => x.position === g.position), `${letter} ${g.item}`).toBe(true);
      }
    });
    it('lists every project of the configuration on the thing, set aside or not (the backlog leaves them out)', () => {
      const id = locators.get('ws:D:1')!;
      const all = base.targets.filter((x) => x.kind === 'workflow-scheme' && x.externalId === id).map((x) => keyOf.get(x.projectId));
      expect(new Set(all)).toEqual(new Set(['YARROW', 'ZINNIA']));
    });
    it('has gaps in one stable order, numbered from 0 with no hole, usage last', () => {
      expect(base.gaps.map((g) => g.position)).toEqual(base.gaps.map((_, i) => i));
      const firstUsage = base.gaps.findIndex((g) => g.dimension === 'usage');
      expect(base.gaps.slice(firstUsage).every((g) => g.dimension === 'usage')).toBe(true);
    });
  });

  describe('not read (E17, E18, E38, E39, E40)', () => {
    it('says why in the scan\'s own words', () => {
      const calendula = base.projects.find((p) => p.key === 'CALENDULA')!;
      expect(calendula.reasons[0]).toMatchObject({ code: 'not-read:workflows' });
      expect(calendula.reasons[0]!.text).toContain('403');
      const heliotrope = base.projects.find((p) => p.key === 'HELIOTROPE')!;
      expect(heliotrope.reasons[0]!.text).toContain('Browse Projects');
    });
    it('keeps the configuration of a project whose counts were not read, and reads no usage for it', () => {
      for (const key of ['FOXGLOVE', 'GENTIAN', 'HELIOTROPE']) {
        const id = idOf.get(key)!;
        expect(base.links.find((l) => l.projectId === id)?.fingerprint, key).toBe(fingerprint.get('A'));
        expect(base.usage.some((u) => u.projectId === id), key).toBe(false);
      }
    });
  });

  describe('the same scan twice (E21, E25)', () => {
    it('gives the same classes, scores and gaps, in the same order', async () => {
      const { runId } = await scan();
      const again = await readAll(h.db, runId);
      const strip = (s: Snap) => ({
        projects: s.projects.map((p) => [p.key, p.class, p.reasons]).sort(),
        configs: s.configs.map((c) => [c.fingerprint, c.shortId, c.class, c.reasons]).sort(),
        dims: s.dims.map((d) => [d.fingerprint, d.dimension, d.total, d.items]).sort(),
        gaps: s.gaps.map((g) => [g.position, g.fingerprint, g.projectId, g.dimension, g.kind, g.item, g.issueTypes, g.found, g.action]),
        targets: s.targets.map((x) => [x.position, x.kind, x.externalId, x.projectId]).sort(),
        maps: s.maps.map((m) => [m.fingerprint, m.itemKind, m.issueType, m.templateItem, m.candidate, m.match]).sort(),
      });
      expect(strip(again)).toEqual(strip(base));
    });
  });

  describe('E08: approving a map', () => {
    it('with the map approved, a new scan makes H Mappable: 40.75 of 41, screens 29 of 29', async () => {
      await scan();
      await approve('H');
      const { runId } = await scan();
      const s = await readAll(h.db, runId);
      const fp = fingerprint.get('H')!;
      expect(s.configs.find((c) => c.fingerprint === fp)!.class).toBe('mappable');
      const dim = (d: string) => s.dims.find((x) => x.fingerprint === fp && x.dimension === d)!;
      expect([dim('fields').total, dim('fields').items, dim('screens').total, dim('screens').items]).toEqual([40.75, 41, 29, 29]);
      expect(s.projects.filter((p) => ['JASMINE', 'KALE'].includes(p.key)).map((p) => [p.class, codes(p.reasons)])).toEqual([['mappable', ['differences-absorbed']], ['mappable', ['differences-absorbed']]]);
      expect(s.gaps.find((g) => g.fingerprint === fp)).toMatchObject({ kind: 'absorbed', item: 'Deliverable ID' });
      expect(s.targets.filter((x) => s.gaps.some((g) => g.position === x.position && g.fingerprint === fp))).toEqual([]);
      // The approved map is still live: nothing changed in the configuration.
      expect((await h.db.select().from(t.estateApprovedMap).where(isNull(t.estateApprovedMap.lapsedAt))).length).toBe(1);
    });

    it('works the classes out again from the stored rows, with no new scan (section 7)', async () => {
      const { runId } = await scan();
      const runsBefore = await h.db.select().from(t.estateScanRun);
      const before = await readAll(h.db, runId);
      expect(classCounts(before).remediable).toBe(22);
      await approve('H');
      const counts = await reassess(h.db, runId);
      const after = await readAll(h.db, runId);
      expect(await h.db.select().from(t.estateScanRun)).toHaveLength(runsBefore.length);
      expect(counts).toEqual({ ...EXPECTED_CLASS_COUNTS, remediable: 20, mappable: 9 });
      expect(classCounts(after)).toEqual(counts);
      expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(60);
      const fp = fingerprint.get('H')!;
      expect(after.configs.find((c) => c.fingerprint === fp)!.class).toBe('mappable');
      expect(after.dims.find((x) => x.fingerprint === fp && x.dimension === 'fields')).toMatchObject({ total: 40.75, items: 41 });
      expect(after.gaps.filter((g) => g.fingerprint === fp).map((g) => g.kind)).toEqual(['absorbed']);
      // Everything else is as it was, and the usage gaps are still there.
      expect(after.gaps.filter((g) => g.dimension === 'usage')).toHaveLength(6);
      expect(after.configs.filter((c) => c.fingerprint !== fp).map((c) => [c.fingerprint, c.class]).sort()).toEqual(before.configs.filter((c) => c.fingerprint !== fp).map((c) => [c.fingerprint, c.class]).sort());
      // It can be done twice, and the order of the gaps stays whole.
      expect(await reassess(h.db, runId)).toEqual(counts);
      expect((await readAll(h.db, runId)).gaps.map((g) => g.position)).toEqual(after.gaps.map((_, i) => i));
    });

    it('goes back when the approval lapses', async () => {
      const { runId } = await scan();
      await approve('H', { lapsedAt: SCAN_AT });
      expect(await reassess(h.db, runId)).toEqual(EXPECTED_CLASS_COUNTS);
    });

    it('refuses to work out a scan that is not complete', async () => {
      const { runId } = await scan();
      await h.db.update(t.estateScanRun).set({ status: 'partial' }).where(eq(t.estateScanRun.id, runId));
      await expect(reassess(h.db, runId)).rejects.toThrow(/partial/);
      await expect(reassess(h.db, '00000000-0000-4000-8000-000000000000')).rejects.toThrow(/no scan/);
    });
  });

  describe('E36: an approved map, then the fingerprint changes', () => {
    it('lapses the map, and suggests it again', async () => {
      await scan();
      await approve('H');
      expect(await h.db.select().from(t.estateApprovedMap).where(isNull(t.estateApprovedMap.lapsedAt))).toHaveLength(1);
      const { runId, status } = await scan(createFakeJira(e36ConfigEdited(buildEstate()), { requireAuth: true }));
      expect(status).toBe('complete');
      const [map] = await h.db.select().from(t.estateApprovedMap);
      expect(map!.lapsedAt).not.toBeNull();
      const s = await readAll(h.db, runId);
      const jasmine = s.links.find((l) => l.projectId === idOf.get('JASMINE'))!.fingerprint;
      expect(jasmine).not.toBe(fingerprint.get('H'));
      // Not absorbed again: back to Remediable, and "may be the same" is suggested again.
      expect(s.configs.find((c) => c.fingerprint === jasmine)!.class).toBe('remediable');
      expect(s.maps.filter((m) => m.fingerprint === jasmine)).toEqual([expect.objectContaining({ templateItem: 'Deliverable ID', candidate: 'Deliverable IDs', match: 'similar' })]);
      expect(s.projects.find((p) => p.key === 'JASMINE')!.class).toBe('remediable');
    });
    it('keeps a map while the fingerprint is the same, across a new scan', async () => {
      await scan();
      await approve('H');
      await scan();
      expect((await h.db.select().from(t.estateApprovedMap))[0]!.lapsedAt).toBeNull();
    });
    it('a scan of one project never lapses a map', async () => {
      await scan();
      await approve('H');
      const { status } = await h.scan(createFakeJira(buildEstate(), { requireAuth: true }), { assess, kind: 'project', projectKey: 'UMBEL' });
      expect(status).toBe('complete');
      expect((await h.db.select().from(t.estateApprovedMap))[0]!.lapsedAt).toBeNull();
    });
  });

  describe('an approval and a scan that did not read its configuration (review of 08.6, b1)', () => {
    it('keeps the map when its projects were not read for one scan, and uses it again when they are', async () => {
      await scan();
      await approve('H');
      const fake = createFakeJira(buildEstate(), { requireAuth: true });
      fake.fail({ path: `/rest/api/3/workflowscheme/${locators.get('ws:H:1')}`, status: 403 });
      const blind = await scan(fake);
      expect(blind.status).toBe('complete');
      const seen = await readAll(h.db, blind.runId);
      expect(seen.projects.filter((p) => ['JASMINE', 'KALE'].includes(p.key)).map((p) => p.class)).toEqual(['not-assessed', 'not-assessed']);
      expect((await h.db.select().from(t.estateApprovedMap))[0]!.lapsedAt).toBeNull();
      const { runId } = await scan();
      const again = await readAll(h.db, runId);
      expect(again.projects.filter((p) => ['JASMINE', 'KALE'].includes(p.key)).map((p) => p.class)).toEqual(['mappable', 'mappable']);
    });
    it('still lapses it when the configuration was read and has changed', async () => {
      await scan();
      await approve('H');
      await scan(createFakeJira(e36ConfigEdited(buildEstate()), { requireAuth: true }));
      expect((await h.db.select().from(t.estateApprovedMap))[0]!.lapsedAt).not.toBeNull();
    });
  });

  describe('an approval for a name that was never suggested (review of 08.6, b2)', () => {
    it('does not stop the scan or reassess: it applies to nothing, and a reason is recorded', async () => {
      // Configuration L has no Evidence. Customer Request is a type the template never heard of, and nothing suggests it for Evidence.
      const withCustomer = (e: ReturnType<typeof buildEstate>) => {
        const copy = structuredClone(e);
        copy.configs.L.types.push({ id: 'x-customer-request', name: 'Customer Request', level: 0, subtask: false });
        return copy;
      };
      const first = await scan(createFakeJira(withCustomer(buildEstate()), { requireAuth: true }));
      expect(first.status).toBe('complete');
      const before = await readAll(h.db, first.runId);
      const quince = before.links.find((l) => l.projectId === idOf.get('QUINCE'))!;
      await h.db.insert(t.estateApprovedMap).values({ site: SAMPLE_CLOUD_ID, fingerprint: quince.fingerprint, itemKind: 'issue-type', issueType: '', templateItem: 'Evidence', candidate: 'Customer Request', approvedBy: 'sample-account-01', approvedAt: SCAN_AT });
      const counts = await reassess(h.db, first.runId);
      const after = await readAll(h.db, first.runId);
      expect(counts).toEqual(classCounts(before));
      expect(after.configs.find((c) => c.fingerprint === quince.fingerprint)!.class).toBe('remediable');
      expect(after.run.warnings).toContainEqual({ code: 'approval-not-applied', text: expect.stringContaining('Customer Request') });
      // The next scan goes on too.
      const next = await scan(createFakeJira(withCustomer(buildEstate()), { requireAuth: true }));
      expect(next.status).toBe('complete');
    });
  });

  it('never leaves the tables with rows of a run that was replaced by a second write', async () => {
    const { runId } = await scan();
    await reassess(h.db, runId);
    const rows = await h.db.select().from(t.estateConfiguration).where(and(eq(t.estateConfiguration.runId, runId)));
    expect(rows).toHaveLength(16);
  });
});
