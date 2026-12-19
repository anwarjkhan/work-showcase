import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCsv, type CsvColumns, type CsvParseResult } from './csv';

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
    expect(errorOf(parseCsv(bytes, ABC)).message).toMatch(/not valid UTF-8/);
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

  it('rejects a quote straight after a closing quote that is not doubled', () => {
    expect(errorOf(parse('a,b,c\n"x" "y",2,3\n')).line).toBe(2);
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

describe('parseCsv: sample extracts', () => {
  const FIXTURES = path.join(__dirname, 'fixtures');
  const COLUMNS: Record<string, CsvColumns> = {
    'investment_requests.csv': {
      required: ['ir_ref', 'title', 'owner_email', 'activity_risk', 'route', 'status', 'approved_on', 'pts_updated_at'],
      optional: ['objective', 'theme'],
    },
    'investment_request_links.csv': { required: ['ir_ref', 'target_type', 'target_ref'] },
    'reported_status.csv': {
      required: ['target_type', 'target_ref', 'period_end', 'rag', 'reported_by_email', 'reported_at'],
      optional: ['commentary', 'forecast_end'],
    },
    'portfolio_nodes.csv': { required: ['node_ref', 'level', 'name', 'owner_email'], optional: ['parent_ref', 'planned_start', 'planned_end'] },
    'manifest.csv': { required: ['extract_id', 'as_of', 'file', 'row_count', 'sha256'] },
  };

  const parseFile = (id: string, file: string) => parseCsv(fs.readFileSync(path.join(FIXTURES, id, file)), COLUMNS[file]!);
  const filesIn = (id: string) => fs.readdirSync(path.join(FIXTURES, id)).filter((f) => f.endsWith('.csv'));

  it.each(['pts-20261126-1730', 'pts-20261127-0900', 'pts-older', 'pts-mass-delete', 'pts-bad-manifest', 'pts-bad-rows'])(
    '%s: every file parses, with no unknown column, and the row counts match the manifest',
    (id) => {
      const manifest = rowsOf(fs.readFileSync(path.join(FIXTURES, id, 'manifest.csv'), 'utf8'), COLUMNS['manifest.csv']);
      expect(manifest.rows.length).toBe(filesIn(id).length - 1);
      for (const m of manifest.rows) {
        const r = parseFile(id, m.file!);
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
