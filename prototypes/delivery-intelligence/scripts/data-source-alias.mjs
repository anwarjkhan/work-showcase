// Picks the portfolio bundle the build uses (`DATA_SOURCE`).
//
// `lib/data/bundle.ts` imports the alias `@di/portfolio-bundle`. `synthetic` (the
// default) resolves to the generator, `db` to `.snapshot/bundle.ts`, which
// `npm run snapshot` writes from Postgres. Used by next.config.ts and
// scripts/next.mjs; vitest and tsconfig always use the synthetic file.
import { existsSync } from 'node:fs';
import path from 'node:path';

export const PORTFOLIO_BUNDLE_ALIAS = '@di/portfolio-bundle';
export const DATA_SOURCES = ['synthetic', 'db'];
export const CLOCK_MODES = ['demo', 'real'];

/** The synthetic bundle file. @param {string} rootDir absolute path of the app folder */
export function syntheticBundleFile(rootDir) {
  return path.join(rootDir, 'lib/data/bundle-synthetic.ts');
}

/** The snapshot file `npm run snapshot` writes. @param {string} rootDir */
export function snapshotBundleFile(rootDir) {
  return path.join(rootDir, '.snapshot/bundle.ts');
}

/** Loads `.env` from the app folder when it exists. Real environment variables win. @param {string} rootDir */
export function loadDotEnv(rootDir) {
  const envFile = path.join(rootDir, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

/**
 * `DATA_SOURCE`, validated. Unset or empty means `synthetic`.
 * @param {string | undefined} [value]
 * @returns {'synthetic' | 'db'}
 */
export function dataSourceMode(value = process.env.DATA_SOURCE) {
  if (value === undefined || value === '') return 'synthetic';
  if (DATA_SOURCES.includes(value)) return /** @type {'synthetic' | 'db'} */ (value);
  throw new Error(`DATA_SOURCE must be one of ${DATA_SOURCES.map((v) => `"${v}"`).join(', ')} (got "${value}").`);
}

/**
 * `APP_CLOCK`, validated. Unset or empty: `real` for a `db` build, `demo` otherwise.
 * @param {'synthetic' | 'db'} mode
 * @param {string | undefined} [value]
 * @returns {'demo' | 'real'}
 */
export function clockModeFor(mode, value = process.env.APP_CLOCK) {
  if (value === undefined || value === '') return mode === 'db' ? 'real' : 'demo';
  if (CLOCK_MODES.includes(value)) return /** @type {'demo' | 'real'} */ (value);
  throw new Error(`APP_CLOCK must be one of ${CLOCK_MODES.map((v) => `"${v}"`).join(', ')} (got "${value}").`);
}

/**
 * The file `@di/portfolio-bundle` resolves to.
 * @param {string} rootDir absolute path of the app folder
 * @param {string | undefined} [source] defaults to the DATA_SOURCE environment variable
 */
export function portfolioBundleFile(rootDir, source = process.env.DATA_SOURCE) {
  if (dataSourceMode(source) === 'synthetic') return syntheticBundleFile(rootDir);
  const file = snapshotBundleFile(rootDir);
  if (!existsSync(file)) throw new Error('DATA_SOURCE=db needs a snapshot, and .snapshot/bundle.ts does not exist. Run `npm run snapshot` (or `npm run build`, which runs it) with the database up.');
  return file;
}
