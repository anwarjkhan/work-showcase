// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockMode, DEMO_CLOCK, realClock } from '@/lib/config/clock';
import { syntheticBundle } from '@/lib/data/bundle-synthetic';
import { CLOCK_TICK_MS, DemoStoreProvider } from './provider';
import { createDemoStore, type DemoStoreApi } from './store';

const Provider = DemoStoreProvider as ComponentType<{ store: DemoStoreApi; children?: ReactNode }>;

describe('realClock', () => {
  it('gives the right date around UTC midnight', () => {
    expect(realClock(new Date('2030-06-01T23:59:59.999Z')).today).toBe('2030-06-01');
    expect(realClock(new Date('2030-06-02T00:00:00.000Z')).today).toBe('2030-06-02');
    expect(realClock(new Date('2030-12-31T23:30:00Z'))).toEqual({ today: '2030-12-31', now: '2030-12-31T23:30:00.000Z', timeZone: 'UTC', mode: 'real' });
  });

  it('gives the date in the zone asked for', () => {
    const at = new Date('2030-06-01T23:30:00Z');
    expect(realClock(at, 'Asia/Tokyo').today).toBe('2030-06-02'); // UTC+9
    expect(realClock(at, 'America/Los_Angeles').today).toBe('2030-06-01'); // UTC-7
    expect(realClock(new Date('2030-06-02T03:00:00Z'), 'America/Los_Angeles').today).toBe('2030-06-01');
    expect(realClock(at, 'Asia/Tokyo').timeZone).toBe('Asia/Tokyo');
  });

  it('is demo mode for the demo clock, and the build default is demo here', () => {
    expect(DEMO_CLOCK.mode).toBe('demo');
    expect(clockMode()).toBe('demo');
  });
});

describe('store time stamps', () => {
  afterEach(() => vi.useRealTimers());
  const audit = (store: ReturnType<typeof createDemoStore>) => store.appendAudit({ kind: 'note' } as never).at;

  it('are deterministic on the demo clock', () => {
    const a = createDemoStore(syntheticBundle());
    const b = createDemoStore(syntheticBundle());
    expect(a.now()).toBe('2027-03-08T09:01:00.000Z');
    expect(a.now()).toBe('2027-03-08T09:02:00.000Z');
    expect(b.now()).toBe('2027-03-08T09:01:00.000Z');
  });

  it('are the real time at the call on a real clock', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2031-01-05T10:00:00Z'));
    const store = createDemoStore(syntheticBundle(), realClock(new Date('2027-03-08T09:00:00Z')));
    expect(store.clockMode).toBe('real');
    expect(store.now()).toBe('2031-01-05T10:00:00.000Z');
    vi.setSystemTime(new Date('2031-01-05T10:07:30Z'));
    expect(audit(store)).toBe('2031-01-05T10:07:30.000Z');
  });

  it('setClock moves the clock and re-runs the engine, without an audit event', () => {
    const store = createDemoStore(syntheticBundle(), realClock(new Date('2027-03-08T09:00:00Z')));
    const before = store.getState().results;
    store.setClock(realClock(new Date('2027-04-20T09:00:00Z')));
    expect(store.getState().clock.today).toBe('2027-04-20');
    expect(store.getState().results).not.toBe(before);
    expect(store.getState().audit).toEqual([]);
    const after = store.getState();
    store.setClock(realClock(new Date('2027-04-20T09:00:00Z')));
    expect(store.getState()).toBe(after); // same instant: nothing happens
    store.reset();
    expect(store.getState().clock.today).toBe('2027-04-20'); // a real clock survives reset
  });
});

describe('the provider on a real clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('moves to the real time after mount, then every 5 minutes, only when the minute changed', () => {
    vi.setSystemTime(new Date('2030-01-01T12:00:10Z'));
    const store = createDemoStore(syntheticBundle(), realClock(new Date('2027-03-08T09:00:00Z')));
    const setClock = vi.spyOn(store, 'setClock');
    render(createElement(Provider, { store }, 'x'));
    expect(setClock).toHaveBeenCalledTimes(1);
    expect(store.getState().clock.now).toBe('2030-01-01T12:00:10.000Z');

    act(() => void vi.advanceTimersByTime(CLOCK_TICK_MS));
    expect(setClock).toHaveBeenCalledTimes(2);
    expect(store.getState().clock.now).toBe('2030-01-01T12:05:10.000Z');

    act(() => void vi.advanceTimersByTime(CLOCK_TICK_MS * 3));
    expect(store.getState().clock.now).toBe('2030-01-01T12:20:10.000Z');
  });

  it('leaves the demo clock alone', () => {
    const store = createDemoStore(syntheticBundle());
    const setClock = vi.spyOn(store, 'setClock');
    render(createElement(Provider, { store }, 'x'));
    act(() => void vi.advanceTimersByTime(CLOCK_TICK_MS * 2));
    expect(setClock).not.toHaveBeenCalled();
    expect(store.getState().clock).toBe(DEMO_CLOCK);
  });
});
