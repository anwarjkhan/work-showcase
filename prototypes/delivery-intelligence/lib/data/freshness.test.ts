/**
 * Freshness and "stale" labels (packet 12, section 5): the pure rules. F03, F08, F10's screen and F11 are in
 * components/shell/FreshnessLabel.test.tsx; the database reads (F04 to F07, F10, F12) in lib/db/freshness.db.test.ts.
 *
 * Times are written in UTC here (`describeSource(…, 'UTC')`); the label uses the browser's own zone.
 */
import { describe, expect, it } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import type { ProjectFreshness, SourceFreshness } from '@/lib/types';
import { ageText, describeMeta, describeSource, freshness, nextChange, staleAt, timeText, unreadableList } from './freshness';

const START = Date.parse('2026-12-24T09:00:00.000Z');
const at = (minutes: number, ms = 0) => START + minutes * 60_000 + ms;
const iso = (t: number) => new Date(t).toISOString();
const UTC = 'UTC';

const project = (key: string, asOf: number | null, over: Partial<ProjectFreshness> = {}): ProjectFreshness => ({
  key,
  asOf: asOf === null ? null : iso(asOf),
  lastFailure: null,
  waiting: false,
  ...over,
});

function jira(over: Partial<SourceFreshness> = {}): SourceFreshness {
  return {
    system: 'work-tracker',
    asOf: iso(START),
    lastSyncedAt: iso(at(2)),
    recordCount: 10,
    projects: [project('PAY', START)],
    lastFailure: null,
    unreadable: [],
    waitingForPerson: [],
    limitMinutes: 15,
    ...over,
  };
}
const feedOf = (over: Partial<SourceFreshness> = {}): SourceFreshness => ({ ...jira(), system: 'portfolio-system', projects: [], limitMinutes: PORTFOLIO_FEED.staleAfterMinutes, ...over });
const words = (f: SourceFreshness, now: number) => describeSource(f, now, UTC).text;

describe('freshness(asOf, now, limitMinutes)', () => {
  it('F01 14:59.999 is fresh', () => {
    expect(freshness(iso(START), at(14, 59_999), 15)).toBe('fresh');
    expect(words(jira(), at(14, 59_999))).toBe('Jira, as of 09:00');
  });

  it('F02 15:00.000 is stale', () => {
    expect(freshness(iso(START), at(15), 15)).toBe('stale');
    expect(words(jira(), at(15))).toBe('Jira, stale: as of 09:00 (PAY)');
    expect(staleAt(iso(START), 15)).toBe(at(15));
  });

  it('F09 an asOf 5 minutes in the future is a clock problem; within a minute it is not', () => {
    expect(freshness(iso(at(5)), START, 15)).toBe('clock-problem');
    expect(words(jira({ projects: [project('PAY', at(5))] }), START)).toMatch(/^Jira, clock problem/);
    expect(freshness(iso(at(1)), START, 15)).toBe('fresh');
    expect(freshness(iso(at(1, 1)), START, 15)).toBe('clock-problem');
  });

  it('F09 a clock problem clears by itself: the label sets its one timer for the moment it does', () => {
    const item = describeSource(jira({ projects: [project('PAY', at(5))] }), START, UTC);
    expect(item.changeAt).toBe(at(4));
    expect(describeSource(jira({ projects: [project('PAY', at(5))] }), at(4), UTC).state).toBe('fresh');
  });

  it('F07 no asOf is not loaded', () => {
    expect(freshness(null, START, 15)).toBe('not-loaded');
    expect(freshness(undefined, START, 15)).toBe('not-loaded');
  });

  it('F14 a portfolio extract with an as-of 25 hours old is fresh, then at 26 stale', () => {
    expect(PORTFOLIO_FEED.staleAfterMinutes).toBe(26 * 60);
    expect(describeSource(feedOf(), at(25 * 60), UTC).state).toBe('fresh');
    expect(words(feedOf(), at(25 * 60))).toBe('Portfolio system, as of 24 Dec 09:00');
    expect(describeSource(feedOf(), at(26 * 60), UTC).state).toBe('stale');
    expect(words(feedOf(), at(26 * 60))).toBe('Portfolio system, stale: as of 24 Dec 09:00');
  });
});

