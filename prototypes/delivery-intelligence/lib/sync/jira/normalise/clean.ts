/**
 * Postgres refuses a NUL in any text, and half of a surrogate pair (half an emoji) in JSON. One such
 * character must not fail the whole run, and must not vanish either: it becomes U+FFFD, which a reader can see.
 */
const REFUSED = /\\u0000|\\ud[89a-f]/i;

function replace(value: unknown): unknown {
  // With the u flag, \p{Surrogate} matches only a surrogate that is not part of a pair.
  if (typeof value === 'string') return value.replace(/\0|\p{Surrogate}/gu, '\ufffd');
  if (Array.isArray(value)) return value.map(replace);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v)]));
  return value;
}

/** JSON text escapes exactly these characters, so one test tells whether a value needs the work. */
export function clean<T>(value: T): T {
  const json = JSON.stringify(value);
  return json && REFUSED.test(json) ? (replace(value) as T) : value;
}
