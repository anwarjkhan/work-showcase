/**
 * The sample estate's view (work packet 08, task 08.8, case E37): a scan of the whole sample, read the way the screen
 * reads it, is the stored file the static app ships, and its counts and scores are the ones worked out by hand.
 *
 * To write the file again after a change to the scan or the sample: UPDATE_ESTATE_VIEW=1 npx vitest run lib/estate/view.sample.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { assess } from './assess';
import { exportFiles } from './export';
import { loadExportAssessment } from './export-load';
import { EXPECTED_CONFIGS, EXPECTED_PROJECTS } from './sample/expected';
import { buildEstate } from './sample/estate';
import { createFakeJira } from './sample/fake-fetch';
import { SAMPLE_PROJECTS } from './sample/projects';
import { scanHarness } from './sample/scan-harness';
import { SAMPLE_ESTATE_VIEW } from './sample-view';
import { CONFIG_DIMENSIONS } from './types';
import { configRows, headlineOf, projectClassCounts, siloRows } from './view';
import { loadEstateView } from './view-load';
import type { EstateView } from './view';

const FILE = fileURLToPath(new URL('./sample-view.json', import.meta.url));

describe.skipIf(!process.env.DATABASE_URL)('the view of the sample estate', () => {
  const h = scanHarness('view');
  let view: EstateView;
  let exportsFromView: string[];
  let exportsFromTables: string[];

  // One scan for the whole file: the harness empties the tables before each test.
  beforeAll(async () => {
    const fake = createFakeJira(buildEstate(), { requireAuth: true });
    const done = await h.scan(fake, { assess });
    expect(done.status).toBe('complete');
    view = { ...(await loadEstateView(h.db, done.runId)), runId: null };
    exportsFromView = exportFiles(view).map((f) => f.content);
    exportsFromTables = exportFiles(await loadExportAssessment(h.db, done.runId)).map((f) => f.content);
    if (process.env.UPDATE_ESTATE_VIEW === '1') writeFileSync(FILE, `${JSON.stringify(view, null, 2)}\n`);
  }, 600_000);

  it('is the file the static app ships', () => {
    const stored = JSON.parse(readFileSync(FILE, 'utf8')) as unknown;
    expect(JSON.parse(JSON.stringify(view)), 'sample-view.json is out of date: UPDATE_ESTATE_VIEW=1 npx vitest run lib/estate/view.sample.test.ts').toEqual(stored);
    expect(SAMPLE_ESTATE_VIEW.projects.length).toBe(view.projects.length);
  });

  it('E37: has the project class counts worked out by hand, and they add up to the projects scanned', () => {
    const counts = projectClassCounts(view);
    const expected = { incompatible: 0, 'not-assessed': 0, remediable: 0, mappable: 0, conformant: 0 };
    for (const p of EXPECTED_PROJECTS) expected[p.class] += 1;
    expect(counts).toEqual(expected);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(SAMPLE_PROJECTS.length);
    expect(view.projects).toHaveLength(SAMPLE_PROJECTS.length);
  });

  it('E37: gives each configuration the scores worked out by hand for the configuration its projects are in', () => {
    const letterOf = new Map(EXPECTED_PROJECTS.filter((p) => p.config !== null).map((p) => [p.key, p.config!]));
    const rows = configRows(view);
    expect(rows.reduce((n, r) => n + r.projects.length, 0)).toBe(letterOf.size);
    for (const row of rows) {
      const letters = new Set(row.projects.map((p) => letterOf.get(p.key)));
      expect(letters.size, `${row.shortId} holds projects of one configuration`).toBe(1);
      const expected = EXPECTED_CONFIGS[[...letters][0]!];
      expect(row.class).toBe(expected.class);
      for (const d of CONFIG_DIMENSIONS) {
        const e = expected.dimensions[d];
        const shown = row.scores[d];
        expect(shown.kind === 'percent' ? shown.value : null, `${row.shortId} ${d}`).toBe(e.items === 0 ? null : e.score);
      }
    }
    // Two configurations can have one letter (one configuration, two workflow schemes): the letters present are the expected ones.
    expect(new Set(rows.map((r) => letterOf.get(r.projects[0]!.key)))).toEqual(new Set(letterOf.values()));
  });

  it('gives the same two exports as the tables do', () => {
    expect(exportsFromView).toEqual(exportsFromTables);
  });

  it('has silo rows whose counts add up to the projects and whose rounded shares add up to 100', () => {
    const silos = siloRows(view);
    expect(silos.reduce((n, s) => n + s.projects, 0)).toBe(view.projects.length);
    for (const s of silos) {
      expect(Object.values(s.counts).reduce((a, b) => a + b, 0)).toBe(s.projects);
      expect(Object.values(s.shares).reduce((a, b) => a + b, 0)).toBe(100);
    }
    const head = headlineOf(view);
    expect(head.classes.reduce((n, c) => n + c.projects, 0)).toBe(head.projectsScanned);
    expect(head.classes.reduce((n, c) => n + c.share, 0)).toBe(100);
  });
});
