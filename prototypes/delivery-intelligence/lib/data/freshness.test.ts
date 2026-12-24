/**
 * Freshness and "stale" labels (packet 12, section 5): the pure rules. F03, F08, F10's screen and F11 are in
 * components/shell/FreshnessLabel.test.tsx; the database reads (F04 to F07, F10, F12) in lib/db/freshness.db.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import type { SourceFreshness } from '@/lib/types';
import { ageText, describeMeta, describeSource, freshness, nextChange, staleAt, unreadableList } from './freshness';

const START = Date.parse('2026-12-24T09:00:00.000Z');
const at = (minutes: number, ms = 0) => START + minutes * 60_000 + ms;
const iso = (t: number) => new Date(t).toISOString();

function jira(over: Partial<SourceFreshness> = {}): SourceFreshness {
  return {
    system: 'work-tracker',
    asOf: iso(START),
    lastSyncedAt: iso(at(2)),
    recordCount: 10,
    projects: [{ key: 'PAY', asOf: iso(START) }],
    lastFailure: null,
    unreadable: [],
    waitingForPerson: [],
    limitMinutes: 15,
    ...over,
  };
}

describe('freshness(asOf, now, limitMinutes)', () => {
  it('F01 14:59.999 is fresh', () => {
    expect(freshness(iso(START), at(14, 59_999), 15)).toBe('fresh');
    expect(describeSource(jira(), at(14, 59_999)).text).toBe('Jira, 14 min ago');
  });

  it('F02 15:00.000 is stale', () => {
    expect(freshness(iso(START), at(15), 15)).toBe('stale');
    expect(describeSource(jira(), at(15)).text).toBe('Jira, stale: 15 min old (PAY)');
    expect(staleAt(iso(START), 15)).toBe(at(15));
  });

  it('F09 an asOf 5 minutes in the future is a clock problem; within a minute it is not', () => {
    expect(freshness(iso(at(5)), START, 15)).toBe('clock-problem');
    expect(describeSource(jira({ asOf: iso(at(5)) }), START).text).toMatch(/^Jira, clock problem/);
    expect(freshness(iso(at(1)), START, 15)).toBe('fresh');
    expect(freshness(iso(at(1, 1)), START, 15)).toBe('clock-problem');
  });

  it('F07 no asOf is not loaded', () => {
    expect(freshness(null, START, 15)).toBe('not-loaded');
    expect(freshness(undefined, START, 15)).toBe('not-loaded');
  });

  it('F14 a portfolio extract with an as-of 25 hours old is fresh, then at 26 stale', () => {
    expect(PORTFOLIO_FEED.staleAfterMinutes).toBe(26 * 60);
    const feed: SourceFreshness = { ...jira(), system: 'portfolio-system', projects: [], limitMinutes: PORTFOLIO_FEED.staleAfterMinutes };
    expect(describeSource(feed, at(25 * 60)).state).toBe('fresh');
    expect(describeSource(feed, at(25 * 60)).text).toBe('Portfolio system, 25 h ago');
    expect(describeSource(feed, at(26 * 60)).state).toBe('stale');
    expect(describeSource(feed, at(26 * 60)).text).toBe('Portfolio system, stale: 26 h old');
  });
});

describe('the words', () => {
  it('F04 A started 5 minutes ago and B 20: stale, naming B', () => {
    const f = jira({ asOf: iso(at(0)), projects: [{ key: 'A', asOf: iso(at(15)) }, { key: 'B', asOf: iso(at(0)) }] });
    const item = describeSource(f, at(20));
    expect(item.state).toBe('stale');
    expect(item.text).toBe('Jira, stale: 20 min old (B)');
  });

  it('F06 a failed run after a good one 3 minutes ago: fresh, with "last sync failed"', () => {
    const item = describeSource(jira({ lastFailure: { at: iso(at(2)), kind: 'failed' } }), at(3));
    expect(item.state).toBe('fresh');
    expect(item.text).toBe('Jira, 3 min ago, last sync failed');
  });

  it('F07 a Jira build with no Jira entry says "Jira, not loaded"', () => {
    const items = describeMeta({ sourceKind: 'jira', freshness: [] }, START);
    expect(items.map((i) => [i.state, i.text])).toEqual([['not-loaded', 'Jira, not loaded']]);
  });

  it('F12 a newer budget stop says "over the hourly limit", and a newer pause "waiting for a person"', () => {
    expect(describeSource(jira({ lastFailure: { at: iso(at(1)), kind: 'budget' } }), at(4)).text).toBe('Jira, 4 min ago, over the hourly limit');
    expect(describeSource(jira({ lastFailure: { at: iso(at(1)), kind: 'paused' } }), at(20)).text).toBe('Jira, stale: 20 min old (PAY), waiting for a person');
  });

  it('F12 P1 a backfill waiting for a person reads "waiting for a person" instead of an age', () => {
    const item = describeSource(jira({ waitingForPerson: ['PAY'], lastFailure: { at: iso(at(1)), kind: 'paused' } }), at(40));
    expect(item.state).toBe('waiting');
    expect(item.text).toBe('Jira, waiting for a person (PAY)');
    expect(item.staleAt).toBeNull();
  });

  it('F10 a good run with 3 errors: "3 records could not be read", with keys and codes only', () => {
    const unreadable = [
      { key: 'PAY-1', code: 'unresolved-deliverable' },
      { key: 'PAY-2', code: 'bad-date' },
      { key: 'PAY-3', code: 'bad-date' },
    ];
    const item = describeSource(jira({ unreadable }), at(4));
    expect(item.text).toBe('Jira, 4 min ago, 3 records could not be read');
    expect(item.lead).toBe('Jira, 4 min ago');
    expect(item.unreadable).toEqual(unreadable);
    expect(item.unreadableCount).toBe(3);
  });

  it('F10 the list drops anything that is not an issue key and a code, and counts records by key', () => {
    const sneaky = [
      { key: 'PAY-1', code: 'bad-date', message: 'PAY-1 has the date 31 Feb.', value: '2026-02-31' },
      { key: 'PAY-1', code: 'bad-date' },
      { key: 'PAY-1', code: 'unresolved-deliverable' },
      { key: 'A secret title', code: 'bad-date' },
      { key: 'PAY-4', code: 'Value was "TD-1"' },
    ] as SourceFreshness['unreadable'];
    const list = unreadableList(sneaky);
    expect(list).toEqual([
      { key: 'PAY-1', code: 'bad-date' },
      { key: 'PAY-1', code: 'unresolved-deliverable' },
    ]);
    for (const u of list) expect(Object.keys(u)).toEqual(['key', 'code']);
    expect(describeSource(jira({ unreadable: sneaky }), at(1)).unreadableText).toBe('1 record could not be read');
  });

  it('ages read in minutes, then hours, then days', () => {
    expect(ageText(-30_000)).toBe('0 min');
    expect(ageText(119 * 60_000)).toBe('119 min');
    expect(ageText(120 * 60_000)).toBe('2 h');
    expect(ageText(48 * 3_600_000)).toBe('2 days');
  });

  it('the next change is the earliest moment a fresh source turns stale', () => {
    const items = describeMeta(
      { sourceKind: 'jira', freshness: [jira(), { ...jira(), system: 'portfolio-system', projects: [], limitMinutes: PORTFOLIO_FEED.staleAfterMinutes }] },
      at(3),
    );
    expect(nextChange(items)).toBe(at(15));
    expect(nextChange(describeMeta({ sourceKind: 'jira', freshness: [jira()] }, at(16)))).toBeNull();
  });
});

describe('sample data', () => {
  it('F08 the sample book is never called stale and its freshness keeps its sync times', () => {
    const meta = createSyntheticPortfolio(DEFAULT_SEED).meta;
    // Years after the sample's dates, and before them: still nothing.
    for (const now of [Date.parse('2030-01-01T00:00:00Z'), Date.parse('2020-01-01T00:00:00Z')]) expect(describeMeta(meta, now)).toEqual([]);
    expect(describeMeta({ ...meta, sourceKind: 'stub' }, Date.parse('2030-01-01T00:00:00Z'))).toEqual([]);
    for (const f of meta.freshness) {
      expect(f.asOf).toBe(f.lastSyncedAt);
      expect(f).toMatchObject({ projects: [], lastFailure: null, unreadable: [], waitingForPerson: [] });
    }
    expect(meta.freshness.map((f) => [f.system, f.lastSyncedAt])).toEqual([
      ['portfolio-system', '2027-03-07T22:00:00.000Z'],
      ['work-tracker', '2027-03-08T06:00:00.000Z'],
      ['test-harness', '2027-03-08T06:30:00.000Z'],
      ['document-store', '2027-03-07T20:00:00.000Z'],
      ['control-register', '2027-03-07T18:00:00.000Z'],
      ['release-tool', '2027-03-07T18:30:00.000Z'],
    ]);
  });

  it('F13 the sample book uses the same limits as the sync config', () => {
    const meta = createSyntheticPortfolio(DEFAULT_SEED).meta;
    expect(meta.freshness.find((f) => f.system === 'work-tracker')!.limitMinutes).toBe(JIRA_CONFIG.staleAfterMinutes);
    expect(meta.freshness.find((f) => f.system === 'portfolio-system')!.limitMinutes).toBe(PORTFOLIO_FEED.staleAfterMinutes);
  });
});
