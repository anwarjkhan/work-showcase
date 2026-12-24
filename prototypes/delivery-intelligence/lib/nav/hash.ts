/**
 * One way to hear about the location hash changing, whatever changed it.
 *
 * The browser fires `hashchange` when a link or the address bar changes the
 * hash, but not when the Next router (a `<Link>` to the same path, or
 * `router.push`) changes it with `history.pushState` or `replaceState`. Screens
 * that read the hash subscribe here instead of to `hashchange` alone, so a
 * same-page link such as `#act-as=` or `#role=` takes effect at once.
 *
 * A hash can also change before any screen listens: while React is still
 * hydrating the page. The Next router then writes the URL it started with
 * (`HistoryUpdater`, in the hydration commit, before any screen's effect), which
 * erases that hash. So the history watch starts when this module loads, before
 * hydration, and keeps the last hash set while nobody listened; a screen takes it
 * on mount with `takeMissedHash`.
 */

export const HASH_EVENT = 'di:hashchange';

const WRAPPED = Symbol.for('delivery-intelligence.hash-wrapped');
type Wrapped = History['pushState'] & { [WRAPPED]?: true };

interface Watch {
  /** Subscribers listening now. */
  listening: number;
  /** The last non-empty hash set while nobody listened, and the page it was set on. */
  missed: { path: string; hash: string } | null;
  /** The browser's own hashchange is noted too. */
  browser: boolean;
}
const watches = new WeakMap<Window, Watch>();

function watchOf(win: Window): Watch {
  let w = watches.get(win);
  if (!w) watches.set(win, (w = { listening: 0, missed: null, browser: false }));
  return w;
}

/** Note a hash change: kept when nobody listens (an empty hash is the router's first write, not a link); dropped once a screen listens. */
function noteChange(win: Window): void {
  const w = watchOf(win);
  if (w.listening > 0) w.missed = null;
  else if (win.location.hash) w.missed = { path: win.location.pathname, hash: win.location.hash };
}

/** Wrap `history.pushState` and `replaceState` so a call that changes the hash announces it. Idempotent. */
export function watchHistory(win: Window = window): void {
  for (const method of ['pushState', 'replaceState'] as const) {
    const current = win.history[method] as Wrapped;
    if (current[WRAPPED]) continue;
    const wrapped: Wrapped = function (this: History, ...args: Parameters<History['pushState']>) {
      const before = win.location.hash;
      const out = current.apply(this ?? win.history, args);
      if (win.location.hash !== before) {
        noteChange(win);
        // After the router has finished its own update, so listeners read the new state.
        queueMicrotask(() => win.dispatchEvent(new Event(HASH_EVENT)));
      }
      return out;
    };
    wrapped[WRAPPED] = true;
    win.history[method] = wrapped;
  }
  const w = watchOf(win);
  if (!w.browser) {
    w.browser = true;
    win.addEventListener('hashchange', () => noteChange(win));
  }
}

/** Call `cb` whenever the hash changes, by the browser or by the router. Returns the unsubscribe. */
export function subscribeHash(cb: () => void, win: Window = window): () => void {
  watchHistory(win);
  const w = watchOf(win);
  w.listening += 1;
  win.addEventListener('hashchange', cb);
  win.addEventListener(HASH_EVENT, cb);
  return () => {
    w.listening -= 1;
    win.removeEventListener('hashchange', cb);
    win.removeEventListener(HASH_EVENT, cb);
  };
}

/**
 * The hash a link set on this page before any screen listened, when `wanted` accepts it and it is no longer in the
 * address (the router's first write erased it). Taken once. Call it on mount, before or after subscribing.
 */
export function takeMissedHash(wanted: (hash: string) => boolean, win: Window = window): string | null {
  const w = watchOf(win);
  const m = w.missed;
  if (!m || m.path !== win.location.pathname || !wanted(m.hash)) return null;
  w.missed = null;
  return m.hash === win.location.hash ? null : m.hash;
}

// Start watching as soon as the client code loads, before hydration, so a hash set while the page hydrates is kept.
if (typeof window !== 'undefined') watchHistory(window);
