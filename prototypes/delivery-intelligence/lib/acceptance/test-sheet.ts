/**
 * Test helpers for the acceptance sheet (packet 15, 6.4): `readSheet(html)`, a reader written for the tests that reads
 * only the tables `renderSheet` makes and undoes the five escapes, and made-up outputs. Every value here is invented.
 */
import { DEFERRED_REASONS } from './rules';
import type { AcceptanceOutput, Value } from './types';

export interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: Array<Node | string>;
}

const VOID = new Set(['meta', 'col', 'br']);
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** Undoes the five escapes, and fails on any other character reference: the writer makes no other. */
export function unescape(text: string): string {
  return text.replace(/&[^;\s]*;?/g, (e) => {
    const c = ENTITIES[e];
    if (c === undefined) throw new Error(`readSheet: an escape the writer does not make: ${e}`);
    return c;
  });
}

/** The page as a tree. Throws on anything the writer does not make (a comment, an unclosed or stray tag). */
export function parseHtml(html: string): Node {
  const root: Node = { tag: '#root', attrs: {}, children: [] };
  const stack: Node[] = [root];
  const token = /<!DOCTYPE html>|<\/([a-z0-9]+)>|<([a-z0-9]+)((?:\s+[a-z-]+="[^"]*")*)\s*>|([^<]+)|(<)/gi;
  let m: RegExpExecArray | null;
  while ((m = token.exec(html))) {
    const top = stack[stack.length - 1]!;
    if (m[0] === '<!DOCTYPE html>') continue;
    if (m[5]) throw new Error(`readSheet: markup it cannot read at ${m.index}: ${html.slice(m.index, m.index + 40)}`);
    if (m[4] !== undefined) {
      if (top.tag === 'style') top.children.push(m[4]);
      else top.children.push(unescape(m[4]));
    } else if (m[1]) {
      if (top.tag !== m[1].toLowerCase()) throw new Error(`readSheet: </${m[1]}> closes <${top.tag}>`);
      stack.pop();
    } else if (m[2]) {
      const attrs: Record<string, string> = {};
      for (const a of m[3]!.matchAll(/([a-z-]+)="([^"]*)"/gi)) attrs[a[1]!] = a[1] === 'style' ? a[2]! : unescape(a[2]!);
      const node: Node = { tag: m[2].toLowerCase(), attrs, children: [] };
      top.children.push(node);
      if (!VOID.has(node.tag)) stack.push(node);
    }
  }
  if (stack.length !== 1) throw new Error('readSheet: an element is not closed');
  return root;
}

export const elements = (n: Node, tag?: string): Node[] =>
  n.children.flatMap((c) => (typeof c === 'string' ? [] : [...(tag === undefined || c.tag === tag ? [c] : []), ...elements(c, tag)]));
const childElements = (n: Node, tag: string) => n.children.filter((c): c is Node => typeof c !== 'string' && c.tag === tag);
export const textOf = (n: Node | string): string => (typeof n === 'string' ? n : n.children.map(textOf).join(''));
const classes = (n: Node) => (n.attrs.class ?? '').split(/\s+/);

/** A cell's value, read back from its kind. */
export function valueOf(cell: Node): Value {
  const v = cell.children.find((c): c is Node => typeof c !== 'string');
  if (!v || cell.children.length !== 1) throw new Error(`readSheet: a cell holds no single value: ${textOf(cell)}`);
  return valueNode(v);
}
function valueNode(v: Node): Value {
  const kind = classes(v)[0];
  const text = textOf(v);
  switch (kind) {
    case 'v-none':
      return null;
    case 'v-blank':
      return '';
    case 'v-text':
      return text;
    case 'v-number':
      return Number(text);
    case 'v-bool':
      return text === 'yes';
    case 'v-list':
      return childElements(v, 'span')
        .filter((s) => classes(s)[0] === 'v-item')
        .map((s) => valueNode(s.children[0] as Node) as string);
    default:
      throw new Error(`readSheet: not a value: ${kind}`);
  }
}

export interface SheetTable {
  id: string;
  node: Node;
  title: string;
  /** The `data-key` of each column after Row. */
  keys: string[];
  rows: Node[][];
  rowNodes: Node[];
  footer: Node;
}

export interface Sheet {
  root: Node;
  head: Node;
  body: Node;
  tables: Map<string, SheetTable>;
}

/** The sheet's tables by id, each with its column keys, its body rows (cells after the row number) and its footer. */
export function readSheet(html: string): Sheet {
  const root = parseHtml(html);
  const [htmlNode] = elements(root, 'html');
  const head = childElements(htmlNode!, 'head')[0]!;
  const body = childElements(htmlNode!, 'body')[0]!;
  const tables = new Map<string, SheetTable>();
  for (const node of childElements(body, 'table')) {
    const thead = childElements(node, 'thead')[0]!;
    const [titleRow, keyRow] = childElements(thead, 'tr');
    const tbody = childElements(node, 'tbody')[0]!;
    const rowNodes = childElements(tbody, 'tr');
    tables.set(node.attrs.id!, {
      id: node.attrs.id!,
      node,
      title: textOf(titleRow!),
      keys: childElements(keyRow!, 'th').slice(1).map((th) => th.attrs['data-key']!),
      rowNodes,
      rows: rowNodes.map((tr) => tr.children.filter((c): c is Node => typeof c !== 'string').slice(1)),
      footer: childElements(node, 'tfoot')[0]!,
    });
  }
  return { root, head, body, tables };
}

/** The cell of `key` in a row. */
export function cell(table: SheetTable, row: number, key: string): Node {
  const i = table.keys.indexOf(key);
  if (i < 0) throw new Error(`readSheet: table ${table.id} has no column ${key}`);
  const c = table.rows[row]?.[i];
  if (!c) throw new Error(`readSheet: table ${table.id} has no row ${row + 1}`);
  return c;
}

/** A Summary row by its `data-key`: its value cell. */
export function summaryValue(sheet: Sheet, key: string): Node {
  const t = sheet.tables.get('summary')!;
  const i = t.rowNodes.findIndex((tr) => tr.attrs['data-key'] === key);
  if (i < 0) throw new Error(`readSheet: the Summary has no row ${key}`);
  return t.rows[i]![1]!;
}

/** The "For you to check" values cell, read back as field and value pairs. */
export function reviewValues(c: Node): Array<{ field: string; value: Value }> {
  return elements(c, 'span')
    .filter((s) => classes(s)[0] === 'fv')
    .map((fv) => {
      const [field, value] = fv.children.filter((x): x is Node => typeof x !== 'string');
      return { field: textOf(field!), value: valueNode(value!) };
    });
}

export const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

const deferral = (what: string, reason: keyof typeof DEFERRED_REASONS) => ({ what, reason, ...DEFERRED_REASONS[reason] });

/** A failing output with something of every kind, and values that are hard to print. All made up. */
export function faultyOutput(): AcceptanceOutput {
  const fields: AcceptanceOutput['fields'] = [
    { record: 'deliverable', key: 'DEMO-3', field: 'title', source: 'Ledger export service', database: 'Ledger export', state: 'different' },
    { record: 'outcome', key: 'DEMO-21', field: 'weight', source: null, database: 0, state: 'different' },
    { record: 'deliverable', key: 'DEMO-4', field: 'pod', source: null, database: 'pod-beta', state: 'different' },
    { record: 'workItem', key: 'DEMO-40', field: 'labels', source: ['alpha', 'beta, gamma'], database: [], state: 'different' },
    { record: 'workItem', key: 'DEMO-41', field: 'summary', source: '', database: null, state: 'different' },
    { record: 'evidence', key: 'DEMO-60', field: 'passed', source: true, database: false, state: 'different' },
    { record: 'ptsRequest', key: 'IR-1042', field: 'title', source: '=HYPERLINK("http://bad.example")', database: '+1', state: 'different' },
    { record: 'workItem', key: 'DEMO-42', field: 'summary', source: '-2 & <b>bold</b> "quoted" \'single\'', database: '@SUM(A1)', state: 'different' },
    { record: 'workItem', key: 'DEMO-43', field: 'summary', source: '\tleading tab', database: '\rleading return\nand a line break', state: 'different' },
  ];
  const counts: AcceptanceOutput['counts'] = [
    { what: 'Theme issues: core.pm_node', source: 1, database: 1, missing: [], extra: [], state: 'match' },
    { what: 'Epic issues: core.work_item', source: 12, database: 12, missing: ['DEMO-11'], extra: ['Jira id 20099'], state: 'different' },
    { what: 'Tech Deliverable issues: core.deliverable', source: 6, database: 5, missing: ['DEMO-8'], extra: [], state: 'different' },
    { what: 'PTS status rows with RAG red: core.reported_status', source: 1, database: 1, missing: [], extra: [], state: 'match' },
  ];
  return {
    format: 1,
    result: 'fail',
    checkedAt: '2026-12-24T06:54:59.817Z',
    seed: 'seed-one',
    projects: ['DEMO', 'PAY'],
    extractId: 'pts-20261127-0900',
    syncRunIds: [
      { project: 'DEMO', runId: '00000000-0000-4000-8000-000000000001', startedAt: '2026-12-24T06:53:59.097Z' },
      { project: 'PAY', runId: '00000000-0000-4000-8000-000000000002', startedAt: '2026-12-24T06:50:00.000Z' },
    ],
    counts,
    fields,
    leftOut: [
      { key: 'DEMO-5', reason: 'the sync left it out: duplicate-ref on deliverableId' },
      { key: 'TD-9999', reason: 'the import rejected the row: <bad ref>' },
    ],
    changedSince: [{ key: 'DEMO-23', because: 'DEMO-11, which it depends on, changed in Jira after the sync started.' }],
    notChecked: [{ what: 'Deliverable riskTier', reason: 'The site has no field named "Risk Tier".' }],
    notApplicable: [{ what: 'Work item dueDate', reason: 'The site has no built-in field Due date.' }],
    deferred: [deferral('Review slot of DEMO-3: Design & Specifications, UX Design Lead', 'held-slot'), deferral('Owner of deliverable DEMO-3', 'owner-pts')],
    forReview: [
      {
        record: 'deliverable',
        key: 'DEMO-3',
        values: [
          { field: 'ref', value: 'TD-1001' },
          { field: 'title', value: 'Ledger export service' },
          { field: 'plannedEnd', value: null },
          { field: 'points', value: 13 },
          { field: 'coreFourSeats', value: ['product-manager=person-ada', 'tech-lead=person-fay'] },
          { field: 'flag', value: false },
          { field: 'note', value: '' },
        ],
      },
      { record: 'workItem', key: 'javascript:alert(1)', values: [{ field: 'summary', value: '<script>alert(1)</script>' }] },
      { record: 'workItem', key: 'PAY-12', values: [] },
    ],
    totals: { records: 68, fieldsCompared: 574, different: fields.length + counts.filter((c) => c.state === 'different').length },
  };
}

/** The same book with nothing found: a pass. */
export function passingOutput(): AcceptanceOutput {
  const o = faultyOutput();
  return {
    ...o,
    result: 'pass',
    counts: o.counts.filter((c) => c.state === 'match'),
    fields: [],
    leftOut: [],
    changedSince: [],
    notChecked: [],
    deferred: [],
    totals: { ...o.totals, different: 0 },
  };
}

/** Nothing different, only deferred items: a pass with exceptions. */
export function deferredOutput(): AcceptanceOutput {
  const o = faultyOutput();
  return { ...passingOutput(), result: 'pass with exceptions', deferred: o.deferred };
}
