// Picks the section-switch profile the build uses (`NEXT_PUBLIC_SECTIONS_PROFILE`).
//
// Unset means `sample` when the data source is synthetic, and is an error
// otherwise, so a forgotten setting cannot show everything. `test` is for the
// browser tests and is refused unless the data source is synthetic. Used by
// next.config.ts and scripts/slides.mjs. Hiding is not access control.
export const SECTIONS_PROFILES = ['sample', 'production', 'test'];

/**
 * `NEXT_PUBLIC_SECTIONS_PROFILE`, validated against the data source.
 * @param {'synthetic' | 'db'} dataSource
 * @param {string | undefined} [value]
 * @returns {'sample' | 'production' | 'test'}
 */
export function sectionsProfile(dataSource, value = process.env.NEXT_PUBLIC_SECTIONS_PROFILE) {
  if (value === undefined || value === '') {
    if (dataSource === 'synthetic') return 'sample';
    throw new Error(`NEXT_PUBLIC_SECTIONS_PROFILE must be set when DATA_SOURCE is "${dataSource}" (use "production"); leaving it unset would show every section.`);
  }
  if (!SECTIONS_PROFILES.includes(value)) {
    throw new Error(`NEXT_PUBLIC_SECTIONS_PROFILE must be one of ${SECTIONS_PROFILES.map((v) => `"${v}"`).join(', ')} (got "${value}").`);
  }
  if (value === 'test' && dataSource !== 'synthetic') {
    throw new Error(`NEXT_PUBLIC_SECTIONS_PROFILE "test" is for the browser tests and needs DATA_SOURCE "synthetic" (got "${dataSource}").`);
  }
  return /** @type {'sample' | 'production' | 'test'} */ (value);
}

/** `NEXT_PUBLIC_SECTIONS_PREVIEW`: "1" or empty. Anything else is an error. @param {string | undefined} [value] */
export function sectionsPreview(value = process.env.NEXT_PUBLIC_SECTIONS_PREVIEW) {
  if (value === undefined || value === '' || value === '0') return '';
  if (value === '1') return '1';
  throw new Error(`NEXT_PUBLIC_SECTIONS_PREVIEW must be "1" or empty (got "${value}").`);
}
