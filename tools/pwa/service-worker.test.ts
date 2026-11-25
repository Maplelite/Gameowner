import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { offlinePage, serviceWorkerSource } from './vite-plugin.js';

/**
 * The service worker's cache rules (B9.3), run for real: sw.js as the build writes it, in a
 * sandbox with a fake cache storage and network. The shell is cached; the API, game content,
 * the WebSocket and anything signed in never are; a new build replaces the old cache.
 */

const ORIGIN = 'https://play.example.com';
const SHELL = ['/bundle/index-a1.js', '/bundle/index-a1.css', '/fonts/pixelify/font.woff2'];

type Listener = (event: unknown) => void;
type Stored = Map<string, Response>;

/** A fake Cache Storage shared by the workers of one origin. */
function fakeCaches() {
  const stores = new Map<string, Stored>();
  const key = (r: Request | string) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
  const storeOf = (name: string): Stored => {
    let s = stores.get(name);
    if (!s) stores.set(name, (s = new Map()));
    return s;
  };
  return {
    stores,
    api: {
      open: async (name: string) => ({
        put: async (r: Request, res: Response) => void storeOf(name).set(key(r), res),
        addAll: async (urls: string[]) => {
          for (const u of urls) storeOf(name).set(key(u), basic(`shell ${u}`));
        },
      }),
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
      match: async (r: Request | string, opts?: { cacheName?: string }) => {
        for (const [name, s] of stores) {
          if (opts?.cacheName && opts.cacheName !== name) continue;
          const hit = s.get(key(r));
          if (hit) return hit.clone();
        }
        return undefined;
      },
    },
  };
}

/** A response a browser would call basic (same origin). */
function basic(body: string, init: ResponseInit = {}): Response {
  const res = new Response(body, init);
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
}

function worker(
  config: { build: number; app?: 'game' | 'editor'; scope?: string; leave?: string[] },
  shared = fakeCaches(),
) {
  const listeners = new Map<string, Listener>();
  const fetched: string[] = [];
  let online = true;
  let answer: (url: string) => Response = (url) => basic(`network ${url}`);
  let skipped = 0;
  const sandbox = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
      skipWaiting: () => void skipped++,
      clients: { claim: async () => undefined },
    },
    caches: shared.api,
    fetch: async (r: Request) => {
      fetched.push(new URL(r.url).pathname + new URL(r.url).search);
      if (!online) throw new TypeError('network down');
      return answer(r.url);
    },
    Response,
    URL,
  };
  const source = serviceWorkerSource(
    {
      app: config.app ?? 'game',
      scope: config.scope ?? '/',
      build: config.build,
      leave: config.leave,
    },
    SHELL.map((p) => (config.scope && config.scope !== '/' ? config.scope.slice(0, -1) + p : p)),
  );
  runInNewContext(source, sandbox);
  const wait = async (type: string, event: Record<string, unknown> = {}) => {
    let pending: Promise<unknown> | undefined;
    listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
  };
  /** One request; `served` is what the worker answered, undefined when it let it through. */
  const request = async (
    path: string,
    init: {
      method?: string;
      mode?: string;
      headers?: Record<string, string>;
      origin?: string;
    } = {},
  ) => {
    const headers = new Headers(init.headers);
    const req = {
      url: (init.origin ?? ORIGIN) + path,
      method: init.method ?? 'GET',
      mode: init.mode ?? 'no-cors',
      headers,
      clone: () => req,
    };
    let served: Promise<Response> | undefined;
    listeners.get('fetch')!({ request: req, respondWith: (p: Promise<Response>) => (served = p) });
    return served ? await (await served).text() : undefined;
  };
  return {
    wait,
    request,
    fetched,
    skipped: () => skipped,
    offline: () => (online = false),
    answer: (fn: (url: string) => Response) => (answer = fn),
    caches: shared,
  };
}

