// Checks the section switches of the build's profile before the build starts
// (work packet 32, section 3). A switch on an `always` or `fixed` entry, an
// unknown entry or an unknown portfolio stops the build with a message that
// names it. Portfolios are those of the build's own bundle plus those of every
// function it can load on demand.
//
//   node scripts/sections-check.mjs      (run by scripts/next.mjs before `build`)
//
// Also used in-process by scripts/slides.mjs, which has registered the loader.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dataSourceMode, loadDotEnv, portfolioBundleFile } from './data-source-alias.mjs';
import { sectionsProfile } from './sections-profile.mjs';
import { registerTsLoader } from './ts-loader.mjs';

/**
 * Needs the TypeScript loader to be registered already.
 * @param {'sample' | 'production' | 'test'} profile
 */
export async function checkSectionSwitches(profile) {
  const { assertProfileSwitches } = await import('@/lib/sections/check');
  const { getBundle } = await import('@/lib/data/bundle');
  assertProfileSwitches(profile, getBundle());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const fail = (/** @type {string} */ message) => {
    console.error(`Build stopped: ${message}`);
    process.exit(1);
  };
  try {
    loadDotEnv(rootDir);
    const dataSource = dataSourceMode();
    const profile = sectionsProfile(dataSource);
    registerTsLoader(rootDir, fail, { bundleFile: portfolioBundleFile(rootDir, dataSource) });
    await checkSectionSwitches(profile);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}
