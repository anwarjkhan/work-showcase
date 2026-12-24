// @vitest-environment jsdom
/**
 * The freshness label in the browser (packet 12, section 5): F03, F08, F10's list and F11. The rules themselves are
 * in lib/data/freshness.test.ts.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_ON, mountStore, ORDINARY, renderPage } from '@/components/sections/harness';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { SectionsProvider } from '@/lib/sections/context';
import { createDemoStore } from '@/lib/store/store';
import { DemoStoreProvider } from '@/lib/store/provider';
import { NOT_SWITCHABLE } from '@/lib/config/sections';
import { SECTION_SWITCHES, SWITCHABLE_IDS, type SwitchTable } from '@/lib/config/section-switches';
import { timeText } from '@/lib/data/freshness';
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
/** The label writes times in the browser's zone: the expected words use the same. */
const T = timeText(START, START);

function jiraMeta(over: Partial<SourceFreshness> = {}): Pick<PortfolioMeta, 'sourceKind' | 'freshness'> {
  return {
    sourceKind: 'jira',
    freshness: [
      {
        system: 'work-tracker',
        asOf: iso(START),
        lastSyncedAt: iso(START + 60_000),
        recordCount: 10,
        projects: [{ key: 'PAY', asOf: iso(START), lastFailure: null, waiting: false }],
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
    expect(label().textContent).toContain(`Jira, as of ${T}`);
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
    expect(label().textContent).toContain(`Jira, stale: as of ${T} (PAY)`);
    expect(live().textContent).toBe(`Data is now stale. Jira, stale: as of ${T} (PAY).`);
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
      const { container } = render(<FreshnessLabelView meta={meta} />);
      // The sample keeps its own Sample data marks; the label renders nothing beside them, not even an empty box.
      expect(container.innerHTML).toBe('');
      expect(screen.queryByTestId('freshness-label')).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      cleanup();
      vi.useRealTimers();
    }
  });

  it('F08 the top bar keeps its Sample data mark and no stale label, and the Home footer shows each source as before', () => {
    // components/sections/merge-base.test.tsx checks every screen and the top bar against the recorded merge base.
    const m = mountStore(ALL_ON);
    const top = renderPage(<TopBar />, m, ALL_ON);
    expect(top.querySelector('[data-testid="freshness-label"]')).toBeNull();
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
    expect(screen.getByTestId('freshness-text').textContent).toBe(`Jira, as of ${T}`);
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
      expect(label().textContent).toBe(`Jira, stale: as of ${T} (PAY)`);
      cleanup();
    }
  });
});

describe('after the review', () => {
  it('S1 the words stay true on a page left open: the data\'s time, not a count of minutes; the tooltip has the age', () => {
    vi.useFakeTimers({ now: START + 4 * 60_000 });
    render(<FreshnessLabelView meta={jiraMeta()} />);
    const text = () => screen.getByTestId('freshness-text');
    expect(text().textContent).toBe(`Jira, as of ${T}`);
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(text().textContent).toBe(`Jira, as of ${T}`);
    act(() => fireEvent.pointerEnter(text()));
    expect(text().getAttribute('title')).toBe(`Jira, as of ${T}. The data is 14 min old.`);
  });

  it('F12 M2 with one project waiting, another still turns stale on an open page, by the one timer, and is announced', () => {
    vi.useFakeTimers({ now: START + 5 * 60_000 });
    const meta = jiraMeta({
      projects: [
        { key: 'CARD', asOf: iso(START), lastFailure: null, waiting: false },
        { key: 'PAY', asOf: iso(START - 60 * 60_000), lastFailure: null, waiting: true },
      ],
      waitingForPerson: ['PAY'],
    });
    render(<FreshnessLabelView meta={meta} />);
    expect(vi.getTimerCount()).toBe(1);
    expect(screen.getByTestId('freshness-text').textContent).toBe(`Jira, as of ${T}, waiting for a person (PAY)`);
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(screen.getByTestId('freshness-text').textContent).toBe(`Jira, stale: as of ${T} (CARD), waiting for a person (PAY)`);
    expect(live().textContent).toContain('Data is now stale.');
  });

  it('N5 on a narrow screen only the head may be shortened; the failure words are their own parts that never shrink', () => {
    vi.useFakeTimers({ now: START + 20 * 60_000 });
    const meta = jiraMeta({
      projects: [
        { key: 'CARD', asOf: null, lastFailure: { at: iso(START), kind: 'budget' }, waiting: false },
        { key: 'PAY', asOf: iso(START), lastFailure: { at: iso(START), kind: 'failed' }, waiting: true },
      ],
    });
    render(<FreshnessLabelView meta={meta} />);
    const head = screen.getByTestId('freshness-head');
    expect(head.className).toContain('truncate');
    expect(head.textContent).toBe('Jira, not loaded (CARD)');
    const suffixes = screen.getAllByTestId('freshness-suffix');
    expect(suffixes.map((s) => s.textContent)).toEqual([', last sync failed (PAY)', ', over the hourly limit (CARD)', ', waiting for a person (PAY)']);
    for (const s of suffixes) {
      expect(s.className).toContain('shrink-0');
      expect(s.className).not.toContain('truncate');
    }
  });
});
