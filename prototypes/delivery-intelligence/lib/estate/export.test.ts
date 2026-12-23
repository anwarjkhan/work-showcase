/**
 * The exports as pure functions (packet 08, section 10, cases E28 and E34): no database, no network, so the static app
 * can build them in the browser.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { backlogRows, BACKLOG_HEADER, CSV_BOM, csvCell, NO_THING, exportFiles, fixBacklogCsv, GAPS_HEADER, gapRows, gapsCsv, guardCell, toCsv, type ExportAssessment, type ExportGap, type ExportProject, type ExportTarget } from './export';
import type { EstateClass } from './types';

const project = (id: string, key: string, name: string, cls: EstateClass = 'remediable', fingerprint: string | null = 'f1'): ExportProject => ({ id, key, name, class: cls, fingerprint });
const gap = (position: number, over: Partial<ExportGap> = {}): ExportGap => ({ position, fingerprint: 'f1', projectId: null, dimension: 'workflows', kind: 'missing', item: 'In review', issueTypes: ['Story'], found: [], action: `Fix ${position}.`, ...over });
const target = (position: number, projectId: string, kind: ExportTarget['kind'] = 'workflow-scheme', externalId = 'ws1'): ExportTarget => ({ position, kind, externalId, projectId });
/** Every module the file names, over the whole text: wrapped imports, re-exports, import(), require(). */
const modulesOf = (source: string): string[] => [
  ...[...source.matchAll(/(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*(['"])([^'"]+)\1/g)].map((m) => m[2]!),
  ...[...source.matchAll(/\b(?:import|require)\s*\(\s*[^'"\s)]/g)].map(() => '(computed)'),
];
const base = (over: Partial<ExportAssessment> = {}): ExportAssessment => ({
  projects: [project('p1', 'AAA', 'Alpha'), project('p2', 'BBB', 'Beta')],
  configurations: [{ fingerprint: 'f1', shortId: 'cfg-f1', class: 'remediable' }],
  gaps: [gap(0)],
  targets: [target(0, 'p1'), target(0, 'p2')],
  warnings: [],
  ...over,
});

describe('E34: a cell that a spreadsheet would run as a formula', () => {
  it.each([
    ['=', '=HYPERLINK("x")'],
    ['+', '+1+1'],
    ['-', '-2+3'],
    ['@', '@SUM(A1)'],
    ['tab', '\tcmd'],
    ['carriage return', '\rcmd'],
  ])('gets a leading apostrophe when it starts with %s', (_, text) => {
    expect(guardCell(text)).toBe(`'${text}`);
    expect(csvCell(text)).toBe(`"'${text.replace(/"/g, '""')}"`);
  });

  it('leaves other text alone, including a formula character that is not first', () => {
    for (const text of ['Alpha', 'a=b', 'x-y', '1+1', "'=x", '', ' ', 'a =x']) expect(guardCell(text)).toBe(text);
  });

  it('M1: guards a trigger that follows white space, which an importer that trims it would leave first', () => {
    for (const text of [' =x', '  +1', '\n-2', ' \t@a', '\u00a0=x']) expect(guardCell(text)).toBe(`'${text}`);
  });

  it('M1: leaves the full-width signs alone, which Excel and LibreOffice do not run as formulas', () => {
    for (const text of ['\uff1dx', '\uff0b1', '\uff20a', ' \uff1dx']) expect(guardCell(text)).toBe(text);
  });

  it('guards the name of a project in both exports, whatever its place in the list of names', () => {
    const a = base({ projects: [project('p1', 'AAA', '=HYPERLINK("x")'), project('p2', 'BBB', '@Beta')] });
    // The first name starts with `=`, so the whole cell gets one apostrophe; the second name sits inside the cell.
    for (const file of [gapsCsv(a), fixBacklogCsv(a)]) {
      expect(file).toContain(`,"'=HYPERLINK(""x""); @Beta"`);
      expect(file).not.toContain(`,"=HYPERLINK`);
    }
  });

  it('guards a cell made of the name of a project that is alone', () => {
    const a = base({ projects: [project('p1', 'AAA', '=HYPERLINK("x")')], targets: [target(0, 'p1')] });
    expect(gapRows(a)[0]![11]).toBe('=HYPERLINK("x")');
    expect(gapsCsv(a)).toContain(`,"'=HYPERLINK(""x"")"`);
    expect(fixBacklogCsv(a)).toContain(`,"'=HYPERLINK(""x"")"`);
  });

  it('guards the text of a gap and of a warning, which also come from outside', () => {
    const a = base({ gaps: [gap(0, { item: '=1+1', found: ['-x'], action: '+y' })], warnings: [{ code: 'duplicate-field-name', text: '@z' }] });
    const csv = gapsCsv(a);
    for (const cell of ['"\'=1+1"', '"\'-x"', '"\'+y"', '"\'@z"']) expect(csv).toContain(cell);
  });
});

describe('the file format', () => {
  it('is UTF-8 with a byte order mark, every cell quoted, a quote doubled, rows ended by CRLF', () => {
    const csv = toCsv(['A', 'B'], [['say "hi", ok', 'caf\u00e9 \u2013 \u65e5\u672c'], ['', 'x\ny']]);
    expect(csv).toBe(`${CSV_BOM}"A","B"\r\n"say ""hi"", ok","caf\u00e9 \u2013 \u65e5\u672c"\r\n"","x\ny"\r\n`);
    expect(Buffer.from(csv, 'utf8').subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  });

  it('has the same number of cells in every row of both files', () => {
    const a = base({ warnings: [{ code: 'w', text: 't' }], gaps: [gap(0), gap(1, { fingerprint: null, projectId: 'p1', dimension: 'usage', kind: 'low-usage' })] });
    for (const r of gapRows(a)) expect(r).toHaveLength(GAPS_HEADER.length);
    const lines = (csv: string) => csv.slice(CSV_BOM.length).split('\r\n').filter(Boolean);
    expect(lines(gapsCsv(a))).toHaveLength(1 + gapRows(a).length);
    expect(lines(fixBacklogCsv(a))).toHaveLength(1 + backlogRows(a).length);
    expect(BACKLOG_HEADER).toHaveLength(12);
  });

  it('works on data that went through JSON, as the static app holds it, and needs nothing but ./types', () => {
    const a = base();
    expect(gapsCsv(JSON.parse(JSON.stringify(a)) as ExportAssessment)).toBe(gapsCsv(a));
    const source = readFileSync(fileURLToPath(new URL('./export.ts', import.meta.url)), 'utf8');
    expect(modulesOf(source)).toEqual(['./types']);
  });

  it('S3: the check of the imports sees a multi-line import, a re-export, a side-effect import, import() and require', () => {
    const wrapped = "import type { A } from './types';\nimport {\n  ISSUE_TYPES,\n  FIELDS,\n} from '@/lib/jira/template';\n";
    expect(modulesOf(wrapped)).toEqual(['./types', '@/lib/jira/template']);
    expect(modulesOf("export { x } from '@/lib/db';\nexport * from \"../y\";")).toEqual(['@/lib/db', '../y']);
    expect(modulesOf("import '@/lib/side';")).toEqual(['@/lib/side']);
    expect(modulesOf("const m = await import('@/lib/dyn');")).toEqual(['@/lib/dyn']);
    expect(modulesOf("const m = require('node:fs');")).toEqual(['node:fs']);
    expect(modulesOf("const m = import(name);")).toEqual(['(computed)']);
  });

  it('returns both files, named as the packet names them', () => {
    expect(exportFiles(base()).map((f) => f.name)).toEqual(['gaps.csv', 'fix-backlog.csv']);
  });
});

describe('the fix backlog', () => {
  it('has one row for each thing to change, with every fix it needs, and lists a fix once (E28)', () => {
    const a = base({ gaps: [gap(0), gap(1, { item: 'In progress > In test', kind: 'wrong' }), gap(2, { action: 'Fix 0.' })], targets: [target(0, 'p1'), target(1, 'p1'), target(2, 'p1')] });
    const rows = backlogRows(a);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.fixes).toEqual(['Fix 0.', 'Fix 1.']);
  });

  it('gives two things two rows, even for one configuration (E28)', () => {
    const a = base({ targets: [target(0, 'p1', 'workflow-scheme', 'ws1'), target(0, 'p2', 'workflow-scheme', 'ws2')] });
    expect(backlogRows(a).map((r) => [r.externalId, r.projects.map((p) => p.key)])).toEqual([['ws1', ['AAA']], ['ws2', ['BBB']]]);
  });

  it('puts the thing that helps most first, then by the first project key, and names its configurations', () => {
    const a = base({
      projects: [project('p1', 'AAA', 'A'), project('p2', 'BBB', 'B'), project('p3', 'CCC', 'C'), project('p4', 'DDD', 'D')],
      targets: [target(0, 'p3', 'field-scheme', 'z'), target(0, 'p4', 'field-scheme', 'z'), target(0, 'p2', 'field-scheme', 'y'), target(0, 'p1', 'field-scheme', 'x'), target(0, 'p2', 'field-scheme', 'x')],
    });
    const rows = backlogRows(a);
    expect(rows.map((r) => [r.rank, r.externalId, r.projects.length, r.configurations])).toEqual([[1, 'x', 2, ['cfg-f1']], [2, 'z', 2, ['cfg-f1']], [3, 'y', 1, ['cfg-f1']]]);
  });

  it('leaves out projects that are set aside, and a thing that only they use', () => {
    const a = base({
      projects: [project('p1', 'AAA', 'A'), project('p2', 'BBB', 'B', 'incompatible'), project('p3', 'CCC', 'C', 'not-assessed'), project('p4', 'DDD', 'D', 'mappable'), project('p5', 'EEE', 'E', 'conformant')],
      targets: [target(0, 'p1'), target(0, 'p2'), target(0, 'p3'), target(0, 'p4'), target(0, 'p5'), target(0, 'p2', 'field-scheme', 'only-aside')],
    });
    const rows = backlogRows(a);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.projects.map((p) => p.key)).toEqual(['AAA', 'DDD', 'EEE']);
    expect(fixBacklogCsv(a)).not.toContain('only-aside');
  });

  it('does not list a gap that a map settles, or a usage gap', () => {
    const a = base({ gaps: [gap(0, { kind: 'absorbed' }), gap(1, { fingerprint: null, projectId: 'p1', dimension: 'usage', kind: 'low-usage' })], targets: [] });
    expect(backlogRows(a)).toEqual([]);
    expect(fixBacklogCsv(a)).toBe(toCsv(BACKLOG_HEADER, []));
  });

  it('S1: says what each fix is about and for which issue types, and gives the name of the thing where the scan stored one', () => {
    const a = base({
      gaps: [gap(0, { item: 'In review', issueTypes: ['Story', 'Task'] }), gap(1, { item: 'In progress > In test', kind: 'wrong', issueTypes: ['Task', 'Bug'] })],
      targets: [target(0, 'p1'), target(1, 'p1')],
      thingNames: [{ kind: 'workflow-scheme', externalId: 'ws1', name: 'Workflows one' }, { kind: 'field-scheme', externalId: 'other', name: 'Not this one' }],
    });
    const [r] = backlogRows(a);
    expect(r).toMatchObject({ name: 'Workflows one', items: ['In review', 'In progress > In test'], issueTypes: ['Story', 'Task', 'Bug'] });
    const cells = fixBacklogCsv(a).slice(CSV_BOM.length).split('\r\n')[1]!;
    expect(cells).toContain('"Workflows one","cfg-f1","In review; In progress > In test","Story; Task; Bug","2"');
    // No name stored: the cell is empty.
    expect(backlogRows({ ...a, thingNames: [] })[0]!.name).toBe('');
    expect(backlogRows({ ...a, thingNames: undefined })[0]!.name).toBe('');
  });

  it('S2: gives each site warning a row of the thing site, helping every project that is not set aside', () => {
    const a = base({
      projects: [project('p1', 'AAA', 'A'), project('p2', 'BBB', 'B', 'incompatible'), project('p3', 'CCC', 'C', 'not-assessed', null), project('p4', 'DDD', 'D', 'conformant', 'f9'), project('p5', 'EEE', 'E', 'mappable', null)],
      warnings: [{ code: 'duplicate-field-name', text: 'Two fields share a name.' }],
      targets: [target(0, 'p1')],
    });
    const rows = backlogRows(a);
    expect(rows.map((r) => [r.rank, r.kind, r.externalId, r.projects.map((p) => p.key)])).toEqual([[1, 'site', 'site', ['AAA', 'DDD', 'EEE']], [2, 'workflow-scheme', 'ws1', ['AAA']]]);
    expect(rows[0]).toMatchObject({ items: ['duplicate-field-name'], issueTypes: [], fixes: ['Two fields share a name.'], configurations: [] });
    expect(fixBacklogCsv(a)).toContain('"1","site","site","","","duplicate-field-name","","1","Two fields share a name.","3","AAA; DDD; EEE","A; D; E"');
  });

  it('S2: two site warnings are two fixes of the one row for the site, and no row when every project is set aside', () => {
    const a = base({ warnings: [{ code: 'one', text: 'First.' }, { code: 'two', text: 'Second.' }], gaps: [], targets: [] });
    expect(backlogRows(a).map((r) => [r.externalId, r.items, r.fixes])).toEqual([['site', ['one', 'two'], ['First.', 'Second.']]]);
    expect(backlogRows({ ...a, projects: [project('p1', 'AAA', 'A', 'incompatible')] })).toEqual([]);
  });

  it('counts the projects it names', () => {
    const rows = fixBacklogCsv(base()).slice(CSV_BOM.length).split('\r\n')[1]!;
    expect(rows).toContain('"2","AAA; BBB","Alpha; Beta"');
  });
});

describe('the gap report', () => {
  it('has one row for each configuration and gap, in the scan\'s order within a configuration', () => {
    const a = base({ gaps: [gap(0, { item: 'one' }), gap(1, { item: 'two' }), gap(2, { item: 'three' })] });
    expect(gapRows(a).map((r) => r[4])).toEqual(['one', 'two', 'three']);
  });

  it('puts the configuration with most projects first, and names the things to change by the first project that uses them', () => {
    const a = base({
      projects: [project('p1', 'AAA', 'A', 'remediable', 'f1'), project('p2', 'BBB', 'B', 'remediable', 'f2'), project('p3', 'CCC', 'C', 'remediable', 'f2'), project('p4', 'DDD', 'D', 'incompatible', 'f1')],
      configurations: [{ fingerprint: 'f1', shortId: 'cfg-f1', class: 'remediable' }, { fingerprint: 'f2', shortId: 'cfg-f2', class: 'remediable' }],
      gaps: [gap(0), gap(1, { fingerprint: 'f2' })],
      targets: [target(0, 'p1', 'workflow-scheme', 'w'), target(0, 'p4', 'workflow-scheme', 'w'), target(1, 'p3', 'workflow-scheme', 'late'), target(1, 'p2', 'workflow-scheme', 'early')],
    });
    const rows = gapRows(a);
    expect(rows.map((r) => r[0])).toEqual(['cfg-f2', 'cfg-f1']);
    expect(rows[0]![8]).toBe('workflow-scheme early; workflow-scheme late');
    // The set-aside project is not counted or named.
    expect(rows[1]!.slice(9)).toEqual(['1', 'AAA', 'A']);
  });

  it('S4: leaves a Not assessed project, as well as an Incompatible one, out of the projects of a gap with things to change', () => {
    const a = base({
      projects: [project('p1', 'AAA', 'A'), project('p2', 'BBB', 'B', 'not-assessed'), project('p3', 'CCC', 'C', 'incompatible'), project('p4', 'DDD', 'D', 'mappable')],
      targets: [target(0, 'p1'), target(0, 'p2'), target(0, 'p3'), target(0, 'p4')],
    });
    expect(gapRows(a)[0]!.slice(8)).toEqual(['workflow-scheme ws1', '2', 'AAA; DDD', 'A; D']);
    // A gap that a map settles, too.
    const settled = base({ projects: a.projects, gaps: [gap(0, { kind: 'absorbed' })], targets: [] });
    expect(gapRows(settled)[0]!.slice(9)).toEqual(['2', 'AAA; DDD', 'A; D']);
  });

  it('M2: shows a gap that is not absorbed and has no thing as "no thing found", not as a settled one', () => {
    const a = base({ gaps: [gap(0, { kind: 'missing' }), gap(1, { kind: 'absorbed' })], targets: [] });
    const rows = gapRows(a);
    expect(rows[0]![8]).toBe(NO_THING);
    expect(rows[0]!.slice(9)).toEqual(['2', 'AAA; BBB', 'Alpha; Beta']);
    expect(rows[1]![8]).toBe('');
  });

  it('M3 and M5: a site warning has 0 projects, and its thing is site', () => {
    const rows = gapRows(base({ warnings: [{ code: 'w', text: 't' }] }));
    expect(rows[0]!.slice(8)).toEqual(['site', '0', '', '']);
  });

  it('names the projects of the configuration, not set aside, for a gap that a map settles', () => {
    const a = base({ gaps: [gap(0, { kind: 'absorbed' })], targets: [], projects: [project('p1', 'AAA', 'A'), project('p2', 'BBB', 'B', 'incompatible')] });
    expect(gapRows(a)[0]!.slice(8)).toEqual(['', '1', 'AAA', 'A']);
  });

  it('puts site warnings first and usage gaps last, each usage gap with its own project and configuration', () => {
    const a = base({
      warnings: [{ code: 'duplicate-field-name', text: 'Two.' }],
      gaps: [gap(0), gap(1, { fingerprint: null, projectId: 'p2', dimension: 'usage', kind: 'low-usage', item: 'Pod', found: ['0 of 100'] })],
    });
    const rows = gapRows(a);
    expect(rows.map((r) => r[3])).toEqual(['warning', 'missing', 'low-usage']);
    expect(rows[0]!.slice(0, 3)).toEqual(['', '', 'site']);
    expect(rows[2]!.slice(0, 2)).toEqual(['cfg-f1', 'remediable']);
    expect(rows[2]!.slice(9)).toEqual(['1', 'BBB', 'Beta']);
  });
});
