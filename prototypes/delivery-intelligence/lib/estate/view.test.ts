/** Task 08.8: the figures the estate screen works out, without a database. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { percent } from './score';
import { SAMPLE_ESTATE_VIEW } from './stored-view';
import { CLASS_ORDER, configRows, displayClass, headlineOf, isNotTheScanShown, nextStepOf, scanTime, scorePercent, setAsideRows, sharesOf, siloRows, type ViewProject } from './view';

/** A small deterministic generator, so a failing case can be run again. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('sharesOf: rounded shares add up to 100', () => {
  it('adds up for every case of a thousand random ones, and none is more than one point from the exact share', () => {
    const next = rng(8);
    for (let n = 0; n < 1000; n += 1) {
      const counts = Array.from({ length: 1 + Math.floor(next() * 7) }, () => (next() < 0.25 ? 0 : Math.floor(next() * 400)));
      const sum = counts.reduce((a, b) => a + b, 0);
      const shares = sharesOf(counts);
      expect(shares.reduce((a, b) => a + b, 0), JSON.stringify(counts)).toBe(sum === 0 ? 0 : 100);
      counts.forEach((c, i) => expect(Math.abs(shares[i]! - (sum === 0 ? 0 : (100 * c) / sum)), JSON.stringify(counts)).toBeLessThan(1));
    }
  });

  it('plain rounding would not: three thirds', () => {
    expect(sharesOf([1, 1, 1])).toEqual([34, 33, 33]);
    expect([1, 1, 1].map(() => Math.round(100 / 3)).reduce((a, b) => a + b, 0)).toBe(99);
  });

  it('keeps a zero count at 0 and an empty set at 0', () => {
    expect(sharesOf([0, 5, 0])).toEqual([0, 100, 0]);
    expect(sharesOf([0, 0])).toEqual([0, 0]);
    expect(sharesOf([])).toEqual([]);
  });

  it('S1: one Mappable, one Incompatible and one Not assessed: the ready tile is the Mappable share beside it, 34', () => {
    const project = (key: string, cls: ViewProject['class']): ViewProject => ({ id: key, key, name: key, class: cls, fingerprint: null, silo: 'S', reasons: [] });
    const head = headlineOf({ projects: [project('A', 'mappable'), project('B', 'incompatible'), project('C', 'not-assessed')], configurations: [] });
    expect(head.classes.find((c) => c.class === 'mappable')!.share).toBe(34);
    expect(head.readyShare).toBe(34);
  });

  it('the ready share is always the sum of the Conformant and Mappable shares', () => {
    const next = rng(11);
    const project = (key: string, cls: ViewProject['class']): ViewProject => ({ id: key, key, name: key, class: cls, fingerprint: null, silo: 'S', reasons: [] });
    for (let n = 0; n < 300; n += 1) {
      const projects = CLASS_ORDER.flatMap((k) => Array.from({ length: Math.floor(next() * 6) }, (_, i) => project(`${k}${i}`, k)));
      const head = headlineOf({ projects, configurations: [] });
      const share = (k: string) => head.classes.find((c) => c.class === k)!.share;
      expect(head.readyShare, JSON.stringify(projects.map((p) => p.class))).toBe(share('conformant') + share('mappable'));
    }
  });

  it('the headline shares and the ready share agree on a case where plain rounding disagrees', () => {
    const project = (key: string, cls: ViewProject['class']): ViewProject => ({ id: key, key, name: key, class: cls, fingerprint: null, silo: 'S', reasons: [] });
    const projects = [project('A', 'conformant'), project('B', 'mappable'), project('C', 'remediable')];
    const head = headlineOf({ projects, configurations: [] });
    expect(head.classes.reduce((n, c) => n + c.share, 0)).toBe(100);
    expect(head.classes.reduce((n, c) => n + c.projects, 0)).toBe(3);
    expect(head.readyShare).toBe(67);
    expect(head.classes.find((c) => c.class === 'remediable')!.share + head.readyShare).toBe(100);
  });
});

describe('scorePercent', () => {
  it('E23: 199 of 200 is 99, never 100', () => {
    expect(scorePercent({ total: 199, items: 200 })).toBe(99);
    expect(scorePercent({ total: 200, items: 200 })).toBe(100);
  });

  it('agrees with the scoring function for quarter points', () => {
    for (const items of [1, 3, 7, 18, 41, 144, 200]) for (let q = 0; q <= items * 4; q += 3) expect(scorePercent({ total: q / 4, items })).toBe(percent(q / 4, items));
  });

  it('is null with nothing to score or when not read', () => {
    expect(scorePercent({ total: 0, items: 0 })).toBeNull();
    expect(scorePercent({ total: null, items: null })).toBeNull();
  });
});

describe('the sample view', () => {
  it('has class counts and shares that add up to the projects scanned and to 100', () => {
    const head = headlineOf(SAMPLE_ESTATE_VIEW);
    expect(head.projectsScanned).toBe(SAMPLE_ESTATE_VIEW.projects.length);
    expect(head.classes.map((c) => c.class)).toEqual([...CLASS_ORDER]);
    expect(head.classes.reduce((n, c) => n + c.projects, 0)).toBe(head.projectsScanned);
    expect(head.classes.reduce((n, c) => n + c.share, 0)).toBe(100);
    expect(head.configurations).toBe(SAMPLE_ESTATE_VIEW.configurations.length);
    expect(head.classes.reduce((n, c) => n + c.configurations, 0)).toBe(head.configurations);
  });

  it('has silo rows that add up', () => {
    for (const s of siloRows(SAMPLE_ESTATE_VIEW)) {
      expect(Object.values(s.counts).reduce((a, b) => a + b, 0)).toBe(s.projects);
      expect(Object.values(s.shares).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });

  it('lists every set-aside and not-assessed project once, with its first reason', () => {
    const rows = setAsideRows(SAMPLE_ESTATE_VIEW);
    const expected = SAMPLE_ESTATE_VIEW.projects.filter((p) => p.class === 'incompatible' || p.class === 'not-assessed');
    expect(rows.reduce((n, r) => n + r.projects.length, 0)).toBe(expected.length);
    for (const r of rows) for (const p of r.projects) expect(p.reasons[0]?.text).toBe(r.reason);
  });

  it('has no real-looking address, token or account in it', () => {
    const text = readFileSync(fileURLToPath(new URL('./stored-view.json', import.meta.url)), 'utf8');
    expect(text).not.toMatch(/https?:\/\/|@[a-z0-9-]+\.[a-z]|atlassian|accountId|Bearer|token/i);
  });
});

describe('usage in a configuration row (packet 08, section 4)', () => {
  const rowOf = (pick: (r: ReturnType<typeof configRows>[number]) => boolean, view = SAMPLE_ESTATE_VIEW) => configRows(view).find(pick)!;

  it('a field that is missing from the configuration is not measured, though the other fields of its projects are', () => {
    const row = rowOf((r) => r.gaps.some((g) => g.dimension === 'fields' && g.item === 'Deliverable ID' && g.kind === 'missing'));
    expect(row.live).toBeGreaterThan(0);
    expect(row.usage.counted).toBeGreaterThan(0);
    expect(row.usage.notMeasured).toContain('Deliverable ID');
    expect(row.usage.measuredFields).not.toContain('Deliverable ID');
    expect(row.usage.measuredFields.length + row.usage.notMeasured.length).toBe(SAMPLE_ESTATE_VIEW.usageFields.length);
  });

  it('a configuration whose fields are all present measures them', () => {
    const row = rowOf((r) => r.class === 'conformant' && r.usage.notMeasured.length === 0);
    expect(row.usage.measuredFields).toEqual(SAMPLE_ESTATE_VIEW.usageFields);
  });

  it('takes the counts away and every field is not measured', () => {
    const some = rowOf((r) => r.usage.counted > 0);
    const view = structuredClone(SAMPLE_ESTATE_VIEW);
    const ids = new Set(some.projects.map((p) => p.id));
    view.usage = view.usage.filter((u) => !ids.has(u.projectId));
    const row = rowOf((r) => r.fingerprint === some.fingerprint, view);
    expect(row.usage.counted).toBe(0);
    expect(row.usage.notMeasured).toEqual(view.usageFields);
  });

  it('a count with nothing to measure, or not read, is not a count', () => {
    const some = rowOf((r) => r.usage.counted > 0);
    const view = structuredClone(SAMPLE_ESTATE_VIEW);
    const ids = new Set(some.projects.map((p) => p.id));
    view.usage.forEach((u, i) => {
      if (ids.has(u.projectId)) Object.assign(u, i % 2 ? { filled: null, total: null } : { filled: 0, total: 0 });
    });
    expect(rowOf((r) => r.fingerprint === some.fingerprint, view).usage.counted).toBe(0);
  });
});

describe('displayClass and the next step', () => {
  const config = SAMPLE_ESTATE_VIEW.configurations[0]!;
  const p = (cls: ViewProject['class']): ViewProject => ({ id: cls, key: cls, name: cls, class: cls, fingerprint: config.fingerprint, silo: null, reasons: [] });

  it('a configuration is listed as Incompatible only when every project in it is', () => {
    expect(displayClass(config, [p('incompatible'), p('incompatible')])).toBe('incompatible');
    expect(displayClass(config, [p('incompatible'), p('remediable')])).toBe(config.class);
    expect(displayClass(config, [])).toBe(config.class);
  });

  it('says case by case for Incompatible, none for Conformant and nothing-to-change for a Mappable with no open map', () => {
    expect(nextStepOf('incompatible', 'conformant', null, [])).toMatch(/case by case/i);
    expect(nextStepOf('conformant', 'conformant', null, [])).toMatch(/^None/);
    expect(nextStepOf('mappable', 'mappable', null, [])).toBe('No Jira change needed');
  });
});

describe('the words around a refusal and a time', () => {
  it('recognises the message of a scan that is no longer the one shown', () => {
    expect(isNotTheScanShown('Scan 1 is not the scan shown: a newer scan has finished. Reload the page and approve again.')).toBe(true);
    expect(isNotTheScanShown('An approval needs the name of a person.')).toBe(false);
  });

  it('writes a database time as UTC, and says so when the scan has not finished', () => {
    expect(scanTime('2026-12-20 09:00:02+00')).toBe('20 December 2026, 09:00 UTC');
    expect(scanTime('2026-12-20T09:00:02.000Z')).toBe('20 December 2026, 09:00 UTC');
    expect(scanTime(null)).toBe('not finished');
  });
});
