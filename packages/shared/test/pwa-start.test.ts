import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  registerServiceWorker,
  retireRootWorker,
  type PwaEnv,
  type PwaRegistration,
} from '../src/ui/pwa.js';

/**
 * B3.10c: opening the game or the editor never asks to refresh. The fake browser: a worker
 * container whose registration and workers the test drives by hand.
 */

type Fn = () => void;

function browser(over: { server?: number | 'down' | 'hang'; storage?: boolean } = {}) {
  /** The server's build number now: a test raises it to make a release arrive. */
  const live = { server: over.server };
  const store = new Map<string, string>();
  const reloads: number[] = [];
  const changes: Fn[] = [];
  const listeners = new Map<string, Fn[]>();
  const e = {
    navigator: {
      userAgent: 'x',
      serviceWorker: {
        register: async () => ({}) as PwaRegistration,
        addEventListener: (_t: string, fn: Fn) => void changes.push(fn),
        // A worker of another scope (the old one at /) controls the page.
        controller: {},
      },
    },
    location: {
      protocol: 'https:',
      hostname: 'play.example.com',
      search: '',
      reload: () => void reloads.push(1),
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (t: string, fn: Fn) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
    fetch: (): Promise<{ ok: boolean; json(): Promise<unknown> }> => {
      if (live.server === 'hang') return new Promise(() => undefined);
      if (live.server === 'down' || live.server === undefined)
        return Promise.reject(new Error('x'));
      return Promise.resolve({ ok: true, json: async () => ({ build: live.server }) });
    },
    sessionStorage:
      over.storage === false
        ? undefined
        : {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => void store.set(k, v),
            removeItem: (k: string) => void store.delete(k),
          },
    document: { visibilityState: 'visible' },
  } as unknown as PwaEnv;
  return {
    e,
    store,
    reloads,
    changes,
    live,
    fire: (t: string) => listeners.get(t)?.forEach((fn) => fn()),
  };
}

const worker = (posted: unknown[]) => ({ postMessage: (m: unknown) => void posted.push(m) });
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

describe('a first install is not an update', () => {
  it('stays quiet when a worker of another scope controls the page, in play or not, even though updatefound fires for it', async () => {
    const b = browser({ server: 5 });
    const states: Fn[] = [];
    const installing = {
      state: 'installing',
      addEventListener: (_t: string, f: Fn) => states.push(f),
    };
    let found: Fn = () => undefined;
    const reg = {
      active: null,
      waiting: null,
      installing: null as unknown,
      addEventListener: (_t: string, f: Fn) => (found = f),
    };
    b.e.navigator.serviceWorker!.register = async () => reg as unknown as PwaRegistration;
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/play/',
      build: 5,
      buildUrl: '/play/build.json',
      inPlay: () => true,
    });
    await handle.settled;
    // The first install of this scope starts: the browser fires updatefound for it too.
    reg.installing = installing;
    found();
    installing.state = 'installed';
    (reg as { waiting: unknown }).waiting = worker([]);
    states.forEach((f) => f());
    await flush();
    expect(handle.updateReady()).toBe(false);
    expect(b.reloads).toEqual([]);
    // Not in play either: nothing is applied.
    const posted: unknown[] = [];
    const quiet = browser({ server: 5 });
    const reg2 = {
      active: null,
      waiting: null as unknown,
      installing: null as unknown,
      addEventListener: (_t: string, f: Fn) => (found = f),
    };
    quiet.e.navigator.serviceWorker!.register = async () => reg2 as unknown as PwaRegistration;
    const idle = registerServiceWorker(quiet.e, { url: '/sw.js', scope: '/play/', build: 5 });
    await idle.settled;
    reg2.installing = installing;
    found();
    reg2.waiting = worker(posted);
    states.forEach((f) => f());
    await flush();
    expect(posted).toEqual([]);
    expect(quiet.reloads).toEqual([]);
  });
});

