import {
  checkInvestmentRequestRow,
  checkInvestmentRequestLinkRow,
  checkReportedStatusRow,
  checkPortfolioNodeRow,
  type RawRow,
  type Checked,
} from './checks';
import type { PortfolioExtract, PortfolioFile } from './feed';

export interface ImportError {
  code: string;
  message: string;
  file?: string;
  rowNumber?: number;
  column?: string;
  value?: string | null;
  details?: string[];
}
export interface Finding {
  code: string;
  message: string;
  refs?: string[];
}
interface Line<T> {
  value: T;
  errors: ImportError[];
  fail: (code: string, column: string, message: string) => void;
}

/** Validate whole snapshots before writing. A missing email match is logged but keeps its row. */
export function validate(extract: PortfolioExtract, people: Map<string, string>, errors: ImportError[], findings: Finding[]) {
  const raw: { file: string; rowNumber: number; row: RawRow; errors: ImportError[] }[] = [];
  function read<T>(file: PortfolioFile, check: (row: RawRow) => Checked<T>, key: (v: T) => string, column: string) {
    const input = extract.files[file];
    const lines: Line<T>[] = [];
    const keys = new Map<string, Line<T>[]>();
    if (!input) return lines;
    input.rows.forEach((row, n) => {
      const rowNumber = input.rowNumbers[n]!;
      const meta = { file: file + '.csv', rowNumber };
      const problems: ImportError[] = [];
      raw.push({ ...meta, row, errors: problems });
      const checked = check(row);
      if (!checked.ok) {
        for (const e of checked.errors) problems.push({ ...meta, ...e });
        return;
      }
      const value = checked.value;
      const line: Line<T> = {
        value,
        errors: problems,
        fail: (code, column, message) => problems.push({ ...meta, code, column, message, value: row[column] ?? null }),
      };
      const id = key(value);
      const group = keys.get(id) ?? [];
      group.push(line);
      keys.set(id, group);
      lines.push(line);
    });
    for (const group of keys.values())
      if (group.length > 1) for (const line of group) line.fail('duplicate-key', column, 'Duplicate row key in ' + file + '.');
    return lines.filter((l) => !l.errors.length);
  }
  const requests = read('investment_requests', checkInvestmentRequestRow, (v) => v.irRef, 'ir_ref');
  const links = read(
    'investment_request_links',
    checkInvestmentRequestLinkRow,
    (v) => JSON.stringify([v.irRef, v.targetRef]),
    'target_ref',
  );
  const history = read(
    'reported_status',
    checkReportedStatusRow,
    (v) => JSON.stringify([v.targetType, v.targetRef, v.periodEnd]),
    'target_ref',
  );
  const nodes = read('portfolio_nodes', checkPortfolioNodeRow, (v) => v.nodeRef, 'node_ref');
  const refs = new Set(requests.map((r) => r.value.irRef));
  const claims = new Map<string, typeof links>();
  for (const line of links) {
    const v = line.value;
    if (!refs.has(v.irRef)) {
      line.fail('unknown-request', 'ir_ref', 'No valid request in the extract.');
      continue;
    }
    const key = v.targetType + ':' + v.targetRef;
    const group = claims.get(key) ?? [];
    group.push(line);
    claims.set(key, group);
  }
  for (const [target, group] of claims)
    if (group.length > 1) {
      for (const line of group) line.fail('target-claimed-twice', 'target_ref', 'Multiple requests claim this target.');
      findings.push({ code: 'DQ8', message: 'Multiple requests claim ' + target + '.', refs: group.map((l) => l.value.irRef) });
    }
  // Walk the parent chain without recursion. Reject descendants of invalid nodes as well.
  const byRef = new Map(nodes.map((line) => [line.value.nodeRef, line]));
  const checked = new Set<string>();
  const ordered: typeof nodes = [];
  for (const node of nodes) {
    let ref: string | null = node.value.nodeRef;
    const path = new Set<string>();
    while (ref && byRef.has(ref) && !checked.has(ref) && !path.has(ref)) {
      path.add(ref);
      ref = byRef.get(ref)!.value.parentRef;
    }
    const invalid = ref && (path.has(ref) || !byRef.has(ref) || byRef.get(ref)!.errors.length);
    for (const key of [...path].reverse()) {
      const line = byRef.get(key)!;
      checked.add(key);
      if (invalid) line.fail('invalid-parent', 'parent_ref', 'The parent chain is cyclic or incomplete.');
      else ordered.push(line);
    }
  }
  for (const line of raw) {
    errors.push(...line.errors);
    if (line.errors.length) continue;
    const column = line.file === 'reported_status.csv' ? 'reported_by_email' : 'owner_email';
    const email = line.row[column]?.trim().toLowerCase();
    if (email && !people.has(email))
      errors.push({
        code: 'unknown-email',
        column,
        value: email,
        file: line.file,
        rowNumber: line.rowNumber,
        message: 'No matching person in the directory.',
      });
  }
  return {
    raw,
    requests: requests.map((l) => l.value),
    links: links.filter((l) => !l.errors.length).map((l) => l.value),
    nodes: ordered.map((l) => l.value),
    history: history.map((l) => l.value),
  };
}
