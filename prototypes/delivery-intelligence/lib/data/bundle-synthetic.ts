/**
 * The synthetic bundle: what `SyntheticSource` holds, synchronously. The book is
 * generated on first use and then cached, so the bundle size and behaviour are
 * the same as before bundles existed.
 */
import type { PortfolioData } from '@/lib/types';
import type { PortfolioBundle } from './bundle';
import { portfolioDifference } from './merge';
import { createSyntheticPortfolio, DEFAULT_SEED, SYNTHETIC_LOADABLE_FUNCTIONS } from './synthetic';

/** A fresh synthetic bundle for `seed`. Tests use this in place of the build's bundle. */
export function syntheticBundle(seed: number = DEFAULT_SEED): PortfolioBundle {
  let cache: PortfolioData | null = null;
  const slices = new Map<string, PortfolioData>();
  const load = (): PortfolioData => (cache ??= createSyntheticPortfolio(seed));
  return {
    sourceId: 'synthetic',
    label: 'Synthetic portfolio (seeded)',
    get data() {
      return load();
    },
    loadable: SYNTHETIC_LOADABLE_FUNCTIONS,
    loadFunction(functionId) {
      if (!SYNTHETIC_LOADABLE_FUNCTIONS.includes(functionId)) throw new Error(`The synthetic source cannot load "${functionId}".`);
      let slice = slices.get(functionId);
      if (!slice) slices.set(functionId, (slice = portfolioDifference(createSyntheticPortfolio(seed, { functions: [functionId] }), load())));
      return slice;
    },
  };
}

/** What `@di/portfolio-bundle` resolves to in a synthetic build. */
export const bundle: PortfolioBundle = syntheticBundle();
