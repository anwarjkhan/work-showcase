/**
 * The exports of the sample estate against the two files worked out by hand (packet 08, section 10, cases E28, E34 and E37).
 * The expected files hold `{cfg:X}` for the short id of configuration X and `{loc:...}` for the id Jira gave a thing; the
 * test fills them from the scan's own rows (the sample's locators, and the configuration of an expected project),
 * never from the exports.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { assess } from './assess';
import { backlogRows, exportFiles, fixBacklogCsv, gapsCsv, isSetAside, CSV_BOM } from './export';
import { loadExportAssessment } from './export-load';
import { EXPECTED_BACKLOG, EXPECTED_PROJECTS } from './sample/expected';
import { buildEstate } from './sample/estate';
import { createFakeJira } from './sample/fake-fetch';
import type { ConfigId } from './sample/model';
import { scanHarness } from './sample/scan-harness';
import type { ExportAssessment } from './export';

const fileText = (name: string) => readFileSync(fileURLToPath(new URL(`./sample/${name}`, import.meta.url)), 'utf8').replace(/\r?\n/g, '\r\n');

describe.skipIf(!process.env.DATABASE_URL)('the exports of the sample estate', () => {
  const h = scanHarness('export');
  let a: ExportAssessment;
  let gaps: string;
  let backlog: string;
  let expectedGaps: string;
  let expectedBacklog: string;

  beforeAll(async () => {
    const fake = createFakeJira(buildEstate(), { requireAuth: true });
    const { runId, status } = await h.scan(fake, { assess });
    expect(status).toBe('complete');
    a = await loadExportAssessment(h.db, runId);
    const locators = fake.site().locators;
    // A configuration's short id, read from the row of one of the projects the hand-worked file puts in it.
    const rows = await h.db.select().from(t.estateConfiguration).where(eq(t.estateConfiguration.runId, runId));
    const links = await h.db.select().from(t.estateProjectConfiguration).where(eq(t.estateProjectConfiguration.runId, runId));
    const shortOf = new Map<ConfigId, string>();
    for (const e of EXPECTED_PROJECTS) {
      if (e.config === null) continue;
      const link = links.find((l) => l.projectId === fake.site().projectIdOf.get(e.key))!;
      shortOf.set(e.config, rows.find((c) => c.fingerprint === link.fingerprint)!.shortId);
    }
    const fill = (text: string) =>
      text
        .replace(/\{cfg:([A-P])\}/g, (_, letter: string) => shortOf.get(letter as ConfigId) ?? `MISSING-${letter}`)
        .replace(/\{loc:([^}]+)\}/g, (_, locator: string) => locators.get(locator) ?? `MISSING-${locator}`);
    expectedGaps = fill(fileText('expected-gaps.csv'));
    expectedBacklog = fill(fileText('expected-fix-backlog.csv'));
    gaps = gapsCsv(a);
    backlog = fixBacklogCsv(a);
  }, 600_000);

  describe('E37: the whole sample estate', () => {
    it('gives a gaps.csv equal to the file worked out by hand', () => {
      expect(gaps.startsWith(CSV_BOM)).toBe(true);
      expect(gaps.slice(CSV_BOM.length)).toBe(expectedGaps);
    });

    it('gives a fix-backlog.csv equal to the file worked out by hand', () => {
      expect(backlog.slice(CSV_BOM.length)).toBe(expectedBacklog);
    });

    it('has the rows and counts of the hand-worked backlog: the same things and projects, and the helped add up to the Remediable projects', () => {
      // The row for the site (the duplicate-name warning) helps every project not set aside; it is not a change to one scheme.
      const rows = backlogRows(a).filter((r) => r.kind !== 'site');
      expect(rows).toHaveLength(EXPECTED_BACKLOG.length);
      const key = (kind: string, helps: readonly string[]) => `${kind}:${[...helps].sort().join(',')}`;
      expect(new Set(rows.map((r) => key(r.kind, r.projects.map((p) => p.key))))).toEqual(new Set(EXPECTED_BACKLOG.map((r) => key(r.thing.kind, r.helps))));
      const helped = rows.reduce((n, r) => n + r.projects.length, 0);
      expect(helped).toBe(EXPECTED_PROJECTS.filter((p) => p.class === 'remediable').length);
      // Most projects helped first.
      const counts = rows.map((r) => r.projects.length);
      expect(counts).toEqual([...counts].sort((x, y) => y - x));
      expect(rows.map((r) => r.rank)).toEqual(rows.map((_, i) => i + 2));
    });

    it('S2: has one row for the site, first, helping the 47 projects that are not set aside', () => {
      const [first] = backlogRows(a);
      const open = EXPECTED_PROJECTS.filter((p) => !isSetAside(p.class)).map((p) => p.key).sort();
      expect(open).toHaveLength(47);
      expect(first).toMatchObject({ rank: 1, kind: 'site', externalId: 'site', items: ['duplicate-field-name'] });
      expect(first!.projects.map((p) => p.key)).toEqual(open);
      expect(backlogRows(a).filter((r) => r.kind === 'site')).toHaveLength(1);
    });

    it('S1: each workflow-scheme row names its workflow, and a transition by its ends; each row has its items, issue types and the scheme name', () => {
      const rows = backlogRows(a).filter((r) => r.kind === 'workflow-scheme');
      expect(rows).toHaveLength(4);
      for (const r of rows) {
        expect(r.name).not.toBe('');
        for (const fix of r.fixes) expect(fix).toMatch(/ the (Delivery|PDLC) workflow\b/);
        expect(r.items.length).toBeGreaterThan(0);
        expect(r.issueTypes.length).toBeGreaterThan(0);
      }
      const move = rows.find((r) => r.items.includes('In progress > In test'))!;
      expect(move.fixes.join(' ')).toContain('Remove the transition from In progress to In test in the Delivery workflow');
      for (const r of backlogRows(a).filter((x) => x.kind !== 'site')) expect(r.items.length).toBeGreaterThan(0);
    });

    it('lists no project that is set aside', () => {
      const aside = a.projects.filter((p) => isSetAside(p.class)).map((p) => p.key);
      expect(aside.length).toBeGreaterThan(0);
      for (const key of aside) expect(backlog).not.toContain(`"${key}"`);
      for (const r of backlogRows(a)) for (const p of r.projects) expect(aside).not.toContain(p.key);
    });

    it('is the same on a second build, and the two files are what the button saves', () => {
      expect(gapsCsv(a)).toBe(gaps);
      expect(exportFiles(a).map((f) => [f.name, f.content])).toEqual([['gaps.csv', gaps], ['fix-backlog.csv', backlog]]);
    });
  });

  describe('E28: two schemes, one configuration', () => {
    it('gives D two backlog rows, one for each workflow scheme, and the two gaps share each row', () => {
      const rows = backlogRows(a).filter((r) => r.kind === 'workflow-scheme' && r.fixes.length === 2);
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.fixes.join('|'))).size).toBe(1);
      expect(rows.map((r) => r.projects.map((p) => p.key).join(',')).sort()).toEqual(['ANISE,BASIL', 'YARROW,ZINNIA']);
    });
  });
});
