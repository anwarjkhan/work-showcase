/**
 * The acceptance sheet (packet 15, section 6, task 15.2): the check's JSON as a self-contained HTML page that a pilot
 * user prints, checks by hand and signs. The owner decided on 23 December 2026: HTML, formula-safe cells, no new library.
 *
 * - `renderSheet` is pure: it reads no file and writes none. The command (`scripts/accept-sheet.mjs`) reads the JSON,
 *   checks it with `parseOutput`, computes the SHA-256 of its bytes and passes it in.
 * - The page has no script and no form fields, loads nothing and carries the CSP of 6.3. Every text goes through one
 *   function, `escapeHtml`, and every `<td>` and `<th>` is made by `el`, which gives it the text number format.
 * - Nothing on the page sits outside a `<table>`. Every table repeats the same footer (result, run ids, the first 12
 *   characters of the hash) on every printed page, and every body row is numbered.
 * - No name, date, decision or answer is filled in: those boxes are empty cells.
 */
import { DEFERRED_REASONS } from './rules';
import type { AcceptanceOutput, Result, Value } from './types';

/** On every `<td>` and `<th>`: Excel, if someone opens the page in it, reads the cell as text, never as a formula. */
export const TEXT_FORMAT = `style="mso-number-format:'\\@'"`;
export const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'";
/** `JIRA_SITE_URL`, when set: https, a host name, no path and no port (6.2). */
export const SITE_URL_PATTERN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/;
/** A link is built only for a key like this. */
export const KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]*$/;

/** The sheet will not be made: the message says why. Nothing is written. */
export class SheetRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SheetRefusal';
  }
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** The one escape for every text on the page. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

/** The result in words. Only `pass` reads like a pass (H02). */
export const RESULT_WORDS = {
  pass: {
    short: 'Passed',
    summary: 'Passed: every count and every compared field matches, and nothing was left out, deferred or not checked.',
  },
  'pass with exceptions': {
    short: 'Passed with exceptions',
    summary: 'Passed with exceptions: nothing compared is different, but some records or checks were not compared. Each exception is listed in its own section.',
  },
  fail: {
    short: 'Failed',
    summary: 'Failed: the check found differences, or checks it could not make. Do not treat the app’s data as checked. See Differences and Not checked.',
  },
  'run the sync and try again': {
    short: 'Stopped: run the sync and try again',
    summary: 'Stopped: too many records changed in Jira after the sync started, so the check could not compare them. Run the sync, then the check again, and print a new sheet.',
  },
} as const satisfies Record<Result, { short: string; summary: string }>;

/** Why a `pass with exceptions` has exceptions, one sentence for each kind there is. */
export const EXCEPTION_WORDS = {
  deferred: 'Passed with exceptions: some checks cannot be made yet. See Deferred.',
  leftOut: 'Passed with exceptions: the app left some records out on purpose. See Left out on purpose.',
  changedSince: 'Passed with exceptions: some records changed in Jira after the sync started and were not compared. See Changed since the sync.',
} as const;

/** The steps of 6.1, printed at the top of the Summary. */
export const STEPS = [
  'The person who ran the check prints this sheet and gives it to the pilot user.',
  'The pilot user works through “For you to check”. For each record, open the issue in Jira, compare, and write “Yes” or “No” in the Matches? box, and anything you noticed in Comment.',
  'For each row under “Differences”, the pilot user and the product owner agree an action and write it in Agreed action.',
  'On this Summary, the pilot user and the product owner each write their name, the date and their decision (“accept”, “accept with the actions listed” or “do not accept”), and sign.',
  'The signed sheet goes back to the product owner. On paper it is scanned; a PDF is signed with the firm’s signing tool. The product owner keeps it with the JSON file it came from, outside the repository, until the firm’s records policy names a place.',
] as const;

export const SIGNERS = ['Pilot user', 'Product owner'] as const;
/** On a `run the sync and try again` sheet, in place of the sign-off boxes (orchestrator, 24 December 2026). */
export const DO_NOT_SIGN = 'Do not sign: the check did not compare the data. Run the sync and the check again.';
/** The Summary's count for an empty section: no bare "1 row" beside "None found" (review 15.2, S1). */
export const NONE_FOUND_SUMMARY = 'None found (the section is 1 row long)';
export const SIGN_OFF = ['Name', 'Date', 'Decision: accept, accept with the actions listed, or do not accept', 'Signature'] as const;