describe('the service worker', () => {
  it('is written with its settings in place of the placeholder, and is valid script', () => {
    const source = serviceWorkerSource({ app: 'game', scope: '/', build: 5 }, SHELL);
    expect(source).not.toContain('__PWA_CONFIG__');
    expect(source).toMatch(/^const CONFIG = \{"app":"game","scope":"\/","build":"5"/m);
    expect(() => new Function(source)).not.toThrow();
  });

  it('keeps the shell in a cache named after the build, and the offline page with it', async () => {
    const w = worker({ build: 7 });
    await w.wait('install');
    expect([...w.caches.stores.keys()]).toEqual(['game-shell-7']);
    expect(
      [...w.caches.stores.get('game-shell-7')!.keys()].map((k) => new URL(k).pathname).sort(),
    ).toEqual([...SHELL, '/offline.html'].sort());
    // It waits for the player: no skipWaiting at install.
    expect(w.skipped()).toBe(0);
  });

  it('serves the shell from the cache without asking the network', async () => {
    const w = worker({ build: 1 });
    await w.wait('install');
    expect(await w.request('/bundle/index-a1.js')).toBe('shell /bundle/index-a1.js');
    expect(await w.request('/fonts/pixelify/font.woff2')).toBe('shell /fonts/pixelify/font.woff2');
    expect(w.fetched).toEqual([]);
  });

  it('keeps a new file of the shell the first time it is fetched, and only plain answers', async () => {
    const w = worker({ build: 1 });
    await w.wait('install');
    expect(await w.request('/bundle/chunk-b2.js')).toBe(`network ${ORIGIN}/bundle/chunk-b2.js`);
    expect(await w.request('/bundle/chunk-b2.js')).toBe(`network ${ORIGIN}/bundle/chunk-b2.js`);
    expect(w.fetched).toEqual(['/bundle/chunk-b2.js']);
    // An answer with a cookie, no-store or a cookie vary is passed on and not kept.
    for (const [name, init] of [
      ['cookie', { headers: { 'set-cookie': 'a=1' } }],
      ['store', { headers: { 'cache-control': 'no-store' } }],
      ['vary', { headers: { vary: 'Cookie' } }],
      ['failed', { status: 500 }],
    ] as const) {
      w.answer((url) => basic(`${name} ${url}`, init));
      const path = `/bundle/${name}.js`;
      await w.request(path);
      await w.request(path);
      expect(
        w.fetched.filter((f) => f === path),
        name,
      ).toHaveLength(2);
    }
  });

  it('never touches the API, game content, sockets, health, signed-in requests or other writes', async () => {
    const w = worker({ build: 1 });
    await w.wait('install');
    const hash = 'a'.repeat(64);
    const untouched = [
      '/api/themes/theme',
      '/api/accounts/me',
      `/assets/${hash}.png`,
      '/assets/lpc/manifest.json',
      '/ws',
      '/healthz',
      '/bundle/index-a1.js?token=abc',
      '/some/other/file.json',
    ];
    for (const path of untouched) expect(await w.request(path), path).toBeUndefined();
    expect(await w.request('/bundle/index-a1.js', { method: 'POST' })).toBeUndefined();
    expect(
      await w.request('/bundle/index-a1.js', { headers: { authorization: 'Bearer x' } }),
    ).toBeUndefined();
    expect(
      await w.request('/bundle/index-a1.js', { origin: 'https://cdn.example.net' }),
    ).toBeUndefined();
    // And what the network said to those is never in a cache.
    const kept = [...w.caches.stores.values()]
      .flatMap((s) => [...s.keys()])
      .map((k) => new URL(k).pathname);
    for (const path of untouched.filter((p) => !p.includes('?'))) expect(kept).not.toContain(path);
    expect(kept.filter((k) => !SHELL.includes(k) && k !== '/offline.html')).toEqual([]);
  });

  it('answers a page from the network, and the offline page when the server cannot be reached', async () => {
    const w = worker({ build: 1 });
    await w.wait('install');
    expect(await w.request('/', { mode: 'navigate' })).toBe('network https://play.example.com/');
    w.offline();
    expect(await w.request('/', { mode: 'navigate' })).toBe('shell /offline.html');
    expect(await w.request('/account/verify', { mode: 'navigate' })).toBe('shell /offline.html');
    // The server's own pages (a sign-in redirect, a policy) are not the worker's.
    expect(await w.request('/api/accounts/legal/privacy', { mode: 'navigate' })).toBeUndefined();
    // Pages are never kept: only the offline page is, from install.
    expect(
      [...w.caches.stores.get('game-shell-1')!.keys()].some((k) => k.endsWith('/account/verify')),
    ).toBe(false);
  });

  it('leaves the other app inside its scope alone, and works inside its own folder', async () => {
    const game = worker({ build: 1, leave: ['/editor/'] });
    await game.wait('install');
    expect(await game.request('/editor/', { mode: 'navigate' })).toBeUndefined();
    const editor = worker({ build: 1, app: 'editor', scope: '/editor/' });
    await editor.wait('install');
    expect(await editor.request('/editor/bundle/index-a1.js')).toBe(
      'shell /editor/bundle/index-a1.js',
    );
    expect(await editor.request('/bundle/index-a1.js')).toBeUndefined();
    editor.offline();
    expect(await editor.request('/editor/maps', { mode: 'navigate' })).toBe(
      'shell /editor/offline.html',
    );
  });

  // Rewritten for B3.10c: the build before is kept beside the new one (it goes when the build
  // after takes over), so a page still open on it keeps loading its scripts and styles.
  it('keeps the build before when the new one takes over, deletes older ones, and skips waiting only on the word', async () => {
    const shared = fakeCaches();
    const old = worker({ build: 1 }, shared);
    const other = worker({ build: 1, app: 'editor', scope: '/editor/' }, shared);
    await old.wait('install');
    await old.wait('activate');
    await other.wait('install');
    const next = worker({ build: 2 }, shared);
    await next.wait('install');
    expect([...shared.stores.keys()].sort()).toEqual([
      'editor-shell-1',
      'game-shell-1',
      'game-shell-2',
    ]);
    expect(next.skipped()).toBe(0);
    await next.wait('message', { data: { type: 'something-else' } });
    expect(next.skipped()).toBe(0);
    await next.wait('message', { data: { type: 'skip-waiting' } });
    expect(next.skipped()).toBe(1);
    await next.wait('activate');
    // The build before stays; the editor's, which is another app's, stays too.
    expect([...shared.stores.keys()].sort()).toEqual([
      'editor-shell-1',
      'game-shell-1',
      'game-shell-2',
    ]);
    const third = worker({ build: 3 }, shared);
    await third.wait('install');
    await third.wait('activate');
    expect([...shared.stores.keys()].sort()).toEqual([
      'editor-shell-1',
      'game-shell-2',
      'game-shell-3',
    ]);
  });

  it('keeps an open older page working: its files still load from the build before', async () => {
    const shared = fakeCaches();
    const old = worker({ build: 1 }, shared);
    await old.wait('install');
    await old.wait('activate');
    // The older build's own file, kept when that page first loaded it.
    const oldFile = '/bundle/index-old1.js';
    (await shared.api.open('game-shell-1')).put(
      new Request(ORIGIN + oldFile),
      basic('script of build 1'),
    );
    const next = worker({ build: 2 }, shared);
    // The server only has the new build now.
    next.answer(() => new Response('gone', { status: 404 }));
    await next.wait('install');
    await next.wait('activate');
    expect(await next.request(oldFile)).toBe('script of build 1');
    expect(await next.request('/fonts/pixelify/font.woff2')).toBe(
      'shell /fonts/pixelify/font.woff2',
    );
    expect(next.fetched).not.toContain(oldFile);
    // And the new build's own files come from its own cache.
    expect(await next.request('/bundle/index-a1.js')).toBe('shell /bundle/index-a1.js');
  });

  it('has an offline page that says so and offers to try again', () => {
    expect(offlinePage()).toMatch(/Cannot reach the server/);
    expect(offlinePage()).toMatch(/Try again/);
  });
});
