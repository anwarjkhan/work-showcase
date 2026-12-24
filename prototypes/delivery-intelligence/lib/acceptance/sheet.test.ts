/**
 * The acceptance sheet (packet 15, 6.4, H01 to H11). The page is read back with `readSheet` (test-sheet.ts), which
 * reads only the tables `renderSheet` makes and undoes the five escapes. Every value is made up, and every file these
 * tests write is in a temp folder outside the repository.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, onTestFinished } from 'vitest';
import { gitRoot } from './paths';
import { DEFERRED_REASONS } from './rules';
import { CSP, DO_NOT_SIGN, EXCEPTION_WORDS, NONE_FOUND_SUMMARY, jiraSiteUrl, parseOutput, renderSheet, RESULT_WORDS, SheetRefusal, sheetFileName, SIGN_OFF, SIGNERS, STEPS, TEXT_FORMAT } from './sheet';
import { cell, deferredOutput, elements, faultyOutput, parseHtml, passingOutput, readSheet, reviewValues, SHA, summaryValue, textOf, valueOf, type Sheet } from './test-sheet';
import type { AcceptanceOutput, Result } from './types';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const ROOT = gitRoot(APP) ?? APP;
const outside = mkdtempSync(path.join(tmpdir(), 'di-accept-sheet-'));
afterAll(() => rmSync(outside, { recursive: true, force: true }));

const render = (o: AcceptanceOutput, site: string | null = null) => renderSheet(o, { jsonSha256: SHA, jiraSiteUrl: site });
const read = (o: AcceptanceOutput, site: string | null = null): Sheet => readSheet(render(o, site));
const SECTION_OF: Record<string, string> = {
  counts: 'counts',
  fields: 'differences',
  leftOut: 'leftOut',
  changedSince: 'changedSince',
  notChecked: 'notChecked',
  notApplicable: 'notApplicable',
  deferred: 'deferred',
  forReview: 'forReview',
};

/** Read back, every figure and row of `o` equals the JSON: loops over the JSON, its keys and its rows. */
function expectSheetEqualsJson(o: AcceptanceOutput, sheet: Sheet) {
  for (const [key, json] of Object.entries(o) as Array<[keyof AcceptanceOutput, unknown]>) {
    switch (key) {
      case 'format':
        expect(json).toBe(1);
        break;
      case 'result':
        expect(valueOf(summaryValue(sheet, 'result.json'))).toBe(json);
        expect(textOf(summaryValue(sheet, 'result'))).toBe(RESULT_WORDS[o.result].summary);
        break;
      case 'checkedAt':
      case 'seed':
      case 'extractId':
      case 'projects':
        expect(valueOf(summaryValue(sheet, key)), key).toEqual(json);
        break;
      case 'syncRunIds':
        o.syncRunIds.forEach((run, i) => {
          for (const [f, v] of Object.entries(run)) expect(valueOf(summaryValue(sheet, `syncRunIds.${i}.${f}`))).toBe(v);
        });
        break;
      case 'totals':
        for (const [f, v] of Object.entries(o.totals)) expect(valueOf(summaryValue(sheet, `totals.${f}`)), f).toBe(v);
        break;
      case 'counts':
      case 'fields':
      case 'leftOut':
      case 'changedSince':
      case 'notChecked':
      case 'notApplicable':
      case 'deferred':
      case 'forReview': {
        const table = sheet.tables.get(SECTION_OF[key]!)!;
        const rows = json as Array<Record<string, unknown>>;
        rows.forEach((row, i) => {
          expect(textOf(table.rowNodes[i]!.children[0] as never)).toBe(`Row ${i + 1}`);
          for (const [f, v] of Object.entries(row)) {
            const c = cell(table, i, f);
            if (key === 'forReview' && f === 'values') expect(reviewValues(c), `${key}[${i}].${f}`).toEqual(v);
            else expect(valueOf(c), `${key}[${i}].${f}`).toEqual(v);
          }
        });
        // The count differences follow the field differences.
        const extra = key === 'fields' ? o.counts.filter((c) => c.state === 'different') : [];
        extra.forEach((c, j) => {
          const i = rows.length + j;
          expect(valueOf(cell(table, i, 'record'))).toBe('count');
          expect(valueOf(cell(table, i, 'key'))).toBe(c.what);
          expect(valueOf(cell(table, i, 'field'))).toBe('ids');
          expect(valueOf(cell(table, i, 'source'))).toEqual(c.missing);
          expect(valueOf(cell(table, i, 'database'))).toEqual(c.extra);
          expect(valueOf(cell(table, i, 'state'))).toBe(c.state);
        });
        const n = rows.length + extra.length;
        expect(table.rows.length).toBe(Math.max(n, 1));
        expect(textOf(summaryValue(sheet, `rows.${table.id}`))).toBe(n ? `${n} ${n === 1 ? 'row' : 'rows'}` : NONE_FOUND_SUMMARY);
        if (key === 'fields') expect(n).toBe(o.totals.different);
        break;
      }
      default:
        throw new Error(`H01 does not know the key ${String(key)}: add it to the sheet and to this test`);
    }
  }
}

