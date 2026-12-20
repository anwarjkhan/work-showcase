/**
 * The build-time check of a profile's switch table (work packet 32, section 3).
 * Runs on the server in plain Node, from scripts/sections-check.mjs (before
 * `npm run build` starts Next) and from scripts/slides.mjs. `activeSwitches()`
 * runs the same check again when the app first asks for its switches.
 */
import { SECTION_SWITCHES, type SectionsProfile } from '@/lib/config/section-switches';
import type { PortfolioBundle } from '@/lib/data/bundle';
import { assertSwitches, validPortfolioIds } from './validate';

/** Throws, naming every problem, when the profile's table is not sound for this bundle. */
export function assertProfileSwitches(profile: SectionsProfile, bundle: Pick<PortfolioBundle, 'data' | 'loadable' | 'loadFunction'>): void {
  assertSwitches(profile, SECTION_SWITCHES[profile], validPortfolioIds(bundle));
}
