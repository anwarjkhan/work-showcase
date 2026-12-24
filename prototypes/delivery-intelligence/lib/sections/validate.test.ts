import { afterEach, describe, expect, it, vi } from 'vitest';
import { SECTION_SWITCHES, SECTIONS_PROFILES, SWITCHABLE_IDS, type SwitchTable } from '@/lib/config/section-switches';
import { syntheticBundle } from '@/lib/data/bundle-synthetic';
import { sectionsPreview, sectionsProfile } from '../../scripts/sections-profile.mjs';
import { evaluateSection } from './evaluate';
import { assertSwitches, switchProblems, validPortfolioIds } from './validate';
import { activeSwitches, profileFromEnv, resetActiveSwitches, viewerFromEnv } from './profile';

const bundle = syntheticBundle();
const valid = validPortfolioIds(bundle);

describe('valid portfolios', () => {
  it('include those of the book and of every function that can be loaded on demand', () => {
    expect(valid.has('pf-ccr')).toBe(true);
    expect(valid.has('pf-tlq')).toBe(true);
    expect(valid.has('pf-nope')).toBe(false);
  });
});

describe('S15 a table that cannot be used', () => {
  const cases: Array<[string, SwitchTable | Record<string, unknown>, string]> = [
    ['a switch for portfolio', { portfolio: { state: 'off' } }, '"portfolio" is always on'],
    ['a switch for approvals', { approvals: { state: 'off' } }, '"approvals" is always on'],
    ['a switch for a fixed entry', { 'slide.cover': { state: 'off' } }, '"slide.cover" is fixed'],
    ['an unknown entry', { 'global.mapp': { state: 'on', except: [] } }, '"global.mapp" is not a known section'],
    ['an unknown portfolio in chosen', { plan: { state: 'chosen', portfolios: ['pf-ccr', 'pf-ccrr'] } }, 'unknown portfolio "pf-ccrr"'],
    ['an unknown portfolio in except', { 'global.map': { state: 'on', except: ['pf-zzz'] } }, '"global.map" names the unknown portfolio "pf-zzz"'],
  ];
  it.each(cases)('%s is an error that names it', (_name, table, text) => {
    const problems = switchProblems(table as SwitchTable, valid);
    expect(problems.join('\n')).toContain(text);
    expect(() => assertSwitches('sample', table as SwitchTable, valid)).toThrow(text);
  });

  it('accepts a sound table', () => {
    expect(switchProblems({ plan: { state: 'chosen', portfolios: ['pf-tlq'] } }, valid)).toEqual([]);
  });
});

describe('the real profiles', () => {
  it.each(SECTIONS_PROFILES)('%s has no problems', (profile) => {
    expect(switchProblems(SECTION_SWITCHES[profile], valid)).toEqual([]);
  });

  it('sample has a switch for every switchable entry, so nothing disappears by accident', () => {
    const missing = SWITCHABLE_IDS.filter((id) => !SECTION_SWITCHES.sample[id]);
    expect(missing).toEqual([]);
  });

  it('sample turns everything on, as the app is today, except the screens that are still previews', () => {
    expect(SWITCHABLE_IDS.filter((id) => SECTION_SWITCHES.sample[id]?.state !== 'on')).toEqual(['estate']);
    expect(SECTION_SWITCHES.sample.estate).toEqual({ state: 'preview' });
  });

  it('08.8: the estate screen has no entry in production, which means off', () => {
    expect('estate' in SECTION_SWITCHES.production).toBe(false);
  });

  it('production leaves an entry out as off, so a new section starts hidden', () => {
    const left = SWITCHABLE_IDS[0]!;
    const table = { ...SECTION_SWITCHES.production, [left]: { state: 'on', except: [] } } as SwitchTable;
    delete table[left];
    const v = evaluateSection(left, table, { previews: true }, ['pf-ccr'], false);
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('off');
    // and it is hidden for every viewer, previewers and admins included
    expect(evaluateSection('global.map', {}, { previews: true }, ['pf-ccr'], false).visible).toBe(false);
  });

  it('test hides a screen, a part and leaves one portfolio out of a part', () => {
    expect(SECTION_SWITCHES.test.evidence).toEqual({ state: 'off' });
    expect(SECTION_SWITCHES.test['plan.dependencies']).toEqual({ state: 'off' });
    expect(SECTION_SWITCHES.test['global.map']).toEqual({ state: 'on', except: ['pf-ccr'] });
  });
});

