/** The check's own CSV reader (packet 15, rule 2, A18): quotes, commas and line breaks inside quotes. */
import { describe, expect, it } from 'vitest';
import { CsvError, readCsv, readCsvRows } from './csv';

describe('the CSV reader', () => {
  it('A18 keeps a comma, a doubled quote and a line break inside quotes exactly', () => {
    const t = readCsv('ref,title,note\r\nIR-1,"Lineage, for ""CCR""\nexposures",plain\nIR-2,,""\n');
    expect(t.headers).toEqual(['ref', 'title', 'note']);
    expect(t.rows).toEqual([
      { ref: 'IR-1', title: 'Lineage, for "CCR"\nexposures', note: 'plain' },
      { ref: 'IR-2', title: null, note: null },
    ]);
  });

  it('A18 keeps a CRLF inside quotes, and needs no break after the last row', () => {
    expect(readCsvRows('a,b\n"x\r\ny",z')).toEqual([['a', 'b'], ['x\r\ny', 'z']]);
    expect(readCsvRows('a\n""')).toEqual([['a'], ['']]);
  });

  it.each([
    ['a quote never closed', 'a\n"open'],
    ['text after a closing quote', 'a\n"x"y'],
    ['a quote in the middle of a cell', 'a\nx"y"'],
    ['a bare carriage return', 'a\rb'],
    ['a byte-order mark', '\ufeffa\nb'],
    ['a row with too many cells', 'a,b\n1,2,3'],
  ])('A18 refuses %s', (_name, text) => {
    expect(() => readCsv(text)).toThrow(CsvError);
  });
});
