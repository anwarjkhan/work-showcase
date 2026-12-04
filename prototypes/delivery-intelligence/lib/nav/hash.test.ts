import { describe, expect, it, vi } from 'vitest';
import { subscribeHash, watchHistory } from './hash';

/** Just enough of a window: a location hash that pushState and replaceState move, and events. */
function fakeWindow() {
  const location = { hash: '' };
  const move = (_d: unknown, _u: string, url?: string | URL | null) => {
    if (url != null) location.hash = new URL(String(url), 'https://demo.invalid/lifecycle/x/').hash;
  };
  const history = { pushState: move, replaceState: move };
  return Object.assign(new EventTarget(), { location, history }) as unknown as Window;
}

const settle = () => new Promise<void>((r) => queueMicrotask(r));

describe('subscribeHash', () => {
  it('hears a router push that changes only the hash', async () => {
    const win = fakeWindow();
    const cb = vi.fn();
    subscribeHash(cb, win);
    win.history.pushState(null, '', '#act-as=p-2');
    await settle();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(win.location.hash).toBe('#act-as=p-2');
  });

  it('stays quiet when the router rewrites the URL but not the hash', async () => {
    const win = fakeWindow();
    win.location.hash = '#role=ux-lead';
    const cb = vi.fn();
    subscribeHash(cb, win);
    win.history.replaceState({ any: 'state' }, '', '#role=ux-lead');
    await settle();
    expect(cb).not.toHaveBeenCalled();
  });

  it('still hears the browser hashchange, and stops after unsubscribe', async () => {
    const win = fakeWindow();
    const cb = vi.fn();
    const stop = subscribeHash(cb, win);
    win.dispatchEvent(new Event('hashchange'));
    expect(cb).toHaveBeenCalledTimes(1);
    stop();
    win.dispatchEvent(new Event('hashchange'));
    win.history.pushState(null, '', '#later');
    await settle();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('wraps history once, however many screens subscribe', async () => {
    const win = fakeWindow();
    watchHistory(win);
    const once = win.history.pushState;
    const a = vi.fn();
    const b = vi.fn();
    subscribeHash(a, win);
    subscribeHash(b, win);
    expect(win.history.pushState).toBe(once);
    win.history.pushState(null, '', '#tab=audit');
    await settle();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });
});
