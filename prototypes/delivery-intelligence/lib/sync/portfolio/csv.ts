/**
 * RFC 4180 parser for the PTS CSV feed. It takes the file's bytes so it can
 * check the encoding itself: UTF-8 only, no byte-order mark. It returns the rows
 * as the row checkers expect them (strings as sent, an empty cell as null) with
 * the source line of each row, plus the headers nobody asked for, or a structure
 * error that names the line. It never throws on bad input.
 *
 * Choices (spec, "PTS CSV feed", format rules):
 * - "Empty means null": a quoted empty cell (`""`) is null too. The spec has no
 *   placeholder values and does not tell the two apart, so the parser does not.
 * - Line breaks are CRLF or LF. A bare CR outside quotes is a structure error.
 *   Line breaks inside quotes are kept exactly as sent.
 * - A blank line is a row with one empty cell: too few cells unless the file has
 *   one column. Only the break after the last row is optional.
 * - Headers are matched exactly (no trimming, case-sensitive).
 * - Line numbers are physical lines, the header being line 1. A row that spans
 *   lines is reported at the line where it starts.
 */
import type { RawRow } from './checks';

export interface CsvColumns {
  /** Headers the file must have. */
  required: readonly string[];
  /** Headers the file may have. Anything else is reported as unknown. */
  optional?: readonly string[];
}

export interface CsvStructureError {
  /** 1-based physical line the problem is on. */
  line: number;
  message: string;
}

export type CsvParseResult =
  | {
      ok: true;
      rows: RawRow[];
      /** `lines[i]` is the source line where `rows[i]` starts. */
      lines: number[];
      /** Headers in the file that are neither required nor optional, in file order. Unknown cells stay in the rows. */
      unknownColumns: string[];
    }
  | { ok: false; error: CsvStructureError };

const fail = (line: number, message: string): CsvParseResult => ({ ok: false, error: { line, message } });

/** Splits text into records of cells. Cells are null when empty. Returns an error instead of throwing. */
function readRecords(text: string): { records: Array<{ line: number; cells: Array<string | null> }> } | CsvStructureError {
  const records: Array<{ line: number; cells: Array<string | null> }> = [];
  let cells: Array<string | null> = [];
  let field = '';
  let quoted = false; // the current field was opened with a quote
  let inQuotes = false;
  let afterQuote = false; // the closing quote was just read
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;
  let pending = false; // something has been read for the current record

  const endField = () => {
    cells.push(field === '' ? null : field);
    field = '';
    quoted = false;
    afterQuote = false;
  };
  const endRecord = () => {
    endField();
    records.push({ line: recordLine, cells });
    cells = [];
    pending = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (!pending) {
      pending = true;
      recordLine = line;
    }
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === ',') {
      endField();
    } else if (ch === '\n' || (ch === '\r' && text[i + 1] === '\n')) {
      if (ch === '\r') i++;
      endRecord();
      line++;
    } else if (ch === '\r') {
      return { line, message: 'bare carriage return (line breaks must be CRLF or LF)' };
    } else if (ch === '"') {
      if (quoted || field !== '') return { line, message: afterQuote ? 'quote after the closing quote of a field' : 'stray quote inside an unquoted field' };
      inQuotes = true;
      quoted = true;
      quoteLine = line;
    } else {
      if (afterQuote) return { line, message: 'text after the closing quote of a field' };
      field += ch;
    }
  }
  if (inQuotes) return { line: quoteLine, message: 'unterminated quote' };
  if (pending) endRecord();
  return { records };
}

/**
 * Parses one CSV file. `bytes` is the file as sent (the sha256 in the manifest is
 * over the same bytes). The first record is the header row.
 */
export function parseCsv(bytes: Uint8Array, columns: CsvColumns): CsvParseResult {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return fail(1, 'file starts with a byte-order mark (UTF-8 without BOM is required)');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return fail(1, 'file is not valid UTF-8');
  }
  if (text.length === 0) return fail(1, 'file is empty (no header row)');

  const read = readRecords(text);
  if ('message' in read) return { ok: false, error: read };

  const [headerRecord, ...body] = read.records;
  const header = headerRecord!.cells.map((c) => c ?? '');
  const seen = new Set<string>();
  for (const name of header) {
    if (seen.has(name)) return fail(1, `duplicate header "${name}"`);
    seen.add(name);
  }
  const missing = columns.required.filter((c) => !seen.has(c));
  if (missing.length > 0) return fail(1, `missing required header${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);

  const known = new Set([...columns.required, ...(columns.optional ?? [])]);
  const unknownColumns = header.filter((h) => !known.has(h));

  const rows: RawRow[] = [];
  const lines: number[] = [];
  for (const record of body) {
    if (record.cells.length !== header.length) {
      const which = record.cells.length > header.length ? 'too many' : 'too few';
      return fail(record.line, `${which} cells: expected ${header.length}, found ${record.cells.length}`);
    }
    rows.push(Object.fromEntries(header.map((h, i) => [h, record.cells[i] ?? null])));
    lines.push(record.line);
  }
  return { ok: true, rows, lines, unknownColumns };
}
