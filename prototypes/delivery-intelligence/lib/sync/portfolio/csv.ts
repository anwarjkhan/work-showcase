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

export type PtsFile = 'investment_requests.csv' | 'investment_request_links.csv' | 'reported_status.csv' | 'portfolio_nodes.csv' | 'manifest.csv';

/**
 * The columns of the four PTS data files and the manifest, from the spec's tables.
 * Every column must be in the header row. The spec's "Required" column is about
 * values (`approved_on` "when approved", `commentary` "when red or amber"), not
 * headers, and a missing header must never load as a column of nulls: a file
 * without `forecast_end` would blank every forecast, one without `parent_ref`
 * would flatten the node hierarchy. Only `theme` may be missing (2.1 report).
 */
export const PTS_COLUMNS: Record<PtsFile, CsvColumns> = {
  'investment_requests.csv': {
    required: ['ir_ref', 'title', 'objective', 'owner_email', 'activity_risk', 'route', 'status', 'approved_on', 'pts_updated_at'],
    optional: ['theme'],
  },
  'investment_request_links.csv': { required: ['ir_ref', 'target_type', 'target_ref'] },
  'reported_status.csv': {
    required: ['target_type', 'target_ref', 'period_end', 'rag', 'commentary', 'forecast_end', 'reported_by_email', 'reported_at'],
  },
  'portfolio_nodes.csv': {
    required: ['node_ref', 'level', 'name', 'parent_ref', 'owner_email', 'planned_start', 'planned_end'],
  },
  'manifest.csv': { required: ['extract_id', 'as_of', 'file', 'row_count', 'sha256'] },
};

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

/**
 * Splits text into records of cells. Cells are null when empty. Returns an error instead of throwing.
 * A cell is cut from the text with a slice, so no string is built a character at a time.
 */
function readRecords(text: string): { records: Array<{ line: number; cells: Array<string | null> }> } | CsvStructureError {
  const records: Array<{ line: number; cells: Array<string | null> }> = [];
  let cells: Array<string | null> = [];
  let start = 0; // where the current field starts in the text
  let quotedValue: string | null = null; // set once the closing quote of the current field is read
  let inQuotes = false;
  let doubled = false; // the open quoted field holds a doubled quote
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;
  let pending = false; // something has been read for the current record

  /** Closes the field that ends at `end`; the next one starts at `next`. */
  const endField = (end: number, next: number) => {
    const value = quotedValue ?? text.slice(start, end);
    cells.push(value === '' ? null : value);
    quotedValue = null;
    start = next;
  };
  const endRecord = (end: number, next: number) => {
    endField(end, next);
    records.push({ line: recordLine, cells });
    cells = [];
    pending = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '\0') return { line, message: 'NUL character (Postgres cannot store it)' };
    if (!pending) {
      pending = true;
      recordLine = line;
    }
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          doubled = true;
          i++;
        } else {
          const inner = text.slice(start + 1, i);
          quotedValue = doubled ? inner.replaceAll('""', '"') : inner;
          inQuotes = false;
        }
      } else if (ch === '\n') line++;
      continue;
    }
    if (ch === ',') {
      endField(i, i + 1);
    } else if (ch === '\n' || (ch === '\r' && text[i + 1] === '\n')) {
      const end = i;
      if (ch === '\r') i++;
      endRecord(end, i + 1);
      line++;
    } else if (ch === '\r') {
      return { line, message: 'bare carriage return (line breaks must be CRLF or LF)' };
    } else if (ch === '"') {
      // A quote straight after a closing quote is a doubled quote and is read inside the field, so here it can only start a field.
      if (i !== start) return { line, message: 'stray quote inside an unquoted field' };
      inQuotes = true;
      doubled = false;
      quoteLine = line;
    } else if (quotedValue !== null) {
      const note = quoteLine === line ? '' : ` (the field opened on line ${quoteLine})`;
      return { line, message: `text after the closing quote of a field${note}` };
    }
  }
  if (inQuotes) return { line: quoteLine, message: 'unterminated quote' };
  if (pending) endRecord(text.length, text.length);
  return { records };
}

/** The first physical line that is not valid UTF-8. Splitting on 0x0A is safe: it never occurs inside a multi-byte character. */
function firstBadUtf8Line(bytes: Uint8Array): number {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let lineStart = 0;
  for (let line = 1; lineStart <= bytes.length; line++) {
    let end = bytes.indexOf(0x0a, lineStart);
    if (end < 0) end = bytes.length;
    try {
      decoder.decode(bytes.subarray(lineStart, end));
    } catch {
      return line;
    }
    lineStart = end + 1;
  }
  return 1;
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
    return fail(firstBadUtf8Line(bytes), 'file is not valid UTF-8');
  }
  if (text.length === 0) return fail(1, 'file is empty (no header row)');

  const read = readRecords(text);
  if ('message' in read) return { ok: false, error: read };

  const [headerRecord, ...body] = read.records;
  const header = headerRecord!.cells.map((c) => c ?? '');
  const seen = new Set<string>();
  for (const [index, name] of header.entries()) {
    if (name === '') return fail(1, `empty header name at column ${index + 1}`);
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