describe('the check at the start', () => {
  it('does not wait for update() on a first install: nothing older is there to replace', async () => {
    const b = browser({ server: 5 });
    const update = vi.fn(() => new Promise<void>(() => undefined));
    const reg = {
      active: null,
      waiting: null,
      installing: { state: 'installing', addEventListener() {} },
      addEventListener() {},
      update,
    };
    b.e.navigator.serviceWorker!.register = async () => reg as unknown as PwaRegistration;
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/play/',
      build: 5,
      buildUrl: '/play/build.json',
    });
    expect(await handle.settled).toBe('display');
    expect(update).not.toHaveBeenCalled();
  });

  it('applies a waiting worker with no prompt, and no reload when the page is the new build', async () => {
    const b = browser({ server: 7 });
    const posted: unknown[] = [];
    const reg = { active: {}, waiting: worker(posted), installing: null, addEventListener() {} };
    b.e.navigator.serviceWorker!.register = async () => reg as unknown as PwaRegistration;
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 7,
      buildUrl: '/build.json',
    });
    await flush();
    expect(posted).toEqual([{ type: 'skip-waiting' }]);
    b.changes.forEach((f) => f());
    expect(await handle.settled).toBe('display');
    expect(handle.updateReady()).toBe(false);
    expect(b.reloads).toEqual([]);
  });

  it('reloads once for a build and never a second time', async () => {
    const b = browser({ server: 8 });
    const posted: unknown[] = [];
    const reg = { active: {}, waiting: worker(posted), installing: null, addEventListener() {} };
    b.e.navigator.serviceWorker!.register = async () => reg as unknown as PwaRegistration;
    const first = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 7,
      buildUrl: '/build.json',
    });
    await flush();
    b.changes.forEach((f) => f());
    expect(await first.settled).toBe('reloading');
    expect(b.reloads).toEqual([1]);
    expect(b.store.get('kc.updated./')).toBe('8');
    // The page is still older after the reload (the same session): it displays, no loop.
    const again = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 7,
      buildUrl: '/build.json',
    });
    await flush();
    b.changes.forEach((f) => f());
    expect(await again.settled).toBe('display');
    expect(b.reloads).toEqual([1]);
  });

  it('never asks whether the page is in play: an app that is in play from its first view on (the editor) still takes a newer build silently', async () => {
    // The editor answers "in play" once its first view shows (B3.10c); a check that asked
    // would turn the silent update on opening into the bar.
    for (const waits of [true, false]) {
      const b = browser({ server: 8 });
      const posted: unknown[] = [];
      const reg = {
        active: {},
        waiting: waits ? worker(posted) : null,
        installing: null,
        addEventListener() {},
      };
      b.e.navigator.serviceWorker!.register = async () => reg as unknown as PwaRegistration;
      const inPlay = vi.fn(() => true);
      const handle = registerServiceWorker(b.e, {
        url: '/sw.js',
        scope: '/editor/',
        build: 7,
        buildUrl: '/editor/build.json',
        inPlay,
      });
      await flush();
      if (waits) {
        expect(posted).toEqual([{ type: 'skip-waiting' }]);
        b.changes.forEach((f) => f());
      }
      expect(await handle.settled).toBe('reloading');
      expect(b.reloads).toEqual([1]);
      expect(inPlay).not.toHaveBeenCalled();
    }
  });

  it('reloads when the page is older than the server and no worker waits', async () => {
    const b = browser({ server: 9 });
    b.e.navigator.serviceWorker!.register = async () =>
      ({
        active: {},
        waiting: null,
        installing: null,
        addEventListener() {},
      }) as unknown as PwaRegistration;
    const updating = vi.fn();
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 3,
      buildUrl: '/build.json',
      onUpdating: updating,
    });
    expect(await handle.settled).toBe('reloading');
    expect(updating).toHaveBeenCalled();
    expect(b.reloads).toEqual([1]);
  });

  it('never reloads by itself when the browser keeps no session storage', async () => {
    const b = browser({ server: 9, storage: false });
    b.e.navigator.serviceWorker!.register = async () =>
      ({
        active: {},
        waiting: null,
        installing: null,
        addEventListener() {},
      }) as unknown as PwaRegistration;
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 3,
      buildUrl: '/build.json',
    });
    expect(await handle.settled).toBe('display');
    expect(b.reloads).toEqual([]);
  });

  describe('when the server does not answer', () => {
    afterEach(() => vi.useRealTimers());
    it.each(['hang', 'down'] as const)(
      'ends within its bound (%s) and the app displays',
      async (server) => {
        vi.useFakeTimers();
        const b = browser({ server });
        // The worker never finishes registering either.
        b.e.navigator.serviceWorker!.register = () => new Promise(() => undefined);
        const handle = registerServiceWorker(b.e, {
          url: '/sw.js',
          scope: '/',
          build: 3,
          buildUrl: '/build.json',
        });
        let result: string | undefined;
        void handle.settled.then((r) => (result = r));
        await vi.advanceTimersByTimeAsync(3100);
        expect(result).toBe('display');
        expect(b.reloads).toEqual([]);
      },
    );
  });
});

