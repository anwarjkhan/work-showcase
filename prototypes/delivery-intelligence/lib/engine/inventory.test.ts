/** The model risk inventory (task 04.1) must keep up with the code. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_CATALOGUE, AGENT_IDS } from '@/lib/agents/catalogue';
import { RULE_SEVERITY, RULE_THRESHOLDS } from '@/lib/config/thresholds';
import type { RuleId } from '@/lib/types';
import { DATA_QUALITY_CODES, type DataQualityCode } from '@/lib/sync/jira/normalise/types';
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

  // What each check says in the inventory, and what its code says when it raises it. Typed so that a new code needs an entry here.
  const DQ_WORDS: Record<DataQualityCode, { inventory: RegExp; raised: string }> = {
    DQ1: { inventory: /claimed by two deliverables/, raised: 'both claim' },
    DQ2: { inventory: /skipped a lifecycle stage/, raised: 'skipped a stage' },
    DQ3: { inventory: /status is not in the status map/, raised: 'has unmapped status' },
    DQ4: { inventory: /each other's parent/, raised: 'form a parent cycle' },
    DQ5: { inventory: /no Epic above/, raised: 'has no Epic in its parent chain' },
    DQ6: { inventory: /assigned to an agent has no human reviewer/, raised: 'without a human reviewer' },
    DQ7: { inventory: /decided a gate before the required reviews/, raised: 'gate decision before the required reviews' },
    DQ8: { inventory: /Two investment requests claim the same target/, raised: 'Multiple requests claim' },
    DQ9: { inventory: /history disagrees with its status/, raised: 'has a history that ends at' },
    DQ10: { inventory: /sprint that is on no board/, raised: 'which is not on a board the sync reads' },
    DQ11: { inventory: /review is in doubt/, raised: 'is a review whose stage and role cannot both be read' },
    DQ12: { inventory: /type the sync does not know/, raised: 'a type the sync does not know' },
  };

  it('lists no data-quality check that does not exist', () => {
    expect([...text.matchAll(/^\| (DQ\d+) \|/gm)].map((m) => m[1])).toEqual([...DATA_QUALITY_CODES]);
  });

  it.each(DATA_QUALITY_CODES)('%s has one row, its description, and a linked file that raises it', (id) => {
    const cells = row(id);
    const words = DQ_WORDS[id];
    expect(words, `${id} needs an entry in DQ_WORDS`).toBeDefined();
    expect(cells[1]).toMatch(words.inventory);
    const source = code(cells[2]!);
    // The file raises this code, with this message: a file that only names the code (types.ts) does not count.
    const raise = new RegExp(`(?:finding\\(\\s*|code:\\s*)'${id}'[\\s\\S]{0,400}?${words.raised.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    expect(source, `${id} is not raised by its linked file`).toMatch(raise);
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

  it('lists the other judgements, and the file that holds the forecast numbers', () => {
    expect(code(row('Suggestion to move a deliverable back a stage')[3]!)).toContain('export function moveBackSuggestion');
    expect(code(row('Order of deliverables on the executive timeline')[3]!)).toContain('slipping.has(id) ? 4 : 0');
    expect(code(row('Forecast end')[3]!)).toContain('FORECAST_LOOKBACK_DAYS');
    expect(text).toContain('lib/engine/constants.ts');
    expect(readFileSync(path.resolve(path.dirname(file), '../../prototypes/delivery-intelligence/lib/engine/constants.ts'), 'utf8')).toContain(`FORECAST_LOOKBACK_DAYS = ${42}`);
  });

  it('says R5 also fires when no status is reported', () => {
    expect(row('R5')[1]).toContain('or has no reported status');
    expect(code(row('R5')[3]!)).toContain('reportedRag === null');
  });

  it('has no broken link', () => {
    for (const [, link] of text.matchAll(/\]\(([^)#]+)/g)) expect(existsSync(path.resolve(path.dirname(file), link!)), link).toBe(true);
  });
});
