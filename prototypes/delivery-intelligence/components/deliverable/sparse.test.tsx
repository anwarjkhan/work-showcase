// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { HierarchyScreen } from '@/components/hierarchy/HierarchyScreen';
import { PortfolioScreen } from '@/components/portfolio/PortfolioScreen';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoActions } from '@/lib/store/actions';
import { draftAsText } from './StatusReport';
import { createDemoStore } from '@/lib/store/store';
import { emptyValuesBook, sparseBook } from '@/lib/engine/sparse-fixture';
import { DeliverableScreen } from './DeliverableScreen';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

function sparseStore(book = sparseBook) {
  return createDemoStore({ sourceId: 'db', label: 'Sparse Jira', data: book(), loadable: [] });
}

function show(page: React.ReactNode, book = sparseBook) {
  const store = sparseStore(book);
  return render(
    <DemoStoreProvider store={store}>
      <PageMetaProvider>{page}</PageMetaProvider>
    </DemoStoreProvider>,
  );
}

function checkText() {
  expect(document.body.textContent).not.toMatch(/\b(?:null|undefined|NaN|Infinity)\b|Invalid Date|0 of 0 required|agree on all/i);
}

it('renders the portfolio without treating missing reports as agreement', () => {
  show(<PortfolioScreen />);
  expect(screen.getByTestId('count-deliverables').textContent).toBe('1');
  expect(screen.getByTestId('missing-reports').textContent).toContain('Not recorded');
  expect(screen.getByTestId('headline-sentence').textContent).toContain('No deliverables have both');
  expect(screen.queryByTestId('disagreement-row')).toBeNull();
  checkText();
});

it('renders a sparse deliverable and its tabs without inventing a status or date', () => {
  show(<DeliverableScreen id="td-1" />);
  expect(screen.getByTestId('rag-pair').textContent).toContain('Not recorded');
  expect(screen.getByTestId('verdict-sentence').textContent).toMatch(/status is not recorded/i);
  expect(screen.getAllByText('Not recorded').length).toBeGreaterThanOrEqual(5);
  checkText();
  let checkedDependencies = false;
  for (const tab of screen.getAllByRole('tab')) {
    fireEvent.click(tab);
    if (screen.queryByRole('table', { name: 'Inbound dependencies' })) {
      checkedDependencies = true;
      expect(screen.getByText('Timing unknown')).toBeTruthy();
      expect(screen.getAllByText('Not computable').length).toBeGreaterThanOrEqual(1);
    }
    checkText();
  }
  expect(checkedDependencies).toBe(true);
});

it('drafts a cited status without claiming a date or an on-track dependency', () => {
  const store = sparseStore();
  const result = createDemoActions(store).startAgentRun('status-reporting', { kind: 'deliverable', deliverableId: 'td-1' }, 'p-owner');
  expect(result.ok).toBe(true);
  const draft = store.getState().drafts.at(-1)!;
  const text = draftAsText(draft, (ref) => ref.id);
  expect(text).toContain('has no reported status');
  expect(text).toContain('Risk tier is not recorded');
  expect(text).toContain('need-by date not recorded');
  expect(text).not.toMatch(/\b(?:null|undefined|NaN|Infinity)\b|Invalid Date|reported Not recorded|as of Not recorded|is on track/i);
});

it('shows each value the Jira sync left empty in words, on every tab', () => {
  show(<DeliverableScreen id="td-1" />, emptyValuesBook);
  expect(document.body.textContent).toContain('1 outcome has no weight.');
  expect(document.body.textContent).toMatch(/kinds of evidence: 0 held and passing; .*\d with no date/);
  const seen: Record<string, string> = {};
  for (const tab of screen.getAllByRole('tab')) {
    fireEvent.click(tab);
    checkText();
    expect(document.body.textContent).not.toContain('1 Jan 1970');
    seen[tab.textContent!.replace(/[\d\s]+$/, '')] = screen.getByRole('tabpanel').textContent!;
  }
  const on = (name: string) => seen[Object.keys(seen).find((k) => k.startsWith(name))!]!;
  expect(on('Outcomes')).toContain('Weight not recorded');
  expect(on('Outcomes')).toContain('date not recorded, so it does not count');
  expect(on('Outcomes')).toMatch(/Reported in the [a-z ]+Not recorded/);
  expect(on('Evidence')).toContain('Not known: no date');
  expect(on('Evidence')).toContain('Date not recorded');
  expect(on('RAID')).toContain('hub not recorded to hub not recorded');
  expect(on('Milestones')).toContain('Not recorded');
  expect(on('Milestones')).toContain('Not computable');
});

it('shows an outcome with no weight in words in the hierarchy', () => {
  show(<HierarchyScreen />, emptyValuesBook);
  for (const tab of screen.getAllByRole('tab', { name: /outcome/i })) fireEvent.click(tab);
  fireEvent.keyDown(screen.getByRole('treeitem', { name: /Deliverable td-1/ }), { key: 'ArrowRight' });
  expect(document.body.textContent).toContain('weight not recorded');
  checkText();
});

it.each<[string | null, boolean]>([
  [null, false],
  ['2027-03-05T10:00:00.000Z', true],
])('the evidence tab shows a pass observed at %s as green: %s', (observedAt, green) => {
  show(<DeliverableScreen id="td-1" />, () => {
    const data = sparseBook();
    for (const e of data.evidence) Object.assign(e, { result: 'pass', observedAt });
    return data;
  });
  fireEvent.click(screen.getByRole('tab', { name: /evidence/i }));
  const passes = screen.getAllByText('Pass');
  expect(passes.length).toBeGreaterThan(0);
  expect(passes.some((p) => p.closest('[class*="status-green"]'))).toBe(green);
});
