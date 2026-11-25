import { describe, expect, it, vi } from 'vitest';
import {
  createInstallStore,
  installOffer,
  isInstalledApp,
  isIosSafari,
  followManifestColour,
  registerServiceWorker,
  retireServiceWorkers,
  shouldRegisterServiceWorker,
  type PwaEnv,
  type PwaRegistration,
} from '../src/ui/pwa.js';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IOS_CHROME = IPHONE.replace('Version/17.4', 'CriOS/124.0.0.0').replace(
  ' Safari/604.1',
  ' Safari/604.1',
);
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

type Listener = (event: never) => void;

function env(
  over: {
    ua?: string;
    display?: string;
    https?: boolean;
    standalone?: boolean;
    search?: string;
  } = {},
) {
  const listeners = new Map<string, Listener[]>();
  const storage = new Map<string, string>();
  const reloads: number[] = [];
  const e: PwaEnv = {
    navigator: { userAgent: over.ua ?? ANDROID, standalone: over.standalone, platform: 'Linux' },
    location: {
      protocol: over.https === false ? 'http:' : 'https:',
      hostname: over.https === false ? 'game.example.com' : 'play.example.com',
      search: over.search ?? '',
      reload: () => void reloads.push(1),
    },
    matchMedia: (q) => ({ matches: q === `(display-mode: ${over.display ?? 'browser'})` }),
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => void storage.set(k, v),
    },
  };
  const fire = (type: string, event: object = {}) =>
    listeners.get(type)?.forEach((fn) => fn(event as never));
  return { e, fire, storage, reloads };
}

describe('what runs installed', () => {
  it('knows an installed app by its display mode, or iPhone’s standalone flag', () => {
    expect(isInstalledApp(env().e)).toBe(false);
    for (const display of ['standalone', 'fullscreen', 'minimal-ui']) {
      expect(isInstalledApp(env({ display }).e), display).toBe(true);
    }
    expect(isInstalledApp(env({ standalone: true }).e)).toBe(true);
  });

  it('knows iPhone and iPad Safari, an iPad asking for the desktop site too, Chrome from iOS 16.4, and not web views', () => {
    expect(isIosSafari(env({ ua: IPHONE }).e)).toBe(true);
    expect(isIosSafari(env({ ua: IOS_CHROME }).e)).toBe(true);
    expect(isIosSafari(env({ ua: IOS_CHROME.replace('17_4', '16_3') }).e)).toBe(false);
    expect(isIosSafari(env({ ua: IPHONE.replace('Mobile/', 'Instagram 300 Mobile/') }).e)).toBe(
      false,
    );
    expect(isIosSafari(env({ ua: ANDROID }).e)).toBe(false);
    const ipad = env({
      ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
    });
    expect(isIosSafari(ipad.e)).toBe(false);
    ipad.e.navigator.platform = 'MacIntel';
    ipad.e.navigator.maxTouchPoints = 5;
    expect(isIosSafari(ipad.e)).toBe(true);
  });
});

