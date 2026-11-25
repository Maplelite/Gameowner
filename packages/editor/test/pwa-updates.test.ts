import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PwaEnv, PwaRegistration, SplashControl } from '@mmorpg/shared';
import { editorUpdates } from '../src/pwa/updates.js';

/**
 * The editor's rule for a newer build (B3.10c): taken silently behind the loading screen when
 * the editor opens; once anything shows, never a reload by itself (a form's draft would be
 * lost), the bar and the maker's Refresh instead. The fake browser: a worker container whose
 * registration and workers the test drives by hand.
 */

type Fn = () => void;

function browser(server: number) {
  const live = { server };
  const store = new Map<string, string>();
  const reloads: number[] = [];
  const changes: Fn[] = [];
  const listeners = new Map<string, Fn[]>();
  const posted: unknown[] = [];
  const states: Fn[] = [];
  let found: Fn = () => undefined;
  const installing = {
    state: 'installing',
    addEventListener: (_t: string, f: Fn) => void states.push(f),
  };
  const waiting = { postMessage: (m: unknown) => void posted.push(m) };
  const reg = {
    active: {},
    waiting: null as unknown,
    installing: null as unknown,
    addEventListener: (_t: string, f: Fn) => (found = f),
    update: async (): Promise<void> => undefined,
  };
  const e = {
    navigator: {
      userAgent: 'x',
      serviceWorker: {
        register: async () => reg as unknown as PwaRegistration,
        addEventListener: (_t: string, fn: Fn) => void changes.push(fn),
        controller: {},
      },
    },
    location: {
      protocol: 'https:',
      hostname: 'make.example.com',
      search: '',
      reload: () => void reloads.push(1),
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (t: string, fn: Fn) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
    fetch: () => Promise.resolve({ ok: true, json: async () => ({ build: live.server }) }),
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    document: { visibilityState: 'visible' },
  } as unknown as PwaEnv;
  /** A newer worker finishes installing (after a release, or on the editor's own update()). */
  const install = () => {
    reg.installing = installing;
    found();
    installing.state = 'installed';
    reg.waiting = waiting;
    reg.installing = null;
    states.forEach((f) => f());
  };
  return {
    e,
    reg,
    live,
    reloads,
    posted,
    install,
    /** The new worker took over: the browser tells every page. */
    takeOver: () => {
      reg.waiting = null;
      changes.forEach((f) => f());
    },
    fire: (t: string) => listeners.get(t)?.forEach((fn) => fn()),
  };
}

function splash() {
  const calls: string[] = [];
  const control: SplashControl = {
    status: (text) => void calls.push(`status ${text}`),
    name: () => undefined,
    progress: () => undefined,
    keep: () => undefined,
    hide: () => void calls.push('hide'),
  };
  return { control, calls };
}

const OPTIONS = {
  url: '/editor/sw.js',
  scope: '/editor/',
  build: 5,
  buildUrl: '/editor/build.json',
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('opening the editor when a newer build is out', () => {
  it('takes it behind the loading screen, with one reload and never the bar', async () => {
    const b = browser(6);
    // The browser finds the newer worker when the start check looks for it.
    b.reg.update = async () => b.install();
    const s = splash();
    const updates = editorUpdates(b.e, s.control, {
      ...OPTIONS,
      onUpdating: () => s.control.status('Updating…'),
    });
    // The editor's first view is not ready yet: the loading screen is up.
    let firstView!: () => void;
    void updates.revealApp(new Promise<void>((r) => (firstView = r)));
    await vi.advanceTimersByTimeAsync(10);
    expect(b.posted).toEqual([{ type: 'skip-waiting' }]);
    expect(updates.worker!.updateReady()).toBe(false);
    b.takeOver();
    expect(await updates.worker!.settled).toBe('reloading');
    expect(b.reloads).toEqual([1]);
    expect(s.calls).toContain('status Updating…');
    // The screen stays: the page is loading again.
    firstView();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(b.reloads).toEqual([1]);
    expect(updates.worker!.updateReady()).toBe(false);
  });

  it('takes a build that arrives after the check but before anything shows, silently', async () => {
    const b = browser(5);
    const updates = editorUpdates(b.e, splash().control, OPTIONS);
    let firstView!: () => void;
    void updates.revealApp(new Promise<void>((r) => (firstView = r)));
    expect(await updates.worker!.settled).toBe('display');
    b.live.server = 6;
    b.install();
    await vi.advanceTimersByTimeAsync(10);
    expect(b.posted).toEqual([{ type: 'skip-waiting' }]);
    b.takeOver();
    expect(b.reloads).toEqual([1]);
    expect(updates.worker!.updateReady()).toBe(false);
    firstView();
  });
});

describe('an open editor, once its first view shows', () => {
  async function opened() {
    const b = browser(5);
    const s = splash();
    const updates = editorUpdates(b.e, s.control, OPTIONS);
    await updates.revealApp(Promise.resolve());
    expect(s.calls).toContain('hide');
    let told = 0;
    updates.worker!.subscribe(() => told++);
    return { b, worker: updates.worker!, told: () => told };
  }

  it('never reloads by itself for a newer build, with nothing marked unsaved: the bar asks', async () => {
    const { b, worker, told } = await opened();
    b.live.server = 6;
    b.install();
    await vi.advanceTimersByTimeAsync(10);
    expect(worker.updateReady()).toBe(true);
    expect(told()).toBeGreaterThan(0);
    expect(b.posted).toEqual([]);
    // Time passes, the page is shown again, the build is read again: still the bar, no reload.
    await vi.advanceTimersByTimeAsync(120_000);
    b.fire('visibilitychange');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(b.posted).toEqual([]);
    expect(b.reloads).toEqual([]);
    expect(worker.updateReady()).toBe(true);
    // Refresh, the maker's word: the new worker takes over and the page loads once.
    worker.apply();
    expect(b.posted).toEqual([{ type: 'skip-waiting' }]);
    b.takeOver();
    expect(b.reloads).toEqual([1]);
  });

  it('never reloads by itself when another tab takes the new worker over: the bar stays until Refresh', async () => {
    const { b, worker } = await opened();
    b.live.server = 6;
    b.install();
    await vi.advanceTimersByTimeAsync(10);
    // Another tab (an editor that was just opened) took it over.
    b.takeOver();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(b.reloads).toEqual([]);
    expect(worker.updateReady()).toBe(true);
    worker.apply();
    expect(b.reloads).toEqual([1]);
  });

  it('counts as shown from the moment the loading screen starts to go: a take-over at that moment does not reload', async () => {
    const b = browser(5);
    const s = splash();
    // The new worker takes over in the very moment the screen goes (no tick between).
    s.control.hide = () => {
      s.calls.push('hide');
      b.takeOver();
    };
    const updates = editorUpdates(b.e, s.control, OPTIONS);
    let firstView!: () => void;
    const revealed = updates.revealApp(new Promise<void>((r) => (firstView = r)));
    await updates.worker!.settled;
    b.live.server = 6;
    b.install();
    await vi.advanceTimersByTimeAsync(10);
    expect(b.posted).toEqual([{ type: 'skip-waiting' }]);
    firstView();
    await revealed;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.calls).toContain('hide');
    expect(b.reloads).toEqual([]);
    expect(updates.worker!.updateReady()).toBe(true);
  });

  it('does not finish by itself an update it began before the first view showed: the bar asks', async () => {
    const b = browser(5);
    const updates = editorUpdates(b.e, splash().control, OPTIONS);
    let firstView!: () => void;
    const revealed = updates.revealApp(new Promise<void>((r) => (firstView = r)));
    await updates.worker!.settled;
    b.live.server = 6;
    b.install();
    await vi.advanceTimersByTimeAsync(10);
    expect(b.posted).toEqual([{ type: 'skip-waiting' }]);
    // The first view shows before the new worker has taken over.
    firstView();
    await revealed;
    b.takeOver();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(b.reloads).toEqual([]);
    expect(updates.worker!.updateReady()).toBe(true);
    updates.worker!.apply();
    expect(b.reloads).toEqual([1]);
  });
});

describe('an editor without a worker (the dev server, ?sw=off)', () => {
  it('still takes the loading screen away', async () => {
    const s = splash();
    const updates = editorUpdates(browser(5).e, s.control, undefined);
    expect(updates.worker).toBeUndefined();
    await updates.revealApp(Promise.resolve());
    expect(s.calls).toContain('hide');
  });
});