describe('S17 the profile named by the build', () => {
  it('stops the build for an unknown profile and names it', () => {
    expect(() => sectionsProfile('synthetic', 'staging')).toThrow(/NEXT_PUBLIC_SECTIONS_PROFILE.*"staging"/);
    expect(() => profileFromEnv('staging')).toThrow(/"staging"/);
  });

  it('stops the build when it is unset with a database source', () => {
    expect(() => sectionsProfile('db', undefined)).toThrow(/must be set when DATA_SOURCE is "db"/);
    expect(() => sectionsProfile('db', '')).toThrow(/must be set/);
  });

  it('refuses the test profile with a database source', () => {
    expect(() => sectionsProfile('db', 'test')).toThrow(/"test".*synthetic/);
  });

  it('defaults to sample for a synthetic build, and accepts the three names', () => {
    expect(sectionsProfile('synthetic', undefined)).toBe('sample');
    expect(sectionsProfile('synthetic', '')).toBe('sample');
    expect(sectionsProfile('synthetic', 'test')).toBe('test');
    expect(sectionsProfile('db', 'production')).toBe('production');
    expect(profileFromEnv(undefined)).toBe('sample');
  });
});

describe('previews', () => {
  it('are off unless the build sets the flag to 1, and never read from anywhere else', () => {
    expect(viewerFromEnv(undefined).previews).toBe(false);
    expect(viewerFromEnv('').previews).toBe(false);
    expect(viewerFromEnv('true').previews).toBe(false);
    expect(viewerFromEnv('1').previews).toBe(true);
    expect(sectionsPreview('1')).toBe('1');
    expect(sectionsPreview(undefined)).toBe('');
    expect(() => sectionsPreview('yes')).toThrow(/"yes"/);
  });
});

describe('activeSwitches', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetActiveSwitches();
  });

  it('returns the table of the profile the build names', () => {
    vi.stubEnv('NEXT_PUBLIC_SECTIONS_PROFILE', 'production');
    expect(activeSwitches()).toBe(SECTION_SWITCHES.production);
    vi.stubEnv('NEXT_PUBLIC_SECTIONS_PROFILE', 'test');
    expect(activeSwitches()).toBe(SECTION_SWITCHES.test);
    vi.stubEnv('NEXT_PUBLIC_SECTIONS_PROFILE', '');
    expect(activeSwitches()).toBe(SECTION_SWITCHES.sample);
  });

  it('checks the table against the portfolios and throws, naming the problem', () => {
    vi.stubEnv('NEXT_PUBLIC_SECTIONS_PROFILE', 'production');
    const table = SECTION_SWITCHES.production as Record<string, unknown>;
    table.portfolio = { state: 'off' };
    table.plan = { state: 'chosen', portfolios: ['pf-misspelt'] };
    try {
      expect(() => activeSwitches()).toThrow(/"portfolio" is always on/);
      expect(() => activeSwitches()).toThrow(/"plan" names the unknown portfolio "pf-misspelt"/);
    } finally {
      delete table.portfolio;
      table.plan = { state: 'off' };
    }
    expect(activeSwitches()).toBe(SECTION_SWITCHES.production);
  });

  it('refuses an unknown profile', () => {
    vi.stubEnv('NEXT_PUBLIC_SECTIONS_PROFILE', 'staging');
    expect(() => activeSwitches()).toThrow(/"staging"/);
  });
});