describe('the sheet holds the JSON', () => {
  it('H01 read back, every figure and row equals the JSON, for an output with faults of every kind', () => {
    const o = faultyOutput();
    for (const k of ['counts', 'fields', 'leftOut', 'changedSince', 'notChecked', 'notApplicable', 'deferred', 'forReview'] as const) expect(o[k].length, k).toBeGreaterThan(0);
    expect(o.counts.some((c) => c.state === 'different')).toBe(true);
    expectSheetEqualsJson(o, read(o));
  });

  it('H01 also for a pass, a pass with exceptions, and the sample shape of the 15.1 build report', () => {
    for (const o of [passingOutput(), deferredOutput()]) expectSheetEqualsJson(o, read(o));
  });

  it('H01 the page is read back through parseOutput too: the JSON text gives the same sheet', () => {
    const o = faultyOutput();
    expect(render(parseOutput(JSON.stringify(o, null, 2)))).toBe(render(o));
  });
});

describe('the result in words', () => {
  const outputs: Record<Result, () => AcceptanceOutput> = {
    pass: passingOutput,
    'pass with exceptions': deferredOutput,
    fail: faultyOutput,
    'run the sync and try again': () => ({ ...faultyOutput(), result: 'run the sync and try again' }),
  };

  it('H02 each of the four results has its own words, on the Summary and in every footer', () => {
    expect(Object.keys(RESULT_WORDS).sort()).toEqual(['fail', 'pass', 'pass with exceptions', 'run the sync and try again']);
    expect(new Set(Object.values(RESULT_WORDS).map((w) => w.short)).size).toBe(4);
    expect(new Set(Object.values(RESULT_WORDS).map((w) => w.summary)).size).toBe(4);
    for (const [result, make] of Object.entries(outputs) as Array<[Result, () => AcceptanceOutput]>) {
      const sheet = read(parseOutput(JSON.stringify(make())));
      expect(textOf(summaryValue(sheet, 'result'))).toBe(RESULT_WORDS[result].summary);
      for (const t of sheet.tables.values()) expect(textOf(elements(t.footer, 'span').find((s) => s.attrs.class === 'f-result')!)).toBe(RESULT_WORDS[result].short);
    }
  });

  it('H02 only pass reads like a pass, and a failure cannot look like one', () => {
    expect(RESULT_WORDS.pass.short).toBe('Passed');
    expect(RESULT_WORDS['pass with exceptions'].short).toMatch(/^Passed with exceptions$/);
    expect(RESULT_WORDS['pass with exceptions'].summary).toMatch(/^Passed with exceptions:/);
    for (const r of ['fail', 'run the sync and try again'] as const) {
      for (const words of Object.values(RESULT_WORDS[r])) expect(words).not.toMatch(/pass|accept|match|success|\bok\b|green/i);
    }
    // The page of a failure carries no pass words anywhere in its result cells or footers.
    const html = render(faultyOutput());
    expect(html).not.toMatch(/Passed/);
    const sheet = readSheet(html);
    expect(summaryValue(sheet, 'result').children.some((c) => typeof c !== 'string' && /result-fail/.test(c.attrs.class ?? ''))).toBe(true);
  });

  it('H02 a JSON that says pass while its rows hold a failure is refused, so a failure is never printed as a pass', () => {
    expect(() => parseOutput(JSON.stringify({ ...faultyOutput(), result: 'pass' }))).toThrow(SheetRefusal);
    expect(() => parseOutput(JSON.stringify({ ...faultyOutput(), result: 'pass with exceptions' }))).toThrow(SheetRefusal);
    expect(() => parseOutput(JSON.stringify({ ...passingOutput(), result: 'pass with exceptions' }))).toThrow(/pass with exceptions/);
    expect(() => parseOutput(JSON.stringify({ ...passingOutput(), notChecked: [{ what: 'x', reason: 'y' }] }))).toThrow(/is pass/);
  });
});

describe('empty sections', () => {
  it('H03 with no differences the section says None found, and the Summary says so', () => {
    const sheet = read(passingOutput());
    for (const id of ['differences', 'leftOut', 'notChecked', 'deferred', 'changedSince']) {
      const t = sheet.tables.get(id)!;
      expect(t.rows).toHaveLength(1);
      expect(textOf(t.rowNodes[0]!)).toBe('Row 1None found');
      expect(textOf(summaryValue(sheet, `rows.${id}`))).toBe(NONE_FOUND_SUMMARY);
      // Never a bare row count beside "None found", which could be read as one item found (review 15.2, S1).
      expect(textOf(summaryValue(sheet, `rows.${id}`))).not.toMatch(/^None found\W+\d+ rows?$/);
    }
  });
});