describe('the words', () => {
  it('S1 the data\'s time, in the given zone, with the date when it is not today', () => {
    expect(timeText(at(4), at(10), UTC)).toBe('09:04');
    expect(timeText(at(4), at(10), 'Asia/Tokyo')).toBe('18:04');
    expect(timeText(at(-60 * 24), at(10), UTC)).toBe('23 Dec 09:00');
    // Midnight UTC on 24 December is still the 23rd in Los Angeles, where it is now the 24th: "today" is the viewer's.
    expect(timeText(at(-9 * 60), at(0), 'America/Los_Angeles')).toBe('23 Dec 16:00');
    expect(timeText(at(-9 * 60), at(0), UTC)).toBe('00:00');
    expect(timeText(Date.parse('2026-09-03T08:05:00Z'), at(0), UTC)).toBe('3 Sep 08:05');
  });

  it('S1 the words do not depend on how long the page has been open; only the state does', () => {
    expect(words(jira(), at(4))).toBe(words(jira(), at(14)));
    // The tooltip's age is worked out when it is shown.
    expect(ageText(at(14) - START)).toBe('14 min');
  });

  it('F04 A started 5 minutes ago and B 20: stale, naming B', () => {
    const f = jira({ asOf: iso(at(0)), projects: [project('A', at(15)), project('B', at(0))] });
    const item = describeSource(f, at(20), UTC);
    expect(item.state).toBe('stale');
    expect(item.text).toBe('Jira, stale: as of 09:00 (B)');
  });

  it('F06 a failed run after a good one 3 minutes ago: fresh, with "last sync failed"', () => {
    const f = jira({ projects: [project('PAY', START, { lastFailure: { at: iso(at(2)), kind: 'failed' } })], lastFailure: { at: iso(at(2)), kind: 'failed' } });
    const item = describeSource(f, at(3), UTC);
    expect(item.state).toBe('fresh');
    expect(item.text).toBe('Jira, as of 09:00, last sync failed (PAY)');
    // The portfolio feed has no projects to name.
    expect(words(feedOf({ lastFailure: { at: iso(at(2)), kind: 'failed' } }), at(3))).toBe('Portfolio system, as of 09:00, last sync failed');
  });

  it('F07 a Jira build with no Jira entry says "Jira, not loaded"', () => {
    const items = describeMeta({ sourceKind: 'jira', freshness: [] }, START, UTC);
    expect(items.map((i) => [i.state, i.text])).toEqual([['not-loaded', 'Jira, not loaded']]);
  });

  it('F07 M1 a project that has never loaded is the oldest: "not loaded (CARD)", with its failure', () => {
    const f = jira({ projects: [project('CARD', null, { lastFailure: { at: iso(at(2)), kind: 'budget' } }), project('PAY', START)] });
    const item = describeSource(f, at(4), UTC);
    expect(item.state).toBe('not-loaded');
    expect(item.text).toBe('Jira, not loaded (CARD), over the hourly limit (CARD)');
    expect(item.changeAt).toBeNull();
  });

  it('F07 S2 a feed that failed but never loaded says "not loaded" with its failure', () => {
    expect(words(feedOf({ asOf: null, lastSyncedAt: null, lastFailure: { at: iso(at(2)), kind: 'failed' } }), at(4))).toBe('Portfolio system, not loaded, last sync failed');
  });

  it('F12 a newer budget stop says "over the hourly limit", and a newer pause "waiting for a person"', () => {
    const budget = jira({ projects: [project('PAY', START, { lastFailure: { at: iso(at(1)), kind: 'budget' } })] });
    expect(words(budget, at(4))).toBe('Jira, as of 09:00, over the hourly limit (PAY)');
    const paused = jira({ projects: [project('PAY', START, { lastFailure: { at: iso(at(1)), kind: 'paused' } })] });
    expect(words(paused, at(20))).toBe('Jira, stale: as of 09:00 (PAY), waiting for a person (PAY)');
  });

  it('F12 M2 a project waiting for a person is named, and the others still give the age and go stale', () => {
    const f = jira({ projects: [project('CARD', at(5)), project('PAY', at(-40), { waiting: true, lastFailure: { at: iso(at(1)), kind: 'paused' } })], waitingForPerson: ['PAY'] });
    const fresh = describeSource(f, at(10), UTC);
    expect(fresh.state).toBe('fresh');
    expect(fresh.text).toBe('Jira, as of 09:05, waiting for a person (PAY)');
    // The timer is kept: CARD turns stale at 15 minutes.
    expect(fresh.changeAt).toBe(at(20));
    expect(describeSource(f, at(20), UTC).text).toBe('Jira, stale: as of 09:05 (CARD), waiting for a person (PAY)');
  });

  it('F12 M2 every project waiting: "waiting for a person", with the oldest time', () => {
    const f = jira({ projects: [project('CARD', at(5), { waiting: true }), project('PAY', at(-40), { waiting: true })], waitingForPerson: ['CARD', 'PAY'] });
    const item = describeSource(f, at(10), UTC);
    expect(item.state).toBe('waiting');
    expect(item.text).toBe('Jira, waiting for a person (CARD, PAY), as of 08:20');
    expect(item.changeAt).toBeNull();
  });

  it('F12 N2 a pause of another project keeps its words while one waits', () => {
    const f = jira({ projects: [project('CARD', at(5), { lastFailure: { at: iso(at(6)), kind: 'paused' } }), project('PAY', at(-40), { waiting: true })] });
    expect(words(f, at(10))).toBe('Jira, as of 09:05, waiting for a person (CARD, PAY)');
  });

  it('F10 a good run with 3 errors: "3 records could not be read", with keys and codes only', () => {
    const unreadable = [
      { key: 'PAY-1', code: 'unresolved-deliverable' },
      { key: 'PAY-2', code: 'bad-date' },
      { key: 'PAY-3', code: 'bad-date' },
    ];
    const item = describeSource(jira({ unreadable }), at(4), UTC);
    expect(item.text).toBe('Jira, as of 09:00, 3 records could not be read');
    expect(item.lead).toBe('Jira, as of 09:00');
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
    expect(describeSource(jira({ unreadable: sneaky }), at(1), UTC).unreadableText).toBe('1 record could not be read');
  });

  it('ages for the tooltip read in minutes, then hours, then days', () => {
    expect(ageText(-30_000)).toBe('0 min');
    expect(ageText(119 * 60_000)).toBe('119 min');
    expect(ageText(120 * 60_000)).toBe('2 h');
    expect(ageText(48 * 3_600_000)).toBe('2 days');
  });

  it('the next change is the earliest moment a fresh source turns stale', () => {
    const items = describeMeta({ sourceKind: 'jira', freshness: [jira(), feedOf()] }, at(3), UTC);
    expect(nextChange(items)).toBe(at(15));
    expect(nextChange(describeMeta({ sourceKind: 'jira', freshness: [jira()] }, at(16), UTC))).toBeNull();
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
