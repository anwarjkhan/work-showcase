import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PTS_COLUMNS, parseCsv, type CsvColumns, type CsvParseResult, type PtsFile } from './csv';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const ABC: CsvColumns = { required: ['a', 'b', 'c'] };

const parse = (s: string, columns: CsvColumns = ABC): CsvParseResult => parseCsv(enc(s), columns);

function rowsOf(s: string, columns: CsvColumns = ABC) {
  const r = parse(s, columns);
  if (!r.ok) throw new Error(`expected a parse, got: line ${r.error.line}: ${r.error.message}`);
  return r;
}

function errorOf(r: CsvParseResult) {
  if (r.ok) throw new Error('expected a structure error');
  return r.error;
}

describe('parseCsv: well-formed input', () => {
  it('parses a header and rows, with an empty cell as null', () => {
    const r = rowsOf('a,b,c\n1,,3\nx,y,z\n');
    expect(r.rows).toEqual([
      { a: '1', b: null, c: '3' },
      { a: 'x', b: 'y', c: 'z' },
    ]);
    expect(r.lines).toEqual([2, 3]);
    expect(r.unknownColumns).toEqual([]);
  });

  it('keeps a comma inside quotes', () => {
    expect(rowsOf('a,b,c\n"x, y",2,3\n').rows[0]).toEqual({ a: 'x, y', b: '2', c: '3' });
  });

  it('keeps a doubled quote as one quote', () => {
    expect(rowsOf('a,b,c\n"say ""hi""",2,3\n').rows[0]!.a).toBe('say "hi"');
  });

  it('keeps a line break inside quotes, and numbers lines physically', () => {
    const r = rowsOf('a,b,c\n"line1\nline2",2,3\nx,y,z\n');
    expect(r.rows[0]!.a).toBe('line1\nline2');
    expect(r.lines).toEqual([2, 4]);
  });

  it('keeps a CRLF inside quotes exactly as sent', () => {
    expect(rowsOf('a,b,c\r\n"l1\r\nl2",2,3\r\n').rows[0]!.a).toBe('l1\r\nl2');
  });

  it('reads the same rows from CRLF and LF', () => {
    const lf = rowsOf('a,b,c\n1,2,3\n4,5,6\n');
    const crlf = rowsOf('a,b,c\r\n1,2,3\r\n4,5,6\r\n');
    expect(crlf).toEqual(lf);
  });

  it('accepts a missing final line break and a final line break alike', () => {
    expect(rowsOf('a,b,c\n1,2,3')).toEqual(rowsOf('a,b,c\n1,2,3\n'));
    expect(rowsOf('a,b,c\r\n1,2,3')).toEqual(rowsOf('a,b,c\r\n1,2,3\r\n'));
  });

  it('treats a quoted empty cell as null, like an unquoted one', () => {
    expect(rowsOf('a,b,c\n"",2,\n').rows[0]).toEqual({ a: null, b: '2', c: null });
  });

  it('keeps whitespace as sent', () => {
    expect(rowsOf('a,b,c\n  x ,2,3\n').rows[0]!.a).toBe('  x ');
  });

  it('keeps a whitespace-only cell as sent, not null', () => {
    expect(rowsOf('a,b,c\n  ,2,3\n').rows[0]!.a).toBe('  ');
  });

  it('keeps a bare carriage return inside quotes', () => {
    expect(rowsOf('a,b,c\n"x\ry",2,3\n').rows[0]!.a).toBe('x\ry');
  });

  it('counts a quoted CRLF as one line break', () => {
    expect(rowsOf('a,b,c\r\n"x\r\ny",2,3\r\n4,5,6\r\n').lines).toEqual([2, 4]);
  });

  it('lets column order differ from the expected order', () => {
    expect(rowsOf('c,a,b\n3,1,2\n').rows[0]).toEqual({ a: '1', b: '2', c: '3' });
  });

  it('reports an unknown column, keeps its cells, and accepts optional ones', () => {
    const r = rowsOf('a,b,c,theme,extra\n1,2,3,t,e\n', { required: ['a', 'b', 'c'], optional: ['theme'] });
    expect(r.unknownColumns).toEqual(['extra']);
    expect(r.rows[0]).toEqual({ a: '1', b: '2', c: '3', theme: 't', extra: 'e' });
  });

  it('accepts non-ASCII text', () => {
    expect(rowsOf('a,b,c\ncafé,日本,😀\n').rows[0]).toEqual({ a: 'café', b: '日本', c: '😀' });
  });

  it('accepts a header-only file as zero rows', () => {
    const r = rowsOf('a,b,c\n');
    expect(r.rows).toEqual([]);
    expect(rowsOf('a,b,c').rows).toEqual([]);
  });

  it('does not let a header called __proto__ change the row prototype', () => {
    const r = rowsOf('a,b,c,__proto__\n1,2,3,x\n');
    expect(Object.getPrototypeOf(r.rows[0])).toBe(Object.prototype);
    expect(Object.keys(r.rows[0]!)).toContain('__proto__');
  });
});

