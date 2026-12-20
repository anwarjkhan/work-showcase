/** The model risk inventory (task 04.1) must keep up with the code. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_CATALOGUE, AGENT_IDS } from '@/lib/agents/catalogue';
import { RULE_SEVERITY, RULE_THRESHOLDS } from '@/lib/config/thresholds';
import type { RuleId } from '@/lib/types';
import { RULE_IDS } from './findings';

const file = fileURLToPath(new URL('../../../../delivery/stage-2/rules-inventory.md', import.meta.url));
const text = readFileSync(file, 'utf8');
/** The cells of the one table row whose first cell is `name`. */
function row(name: string): string[] {
  const rows = text.split(/\r?\n/).filter((l) => l.startsWith(`| ${name} |`));
  expect(rows, name).toHaveLength(1);
  return rows[0]!.split('|').map((c) => c.trim()).slice(1, -1);
}
function code(cell: string): string {
  const link = /\]\(([^)]+)\)/.exec(cell)![1]!;
  return readFileSync(path.resolve(path.dirname(file), link), 'utf8');
}

describe('rules-inventory.md', () => {
  it.each(RULE_IDS)('%s has one row, with its severity and its code', (id: RuleId) => {
    const cells = row(id);
    expect(cells[2]!.toLowerCase().split(';')[0]).toBe(RULE_SEVERITY[id]);
    expect(code(cells[3]!)).toContain(`export const rule${id}: Rule`);
  });

  it('lists no rule that does not exist', () => {
    expect([...text.matchAll(/^\| (R\d+) \|/gm)].map((m) => m[1])).toEqual(RULE_IDS);
  });

  it.each(['DQ1', 'DQ2', 'DQ3', 'DQ4', 'DQ5', 'DQ6', 'DQ7', 'DQ8'])('%s has one row and its code', (id) => {
    expect(code(row(id)[2]!)).toContain(`'${id}'`);
  });

  it.each(AGENT_IDS)('agent %s has one row and its code', (id) => {
    const cells = row(AGENT_CATALOGUE[id].name);
    expect(code(cells[3]!)).toContain(`AGENT_CATALOGUE['${id}']`);
    if (AGENT_CATALOGUE[id].mode === 'read-only') expect(cells[2]).toBe('Nothing');
  });

  it('quotes the thresholds in use', () => {
    expect(row('R1')[1]).toContain(`${RULE_THRESHOLDS.milestoneWindowDays} days and under ${RULE_THRESHOLDS.milestoneMinClosedRatio * 100}%`);
    expect(row('R4')[1]).toContain(`${RULE_THRESHOLDS.raidStaleDays} days`);
    expect(row('R7')[1]).toContain(`${RULE_THRESHOLDS.raidDuplicateSimilarity * 100}%`);
    expect(row('Evidence-based status')[2]).toContain(`${RULE_THRESHOLDS.staleDataDays} days`);
  });

  it('has no broken link', () => {
    for (const [, link] of text.matchAll(/\]\(([^)#]+)/g)) expect(existsSync(path.resolve(path.dirname(file), link!)), link).toBe(true);
  });
});