describe('the service worker is registered', () => {
  const withWorker = (o: Parameters<typeof env>[0] = {}) => {
    const x = env(o);
    x.e.navigator.serviceWorker = {
      register: async () => ({}) as PwaRegistration,
      addEventListener: () => undefined,
    };
    return x.e;
  };
  it('only in a production build, on HTTPS or this machine, with a browser that has one, and not turned off', () => {
    expect(shouldRegisterServiceWorker(withWorker(), true)).toBe(true);
    expect(shouldRegisterServiceWorker(withWorker(), false)).toBe(false);
    expect(shouldRegisterServiceWorker(withWorker(), true, true)).toBe(false);
    expect(shouldRegisterServiceWorker(withWorker({ search: '?sw=off' }), true)).toBe(false);
    expect(shouldRegisterServiceWorker(withWorker({ https: false }), true)).toBe(false);
    const local = withWorker({ https: false });
    local.location.hostname = 'localhost';
    expect(shouldRegisterServiceWorker(local, true)).toBe(true);
    expect(shouldRegisterServiceWorker(env().e, true)).toBe(false);
  });

  // Rewritten for B3.10c: a worker already waiting when the page starts is taken with no
  // prompt (pwa-start.test.ts). The prompt is only for a page in play that learns of a newer
  // worker while it is open, and the worker waits for the player's word.
  it('asks the waiting worker to take over only when the player applies the update', async () => {
    const x = env();
    const posted: unknown[] = [];
    const changes: (() => void)[] = [];
    const states: (() => void)[] = [];
    let found: () => void = () => undefined;
    const installing = {
      state: 'installing',
      addEventListener: (_t: string, fn: () => void) => void states.push(fn),
    };
    const registration = {
      active: {},
      waiting: null as unknown,
      installing: null as unknown,
      addEventListener: (_t: string, fn: () => void) => (found = fn),
    };
    x.e.navigator.serviceWorker = {
      register: async () => registration as unknown as PwaRegistration,
      addEventListener: (_t, fn) => void changes.push(fn),
      controller: {},
    };
    const handle = registerServiceWorker(x.e, { url: '/sw.js', scope: '/', inPlay: () => true });
    await handle.settled;
    registration.installing = installing;
    found();
    installing.state = 'installed';
    registration.waiting = { postMessage: (m: unknown) => void posted.push(m) };
    states.forEach((fn) => fn());
    expect(handle.updateReady()).toBe(true);
    expect(posted).toEqual([]);
    handle.apply();
    expect(posted).toEqual([{ type: 'skip-waiting' }]);
    expect(x.reloads).toEqual([]);
    changes.forEach((fn) => fn());
    changes.forEach((fn) => fn());
    expect(x.reloads).toEqual([1]);
  });

  it('does not call a first install an update', async () => {
    const x = env();
    x.e.navigator.serviceWorker = {
      register: async () =>
        ({
          waiting: { postMessage: () => undefined },
          installing: null,
          addEventListener: () => undefined,
        }) as unknown as PwaRegistration,
      addEventListener: () => undefined,
    };
    const handle = registerServiceWorker(x.e, { url: '/sw.js', scope: '/' });
    await Promise.resolve();
    await Promise.resolve();
    expect(handle.updateReady()).toBe(false);
    handle.apply();
    expect(x.reloads).toEqual([1]);
  });
});