describe('parseCsv: structure errors', () => {
  it('rejects a byte-order mark', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc('a,b,c\n1,2,3\n')]);
    const e = errorOf(parseCsv(bytes, ABC));
    expect(e.line).toBe(1);
    expect(e.message).toMatch(/byte-order mark/);
  });

  it('rejects invalid UTF-8', () => {
    const bytes = new Uint8Array([...enc('a,b,c\n1,2,'), 0xff, 0xfe, 0x0a]);
    const e = errorOf(parseCsv(bytes, ABC));
    expect(e.message).toMatch(/not valid UTF-8/);
    expect(e.line).toBe(2);
  });

  it('reports the first line that is not valid UTF-8, not line 1', () => {
    // Latin-1 e-acute on line 4, as a Windows-1252 export would send it.
    const bytes = new Uint8Array([...enc('a,b,c\n1,2,3\n4,5,6\ncaf'), 0xe9, ...enc(',8,9\n')]);
    expect(errorOf(parseCsv(bytes, ABC))).toEqual({ line: 4, message: 'file is not valid UTF-8' });
  });

  it('rejects a NUL character outside quotes, naming its line', () => {
    expect(errorOf(parse('a,b,c\n1,2,3\n4,5\u0000,6\n'))).toEqual({ line: 3, message: expect.stringMatching(/NUL/) });
  });

  it('rejects a NUL character inside quotes, naming the line it is on', () => {
    expect(errorOf(parse('a,b,c\n"x\ny\u0000z",2,3\n'))).toEqual({ line: 3, message: expect.stringMatching(/NUL/) });
  });

  it('rejects an empty file', () => {
    const e = errorOf(parseCsv(new Uint8Array(), ABC));
    expect(e).toEqual({ line: 1, message: expect.stringMatching(/empty/) });
  });

  it('rejects an unterminated quote and names the line it opened on', () => {
    const e = errorOf(parse('a,b,c\n1,2,3\n"open,2,3\nx,y,z\n'));
    expect(e.line).toBe(3);
    expect(e.message).toMatch(/unterminated quote/);
  });

  it('rejects a stray quote inside an unquoted field', () => {
    const e = errorOf(parse('a,b,c\n1,Vendor "test,3\n'));
    expect(e.line).toBe(2);
    expect(e.message).toMatch(/stray quote/);
  });

  it('rejects text after a closing quote', () => {
    const e = errorOf(parse('a,b,c\n"x"y,2,3\n'));
    expect(e.line).toBe(2);
    expect(e.message).toMatch(/after the closing quote/);
  });

  it('rejects a space between a closing quote and the next quote', () => {
    const e = errorOf(parse('a,b,c\n"x" "y",2,3\n'));
    expect(e.line).toBe(2);
    expect(e.message).toMatch(/after the closing quote/);
  });

  it('rejects a bare carriage return', () => {
    const e = errorOf(parse('a,b,c\n1,2\r3\n'));
    expect(e.line).toBe(2);
    expect(e.message).toMatch(/carriage return/);
  });

  it('rejects a row with too many cells', () => {
    const e = errorOf(parse('a,b,c\n1,2,3\n1,2,3,4\n'));
    expect(e.line).toBe(3);
    expect(e.message).toMatch(/too many cells: expected 3, found 4/);
  });

  it('rejects a row with too few cells', () => {
    const e = errorOf(parse('a,b,c\n1,2\n'));
    expect(e.line).toBe(2);
    expect(e.message).toMatch(/too few cells: expected 3, found 2/);
  });

  it('rejects a blank line between rows', () => {
    expect(errorOf(parse('a,b,c\n1,2,3\n\n4,5,6\n')).line).toBe(3);
  });

  it('reports the start line of a row that spans lines', () => {
    expect(errorOf(parse('a,b,c\n"x\ny",2\n')).line).toBe(2);
  });

  it('reports a short row after a quoted CRLF at its physical line', () => {
    expect(errorOf(parse('a,b,c\r\n"x\r\ny",2,3\r\n4,5\r\n')).line).toBe(4);
  });

  it('reports a stray quote at the line it is on, not where the row starts', () => {
    expect(errorOf(parse('a,b,c\n"x\ny",2 "q",3\n')).line).toBe(3);
  });

  it('says so when the field that went wrong opened on an earlier line', () => {
    const e = errorOf(parse('a,b,c\n"open,2,3\n1,"x, y",3\n'));
    expect(e.line).toBe(3);
    expect(e.message).toBe('text after the closing quote of a field (the field opened on line 2)');
  });

  it('does not add that note when the field opened on the same line', () => {
    expect(errorOf(parse('a,b,c\n"x"y,2,3\n')).message).toBe('text after the closing quote of a field');
  });

  it('rejects an empty header name, giving its column position', () => {
    expect(errorOf(parse('a,b,c,\n1,2,3,4\n'))).toEqual({ line: 1, message: 'empty header name at column 4' });
    expect(errorOf(parse('a,b,c,,\n1,2,3,4,5\n'))).toEqual({ line: 1, message: 'empty header name at column 4' });
    expect(errorOf(parse(',a,b,c\n1,2,3,4\n')).message).toBe('empty header name at column 1');
  });

  it('rejects a missing required header, naming it', () => {
    const e = errorOf(parse('a,c\n1,3\n'));
    expect(e).toEqual({ line: 1, message: 'missing required header: b' });
  });

  it('names every missing required header', () => {
    expect(errorOf(parse('a\n1\n')).message).toBe('missing required headers: b, c');
  });

  it('rejects a duplicate header', () => {
    const e = errorOf(parse('a,b,a,c\n1,2,3,4\n'));
    expect(e).toEqual({ line: 1, message: 'duplicate header "a"' });
  });

  it('treats header case and spaces as part of the name', () => {
    expect(errorOf(parse('A,b,c\n1,2,3\n')).message).toMatch(/missing required header: a/);
    expect(errorOf(parse('a, b,c\n1,2,3\n')).message).toMatch(/missing required header: b/);
  });

  it('does not throw on odd input', () => {
    for (const s of ['"', '""', ',', '\n', '\r\n', 'a,b,c\n"', '"a,b,c', '\r']) expect(() => parse(s)).not.toThrow();
  });
});