describe('a page already open when a newer build arrives', () => {
  const open = (inPlay: () => boolean) => {
    const b = browser({ server: 5 });
    const posted: unknown[] = [];
    const states: Fn[] = [];
    let found: Fn = () => undefined;
    const installing = {
      state: 'installing',
      addEventListener: (_t: string, f: Fn) => states.push(f),
    };
    const reg = {
      active: {},
      waiting: null as unknown,
      installing: null as unknown,
      addEventListener: (_t: string, f: Fn) => (found = f),
    };
    b.e.navigator.serviceWorker!.register = async () => reg as unknown as PwaRegistration;
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 5,
      buildUrl: '/build.json',
      inPlay,
    });
    const arrive = async (server = 6) => {
      // The release is out: the server's build.json names a newer build than this page.
      b.live.server = server;
      reg.installing = installing;
      found();
      installing.state = 'installed';
      reg.waiting = worker(posted);
      states.forEach((f) => f());
      await flush();
    };
    return { b, handle, posted, arrive, reg };
  };

  it('is taken by itself when the page is not in play', async () => {
    const x = open(() => false);
    await x.handle.settled;
    await x.arrive();
    expect(x.posted).toEqual([{ type: 'skip-waiting' }]);
    x.b.changes.forEach((f) => f());
    expect(x.b.reloads).toEqual([1]);
    expect(x.handle.updateReady()).toBe(false);
  });

  it('asks the player when the page is in play, and takes it once the page is not', async () => {
    let play = true;
    const x = open(() => play);
    await x.handle.settled;
    await x.arrive();
    expect(x.handle.updateReady()).toBe(true);
    expect(x.posted).toEqual([]);
    expect(x.b.reloads).toEqual([]);
    play = false;
    x.handle.playChanged();
    await flush();
    expect(x.posted).toEqual([{ type: 'skip-waiting' }]);
    expect(x.handle.updateReady()).toBe(false);
  });

  it('only reloads when another tab already took the new worker over', async () => {
    let play = true;
    const x = open(() => play);
    await x.handle.settled;
    await x.arrive();
    expect(x.handle.updateReady()).toBe(true);
    // Another tab told it to take over: it is active, nothing waits any more.
    x.reg.waiting = null;
    play = false;
    x.handle.playChanged();
    await flush();
    expect(x.posted).toEqual([]);
    expect(x.b.reloads).toEqual([1]);
  });

  it('learns of a newer build from build.json when the page becomes visible, once a minute', async () => {
    const b = browser({ server: 9 });
    b.e.navigator.serviceWorker!.register = async () =>
      ({
        active: {},
        waiting: null,
        installing: null,
        addEventListener() {},
      }) as unknown as PwaRegistration;
    const fetches = vi.spyOn(b.e as unknown as { fetch: () => unknown }, 'fetch');
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 9,
      buildUrl: '/build.json',
      inPlay: () => true,
    });
    await handle.settled;
    const before = fetches.mock.calls.length;
    b.fire('visibilitychange');
    await flush();
    b.fire('visibilitychange');
    await flush();
    expect(fetches.mock.calls.length - before).toBe(1);
    // A newer build: known, and shown to a page in play.
    (b.e as unknown as { fetch: () => unknown }).fetch = () =>
      Promise.resolve({ ok: true, json: async () => ({ build: 12 }) });
    await handle.checkBuild(true);
    expect(handle.updateReady()).toBe(true);
  });

  it('takes a worker that finishes installing after the start check with no prompt and no reload when the page is already the new build', async () => {
    // The install took longer than the check's bound: the page (build 5) is the server's
    // build, so only the worker changes. In play, no banner either.
    const x = open(() => true);
    await x.handle.settled;
    await x.arrive(5);
    expect(x.posted).toEqual([{ type: 'skip-waiting' }]);
    expect(x.handle.updateReady()).toBe(false);
    x.b.changes.forEach((f) => f());
    expect(x.b.reloads).toEqual([]);
  });

  it('takes a worker that installs late with no reload and no prompt when build.json cannot be read', async () => {
    for (const play of [false, true]) {
      const x = open(() => play);
      await x.handle.settled;
      // 0 is what an unreadable answer gives: the page came fresh from the network.
      await x.arrive(0);
      x.b.changes.forEach((f) => f());
      expect(x.posted).toEqual([{ type: 'skip-waiting' }]);
      expect(x.b.reloads).toEqual([]);
      expect(x.handle.updateReady()).toBe(false);
    }
  });

  it('takes a late worker with no second reload or banner for a build the page already reloaded for', async () => {
    const x = open(() => true);
    x.b.store.set('kc.updated./', '6');
    await x.handle.settled;
    await x.arrive(6);
    x.b.changes.forEach((f) => f());
    expect(x.b.reloads).toEqual([]);
    expect(x.handle.updateReady()).toBe(false);
  });

  describe('a reload that the leave prompt refused', () => {
    afterEach(() => vi.useRealTimers());
    it('is not forgotten: the update is taken the next time the page is not in play', async () => {
      vi.useFakeTimers();
      let play = false;
      const x = open(() => play);
      await x.handle.settled;
      await x.arrive();
      x.b.changes.forEach((f) => f());
      expect(x.b.reloads).toEqual([1]);
      // The maker had unsaved edits and chose Stay: no pagehide came.
      play = true;
      await vi.advanceTimersByTimeAsync(8100);
      expect(x.handle.updateReady()).toBe(true);
      expect(x.b.reloads).toEqual([1]);
      // Edits saved: the page is not in play and the update is applied.
      play = false;
      x.reg.waiting = null;
      x.handle.playChanged();
      await flush();
      expect(x.b.reloads).toEqual([1, 1]);
    });
    it('is left alone when the page really leaves', async () => {
      vi.useFakeTimers();
      const x = open(() => false);
      await x.handle.settled;
      await x.arrive();
      x.b.changes.forEach((f) => f());
      x.b.fire('pagehide');
      await vi.advanceTimersByTimeAsync(9000);
      expect(x.b.reloads).toEqual([1]);
    });
  });

  it('still reloads a page for an update after the loading screen gave up on the start check', async () => {
    const x = open(() => false);
    await x.handle.settled;
    // The check had ended; the bound of the loading screen passing later changes nothing.
    x.handle.giveUp();
    await x.arrive();
    expect(x.posted).toEqual([{ type: 'skip-waiting' }]);
    x.b.changes.forEach((f) => f());
    expect(x.b.reloads).toEqual([1]);
  });

  it('never reloads a page that went into play after it began to take the update', async () => {
    let play = false;
    const x = open(() => play);
    await x.handle.settled;
    await x.arrive();
    expect(x.posted).toEqual([{ type: 'skip-waiting' }]);
    // The player enters the world before the new worker has taken over.
    play = true;
    x.b.changes.forEach((f) => f());
    expect(x.b.reloads).toEqual([]);
    expect(x.handle.updateReady()).toBe(true);
    // Refresh is their word: it reloads.
    x.reg.waiting = null;
    x.handle.apply();
    expect(x.b.reloads).toEqual([1]);
  });

  it('says Updating on the next page after an update reload, once', async () => {
    const x = open(() => false);
    const updating = vi.fn();
    await x.handle.settled;
    await x.arrive();
    x.b.changes.forEach((f) => f());
    expect(x.b.reloads).toEqual([1]);
    expect(x.b.store.get('kc.updating./')).toBe('1');
    // The page that comes back starts with the flag in sessionStorage.
    registerServiceWorker(x.b.e, { url: '/sw.js', scope: '/', onUpdating: updating });
    expect(updating).toHaveBeenCalledTimes(1);
    expect(x.b.store.has('kc.updating./')).toBe(false);
  });
});