describe('Refresh with no waiting worker', () => {
  const setup = (registration: object, inPlay?: () => boolean) => {
    const x = env();
    const changes: (() => void)[] = [];
    x.e.navigator.serviceWorker = {
      register: async () => registration as PwaRegistration,
      addEventListener: (_t, fn) => void changes.push(fn),
      controller: {},
    };
    const handle = registerServiceWorker(x.e, { url: '/sw.js', scope: '/', inPlay });
    return { x, handle, changes };
  };
  const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  it('looks for the new worker, lets it take over and reloads once, not twice', async () => {
    const posted: unknown[] = [];
    const reg: Record<string, unknown> = { waiting: null, installing: null, addEventListener() {} };
    reg.update = async () => {
      reg.waiting = { postMessage: (m: unknown) => void posted.push(m) };
    };
    const { x, handle, changes } = setup(reg);
    await flush();
    handle.apply();
    await flush();
    expect(posted).toEqual([{ type: 'skip-waiting' }]);
    expect(x.reloads).toEqual([]);
    changes.forEach((fn) => fn());
    expect(x.reloads).toEqual([1]);
  });

  it('waits for an install under way, and reloads plainly when there is no newer worker', async () => {
    const posted: unknown[] = [];
    const states: (() => void)[] = [];
    const installing = {
      state: 'installing',
      addEventListener: (_t: string, fn: () => void) => void states.push(fn),
    };
    const reg: Record<string, unknown> = { waiting: null, installing: null, addEventListener() {} };
    reg.update = async () => {
      reg.installing = installing;
    };
    const a = setup(reg);
    await flush();
    a.handle.apply();
    await flush();
    expect(a.x.reloads).toEqual([]);
    installing.state = 'installed';
    reg.waiting = { postMessage: (m: unknown) => void posted.push(m) };
    states.forEach((fn) => fn());
    expect(posted).toEqual([{ type: 'skip-waiting' }]);

    const none = setup({
      waiting: null,
      installing: null,
      addEventListener() {},
      update: async () => {},
    });
    await flush();
    none.handle.apply();
    await flush();
    expect(none.x.reloads).toEqual([1]);
  });

  it('reloads after a wait when the install never finishes', async () => {
    vi.useFakeTimers();
    try {
      const reg = {
        waiting: null,
        installing: { state: 'installing', addEventListener() {} },
        addEventListener() {},
        update: async () => {},
      };
      const { x, handle } = setup(reg);
      await flush();
      handle.apply();
      await flush();
      expect(x.reloads).toEqual([]);
      vi.advanceTimersByTime(5000);
      expect(x.reloads).toEqual([1]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Rewritten for B3.10c: an install under way when the page starts is waited for behind the
  // loading screen and taken with no prompt, instead of raising the update prompt.
  it('takes an install already under way when the page registers, with no prompt', async () => {
    const posted: unknown[] = [];
    const states: (() => void)[] = [];
    const installing = {
      state: 'installing',
      addEventListener: (_t: string, fn: () => void) => void states.push(fn),
    };
    const reg = { active: {}, waiting: null as unknown, installing, addEventListener() {} };
    const { handle } = setup(reg, () => true);
    await flush();
    installing.state = 'installed';
    reg.waiting = { postMessage: (m: unknown) => void posted.push(m) };
    states.forEach((fn) => fn());
    await flush();
    expect(posted).toEqual([{ type: 'skip-waiting' }]);
    expect(handle.updateReady()).toBe(false);
  });
});

describe('retiring a worker and the bar colour', () => {
  it('unregisters every worker an older build left', async () => {
    const x = env();
    let gone = 0;
    x.e.navigator.serviceWorker = {
      register: async () => ({}) as PwaRegistration,
      addEventListener: () => undefined,
      getRegistrations: async () => [{ unregister: async () => (gone++, true) }],
    };
    retireServiceWorkers(x.e);
    await new Promise((r) => setTimeout(r, 0));
    expect(gone).toBe(1);
  });

  it('puts the manifest’s colour in the page’s theme-color tag, and keeps the tag if it is no colour', async () => {
    const meta = { content: '#111111', getAttribute: () => null };
    const link = { content: '', getAttribute: (n: string) => (n === 'href' ? '/m.json' : null) };
    const doc = {
      querySelector: (sel: string) => (sel.startsWith('link') ? link : meta),
    };
    await followManifestColour(doc, async () => ({ theme_color: '#ff8800' }));
    expect(meta.content).toBe('#ff8800');
    await followManifestColour(doc, async () => ({ theme_color: 'red; evil' }));
    expect(meta.content).toBe('#ff8800');
    await followManifestColour(doc, async () => Promise.reject(new Error('offline')));
    expect(meta.content).toBe('#ff8800');
  });
});

describe('the install offer', () => {
  it('shows a button when the browser offers a prompt, and takes it once', async () => {
    const x = env();
    const store = createInstallStore(x.e, 'game');
    expect(installOffer(store.get())).toBeNull();
    let prompts = 0;
    let prevented = false;
    x.fire('beforeinstallprompt', {
      preventDefault: () => (prevented = true),
      prompt: async () => void prompts++,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    expect(prevented).toBe(true);
    expect(installOffer(store.get())).toBe('button');
    expect(await store.prompt()).toBe('accepted');
    expect(prompts).toBe(1);
    expect(installOffer(store.get())).toBeNull();
    expect(await store.prompt()).toBe('unavailable');
  });

  it('shows the two steps on iPhone Safari, once: a dismissal is kept across loads', () => {
    const first = env({ ua: IPHONE });
    const store = createInstallStore(first.e, 'game');
    expect(installOffer(store.get())).toBe('ios-steps');
    store.dismiss();
    expect(installOffer(store.get())).toBeNull();
    // A later visit with the same storage, and the settings window that asks again anyway.
    const again = env({ ua: IPHONE });
    again.storage.set('game.installDismissed', '1');
    const next = createInstallStore(again.e, 'game');
    expect(installOffer(next.get())).toBeNull();
    expect(installOffer(next.get(), true)).toBe('ios-steps');
    // The editor's dismissal is its own.
    expect(installOffer(createInstallStore(again.e, 'editor').get())).toBe('ios-steps');
  });

  it('shows the offer once: a visit that saw it does not show it again, the settings window does', () => {
    const first = env({ ua: IPHONE });
    const store = createInstallStore(first.e, 'game');
    expect(installOffer(store.get())).toBe('ios-steps');
    store.markShown();
    // Same page: still there. The next load, same storage, without pressing x: gone.
    expect(installOffer(store.get())).toBe('ios-steps');
    const again = env({ ua: IPHONE });
    again.storage.set('game.installShown', first.storage.get('game.installShown') ?? '');
    const next = createInstallStore(again.e, 'game');
    expect(installOffer(next.get())).toBeNull();
    expect(installOffer(next.get(), true)).toBe('ios-steps');
  });

  it('offers nothing to an installed app, and stops when the app gets installed', () => {
    for (const x of [env({ display: 'standalone' }), env({ ua: IPHONE, standalone: true })]) {
      const store = createInstallStore(x.e, 'game');
      x.fire('beforeinstallprompt', { preventDefault: () => undefined });
      expect(installOffer(store.get(), true)).toBeNull();
    }
    const x = env();
    const store = createInstallStore(x.e, 'game');
    x.fire('beforeinstallprompt', { preventDefault: () => undefined });
    expect(installOffer(store.get())).toBe('button');
    x.fire('appinstalled');
    expect(installOffer(store.get())).toBeNull();
  });
});
