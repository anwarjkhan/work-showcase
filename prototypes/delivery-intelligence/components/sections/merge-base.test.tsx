// @vitest-environment jsdom
/**
 * With everything on, every screen in every scope shows what it showed before the section switches existed.
 *
 * `merge-base.json` is the app at the merge base f74e6f6 (the last commit without switches), written by this same
 * test: copy `capture.tsx` and this file into a checkout of that commit and run
 * `RECORD_MERGE_BASE=1 npx vitest run components/sections/merge-base.test.tsx`.
 * If a later packet changes a screen on purpose, record the file again from the commit before that change is
 * switched off and say so in its report; do not edit it by hand.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createDemoStore } from '@/lib/store/store';
import type { PortfolioData } from '@/lib/types';
import { capture, type Capture } from './capture';

vi.setConfig({ testTimeout: 600_000 });
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const FILE = path.join(process.cwd(), 'components', 'sections', 'merge-base.json');

/** The sample book with one investment request taken out of its portfolio, so its deliverables belong to none. */
function withUnassigned(): PortfolioData {
  const book = createDemoStore().getState().data;
  const of = book.deliverables.find((d) => d.id === 'td-1017')!.investmentRequestId;
  return { ...book, investmentRequests: book.investmentRequests.map((ir) => (ir.id === of ? ({ ...ir, portfolioId: null } as unknown as typeof ir) : ir)) };
}

const BOOKS: Record<string, () => Capture> = {
  sample: () => capture(),
  unassigned: () => capture(withUnassigned(), ['all', 'pf-rdp']),
};

if (process.env.RECORD_MERGE_BASE) {
  it('records the merge base', () => {
    writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(Object.entries(BOOKS).map(([name, run]) => [name, run()])), null, 0).replace(/\},"/g, '},\n"')}\n`);
  });
} else {
  const recorded = (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}) as Record<string, Capture>;
  it.each(Object.keys(BOOKS))('with everything on, every screen in every scope is what it was at the merge base (%s book)', (name) => {
    const now = BOOKS[name]!();
    const differences: string[] = [];
    for (const [page, before] of Object.entries(recorded[name]!)) {
      const after = now[page];
      if (!after) differences.push(`${page}: not drawn`);
      else {
        for (const [id, value] of Object.entries(before.blocks)) if (after.blocks[id] !== value) differences.push(`${page}: ${id} was "${value}", is "${after.blocks[id]}"`);
        if (after.text !== before.text) differences.push(`${page}: the text of the page changed`);
        if (after.links !== before.links) differences.push(`${page}: the links of the page changed`);
        if (after.controls !== before.controls) differences.push(`${page}: the buttons or their states changed`);
      }
    }
    expect(Object.keys(recorded[name]!).length).toBeGreaterThan(name === 'sample' ? 1000 : 300);
    expect(differences).toEqual([]);
  });
}