describe("the server's word that a newer client is out", () => {
  const open = async () => {
    const b = browser({ server: 5 });
    b.e.navigator.serviceWorker!.register = async () =>
      ({
        active: {},
        waiting: null,
        installing: null,
        update: async () => undefined,
        addEventListener() {},
      }) as unknown as PwaRegistration;
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 5,
      buildUrl: '/build.json',
      inPlay: () => false,
    });
    await handle.settled;
    return { b, handle };
  };

  it('loads the new version by itself on a page not in play, once for a build', async () => {
    const x = await open();
    x.b.live.server = 6;
    await x.handle.checkBuild(true);
    await flush();
    expect(x.b.reloads).toEqual([1]);
    expect(x.b.store.get('kc.updated./')).toBe('6');
    // The word of the server for the same build does not reload again.
    x.handle.markNewer();
    await flush();
    expect(x.b.reloads).toEqual([1]);
    // Nor does the page that comes back, if it is still the older build (a cache kept it).
    const again = registerServiceWorker(x.b.e, {
      url: '/sw.js',
      scope: '/',
      build: 5,
      buildUrl: '/build.json',
    });
    await again.settled;
    expect(x.b.reloads).toEqual([1]);
  });

  it('is only a visit-long reload when no build number is known', async () => {
    const b = browser({ server: 'down' });
    const handle = registerServiceWorker(b.e, {
      url: '/sw.js',
      scope: '/',
      build: 5,
      buildUrl: '/build.json',
      inPlay: () => false,
    });
    await handle.settled;
    handle.markNewer();
    await flush();
    handle.markNewer();
    await flush();
    // One reload for the visit at most: the second word finds the mark and does nothing.
    expect(b.reloads.length).toBeLessThanOrEqual(1);
    expect(b.store.get('kc.updated./')).toBe('unknown');
  });
});

describe('retiring the worker at /', () => {
  const regs = (scopes: string[]) => {
    const gone: string[] = [];
    const b = browser();
    b.e.navigator.serviceWorker!.getRegistrations = async () =>
      scopes.map((scope) => ({ scope, unregister: async () => (gone.push(scope), true) }));
    return { b, gone };
  };
  const all = [
    'https://x.test/',
    'https://x.test/client/',
    'https://x.test/play/',
    'https://x.test/editor/',
    'https://x.test/painter/',
  ];
  it('removes the root and the old /client/ registrations, and only from the game at /play/', async () => {
    const on = regs(all);
    retireRootWorker(on.b.e, '/play/');
    await flush();
    expect(on.gone).toEqual(['https://x.test/', 'https://x.test/client/']);
    const off = regs(all);
    retireRootWorker(off.b.e, '/');
    await flush();
    expect(off.gone).toEqual([]);
  });
});