// ---------------------------------------------------------------------------------------------------------------------
// The JSON, checked before anything is made (H05).

type Check = (v: unknown, at: string) => void;

function refuse(at: string, what: string): never {
  // Names the key, never the value: the JSON holds real data.
  throw new SheetRefusal(`The JSON is not an acceptance output this sheet can read: ${at} ${what}. Nothing was written.`);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str: Check = (v, at) => {
  if (typeof v !== 'string') refuse(at, 'is not a text');
};
const count: Check = (v, at) => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) refuse(at, 'is not a whole number');
};
const oneOf =
  (values: readonly string[]): Check =>
  (v, at) => {
    if (typeof v !== 'string' || !values.includes(v)) refuse(at, 'is not one of the values format 1 allows');
  };
const list =
  (item: Check): Check =>
  (v, at) => {
    if (!Array.isArray(v)) refuse(at, 'is not a list');
    v.forEach((e, i) => item(e, `${at}[${i}]`));
  };
const value: Check = (v, at) => {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return;
  if (typeof v === 'number' && Number.isFinite(v)) return;
  if (Array.isArray(v) && v.every((e) => typeof e === 'string')) return;
  refuse(at, 'is not a value the check writes');
};
const shape =
  (keys: Record<string, Check>): Check =>
  (v, at) => {
    if (!isObject(v)) refuse(at, 'is not an object');
    for (const k of Object.keys(keys)) if (!Object.hasOwn(v, k)) refuse(`${at}.${k}`, 'is missing');
    for (const k of Object.keys(v)) if (!Object.hasOwn(keys, k)) refuse(`${at}.${k}`, 'is not a key of format 1');
    for (const [k, check] of Object.entries(keys)) check(v[k], `${at}.${k}`);
  };

const RESULTS = Object.keys(RESULT_WORDS) as Result[];
const OUTPUT = shape({
  // Checked first, in parseOutput, so that another format is named as such and not as a missing key.
  format: () => undefined,
  result: oneOf(RESULTS),
  checkedAt: str,
  seed: str,
  projects: list(str),
  extractId: str,
  syncRunIds: list(shape({ project: str, runId: str, startedAt: str })),
  counts: list(shape({ what: str, source: count, database: count, missing: list(str), extra: list(str), state: oneOf(['match', 'different']) })),
  fields: list(shape({ record: str, key: str, field: str, source: value, database: value, state: oneOf(['different']) })),
  leftOut: list(shape({ key: str, reason: str })),
  changedSince: list(shape({ key: str, because: str })),
  notChecked: list(shape({ what: str, reason: str })),
  notApplicable: list(shape({ what: str, reason: str })),
  deferred: list(shape({ what: str, reason: oneOf(Object.keys(DEFERRED_REASONS)), why: str, until: str })),
  forReview: list(shape({ record: str, key: str, values: list(shape({ field: str, value })) })),
  totals: shape({ records: count, fieldsCompared: count, different: count }),
});

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?Z$/;
/** A UTC instant of INSTANT's shape that names a real time: no 31 February, no hour 24. */
function realInstant(text: string): boolean {
  const m = INSTANT.exec(text);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d && t.getUTCHours() === h && t.getUTCMinutes() === mi && t.getUTCSeconds() === s;
}
/** The extract id goes into the file name, so it may hold only these. */
const FILE_SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * The check's JSON, as text, read and checked: every key of format 1 and no other, each of its type, a known deferred
 * reason with its own words, the totals worked out from the rows, and a result the rows allow. Throws `SheetRefusal`.
 */