describe('PTS_COLUMNS', () => {
  const files = Object.keys(PTS_COLUMNS) as PtsFile[];

  it('covers the four data files and the manifest, and only theme is optional', () => {
    expect([...files].sort()).toEqual(['investment_request_links.csv', 'investment_requests.csv', 'manifest.csv', 'portfolio_nodes.csv', 'reported_status.csv']);
    const optional = files.flatMap((f) => (PTS_COLUMNS[f].optional ?? []).map((c) => `${f}:${c}`));
    expect(optional).toEqual(['investment_requests.csv:theme']);
  });

  const cases = files.flatMap((f) => PTS_COLUMNS[f].required.map((c) => [f, c] as const));
  it.each(cases)('%s without %s is a structure error naming it', (file, column) => {
    const header = PTS_COLUMNS[file].required.filter((c) => c !== column);
    const text = `${header.join(',')}\n${header.map(() => 'x').join(',')}\n`;
    expect(errorOf(parseCsv(enc(text), PTS_COLUMNS[file]))).toEqual({ line: 1, message: `missing required header: ${column}` });
  });

  it('a file without forecast_end or parent_ref is not read as a column of nulls', () => {
    const noForecast = 'target_type,target_ref,period_end,rag,commentary,reported_by_email,reported_at\nx,x,x,x,x,x,x\n';
    expect(errorOf(parse(noForecast, PTS_COLUMNS['reported_status.csv'])).message).toBe('missing required header: forecast_end');
    const noParent = 'node_ref,level,name,owner_email,planned_start,planned_end\nx,x,x,x,x,x\n';
    expect(errorOf(parse(noParent, PTS_COLUMNS['portfolio_nodes.csv'])).message).toBe('missing required header: parent_ref');
  });

  it('accepts investment_requests.csv without the optional theme column', () => {
    const header = PTS_COLUMNS['investment_requests.csv'].required;
    expect(parse(`${header.join(',')}\n${header.map(() => 'x').join(',')}\n`, PTS_COLUMNS['investment_requests.csv']).ok).toBe(true);
  });
});

