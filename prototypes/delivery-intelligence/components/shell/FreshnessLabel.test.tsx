// @vitest-environment jsdom
/**
 * The freshness label in the browser (packet 12, section 5): F03, F08, F10's list and F11. The rules themselves are
 * in lib/data/freshness.test.ts.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_ON, mountStore, ORDINARY, renderPage } from '@/components/sections/harness';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { SectionsProvider } from '@/lib/sections/context';
import { createDemoStore } from '@/lib/store/store';
import { DemoStoreProvider } from '@/lib/store/provider';
import { NOT_SWITCHABLE } from '@/lib/config/sections';
import { SECTION_SWITCHES, SWITCHABLE_IDS, type SwitchTable } from '@/lib/config/section-switches';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import type { PortfolioMeta, SourceFreshness } from '@/lib/types';
import { FreshnessLabelView } from './FreshnessLabel';
import { PortfolioScreen } from '@/components/portfolio/PortfolioScreen';
import { TopBar } from './TopBar';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const START = Date.parse('2026-12-24T09:00:00.000Z');
const iso = (t: number) => new Date(t).toISOString();

function jiraMeta(over: Partial<SourceFreshness> = {}): Pick<PortfolioMeta, 'sourceKind' | 'freshness'> {
  return {
    sourceKind: 'jira',
    freshness: [
      {
        system: 'work-tracker',
        asOf: iso(START),
        lastSyncedAt: iso(START + 60_000),
        recordCount: 10,
        projects: [{ key: 'PAY', asOf: iso(START) }],
        lastFailure: null,
        unreadable: [],
        waitingForPerson: [],
        limitMinutes: 15,
        ...over,
      },
    ],
  };
}

const label = () => screen.getByTestId('freshness-label');
const live = () => screen.getByTestId('freshness-announcement');

describe('F03 an open page whose clock moves from 14:59 to 15:00', () => {
  it('F03 the label changes at the exact moment and is announced once, by one setTimeout', () => {
    vi.useFakeTimers({ now: START + 14 * 60_000 + 59_000 });
    const timeouts = vi.spyOn(globalThis, 'setTimeout');
    const intervals = vi.spyOn(globalThis, 'setInterval');
    render(<FreshnessLabelView meta={jiraMeta()} />);
    expect(label()).toHaveProperty('dataset.state', 'fresh');
    expect(label().textContent).toContain('Jira, 14 min ago');
    expect(live().getAttribute('aria-live')).toBe('polite');
    expect(live().textContent).toBe('');
    // One timer, set for 15:00.000: no polling.
    expect(vi.getTimerCount()).toBe(1);
    expect(timeouts).toHaveBeenCalledTimes(1);
    expect(timeouts.mock.calls[0]![1]).toBe(1_000);
    expect(intervals).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(999));
    expect(label()).toHaveProperty('dataset.state', 'fresh');
    act(() => vi.advanceTimersByTime(1));
    expect(label()).toHaveProperty('dataset.state', 'stale');
    expect(label().textContent).toContain('Jira, stale: 15 min old (PAY)');
    expect(live().textContent).toBe('Data is now stale. Jira, stale: 15 min old (PAY).');
    // Nothing more is scheduled, so nothing is announced again.
    expect(vi.getTimerCount()).toBe(0);
    const announced = live().textContent;
    act(() => vi.advanceTimersByTime(60 * 60_000));
    expect(live().textContent).toBe(announced);
    expect(timeouts).toHaveBeenCalledTimes(1);
    expect(intervals).not.toHaveBeenCalled();
  });

  it('F03 a page opened already stale says so in the label and announces nothing', () => {
    vi.useFakeTimers({ now: START + 20 * 60_000 });
    render(<FreshnessLabelView meta={jiraMeta()} />);
    expect(label()).toHaveProperty('dataset.state', 'stale');
    expect(live().textContent).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('F08 the sample book', () => {
  it('F08 adds no words to a sample screen, is never stale and sets no timer', () => {
    const meta = createSyntheticPortfolio(DEFAULT_SEED).meta;
    for (const now of ['2030-01-01T00:00:00Z', '2020-01-01T00:00:00Z']) {
      vi.useFakeTimers({ now: Date.parse(now) });
      render(<FreshnessLabelView meta={meta} />);
      expect(label()).toHaveProperty('dataset.state', 'sample');
      // The sample keeps its own Sample data marks; the label adds nothing to them.
      expect(label().textContent).toBe('');
      expect(screen.queryByTestId('freshness-text')).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      cleanup();
      vi.useRealTimers();
    }
  });

  it('F08 the top bar keeps its Sample data mark and no stale label, and the Home footer shows each source as before', () => {
    // components/sections/merge-base.test.tsx checks every screen and the top bar against the recorded merge base.
    const m = mountStore(ALL_ON);
    const top = renderPage(<TopBar />, m, ALL_ON);
    expect(top.querySelector('[data-testid="freshness-label"]')?.textContent).toBe('');
    expect(top.querySelector('[data-provenance="sample"]')?.textContent).toBe('Sample data');
    const footer = renderPage(<PortfolioScreen />, m, ALL_ON).querySelector('[data-testid="data-freshness"]')!.textContent;
    expect(footer).toContain('As of 8 Mar 2027');
    expect(footer).toContain('Portfolio system: ');
    expect(footer).toMatch(/Jira: [\d,]+ records, synced today/);
    expect(footer).toMatch(/Release tooling: [\d,]+ records, synced 1 day ago/);
    expect(footer).not.toMatch(/stale/i);
  });
});

describe('F10 records that could not be read', () => {
  it('F10 the list shows issue keys and codes, and no message or value', () => {
    vi.useFakeTimers({ now: START + 4 * 60_000 });
    const unreadable = [
      { key: 'PAY-1', code: 'unresolved-deliverable', message: 'PAY-1 has a secret title.', value: 'TD-987654321' },
      { key: 'PAY-2', code: 'bad-date' },
      { key: 'PAY-3', code: 'bad-date' },
    ] as SourceFreshness['unreadable'];
    render(<FreshnessLabelView meta={jiraMeta({ unreadable })} />);
    expect(screen.getByTestId('freshness-text').textContent).toBe('Jira, 4 min ago');
    const details = screen.getByTestId('freshness-unreadable');
    expect(details.querySelector('summary')!.textContent).toBe('3 records could not be read');
    const rows = [...screen.getByTestId('freshness-unreadable-list').querySelectorAll('li')].map((li) => [...li.querySelectorAll('span')].map((s) => s.textContent));
    expect(rows).toEqual([
      ['PAY-1', 'unresolved-deliverable'],
      ['PAY-2', 'bad-date'],
      ['PAY-3', 'bad-date'],
    ]);
    expect(label().textContent).not.toContain('secret');
    expect(label().textContent).not.toContain('TD-987654321');
    expect(label().innerHTML).not.toContain('secret');
  });
});

describe('F11 the label is always on', () => {
  it('F11 freshness-label is in NOT_SWITCHABLE under the freshness reason, which names the top bar', () => {
    expect(NOT_SWITCHABLE['freshness-label']).toBe(NOT_SWITCHABLE['data-freshness']);
    expect(NOT_SWITCHABLE['freshness-label']).toMatch(/top bar/);
  });

  it('F11 profile production with every switch off: the label still shows, with its words', () => {
    vi.useFakeTimers({ now: START + 20 * 60_000 });
    const off: SwitchTable = Object.fromEntries(SWITCHABLE_IDS.map((id) => [id, { state: 'off' }]));
    const book = createSyntheticPortfolio(DEFAULT_SEED);
    const data = { ...book, meta: { ...book.meta, sourceKind: 'jira' as const, freshness: jiraMeta().freshness } };
    for (const switches of [off, { ...SECTION_SWITCHES.production, ...off }]) {
      const store = createDemoStore({ sourceId: 'db', label: 'Postgres', data, loadable: [] }, undefined, { switches, viewer: ORDINARY });
      render(
        <SectionsProvider switches={switches} viewer={ORDINARY}>
          <DemoStoreProvider store={store}>
            <PageMetaProvider>
              <TopBar />
            </PageMetaProvider>
          </DemoStoreProvider>
        </SectionsProvider>,
      );
      expect(label()).toHaveProperty('dataset.state', 'stale');
      expect(label().textContent).toBe('Jira, stale: 20 min old (PAY)');
      cleanup();
    }
  });
});