export function parseOutput(text: string): AcceptanceOutput {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SheetRefusal('The --from file is not JSON. Nothing was written.');
  }
  if (isObject(data) && Object.hasOwn(data, 'format') && data.format !== 1) refuse('format', 'is not 1, the only format this sheet reads');
  OUTPUT(data, 'output');
  const o = data as unknown as AcceptanceOutput;
  if (!realInstant(o.checkedAt)) refuse('output.checkedAt', 'is not a UTC time');
  if (!FILE_SAFE.test(o.extractId)) refuse('output.extractId', 'cannot be used in a file name');
  o.counts.forEach((c, i) => {
    const state = c.missing.length || c.extra.length ? 'different' : 'match';
    if (c.state !== state) refuse(`output.counts[${i}].state`, 'does not agree with its missing and extra lists');
  });
  // A deferred item's reason must be one of DEFERRED_REASONS' ids (checked above); its why and until are printed as the
  // JSON gives them, so a JSON made before a change of wording can still be printed (review 15.2, S2).
  const different = o.fields.length + o.counts.filter((c) => c.state === 'different').length;
  if (o.totals.different !== different) refuse('output.totals.different', 'does not match the rows');
  // A page that says pass must not hide a failure.
  const failing = different > 0 || o.notChecked.length > 0;
  const exceptions = o.deferred.length + o.leftOut.length + o.changedSince.length;
  if (o.result === 'pass' && (failing || exceptions)) refuse('output.result', 'is pass, but the rows hold differences, checks not made or exceptions');
  if (o.result === 'pass with exceptions' && (failing || !exceptions)) refuse('output.result', 'is pass with exceptions, but the rows do not allow it');
  return o;
}

/** `JIRA_SITE_URL`: unset or empty gives null; otherwise it must match `SITE_URL_PATTERN`, or the sheet is refused (H09). */
export function jiraSiteUrl(raw: string | undefined): string | null {
  if (raw === undefined || raw === '') return null;
  if (!SITE_URL_PATTERN.test(raw)) throw new SheetRefusal('JIRA_SITE_URL must be https:// and a host name only, with no path and no port (for example https://jira.example.com). Nothing was written.');
  return raw;
}

