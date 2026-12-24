/**
 * The states and the overall result (packet 15, rule 3), the 10% rule (rule 5, A10), the exit codes (A28) and the
 * deferred reasons (A29).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFERRED_REASONS, deferral, exitCode, overallResult, RULES, STATES, statusValues, type DeferredReasonId } from './rules';
import type { AcceptanceOutput } from './types';

type Lists = Parameters<typeof overallResult>[0];
const empty: Lists = { counts: [], fields: [], notChecked: [], deferred: [], leftOut: [], changedSince: [] };
const match = { what: 'x', source: 1, database: 1, missing: [], extra: [], state: 'match' as const };
const different = { ...match, database: 0, missing: ['DEMO-1'], state: 'different' as const };
const field: AcceptanceOutput['fields'][number] = { record: 'workItem', key: 'DEMO-1', field: 'summary', source: 'a', database: 'b', state: 'different' };

describe('the deferred reasons', () => {
  it('A29 deferred with a reason not in DEFERRED_REASONS fails', () => {
    expect(() => deferral('Owner of deliverable DEMO-3', 'owner-elsewhere' as DeferredReasonId)).toThrow(/not in DEFERRED_REASONS/);
    expect(() => deferral('x', 'toString' as DeferredReasonId)).toThrow(/not in DEFERRED_REASONS/);
  });

  it('A29 the list holds exactly owner-pts and held-slot, each with why and until', () => {
    expect(Object.keys(DEFERRED_REASONS).sort()).toEqual(['held-slot', 'owner-pts']);
    for (const [id, r] of Object.entries(DEFERRED_REASONS)) {
      expect(r.why.length, id).toBeGreaterThan(10);
      expect(r.until.length, id).toBeGreaterThan(10);
      expect(deferral('x', id as DeferredReasonId)).toEqual({ what: 'x', reason: id, why: r.why, until: r.until });
    }
    // The held-slot wording does not say why the slot is held (rule 7).
    expect(JSON.stringify(DEFERRED_REASONS['held-slot'])).not.toMatch(/restrict|secur|purge/i);
  });

  it('A29 the check makes deferred items only through deferral()', () => {
    const source = readFileSync(new URL('./check.ts', import.meta.url), 'utf8');
    const pushes = [...source.matchAll(/deferred\.push\(([^)]*)/g)].map((m) => m[1]!);
    expect(pushes.length).toBeGreaterThan(0);
    for (const p of pushes) expect(p).toMatch(/^deferral\(/);
    // Only the deliverable owner is deferred by a rule.
    expect(RULES.filter((r) => r.deferred).map((r) => `${r.record}.${r.field}:${r.deferred}`)).toEqual(['deliverable.owner:owner-pts']);
  });
});

describe('the overall result', () => {
  it('has five states', () => {
    expect(STATES).toEqual(['match', 'different', 'not checked', 'deferred', 'not applicable']);
  });

  it('A28 pass only when nothing is different, not checked, deferred or left out', () => {
    expect(overallResult({ ...empty, counts: [match] }, 0)).toBe('pass');
    expect(exitCode('pass')).toBe(0);
  });

  it('A28 deferred, left out or changed since give pass with exceptions at most, exit code 2', () => {
    const d = deferral('Owner of deliverable DEMO-3', 'owner-pts');
    expect(overallResult({ ...empty, counts: [match], deferred: [d] }, 0)).toBe('pass with exceptions');
    expect(overallResult({ ...empty, counts: [match], leftOut: [{ key: 'DEMO-5', reason: 'r' }] }, 0)).toBe('pass with exceptions');
    expect(overallResult({ ...empty, counts: [match], changedSince: [{ key: 'DEMO-5', because: 'b' }] }, 0)).toBe('pass with exceptions');
    expect(exitCode('pass with exceptions')).toBe(2);
  });

  it('A28 skipped is not equal: not checked is a failure, as a difference is, exit code 1', () => {
    expect(overallResult({ ...empty, counts: [match], notChecked: [{ what: 'outcome weight', reason: 'r' }] }, 0)).toBe('fail');
    expect(overallResult({ ...empty, counts: [different] }, 0)).toBe('fail');
    expect(overallResult({ ...empty, counts: [match], fields: [field] }, 0)).toBe('fail');
    expect(overallResult({ ...empty, counts: [{ ...match, state: 'not checked' as never }] }, 0)).toBe('fail');
    expect(exitCode('fail')).toBe(1);
    expect(exitCode('run the sync and try again')).toBe(1);
  });

  it('A10 more than 10% of the sample changed since is run the sync and try again, 10% is not', () => {
    expect(overallResult({ ...empty, counts: [match] }, 0.11)).toBe('run the sync and try again');
    expect(overallResult({ ...empty, counts: [match] }, 6 / 56)).toBe('run the sync and try again');
    expect(overallResult({ ...empty, counts: [match] }, 0.1)).toBe('pass');
    expect(overallResult({ ...empty, counts: [match], changedSince: [{ key: 'k', because: 'b' }] }, 5 / 56)).toBe('pass with exceptions');
  });
});

describe('status values from the template', () => {
  it('A04 RAID and milestone statuses are read from the template workflows, as C14 says (review 15.1 nit)', () => {
    expect(statusValues('raid')).toEqual({ Identified: 'open', Assessed: 'open', Mitigating: 'mitigating', Closed: 'closed' });
    expect(statusValues('milestone')).toEqual({ Planned: 'planned', Met: 'met', Missed: 'missed' });
  });
});
