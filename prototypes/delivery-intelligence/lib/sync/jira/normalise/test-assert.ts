/**
 * Assertions for the normaliser tests. Each one fails with an assertion about the thing
 * under test when the output has nothing in it (the stub's output), never with a
 * TypeError from indexing a missing row.
 */
import { expect } from 'vitest';
import type { DataQualityFinding, NormaliserOutput, SyncError } from './types';

/** An expected instant. Timestamps are compared as instants, so `+0000` and `Z` spellings are the same. N11 pins the spelling itself. */
export interface Instant {
  readonly instant: string;
}
export function at(iso: string): Instant {
  return { instant: iso };
}
function isInstant(v: unknown): v is Instant {
  return typeof v === 'object' && v !== null && 'instant' in v && Object.keys(v).length === 1;
}

type AnyRow = Record<string, unknown>;

/**
 * The row must exist, and each listed column must hold the value given. A column the
 * row leaves out counts as null (an insert without it stores null).
 */
export function expectRow(row: object | undefined, expected: Record<string, unknown>, what: string): void {
  expect(row, `${what}: the row is there`).toBeDefined();
  for (const [column, want] of Object.entries(expected)) {
    const raw = (row as AnyRow)[column];
    const got = raw === undefined ? null : raw;
    if (isInstant(want)) {
      expect(typeof got === 'string' ? new Date(got).toISOString() : got, `${what}.${column}`).toBe(new Date(want.instant).toISOString());
    } else {
      expect(got, `${what}.${column}`).toEqual(want);
    }
  }
}

/** The one row where `column` holds `value`; fails (by assertion) when there is none or several. */
export function rowWhere<T extends object>(rows: readonly T[], column: string, value: unknown, what: string): T {
  const hits = rows.filter((r) => (r as AnyRow)[column] === value);
  expect(hits.length, `${what}: exactly one row with ${column} = ${String(value)}`).toBe(1);
  return hits[0] as T;
}

/** Same, but the row may be absent: returns undefined. At most one row may match. */
export function maybeRowWhere<T extends object>(rows: readonly T[], column: string, value: unknown): T | undefined {
  const hits = rows.filter((r) => (r as AnyRow)[column] === value);
  expect(hits.length, `at most one row with ${column} = ${String(value)}`).toBeLessThanOrEqual(1);
  return hits[0];
}

export function values<T extends object>(rows: readonly T[], column: string): unknown[] {
  return rows.map((r) => (r as AnyRow)[column]);
}

// ---------------------------------------------------------------------------
// Errors and findings
// ---------------------------------------------------------------------------

/** `code|issueKey|field` of every error, sorted. Compare with the list the case expects. */
export function errorTriples(out: NormaliserOutput): string[] {
  return out.errors.map((e) => `${e.code}|${e.issueKey}|${e.field}`).sort();
}

/** `code:key,key` of every finding, sorted. */
export function findingPairs(out: NormaliserOutput): string[] {
  return out.findings.map((f) => `${f.code}:${f.issueKeys.join(',')}`).sort();
}

/** The one error with this code for this issue and field (exactly one, as the case file says). */
export function oneError(out: NormaliserOutput, code: string, issueKey: string, field?: string): SyncError {
  const hits = out.errors.filter((e) => e.code === code && e.issueKey === issueKey && (field === undefined || e.field === field));
  expect(hits.length, `exactly one ${code} error for ${issueKey}${field ? ` on ${field}` : ''}`).toBe(1);
  return hits[0] as SyncError;
}

export function errorsFor(out: NormaliserOutput, issueKey: string): SyncError[] {
  return out.errors.filter((e) => e.issueKey === issueKey);
}

export function oneFinding(out: NormaliserOutput, code: string): DataQualityFinding {
  const hits = out.findings.filter((f) => f.code === code);
  expect(hits.length, `exactly one ${code} finding`).toBe(1);
  return hits[0] as DataQualityFinding;
}

/** A message is a non-empty full sentence that names the issue key. The wording is not pinned. */
export function expectSentence(message: string, ...keys: string[]): void {
  expect(typeof message, 'message is text').toBe('string');
  expect(message.trim().length, 'message is not empty').toBeGreaterThan(15);
  expect(message, 'message ends like a sentence').toMatch(/[.!?]$/);
  for (const key of keys) expect(message, `message names ${key}`).toContain(key);
}

/** Issue keys sort by project, then by number: `DEMO-9` before `DEMO-10` (C13). */
export function compareKeys(a: string, b: string): number {
  const [pa, na] = splitKey(a);
  const [pb, nb] = splitKey(b);
  if (pa !== pb) return pa < pb ? -1 : 1;
  return na - nb;
}
function splitKey(key: string): [string, number] {
  const i = key.lastIndexOf('-');
  return [key.slice(0, i), Number(key.slice(i + 1))];
}
