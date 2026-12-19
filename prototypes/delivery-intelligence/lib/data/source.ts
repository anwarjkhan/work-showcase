/**
 * Data-source contract for build-time code. A source reads a complete portfolio
 * from somewhere (the synthetic generator, Postgres) and may be asynchronous.
 *
 * The browser never uses a `DataSource`: the static export has no server. The
 * snapshot script (scripts/snapshot.mjs) loads a source before `next build`, and
 * the app reads the result through a `PortfolioBundle` (bundle.ts).
 */
import type { PortfolioData } from '@/lib/types';
import type { PortfolioBundle } from './bundle';
import { syntheticBundle } from './bundle-synthetic';
import { DEFAULT_SEED } from './synthetic';

export interface DataSource {
  /** Stable id, e.g. "synthetic". */
  readonly id: string;
  /** Human label for the About page and shell footer. */
  readonly label: string;
  /** Returns a complete snapshot. Must be deterministic for a given source. */
  load(): Promise<PortfolioData>;
  /**
   * Functions (node ids in `lib/config/portfolios.ts`) that are not in `load()`
   * but that this source can add on request. Absent or empty when it loads everything at once.
   */
  readonly loadable?: readonly string[];
  /**
   * The records one more function adds: only records `load()` does not have, so
   * merging them (`mergePortfolio`) leaves every loaded record as it is. Deterministic.
   */
  loadFunction?(functionId: string): Promise<PortfolioData>;
}

/** The seeded generator behind the `DataSource` contract. */
export class SyntheticSource implements DataSource {
  readonly id = 'synthetic';
  readonly label = 'Synthetic portfolio (seeded)';
  private readonly bundle: PortfolioBundle;

  constructor(seed: number = DEFAULT_SEED) {
    this.bundle = syntheticBundle(seed);
  }

  get loadable(): readonly string[] {
    return this.bundle.loadable;
  }

  async load(): Promise<PortfolioData> {
    return this.bundle.data;
  }

  async loadFunction(functionId: string): Promise<PortfolioData> {
    return this.bundle.loadFunction!(functionId);
  }
}