describe('parseCsv: sample extracts', () => {
  const FIXTURES = path.join(__dirname, 'fixtures');
  const parseFile = (id: string, file: PtsFile) => parseCsv(fs.readFileSync(path.join(FIXTURES, id, file)), PTS_COLUMNS[file]);
  const filesIn = (id: string) => fs.readdirSync(path.join(FIXTURES, id)).filter((f) => f.endsWith('.csv'));

  it.each(['pts-20261126-1730', 'pts-20261127-0900', 'pts-older', 'pts-mass-delete', 'pts-bad-manifest', 'pts-bad-rows'])(
    '%s: every file parses, with no unknown column, and the row counts match the manifest',
    (id) => {
      const manifest = rowsOf(fs.readFileSync(path.join(FIXTURES, id, 'manifest.csv'), 'utf8'), PTS_COLUMNS['manifest.csv']);
      expect(manifest.rows.length).toBe(filesIn(id).length - 1);
      for (const m of manifest.rows) {
        const r = parseFile(id, m.file as PtsFile);
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        expect(r.unknownColumns).toEqual([]);
        expect(r.rows).toHaveLength(Number(m.row_count));
        expect(r.lines).toHaveLength(r.rows.length);
      }
    },
  );

  it('pts-20261126-1730: quoted commas in the first request survive', () => {
    const r = parseFile('pts-20261126-1730', 'investment_requests.csv');
    if (!r.ok) throw new Error(r.error.message);
    expect(r.rows[0]!.ir_ref).toBe('IR-1042');
    expect(r.rows[0]!.objective).toBe('Move SA calculation to the strategic engine, retiring the tactical spreadsheet');
    expect(r.lines[0]).toBe(2);
  });

  it('pts-20261127-0900: the optional theme column is known, and the optional nodes file parses', () => {
    const r = parseFile('pts-20261127-0900', 'investment_requests.csv');
    if (!r.ok) throw new Error(r.error.message);
    expect(r.unknownColumns).toEqual([]);
    expect(parseFile('pts-20261127-0900', 'portfolio_nodes.csv').ok).toBe(true);
  });

  it('pts-bad-structure: investment_requests.csv lacks owner_email', () => {
    const e = errorOf(parseFile('pts-bad-structure', 'investment_requests.csv'));
    expect(e).toEqual({ line: 1, message: 'missing required header: owner_email' });
  });

  it('pts-bad-structure: reported_status.csv has a stray quote, with its line', () => {
    const e = errorOf(parseFile('pts-bad-structure', 'reported_status.csv'));
    expect(e.line).toBe(3);
    expect(e.message).toMatch(/stray quote/);
  });

  it('pts-bad-structure: the links file and the manifest are fine', () => {
    expect(parseFile('pts-bad-structure', 'investment_request_links.csv').ok).toBe(true);
    expect(parseFile('pts-bad-structure', 'manifest.csv').ok).toBe(true);
  });

  it('pts-bad-rows: a failing row is still a well-formed row', () => {
    expect(parseFile('pts-bad-rows', 'investment_requests.csv').ok).toBe(true);
    expect(parseFile('pts-bad-rows', 'reported_status.csv').ok).toBe(true);
  });
});