const CELL_OPEN = /<t[dh](?=[\s>])[^>]*>/g;
function expectEveryCellText(html: string) {
  const cells = html.match(CELL_OPEN) ?? [];
  expect(cells.length).toBeGreaterThan(20);
  for (const c of cells) expect(c.startsWith(`<${c.slice(1, 3)} ${TEXT_FORMAT}`), c).toBe(true);
  // Every cell, the footers' included, carries the format once.
  expect(cells.every((c) => c.split('mso-number-format').length === 2)).toBe(true);
  for (const n of elements(parseHtml(html))) if (n.tag === 'td' || n.tag === 'th') expect(n.attrs.style).toBe("mso-number-format:'\\@'");
}

describe('safe cells', () => {
  it.each([
    ['=', '=1+2'],
    ['+', '+CMD|calc'],
    ['-', '-2+3'],
    ['@', '@SUM(A1:A9)'],
    ['a tab', '\t=1+2'],
    ['a carriage return', '\r=1+2'],
  ])('H04 a title starting with %s is escaped text in a cell with the text format; no cell lacks it', (_name, title) => {
    const o = faultyOutput();
    o.fields[0] = { ...o.fields[0]!, source: title, database: `${title}"<&>'` };
    o.forReview[0]!.values[1] = { field: 'title', value: title };
    o.leftOut[0] = { key: title, reason: title };
    const html = render(o);
    expectEveryCellText(html);
    const sheet = readSheet(html);
    const d = sheet.tables.get('differences')!;
    expect(valueOf(cell(d, 0, 'source'))).toBe(title);
    expect(valueOf(cell(d, 0, 'database'))).toBe(`${title}"<&>'`);
    expect(cell(d, 0, 'source').attrs.style).toBe("mso-number-format:'\\@'");
    expect(html).toContain(`${title.replace(/</g, '&lt;')}&quot;&lt;&amp;&gt;&#39;`);
    expect(reviewValues(cell(sheet.tables.get('forReview')!, 0, 'values'))[1]).toEqual({ field: 'title', value: title });
  });

  it('H04 the text format is exactly the one in the packet', () => {
    expect(TEXT_FORMAT).toBe(`style="mso-number-format:'\\@'"`);
    expect(TEXT_FORMAT).toContain(String.raw`'\@'`);
  });

  it('H06 a 300-character title, <script>, an attribute break-out and emoji are shown as they are; no script, the CSP', () => {
    const long = 'L'.repeat(150) + ' ' + 'ü'.repeat(149);
    const nasty = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "'><svg onload=alert(1)>", '🙂 ✅ 👩🏽‍💻 中文', long, '</td></tr></table><script>x</script>', '&amp; &lt;'];
    const o = faultyOutput();
    o.fields = nasty.map((v, i) => ({ record: 'workItem', key: `DEMO-${100 + i}`, field: 'summary', source: v, database: v, state: 'different' as const }));
    o.forReview[0]!.values = nasty.map((v, i) => ({ field: `f${i}`, value: v }));
    o.notChecked[0] = { what: nasty[0]!, reason: nasty[1]! };
    o.totals.different = o.fields.length + o.counts.filter((c) => c.state === 'different').length;
    const html = render(parseOutput(JSON.stringify(o)));
    expect(long).toHaveLength(300);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<(img|svg|iframe|object|embed|link|form|input|textarea|select|button|base)\b/i);
    expect(html).not.toMatch(/@import|url\(/i);
    // Only the elements and attributes the writer makes: no handler, no source, nothing editable.
    const TAGS = new Set(['html', 'head', 'meta', 'title', 'style', 'body', 'table', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'span', 'a']);
    const ATTRS = new Set(['lang', 'charset', 'http-equiv', 'content', 'name', 'style', 'class', 'id', 'colspan', 'data-key', 'href']);
    for (const el of elements(parseHtml(html))) {
      expect(TAGS.has(el.tag), el.tag).toBe(true);
      for (const a of Object.keys(el.attrs)) expect(ATTRS.has(a), a).toBe(true);
    }
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'">`);
    expect(CSP).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src 'none'");
    expect(html).toMatch(/overflow-wrap: anywhere/);
    const sheet = readSheet(html);
    const d = sheet.tables.get('differences')!;
    nasty.forEach((v, i) => {
      expect(valueOf(cell(d, i, 'source'))).toBe(v);
      expect(valueOf(cell(d, i, 'database'))).toBe(v);
    });
    expect(reviewValues(cell(sheet.tables.get('forReview')!, 0, 'values')).map((x) => x.value)).toEqual(nasty);
    expectEveryCellText(html);
  });

  it('H06 escapeHtml is the only way text gets in: the five characters are escaped, and the reader refuses any other escape', async () => {
    const { escapeHtml } = await import('./sheet');
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
    expect(escapeHtml('plain 🙂')).toBe('plain 🙂');
    expect(() => readSheet(render(faultyOutput()).replace('Ledger export service', '&#60;'))).toThrow(/escape the writer does not make/);
  });

  it('renderSheet is pure: sheet.ts imports no Node module, so it can read and write no file', () => {
    const source = readFileSync(path.join(APP, 'lib', 'acceptance', 'sheet.ts'), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['./rules', './types']);
    expect(source).not.toMatch(/\brequire\(|import\(|process\./);
  });
});

describe('the JSON is checked first', () => {
  const ok = () => JSON.parse(JSON.stringify(faultyOutput())) as Record<string, unknown>;
  const refused = (data: unknown, why: RegExp) => expect(() => parseOutput(typeof data === 'string' ? data : JSON.stringify(data))).toThrow(why);

  it('H05 refuses an unknown format', () => {
    refused({ ...ok(), format: 2 }, /format is not 1/);
    refused({ ...ok(), format: '1' }, /format is not 1/);
  });

  it('H05 refuses a missing key, for every key, at every level', () => {
    for (const key of Object.keys(ok())) {
      const o = ok();
      delete o[key];
      refused(o, new RegExp(`output\\.${key} is missing`));
    }
    const nested = ok() as unknown as AcceptanceOutput;
    delete (nested.counts[1] as Partial<AcceptanceOutput['counts'][number]>).missing;
    refused(nested, /output\.counts\[1\]\.missing is missing/);
    const review = ok() as unknown as AcceptanceOutput;
    delete (review.forReview[0]!.values[0] as Partial<{ value: unknown }>).value;
    refused(review, /output\.forReview\[0\]\.values\[0\]\.value is missing/);
    const totals = ok() as unknown as AcceptanceOutput;
    delete (totals.totals as Partial<AcceptanceOutput['totals']>).fieldsCompared;
    refused(totals, /output\.totals\.fieldsCompared is missing/);
  });

  it('H05 refuses totals that do not match the rows', () => {
    const o = ok() as unknown as AcceptanceOutput;
    o.totals.different += 1;
    refused(o, /totals\.different does not match the rows/);
    const p = ok() as unknown as AcceptanceOutput;
    p.fields.pop();
    refused(p, /totals\.different does not match the rows/);
    const q = ok() as unknown as AcceptanceOutput;
    q.counts[1]!.missing = [];
    q.counts[1]!.extra = [];
    refused(q, /counts\[1\]\.state does not agree/);
  });

  it('H05 refuses other faults: unknown keys, wrong types, a deferred reason not in the list or with other words, a bad time or extract id, not JSON', () => {
    refused({ ...ok(), extra: 1 }, /output\.extra is not a key of format 1/);
    refused({ ...ok(), result: 'passed' }, /output\.result is not one of/);
    refused({ ...ok(), counts: 'none' }, /output\.counts is not a list/);
    const n = ok() as unknown as AcceptanceOutput;
    (n.counts[0] as { source: unknown }).source = -1;
    refused(n, /counts\[0\]\.source is not a whole number/);
    const v = ok() as unknown as AcceptanceOutput;
    (v.fields[0] as { source: unknown }).source = { nested: true };
    refused(v, /fields\[0\]\.source is not a value/);
    const d = ok() as unknown as AcceptanceOutput;
    (d.deferred[0] as { reason: string }).reason = 'owner-jira';
    refused(d, /deferred\[0\]\.reason is not one of/);
    refused({ ...ok(), checkedAt: '24 December 2026' }, /checkedAt is not a UTC time/);
    refused({ ...ok(), checkedAt: '2026-02-31T00:00:00Z' }, /checkedAt is not a UTC time/);
    refused({ ...ok(), checkedAt: '2026-12-24T24:00:00Z' }, /checkedAt is not a UTC time/);
    refused({ ...ok(), checkedAt: '2026-12-24T23:60:00Z' }, /checkedAt is not a UTC time/);
    expect(() => parseOutput(JSON.stringify({ ...ok(), checkedAt: '2028-02-29T23:59:59Z' }))).not.toThrow();
    refused({ ...ok(), extractId: '../pts' }, /extractId cannot be used in a file name/);
    refused('{"format": 1,', /not JSON/);
    refused('[]', /output is not an object/);
  });

  it('H05 the refusal names the key, never the value', () => {
    const o = ok() as unknown as AcceptanceOutput;
    (o.fields[0] as { source: unknown }).source = { secret: 'DEMO-SECRET-VALUE' };
    expect(() => parseOutput(JSON.stringify(o))).toThrow(SheetRefusal);
    try {
      parseOutput(JSON.stringify(o));
    } catch (e) {
      expect((e as Error).message).not.toMatch(/SECRET/);
    }
  });

  it('the file name is acceptance-<extractId>-<checkedAt as yyyyMMddTHHmmssZ>.html', () => {
    expect(sheetFileName(faultyOutput())).toBe('acceptance-pts-20261127-0900-20261224T065459Z.html');
    expect(sheetFileName({ extractId: 'x', checkedAt: '2027-01-02T03:04:05Z' })).toBe('acceptance-x-20270102T030405Z.html');
  });
});

describe('boxes to fill in by hand', () => {
  it('H08 decision, name, date, signature, Matches?, Comment and Agreed action cells are blank', () => {
    const o = faultyOutput();
    const sheet = read(o);
    const summary = sheet.tables.get('summary')!;
    const signRows = summary.rowNodes.filter((tr) => tr.attrs['data-key']?.startsWith('sign.'));
    expect(signRows).toHaveLength(SIGNERS.length * SIGN_OFF.length);
    const labels = signRows.map((tr) => textOf(tr.children[1] as never));
    for (const who of SIGNERS) for (const what of SIGN_OFF) expect(labels).toContain(`${who}: ${what}`);
    for (const tr of signRows) {
      const box = tr.children[2] as never as { attrs: Record<string, string>; children: unknown[] };
      expect(box.attrs.class).toBe('box');
      expect(box.children).toEqual([]);
    }
    const d = sheet.tables.get('differences')!;
    for (let i = 0; i < d.rows.length; i++) expect(cell(d, i, 'agreedAction').children).toEqual([]);
    const r = sheet.tables.get('forReview')!;
    for (let i = 0; i < r.rows.length; i++) {
      expect(cell(r, i, 'matches').children).toEqual([]);
      expect(cell(r, i, 'comment').children).toEqual([]);
    }
    // Every box on the page is empty, and the CSS makes it at least 12 mm high.
    const boxes = elements(sheet.root, 'td').filter((t) => /^box/.test(t.attrs.class ?? ''));
    expect(boxes.length).toBe(signRows.length + d.rows.length + 2 * r.rows.length);
    for (const b of boxes) expect(b.children).toEqual([]);
    const html = render(o);
    expect(html).toMatch(/td\.box \{ height: 12mm;/);
    expect(html).toMatch(/td\.box-narrow \{ height: 12mm;/);
  });
});

describe('a check that stopped', () => {
  it('run the sync and try again: no sign-off boxes, one Do not sign row; the other three results keep sign-off', () => {
    const stopped = read(parseOutput(JSON.stringify({ ...faultyOutput(), result: 'run the sync and try again' })));
    const rows = stopped.tables.get('summary')!.rowNodes;
    expect(rows.filter((tr) => tr.attrs['data-key']?.startsWith('sign.'))).toHaveLength(1);
    expect(textOf(summaryValue(stopped, 'sign.none'))).toBe(DO_NOT_SIGN);
    expect(DO_NOT_SIGN).toBe('Do not sign: the check did not compare the data. Run the sync and the check again.');
    const labels = rows.map((tr) => textOf(tr.children[1] as never));
    expect(labels.some((l) => /Decision|Signature|: Name|: Date/.test(l))).toBe(false);
    expect(elements(stopped.tables.get('summary')!.node, 'td').filter((td) => td.attrs.class === 'box')).toEqual([]);
    // The other sections are all still there.
    expect([...stopped.tables.keys()]).toHaveLength(9);
    for (const make of [passingOutput, deferredOutput, faultyOutput]) {
      const sheet = read(make());
      expect(() => summaryValue(sheet, 'sign.none')).toThrow(/no row/);
      expect(sheet.tables.get('summary')!.rowNodes.filter((tr) => tr.attrs['data-key']?.startsWith('sign.'))).toHaveLength(SIGNERS.length * SIGN_OFF.length);
      expect(render(make())).not.toContain('Do not sign');
    }
  });

  it('renderSheet refuses a result outside the four with a SheetRefusal', () => {
    expect(() => render({ ...faultyOutput(), result: 'passed' as Result })).toThrow(SheetRefusal);
  });
});

describe('links to Jira', () => {
  it('H09 JIRA_SITE_URL: unset gives no link; http://x and a path are refused; https://jira.example.com links', () => {
    expect(jiraSiteUrl(undefined)).toBeNull();
    expect(jiraSiteUrl('')).toBeNull();
    for (const bad of ['http://x', 'https://x.example/path', 'https://x.example/', 'https://jira.example.com:8443', 'https://x', 'https://Jira.example.com', 'https://jira.example.com?x=1', ' https://jira.example.com', 'javascript:alert(1)'])
      expect(() => jiraSiteUrl(bad), bad).toThrow(SheetRefusal);
    expect(jiraSiteUrl('https://jira.example.com')).toBe('https://jira.example.com');
    expect(() => renderSheet(faultyOutput(), { jsonSha256: SHA, jiraSiteUrl: 'http://x' })).toThrow(SheetRefusal);
  });

  it('H09 with no site the sheet prints the key and "open it in Jira", and holds no link', () => {
    const sheet = read(faultyOutput());
    expect(elements(sheet.root, 'a')).toEqual([]);
    expect(textOf(cell(sheet.tables.get('forReview')!, 0, 'where'))).toBe('DEMO-3: open it in Jira');
  });

  it('H09 with a site, a key of the pattern links to <site>/browse/<key>; a key javascript:x gets no link', () => {
    const o = faultyOutput();
    o.forReview[1]!.key = 'javascript:x';
    const sheet = read(o, 'https://jira.example.com');
    const r = sheet.tables.get('forReview')!;
    const links = elements(sheet.root, 'a');
    expect(links.map((a) => a.attrs.href)).toEqual(['https://jira.example.com/browse/DEMO-3', 'https://jira.example.com/browse/PAY-12']);
    expect(elements(cell(r, 0, 'where'), 'a')[0]!.attrs.href).toBe('https://jira.example.com/browse/DEMO-3');
    expect(elements(cell(r, 1, 'where'), 'a')).toEqual([]);
    expect(textOf(cell(r, 1, 'where'))).toBe('javascript:x: open it in Jira');
    for (const key of ['demo-3', 'D-1', 'DEMO-0', 'DEMO-01', 'ABCDEFGHIJK-1', 'DEMO-3/../x', 'DEMO-3 ']) {
      const p = faultyOutput();
      p.forReview[0]!.key = key;
      expect(elements(read(p, 'https://jira.example.com').tables.get('forReview')!.rows[0]![3]!, 'a'), key).toEqual([]);
    }
  });
});

describe('every printed page can be matched to its output', () => {
  it('H10 every table has the same tfoot, with the result, the run ids and the first 12 characters of the hash given', () => {
    const o = faultyOutput();
    const html = render(o);
    const sheet = readSheet(html);
    expect([...sheet.tables.keys()]).toEqual(['summary', 'counts', 'differences', 'leftOut', 'notChecked', 'deferred', 'notApplicable', 'changedSince', 'forReview']);
    const tables = elements(sheet.root, 'table');
    expect(tables).toHaveLength(9);
    const footers = new Set<string>();
    for (const t of tables) {
      const tfoots = elements(t, 'tfoot');
      expect(tfoots).toHaveLength(1);
      const text = textOf(tfoots[0]!);
      expect(text).toContain(RESULT_WORDS.fail.short);
      for (const r of o.syncRunIds) expect(text).toContain(r.runId);
      expect(text).toContain(SHA.slice(0, 12));
      expect(text).not.toContain(SHA.slice(0, 13));
      expect(elements(tfoots[0]!, 'tr')).toHaveLength(1);
      footers.add(text);
    }
    expect(footers.size).toBe(1);
    // Another hash gives another footer: it is the one passed in.
    const other = 'f'.repeat(64);
    expect(renderSheet(o, { jsonSha256: other })).toContain('JSON SHA-256 <span class="f-hash">ffffffffffff</span>');
    expect(() => renderSheet(o, { jsonSha256: 'abc' })).toThrow(/64 lower-case hex/);
  });

  it('H10 the CSS repeats headers and footers, starts each section on a new page and keeps rows whole', () => {
    const html = render(faultyOutput());
    expect(html).toContain('tfoot { display: table-footer-group; }');
    expect(html).toContain('thead { display: table-header-group; }');
    expect(html).toContain('tr { break-inside: avoid;');
    expect(html).toContain('table.new-page { break-before: page;');
    const sheet = readSheet(html);
    for (const t of sheet.tables.values()) expect(t.node.attrs.class).toBe(t.id === 'summary' ? 'section' : 'section new-page');
  });

  it('H10 no content sits outside a table, and every row has a row number', () => {
    const sheet = read(faultyOutput());
    for (const c of sheet.body.children) {
      if (typeof c === 'string') expect(c.trim()).toBe('');
      else expect(c.tag).toBe('table');
    }
    for (const t of sheet.tables.values()) {
      t.rowNodes.forEach((tr, i) => {
        const first = tr.children[0] as never as { tag: string; attrs: Record<string, string> };
        expect(first.tag).toBe('th');
        expect(first.attrs.class).toBe('row-no');
        expect(textOf(first as never)).toBe(`Row ${i + 1}`);
      });
      expect(t.rowNodes.length).toBeGreaterThan(0);
    }
  });
});

describe('deferred items', () => {
  it('H11 a Deferred heading, with what, why and until for each, and the Summary sentence for deferred items', () => {
    const o = deferredOutput();
    const sheet = read(parseOutput(JSON.stringify(o)));
    const t = sheet.tables.get('deferred')!;
    expect(t.title).toBe('Deferred');
    expect(t.keys).toEqual(['what', 'reason', 'why', 'until']);
    expect(o.deferred.length).toBeGreaterThan(1);
    o.deferred.forEach((d, i) => {
      expect(valueOf(cell(t, i, 'what'))).toBe(d.what);
      expect(valueOf(cell(t, i, 'why'))).toBe(DEFERRED_REASONS[d.reason].why);
      expect(valueOf(cell(t, i, 'until'))).toBe(DEFERRED_REASONS[d.reason].until);
    });
    expect(textOf(summaryValue(sheet, 'because.deferred'))).toBe('Passed with exceptions: some checks cannot be made yet. See Deferred.');
    expect(EXCEPTION_WORDS.deferred).toBe('Passed with exceptions: some checks cannot be made yet. See Deferred.');
    // Not on a failure, which has deferred items too but is no pass.
    expect(() => summaryValue(read(faultyOutput()), 'because.deferred')).toThrow(/no row/);
  });

  it('H11 a deferred item is printed with the JSON\'s own why and until, so an older JSON can still be printed; only the reason id is checked', () => {
    const o = deferredOutput();
    o.deferred[0] = { ...o.deferred[0]!, why: 'Older words for why.', until: 'Older words for until.' };
    const t = read(parseOutput(JSON.stringify(o))).tables.get('deferred')!;
    expect(valueOf(cell(t, 0, 'why'))).toBe('Older words for why.');
    expect(valueOf(cell(t, 0, 'until'))).toBe('Older words for until.');
    o.deferred.forEach((d, i) => expect(valueOf(cell(t, i, 'until'))).toBe(d.until));
    const bad = deferredOutput();
    (bad.deferred[0] as { reason: string }).reason = 'owner-jira';
    expect(() => parseOutput(JSON.stringify(bad))).toThrow(/deferred\[0\]\.reason is not one of/);
  });

  it('the Summary prints the steps of 6.1 and the counts of every section', () => {
    const sheet = read(faultyOutput());
    STEPS.forEach((s, i) => expect(textOf(summaryValue(sheet, `step.${i + 1}`))).toBe(s));
    expect(STEPS).toHaveLength(5);
  });
});

// The command: npm run accept:sheet -- --from <json> --out <folder>.
function runSheet(from: string, out: string, env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [path.join(APP, 'scripts', 'accept-sheet.mjs'), '--from', from, '--out', out], {
    cwd: outside,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', ...env },
    timeout: 60_000,
  });
}
let n = 0;
function fresh(o: unknown = faultyOutput()) {
  const dir = path.join(outside, `case-${++n}`);
  mkdirSync(dir);
  const json = path.join(dir, 'check.json');
  writeFileSync(json, typeof o === 'string' ? o : JSON.stringify(o, null, 2) + '\n');
  const out = path.join(dir, 'out');
  mkdirSync(out);
  return { json, out };
}

function withoutSeed() {
  const o: Partial<AcceptanceOutput> = faultyOutput();
  delete o.seed;
  return o;
}

describe('the command', () => {
  it('writes the sheet once, named from the JSON, with the SHA-256 of its bytes', () => {
    const { json, out } = fresh();
    const r = runSheet(json, out);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const files = readdirSync(out);
    expect(files).toEqual(['acceptance-pts-20261127-0900-20261224T065459Z.html']);
    const html = readFileSync(path.join(out, files[0]!), 'utf8');
    const sha = createHash('sha256').update(readFileSync(json)).digest('hex');
    expect(html).toBe(renderSheet(faultyOutput(), { jsonSha256: sha }));
    expect(r.stdout).not.toMatch(/Ledger|DEMO-/);
  }, 60_000);

  it('H05 the command refuses an unknown format, a missing key and wrong totals, and writes nothing', () => {
    const cases: unknown[] = [{ ...faultyOutput(), format: 2 }, withoutSeed(), { ...faultyOutput(), totals: { records: 1, fieldsCompared: 1, different: 0 } }, 'not json'];
    for (const c of cases) {
      const { json, out } = fresh(c);
      const r = runSheet(json, out);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/Nothing was written/);
      expect(readdirSync(out)).toEqual([]);
    }
  }, 120_000);

  it('H07 refuses an --out folder inside the repository, also through a link, and a sheet already there', () => {
    const { json } = fresh();
    const before = readdirSync(APP);
    // Should the guard ever break, the sheet it wrote into the repository is removed again.
    onTestFinished(() => {
      for (const dir of [APP, path.join(APP, 'lib')]) rmSync(path.join(dir, sheetFileName(faultyOutput())), { force: true });
    });
    const inside = runSheet(json, APP);
    expect(inside.status).toBe(1);
    expect(inside.stderr).toMatch(/inside the repository/);
    expect(readdirSync(APP)).toEqual(before);
    const link = path.join(outside, 'link-to-repo');
    symlinkSync(path.join(APP, 'lib'), link, process.platform === 'win32' ? 'junction' : 'dir');
    const linked = runSheet(json, link);
    expect(linked.status).toBe(1);
    expect(linked.stderr).toMatch(/inside the repository/);
    expect(existsSync(path.join(APP, 'lib', sheetFileName(faultyOutput())))).toBe(false);
    if (process.platform === 'win32') {
      const flipped = ROOT.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
      const cased = runSheet(json, flipped);
      expect(cased.status).toBe(1);
      expect(cased.stderr).toMatch(/inside the repository/);
    }
    const { json: j2, out } = fresh();
    expect(runSheet(j2, out).status).toBe(0);
    const file = path.join(out, sheetFileName(faultyOutput()));
    writeFileSync(file, 'the earlier sheet');
    const again = runSheet(j2, out);
    expect(again.status).toBe(1);
    expect(again.stderr).toMatch(/already in the --out folder/);
    expect(readFileSync(file, 'utf8')).toBe('the earlier sheet');
    const missing = runSheet(j2, path.join(outside, 'no-such-folder'));
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/does not exist/);
  }, 120_000);

  it('H09 the command refuses JIRA_SITE_URL=http://x and a path, and links with https://jira.example.com', () => {
    for (const bad of ['http://x', 'https://x.example/path']) {
      const { json, out } = fresh();
      const r = runSheet(json, out, { JIRA_SITE_URL: bad });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/JIRA_SITE_URL/);
      expect(readdirSync(out)).toEqual([]);
    }
    const { json, out } = fresh();
    expect(runSheet(json, out, { JIRA_SITE_URL: 'https://jira.example.com' }).status).toBe(0);
    expect(readFileSync(path.join(out, readdirSync(out)[0]!), 'utf8')).toContain('href="https://jira.example.com/browse/DEMO-3"');
  }, 120_000);

  it('refuses an --out that is a file, saying so', () => {
    const { json, out } = fresh();
    const file = path.join(out, 'a-file');
    writeFileSync(file, 'x');
    const r = runSheet(json, file);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/is a file, not a folder/);
  }, 60_000);

  it.skipIf(process.platform === 'win32')('writes the sheet with mode 600 (POSIX; Windows ignores the mode, as the README says)', () => {
    const { json, out } = fresh();
    expect(runSheet(json, out).status).toBe(0);
    expect(statSync(path.join(out, sheetFileName(faultyOutput()))).mode & 0o777).toBe(0o600);
  }, 60_000);

  it('a sheet that appears after the check is not overwritten: the write itself refuses (wx)', () => {
    const { json, out } = fresh();
    const target = path.join(out, sheetFileName(faultyOutput()));
    writeFileSync(target, 'a sheet written in between');
    // A preload makes the existence checks miss the file, as if it appeared between the check and the write.
    const hide = path.join(outside, `hide-${n}.mjs`);
    writeFileSync(
      hide,
      [
        "import fs from 'node:fs';",
        "import { syncBuiltinESMExports } from 'node:module';",
        `const target = ${JSON.stringify(target)};`,
        'const { existsSync, lstatSync } = fs;',
        'fs.existsSync = (p, ...a) => (String(p) === target ? false : existsSync(p, ...a));',
        "fs.lstatSync = (p, ...a) => { if (String(p) === target) throw Object.assign(new Error('hidden'), { code: 'ENOENT' }); return lstatSync(p, ...a); };",
        'syncBuiltinESMExports();',
      ].join('\n'),
    );
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(hide).href, path.join(APP, 'scripts', 'accept-sheet.mjs'), '--from', json, '--out', out], {
      cwd: outside,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'test' },
      timeout: 60_000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/already in the --out folder/);
    expect(readFileSync(target, 'utf8')).toBe('a sheet written in between');
  }, 60_000);
});