/** `acceptance-<extractId>-<checkedAt as yyyyMMddTHHmmssZ>.html`. */
export function sheetFileName(o: Pick<AcceptanceOutput, 'extractId' | 'checkedAt'>): string {
  const m = INSTANT.exec(o.checkedAt);
  if (!m || !realInstant(o.checkedAt) || !FILE_SAFE.test(o.extractId)) throw new SheetRefusal('The JSON gives no usable extract id or time for the file name. Nothing was written.');
  return `acceptance-${o.extractId}-${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}${m[6]}Z.html`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The page.

/** Markup made here. Text gets in only through `t`, which escapes it. */
interface Html {
  readonly html: string;
}
const markup = (html: string): Html => ({ html });
const t = (text: string): Html => markup(escapeHtml(text));
const join = (parts: Html[]): Html => markup(parts.map((p) => p.html).join(''));

/** One element. Every `<td>` and `<th>` gets the text format here, and only here. */
function el(tag: string, attrs: Record<string, string | number>, ...children: Html[]): Html {
  const format = tag === 'td' || tag === 'th' ? ' ' + TEXT_FORMAT : '';
  const a = Object.entries(attrs)
    .map(([k, v]) => ` ${k}="${escapeHtml(String(v))}"`)
    .join('');
  if (tag === 'col') return markup(`<col${a}>`);
  return markup(`<${tag}${format}${a}>${children.map((c) => c.html).join('')}</${tag}>`);
}
const span = (className: string, ...children: Html[]) => el('span', { class: className }, ...children);

/** A value as it is, with its kind, so an empty value never looks like an empty text. */
function shown(v: Value): Html {
  if (v === null) return span('v-none', t('no value'));
  if (typeof v === 'boolean') return span('v-bool', t(v ? 'yes' : 'no'));
  if (typeof v === 'number') return span('v-number', t(String(v)));
  if (Array.isArray(v)) return v.length ? span('v-list', ...v.map((e) => span('v-item', shown(e)))) : span('v-list', span('v-empty', t('none')));
  if (v === '') return span('v-blank', t('empty text'));
  return span('v-text', t(v));
}

interface Column {
  key: string;
  heading: string;
  /** An empty box to fill in by hand. */
  box?: 'box' | 'box-narrow';
  /** Per cent of the table's width; the row numbers take ROW_WIDTH. */
  width: number;
}
const ROW_WIDTH = 8;
/** Fixed column widths, so a narrow column is never squeezed to a letter a line. */
const cols = (widths: number[]): Html => el('colgroup', {}, ...[ROW_WIDTH, ...widths].map((w) => el('col', { style: `width: ${w}%` })));
interface Section {
  id: string;
  title: string;
  columns: Column[];
  rows: Html[][];
}

function footer(o: AcceptanceOutput, hash: string, width: number): Html {
  const runs = o.syncRunIds.length ? o.syncRunIds.map((r) => el('span', { class: 'f-run' }, t(`${r.project} ${r.runId}`))) : [t('none')];
  const parts: Html[] = [el('span', { class: 'f-result' }, t(RESULT_WORDS[o.result].short)), t(' · Sync runs: ')];
  runs.forEach((r, i) => parts.push(...(i ? [t(', '), r] : [r])));
  parts.push(t(' · JSON SHA-256 '), el('span', { class: 'f-hash' }, t(hash.slice(0, 12))));
  return el('tfoot', {}, el('tr', {}, el('td', { colspan: width, class: 'footer' }, join(parts))));
}

function table(s: Section, foot: (span: number) => Html): Html {
  const width = s.columns.length + 1;
  const head = el(
    'thead',
    {},
    el('tr', {}, el('th', { colspan: width, class: 'section-title' }, t(s.title))),
    el('tr', {}, el('th', { class: 'row-no' }, t('Row')), ...s.columns.map((c) => el('th', { 'data-key': c.key }, t(c.heading)))),
  );
  const body = s.rows.length
    ? s.rows.map((cells, i) =>
        el(
          'tr',
          {},
          el('th', { class: 'row-no' }, t(`Row ${i + 1}`)),
          ...cells.map((c, j) => {
            const box = s.columns[j]?.box;
            return box ? el('td', { class: box }) : el('td', {}, c);
          }),
        ),
      )
    : [el('tr', { class: 'none-found' }, el('th', { class: 'row-no' }, t('Row 1')), el('td', { colspan: s.columns.length }, t('None found')))];
  return el('table', { id: s.id, class: 'section new-page' }, cols(s.columns.map((c) => c.width)), head, el('tbody', {}, ...body), foot(width));
}

const EMPTY = markup('');

function sections(o: AcceptanceOutput, siteUrl: string | null): Section[] {
  const differentCounts = o.counts.filter((c) => c.state === 'different');
  return [
    {
      id: 'counts',
      title: 'Counts',
      columns: [
        { key: 'what', heading: 'What', width: 30 },
        { key: 'source', heading: 'Source', width: 8 },
        { key: 'database', heading: 'App', width: 8 },
        { key: 'missing', heading: 'Missing from the app', width: 19 },
        { key: 'extra', heading: 'Extra in the app', width: 19 },
        { key: 'state', heading: 'State', width: 8 },
      ],
      rows: o.counts.map((c) => [shown(c.what), shown(c.source), shown(c.database), shown(c.missing), shown(c.extra), shown(c.state)]),
    },
    {
      id: 'differences',
      title: 'Differences',
      columns: [
        { key: 'record', heading: 'Record', width: 10 },
        { key: 'key', heading: 'Key', width: 10 },
        { key: 'field', heading: 'Field', width: 11 },
        { key: 'source', heading: 'Source value (for a count: only in the source)', width: 20 },
        { key: 'database', heading: 'The app’s value (for a count: only in the app)', width: 20 },
        { key: 'state', heading: 'State', width: 8 },
        { key: 'agreedAction', heading: 'Agreed action', box: 'box', width: 13 },
      ],
      rows: [
        ...o.fields.map((f) => [shown(f.record), shown(f.key), shown(f.field), shown(f.source), shown(f.database), shown(f.state), EMPTY]),
        ...differentCounts.map((c) => [shown('count'), shown(c.what), shown('ids'), shown(c.missing), shown(c.extra), shown(c.state), EMPTY]),
      ],
    },
    {
      id: 'leftOut',
      title: 'Left out on purpose',
      columns: [
        { key: 'key', heading: 'Key', width: 22 },
        { key: 'reason', heading: 'Reason', width: 70 },
      ],
      rows: o.leftOut.map((r) => [shown(r.key), shown(r.reason)]),
    },
    {
      id: 'notChecked',
      title: 'Not checked',
      columns: [
        { key: 'what', heading: 'What', width: 35 },
        { key: 'reason', heading: 'Reason', width: 57 },
      ],
      rows: o.notChecked.map((r) => [shown(r.what), shown(r.reason)]),
    },
    {
      id: 'deferred',
      title: 'Deferred',
      columns: [
        { key: 'what', heading: 'What was deferred', width: 24 },
        { key: 'reason', heading: 'Reason', width: 12 },
        { key: 'why', heading: 'Why', width: 27 },
        { key: 'until', heading: 'Until', width: 29 },
      ],
      rows: o.deferred.map((r) => [shown(r.what), shown(r.reason), shown(r.why), shown(r.until)]),
    },
    {
      id: 'notApplicable',
      title: 'Not applicable',
      columns: [
        { key: 'what', heading: 'What', width: 35 },
        { key: 'reason', heading: 'Reason', width: 57 },
      ],
      rows: o.notApplicable.map((r) => [shown(r.what), shown(r.reason)]),
    },
    {
      id: 'changedSince',
      title: 'Changed since the sync',
      columns: [
        { key: 'key', heading: 'Key', width: 22 },
        { key: 'because', heading: 'Because', width: 70 },
      ],
      rows: o.changedSince.map((r) => [shown(r.key), shown(r.because)]),
    },
    {
      id: 'forReview',
      title: 'For you to check',
      columns: [
        { key: 'record', heading: 'Record', width: 12 },
        { key: 'key', heading: 'Key', width: 11 },
        { key: 'values', heading: 'The app’s values', width: 30 },
        { key: 'where', heading: 'Where to look in Jira', width: 17 },
        { key: 'matches', heading: 'Matches?', box: 'box-narrow', width: 10 },
        { key: 'comment', heading: 'Comment', box: 'box', width: 12 },
      ],
      rows: o.forReview.map((r) => [
        shown(r.record),
        shown(r.key),
        join(r.values.map((v) => span('fv', span('fv-field', t(v.field)), t(': '), shown(v.value)))),
        where(r.key, siteUrl),
        EMPTY,
        EMPTY,
      ]),
    },
  ];
}

/** "Where to look in Jira": a link only with a site and a key of the pattern; otherwise the key and the words (H09). */
function where(key: string, siteUrl: string | null): Html {
  if (siteUrl && KEY_PATTERN.test(key)) {
    const url = `${siteUrl}/browse/${key}`;
    return el('a', { href: url, class: 'jira-link' }, t(url));
  }
  return span('jira-text', t(`${key}: open it in Jira`));
}

const ROWS = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`;

interface SummaryRow {
  /** Names the row for a reader: a key of the JSON, or what the row is. */
  key: string;
  item: string;
  /** Null: an empty box to fill in by hand. */
  value: Html | null;
  className?: string;
}

function summaryRows(o: AcceptanceOutput, all: Section[]): SummaryRow[] {
  const rows: SummaryRow[] = [];
  const add = (key: string, item: string, value: Html | null, className?: string) => rows.push({ key, item, value, className });
  add('result', 'Result', span(`result result-${o.result.replace(/ /g, '-')}`, t(RESULT_WORDS[o.result].summary)), 'result-row');
  if (o.result === 'pass with exceptions') {
    for (const k of ['deferred', 'leftOut', 'changedSince'] as const) if (o[k].length) add(`because.${k}`, 'Why exceptions', t(EXCEPTION_WORDS[k]));
  }
  add('result.json', 'Result as the JSON gives it', shown(o.result));
  add('checkedAt', 'Checked at (UTC)', shown(o.checkedAt));
  add('projects', 'Projects', shown(o.projects));
  o.syncRunIds.forEach((r, i) => {
    add(`syncRunIds.${i}.project`, `Sync run ${i + 1}: project`, shown(r.project));
    add(`syncRunIds.${i}.runId`, `Sync run ${i + 1}: run id`, shown(r.runId));
    add(`syncRunIds.${i}.startedAt`, `Sync run ${i + 1}: started at (UTC)`, shown(r.startedAt));
  });
  add('extractId', 'PTS extract', shown(o.extractId));
  add('seed', 'Seed of the sample', shown(o.seed));
  add('totals.records', 'Records compared', shown(o.totals.records));
  add('totals.fieldsCompared', 'Fields compared', shown(o.totals.fieldsCompared));
  add('totals.different', 'Different (fields and counts)', shown(o.totals.different));
  for (const s of all) add(`rows.${s.id}`, `Section “${s.title}”`, t(s.rows.length ? ROWS(s.rows.length) : NONE_FOUND_SUMMARY));
  add('warning', 'Keep it safe', t('This sheet holds real data. Keep it, and the JSON it came from, outside the repository.'));
  STEPS.forEach((step, i) => add(`step.${i + 1}`, `Step ${i + 1}`, t(step)));
  // A check that stopped compared nothing, so there is nothing to accept (review 15.2, S3): no sign-off boxes.
  if (o.result === 'run the sync and try again') add('sign.none', 'Do not sign', t(DO_NOT_SIGN), 'do-not-sign');
  else SIGNERS.forEach((who, i) => SIGN_OFF.forEach((what, j) => add(`sign.${i + 1}.${j + 1}`, `${who}: ${what}`, null)));
  return rows;
}

function summaryTable(rows: SummaryRow[], foot: (span: number) => Html): Html {
  const head = el(
    'thead',
    {},
    el('tr', {}, el('th', { colspan: 3, class: 'section-title' }, t('Acceptance sheet: Summary'))),
    el('tr', {}, el('th', { class: 'row-no' }, t('Row')), el('th', { 'data-key': 'item' }, t('Item')), el('th', { 'data-key': 'value' }, t('Value'))),
  );
  const body = rows.map((r, i) =>
    el(
      'tr',
      r.className ? { 'data-key': r.key, class: r.className } : { 'data-key': r.key },
      el('th', { class: 'row-no' }, t(`Row ${i + 1}`)),
      el('th', { class: 'item' }, t(r.item)),
      r.value ? el('td', {}, r.value) : el('td', { class: 'box' }),
    ),
  );
  return el('table', { id: 'summary', class: 'section' }, cols([30, 62]), head, el('tbody', {}, ...body), foot(3));
}

const STYLE = `
@page { size: A4; margin: 14mm 12mm; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: #111; font: 9.5pt/1.35 "Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0 0 6mm; }
table.new-page { break-before: page; page-break-before: always; }
thead { display: table-header-group; }
tfoot { display: table-footer-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { border: 0.3mm solid #8a8a8a; padding: 1.2mm 1.8mm; text-align: left; vertical-align: top; white-space: pre-wrap; overflow-wrap: anywhere; }
thead th { background: #ececec; font-weight: 600; }
th.section-title { background: #d9d9d9; font-size: 13pt; padding: 2mm; }
th.row-no { font-weight: 400; color: #444; white-space: nowrap; }
th.item { font-weight: 600; }
td.box { height: 12mm; }
td.box-narrow { height: 12mm; }
tfoot td.footer { font-size: 7.5pt; color: #333; background: #f6f6f6; }
.f-result { font-weight: 700; }
.result { font-weight: 700; font-size: 11pt; }
tr.result-row td, tr.do-not-sign td { border-width: 0.8mm; }
tr.do-not-sign td { font-weight: 700; font-size: 11pt; color: #9b0000; }
.result-pass { color: #0b5d1e; }
.result-pass-with-exceptions { color: #6b4b00; }
.result-fail, .result-run-the-sync-and-try-again { color: #9b0000; text-transform: none; }
.v-none, .v-blank, .v-empty { font-style: italic; color: #555; }
.v-item, .fv { display: block; }
.fv-field { font-weight: 600; }
a.jira-link { color: inherit; }
`;

/**
 * The sheet for `output`. `meta.jsonSha256` is the SHA-256 of the JSON file's bytes, as hex, which the command works
 * out; `meta.jiraSiteUrl` is `JIRA_SITE_URL` as `jiraSiteUrl` checked it, or null. Pure: it reads and writes nothing.
 */
export function renderSheet(output: AcceptanceOutput, meta: { jsonSha256: string; jiraSiteUrl?: string | null }): string {
  if (!Object.hasOwn(RESULT_WORDS, output.result)) throw new SheetRefusal('The output has a result this sheet does not know. Nothing was written.');
  if (!/^[0-9a-f]{64}$/.test(meta.jsonSha256)) throw new Error('renderSheet needs the SHA-256 of the JSON file as 64 lower-case hex characters.');
  const site = meta.jiraSiteUrl ?? null;
  if (site !== null && !SITE_URL_PATTERN.test(site)) throw new SheetRefusal('JIRA_SITE_URL is not a site address the sheet may link to.');
  const all = sections(output, site);
  const foot = (width: number) => footer(output, meta.jsonSha256, width);
  const tables = [summaryTable(summaryRows(output, all), foot), ...all.map((s) => table(s, foot))];
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(`Acceptance sheet: ${output.extractId}, ${output.checkedAt}`)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    ...tables.map((x) => x.html),
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
