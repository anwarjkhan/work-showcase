import { byKey, createContext } from './normalise/context';
import { work } from './normalise/work';
import { records } from './normalise/records';
import { workProducts } from './normalise/work-products';
import { reviewHistory } from './normalise/pdlc';
import type { NormaliserInput, NormaliserOutput } from './normalise/types';

/** Resolve parents and reference data before joining children. No network, database or implicit clock. */
export function normaliseJira(input: NormaliserInput): NormaliserOutput {
  const c = createContext(input);
  const { rows, out } = c;
  records(c, work(c));
  reviewHistory(c);
  workProducts(c);
  rows.person.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const table of [
    rows.person,
    rows.sprint,
    rows.pmNode,
    rows.deliverable,
    rows.outcome,
    rows.acceptanceCriterion,
    rows.workItem,
    rows.evidence,
    rows.raidItem,
    rows.dependency,
    rows.milestone,
    rows.pdlcRun,
  ]) {
    table.forEach((row, position) => (row.position = position));
  }
  for (const [name, list] of Object.entries(rows)) {
    out.counts[name] = list.length;
    for (const row of list) if ('jiraId' in row && row.jiraId) c.used.add(String(row.jiraId));
  }
  out.recordCount = c.used.size;
  out.errors.sort((a, b) => byKey(a.issueKey, b.issueKey) || a.field.localeCompare(b.field, 'en') || a.code.localeCompare(b.code, 'en'));
  out.findings.sort(
    (a, b) =>
      byKey(a.code, b.code) || byKey(a.issueKeys.join('/'), b.issueKeys.join('/')) || a.message.localeCompare(b.message, 'en'),
  );
  return out;
}
