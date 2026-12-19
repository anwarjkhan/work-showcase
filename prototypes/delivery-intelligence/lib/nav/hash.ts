/**
 * One way to hear about the location hash changing, whatever changed it.
 *
 * The browser fires `hashchange` when a link or the address bar changes the
 * hash, but not when the Next router (a `<Link>` to the same path, or
 * `router.push`) changes it with `history.pushState` or `replaceState`. Screens
 * that read the hash subscribe here instead of to `hashchange` alone, so a
 * same-page link such as `#act-as=` or `#role=` takes effect at once.
 */

export const HASH_EVENT = 'di:hashchange';

const WRAPPED = Symbol.for('delivery-intelligence.hash-wrapped');
type Wrapped = History['pushState'] & { [WRAPPED]?: true };

/** Wrap `history.pushState` and `replaceState` so a call that changes the hash announces it. Idempotent. */
export function watchHistory(win: Window = window): void {
  for (const method of ['pushState', 'replaceState'] as const) {
    const current = win.history[method] as Wrapped;
    if (current[WRAPPED]) continue;
    const wrapped: Wrapped = function (this: History, ...args: Parameters<History['pushState']>) {
      const before = win.location.hash;
      const out = current.apply(this ?? win.history, args);
      // After the router has finished its own update, so listeners read the new state.
      if (win.location.hash !== before) queueMicrotask(() => win.dispatchEvent(new Event(HASH_EVENT)));
      return out;
    };
    wrapped[WRAPPED] = true;
    win.history[method] = wrapped;
  }
}

/** Call `cb` whenever the hash changes, by the browser or by the router. Returns the unsubscribe. */
export function subscribeHash(cb: () => void, win: Window = window): () => void {
  watchHistory(win);
  win.addEventListener('hashchange', cb);
  win.addEventListener(HASH_EVENT, cb);
  return () => {
    win.removeEventListener('hashchange', cb);
    win.removeEventListener(HASH_EVENT, cb);
  };
}
