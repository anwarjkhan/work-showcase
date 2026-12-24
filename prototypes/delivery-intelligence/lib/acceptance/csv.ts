/**
 * The acceptance check's own CSV reader (packet 15, rule 2). It does not use the importer's parser, so a fault there
 * cannot hide itself. RFC 4180: fields parted by commas, rows by CRLF or LF; a quoted field may hold commas, quotes
 * (written twice) and line breaks, which are kept exactly. An empty cell, quoted or not, is null, as the importer
 * reads it. It throws on a file it cannot read: a quote that is never closed, text after a closing quote, a bare CR,
 * a byte-order mark, or a row whose number of cells differs from the header.
 */

export interface CsvTable {
  headers: string[];
  /** One record per data row, by header. */
  rows: Array<Record<string, string | null>>;
}

export class CsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvError';
  }
}

/** Every row as an array of cells, the header row first. */
export function readCsvRows(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) throw new CsvError('The file starts with a byte-order mark.');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  let i = 0;
  const endCell = () => {
    row.push(cell);
    cell = '';
    closed = false;
  };
  while (i < text.length) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        closed = true;
        i += 1;
        continue;
      }
      cell += c;
      i += 1;
      continue;
    }
    if (c === ',') {
      endCell();
      i += 1;
      continue;
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] !== '\n') throw new CsvError('A carriage return stands alone outside quotes.');
      endCell();
      rows.push(row);
      row = [];
      i += c === '\r' ? 2 : 1;
      continue;
    }
    if (closed) throw new CsvError('Text follows a closing quote.');
    if (c === '"') {
      if (cell !== '') throw new CsvError('A quote opens in the middle of a cell.');
      quoted = true;
      i += 1;
      continue;
    }
    cell += c;
    i += 1;
  }
  if (quoted) throw new CsvError('A quote is never closed.');
  // The break after the last row is optional.
  if (cell !== '' || closed || row.length) {
    endCell();
    rows.push(row);
  }
  return rows;
}

/** The header and the records. A cell that is empty is null. */
export function readCsv(text: string): CsvTable {
  const [headers, ...data] = readCsvRows(text);
  if (!headers) throw new CsvError('The file has no header row.');
  const rows = data.map((cells, n) => {
    if (cells.length !== headers.length) throw new CsvError(`Row ${n + 2} has ${cells.length} cells and the header ${headers.length}.`);
    return Object.fromEntries(headers.map((h, k) => [h, cells[k] === '' ? null : cells[k]!]));
  });
  return { headers, rows };
}
