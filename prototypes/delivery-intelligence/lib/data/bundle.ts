/**
 * The portfolio the app runs on, as one synchronous object per build.
 *
 * `DataSource` (source.ts) is async and for build-time code only. The browser,
 * the store and `generateStaticParams` need the data at once, so they read a
 * `PortfolioBundle`. Which one is picked at build time by the `@di/portfolio-bundle`
 * alias (scripts/data-source-alias.mjs): the synthetic generator, or the
 * snapshot that `npm run snapshot` wrote from Postgres.
 *
 * Nothing in here may import `lib/db` or `lib/sync`.
 */
import { bundle } from '@di/portfolio-bundle';
import type { PortfolioData } from '@/lib/types';

export interface PortfolioBundle {
  readonly sourceId: 'synthetic' | 'db';
  /** Human label for the About page and shell footer. */
  readonly label: string;
  readonly data: PortfolioData;
  /** Functions this bundle can add on request. Empty in db mode: the snapshot holds everything. */
  readonly loadable: readonly string[];
  /** The records one more function adds: only records `data` does not have. */
  loadFunction?(functionId: string): PortfolioData;
}

export function getBundle(): PortfolioBundle {
  return bundle;
}

/**
 * Ids for `generateStaticParams` of `/deliverables/[id]` and `/lifecycle/[id]`:
 * the loaded book and every function the bundle can load on request, so a page
 * exists for a deliverable once its function is loaded in the browser.
 */
export function deliverableStaticParams(): Array<{ id: string }> {
  const b = getBundle();
  const extra = b.loadable.flatMap((f) => b.loadFunction?.(f).deliverables ?? []);
  return [...b.data.deliverables, ...extra].map((d) => ({ id: d.id }));
}
