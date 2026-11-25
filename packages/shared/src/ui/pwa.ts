/**
 * Installing the game and the editor as apps from the browser (B9.3): whether the page runs
 * installed, which install offer fits this browser, the service worker's registration and
 * its update. Plain logic over a small view of the browser, so tests pass a fake one; the
 * game and the editor each add their own buttons on top.
 */

/** What this reads of the browser (a `window`, or a fake in tests). */
export interface PwaEnv {
  navigator: {
    userAgent: string;
    platform?: string;
    maxTouchPoints?: number;
    /** Chrome on Android: the apps of this site that are installed (needs the manifest's list). */
    getInstalledRelatedApps?(): Promise<readonly unknown[]>;
    /** iPhone and iPad: true in an app opened from the home screen. */
    standalone?: boolean;
    serviceWorker?: {
      register(url: string, options: { scope: string }): Promise<PwaRegistration>;
      addEventListener(type: 'controllerchange', fn: () => void): void;
      controller?: unknown;
      /** Used to retire a worker an off build no longer ships. */
      getRegistrations?(): Promise<readonly { scope?: string; unregister(): Promise<boolean> }[]>;
    };
  };
  location: { protocol: string; hostname: string; search: string; reload(): void };
  matchMedia(query: string): { matches: boolean };
  addEventListener(type: string, fn: (event: never) => void): void;
  localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  /** The marks of the automatic reloads (one per build, per visit). */
  sessionStorage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem?(key: string): void;
  };
  /** Reads the server's build number (`cache: 'no-store'`). */
  fetch?(
    url: string,
    init?: { cache?: 'no-store' },
  ): Promise<{ ok: boolean; json(): Promise<unknown> }>;
  document?: { visibilityState?: string };
}

export interface PwaRegistration {
  /** The worker of this scope that runs now: none on a first install. */
  active?: unknown;
  waiting: { postMessage(message: unknown): void } | null;
  installing: {
    state: string;
    addEventListener(type: 'statechange', fn: () => void): void;
  } | null;
  addEventListener(type: 'updatefound', fn: () => void): void;
  /** Looks for a new version of the worker now. */
  update?(): Promise<unknown>;
}

const DISPLAY_MODES = ['standalone', 'fullscreen', 'minimal-ui'];

/** Opened from the home screen or the browser's install: not in a browser tab. */
export function isInstalledApp(env: PwaEnv): boolean {
  if (env.navigator.standalone === true) return true;
  return DISPLAY_MODES.some((m) => env.matchMedia(`(display-mode: ${m})`).matches);
}

/**
 * An iPhone or iPad in Safari, or in Chrome, Edge or Firefox from iOS 16.4, which have no
 * install prompt: Share, then Add to Home Screen.
 */
export function isIosSafari(env: PwaEnv): boolean {
  const { userAgent: ua, platform, maxTouchPoints } = env.navigator;
  // An iPad asks for the desktop site and says it is a Mac, one with a touch screen.
  const ios = /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && (maxTouchPoints ?? 0) > 1);
  if (!ios) return false;
  // Apps' own web views have no Add to Home Screen of this kind.
  if (!/Safari\//.test(ua) || /OPiOS|OPT\/|GSA\/|Instagram|FBAN|FBAV/.test(ua)) return false;
  // Other browsers got it with iOS 16.4.
  if (/CriOS|FxiOS|EdgiOS/.test(ua)) {
    const m = /OS (\d+)_(\d+)/.exec(ua);
    return !!m && (Number(m[1]) > 16 || (Number(m[1]) === 16 && Number(m[2]) >= 4));
  }
  return true;
}

/** The service worker needs HTTPS, or the machine itself (a PC running the server). */
export function secureEnough(env: PwaEnv): boolean {
  const { protocol, hostname } = env.location;
  return (
    protocol === 'https:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

/**
 * Whether to register the service worker: only in a production build, on a browser that has
 * one, on HTTPS or this machine, and not when turned off. `?sw=off` turns it off for the
 * visit (the end-to-end tests), a build made with `VITE_SERVICE_WORKER=off` has none.
 */
export function shouldRegisterServiceWorker(
  env: PwaEnv,
  production: boolean,
  off = false,
): boolean {
  if (!production || off || !env.navigator.serviceWorker || !secureEnough(env)) return false;
  return new URLSearchParams(env.location.search).get('sw') !== 'off';
}

// ------------------------------------------------------------------- the game app (B9.3b)

const GAME_APP_KEY = 'game.appRuns';

/** A phone or a tablet: one installed app there, the game (a PC may install both). */
export function isPhone(env: PwaEnv): boolean {
  const { userAgent: ua, platform, maxTouchPoints } = env.navigator;
  return (
    /Android|iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && (maxTouchPoints ?? 0) > 1)
  );
}

/**
 * The game, running as an installed app, leaves a mark in the site's storage, so the editor
 * (another page of the same site, opened in a browser tab) knows the game app is there.
 */
export function markGameAppRuns(env: PwaEnv): void {
  if (!isInstalledApp(env)) return;
  try {
    env.localStorage?.setItem(GAME_APP_KEY, '1');
  } catch {
    // No storage: the editor then relies on the browser's own list.
  }
}

/** The game app is known to be on this phone: it runs now, left its mark, or the browser says so. */
export async function gameAppInstalled(env: PwaEnv): Promise<boolean> {
  if (!isPhone(env)) return false;
  if (isInstalledApp(env)) return true;
  try {
    if (env.localStorage?.getItem(GAME_APP_KEY) === '1') return true;
  } catch {
    // Fall through to the browser's list.
  }
  try {
    const apps = await env.navigator.getInstalledRelatedApps?.();
    return (apps?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

/** The same without the wait: what is known from the page alone. */
export function gameAppInstalledNow(env: PwaEnv): boolean {
  if (!isPhone(env)) return false;
  if (isInstalledApp(env)) return true;
  try {
    return env.localStorage?.getItem(GAME_APP_KEY) === '1';
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------ the install

/** The install offer: a button where the browser has a prompt, steps on an iPhone or iPad. */
export interface InstallState {
  /** Opened as an installed app: nothing is offered. */
  installed: boolean;
  /** The browser offered `beforeinstallprompt` and the prompt can be shown. */
  canPrompt: boolean;
  ios: boolean;
  /** The player closed the offer, or it has been shown on an earlier visit. */
  dismissed: boolean;
}

export type InstallOffer = 'button' | 'ios-steps' | null;

/** What to show: nothing when installed (or dismissed, unless `always`), else what fits. */
export function installOffer(state: InstallState, always = false): InstallOffer {
  if (state.installed || (state.dismissed && !always)) return null;
  if (state.canPrompt) return 'button';
  return state.ios ? 'ios-steps' : null;
}

interface InstallPromptEvent {
  preventDefault(): void;
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface InstallStore {
  get(): InstallState;
  subscribe(fn: () => void): () => void;
  /** Shows the browser's install prompt; 'unavailable' when it has none. */
  prompt(): Promise<'accepted' | 'dismissed' | 'unavailable'>;
  /** Closes the offer, for good on this device. */
  dismiss(): void;
  /** The offer is on the screen: it is shown once, so later visits do not show it again. */
  markShown(): void;
}

/**
 * Watches for `beforeinstallprompt` from the moment it is made (make it before the page
 * draws: the browser sends the event once, early). `key` names the app in storage, so the
 * game's and the editor's dismissals are their own.
 */
export function createInstallStore(env: PwaEnv, key: string): InstallStore {
  const storeKey = `${key}.installDismissed`;
  const shownKey = `${key}.installShown`;
  // Closed by the player, or already shown on an earlier visit.
  const read = () => {
    try {
      return (
        env.localStorage?.getItem(storeKey) === '1' || env.localStorage?.getItem(shownKey) === '1'
      );
    } catch {
      return false;
    }
  };
  let deferred: InstallPromptEvent | undefined;
  let state: InstallState = {
    installed: isInstalledApp(env),
    canPrompt: false,
    ios: isIosSafari(env),
    dismissed: read(),
  };
  const listeners = new Set<() => void>();
  const set = (next: Partial<InstallState>) => {
    state = { ...state, ...next };
    for (const fn of listeners) fn();
  };
  env.addEventListener('beforeinstallprompt', (event: never) => {
    const e = event as InstallPromptEvent;
    // The browser's own mini bar stays away: the page offers the button when it wants.
    e.preventDefault();
    deferred = e;
    set({ canPrompt: true });
  });
  env.addEventListener('appinstalled', () => {
    deferred = undefined;
    set({ installed: true, canPrompt: false });
  });
  return {
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async prompt() {
      const event = deferred;
      if (!event) return 'unavailable';
      // The event can be used once.
      deferred = undefined;
      set({ canPrompt: false });
      await event.prompt();
      const { outcome } = await event.userChoice;
      return outcome;
    },
    dismiss() {
      try {
        env.localStorage?.setItem(storeKey, '1');
      } catch {
        // No storage (a private window): it is closed until the page is loaded again.
      }
      set({ dismissed: true });
    },
    markShown() {
      try {
        env.localStorage?.setItem(shownKey, '1');
      } catch {
        // No storage: it shows again on the next load.
      }
    },
  };
}

// ------------------------------------------------------------------------ the service worker

export interface ServiceWorkerHandle {
  /**
   * A newer version is known (its worker is installed, or the server's build number is
   * ahead of this page) and this page is in play, so it is not taken by itself: the page
   * shows its prompt. A page not in play never shows it, it loads the new version.
   */
  updateReady(): boolean;
  subscribe(fn: () => void): () => void;
  /**
   * Takes the new version: the waiting worker is told to take over (and only now skips
   * waiting), and the page reloads once it has. With none waiting it looks for one first
   * (the page may already be newer than the worker), and reloads at once if there is none.
   */
  apply(): void;
  /**
   * The check behind the loading screen, run once when the page starts: the server's build
   * number is read fresh, a newer worker is looked for and taken, and the page reloads at
   * most once for a build. Never rejects, and ends within its bounds: 'display' means show
   * the app, 'reloading' that the page is about to reload.
   */
  settled: Promise<'display' | 'reloading'>;
  /**
   * Reads the server's build number again (when the game's connection comes back, and when
   * the page becomes visible again, at most once a minute unless `force`). A newer one
   * makes an update known.
   */
  checkBuild(force?: boolean): Promise<void>;
  /** The server says a newer client is out (its `minClientBuild`): an update is known. */
  markNewer(): void;
  /**
   * The loading screen's bound passed before the check ended: the app displays, and the
   * check no longer reloads the page by itself.
   */
  giveUp(): void;
  /** Whether the page is in play changed: a page that is not takes a known update now. */
  playChanged(): void;
}

export interface ServiceWorkerOptions {
  url: string;
  scope: string;
  /** This page's own build number; with `buildUrl`, the page can tell it came from a cache. */
  build?: number;
  /** The server's `build.json`, beside the app's index.html. */
  buildUrl?: string;
  /**
   * A reload now would cost something (the game: in the world; the editor: once its first view
   * shows). Never asked by the start check behind the loading screen.
   */
  inPlay?: () => boolean;
  /** The page is about to load the new version: the loading screen says Updating. */
  onUpdating?: () => void;
}

/** How long Refresh waits for a new worker to install before it just reloads. */
const UPDATE_WAIT_MS = 4000;
/** How long a reload may take to leave the page before the leave prompt is taken to have kept it. */
const STAY_CHECK_MS = 8000;
/** The bounds of the check at the start: the build request, a worker to install. */
export const REQUEST_BOUND_MS = 3000;
export const INSTALL_BOUND_MS = 5000;
/** The build number is read again at most this often when the page becomes visible. */
const RECHECK_MS = 60_000;

/** A promise that gives up (with `undefined`) after `ms`. */
function bounded<T>(promise: Promise<T> | undefined, ms: number): Promise<T | undefined> {
  if (!promise) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/**
 * Removes a worker an earlier version of the app installed, for a build that ships none
 * (`VITE_SERVICE_WORKER=off`): the browser would otherwise keep serving from it.
 */
export function retireServiceWorkers(env: PwaEnv): void {
  void env.navigator.serviceWorker
    ?.getRegistrations?.()
    .then((all) => Promise.all(all.map((r) => r.unregister())))
    .catch(() => undefined);
}

/**
 * With the website at the front the game is at `/play/` (`/client/` before 13 November), and the
 * workers earlier versions registered for `/` and for `/client/` still hold those paths (the first
 * would control the website's pages). The game's page removes them, only when its own root is
 * `/play/`: its own registration and the other apps' stay.
 */
export function retireRootWorker(env: PwaEnv, appRoot: string): void {
  if (appRoot !== '/play/') return;
  const old = new Set(['/', '/client/']);
  void env.navigator.serviceWorker
    ?.getRegistrations?.()
    .then((all) =>
      Promise.all(
        all.filter((r) => r.scope && old.has(new URL(r.scope).pathname)).map((r) => r.unregister()),
      ),
    )
    .catch(() => undefined);
}

/** Registers the worker and watches for a new version. */
export function registerServiceWorker(
  env: PwaEnv,
  options: ServiceWorkerOptions,
): ServiceWorkerHandle {
  let pending = false;
  let waiting: PwaRegistration['waiting'] = null;
  let current: PwaRegistration | undefined;
  let serverBuild: number | undefined;
  let settling = true;
  /** The loading screen's bound passed before the start check ended: only that check stops. */
  let abandoned = false;
  let applying = false;
  /** The update in hand was started by the page itself (not by a tap on Refresh). */
  let auto = false;
  let lastCheck = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const fn of listeners) fn();
  };
  const inPlay = () => options.inPlay?.() ?? false;
  const container = env.navigator.serviceWorker;

  // One automatic reload per build and no more: the build the page last reloaded for is
  // in sessionStorage. With no storage there is no automatic reload at all.
  const markKey = `kc.updated.${options.scope}`;
  const marked = (build: number | string | undefined): boolean => {
    try {
      const store = env.sessionStorage;
      return !store || (build !== undefined && store.getItem(markKey) === String(build));
    } catch {
      return true;
    }
  };
  const mark = (build: number | string | undefined) => {
    try {
      if (build !== undefined) env.sessionStorage?.setItem(markKey, String(build));
    } catch {
      // No storage: marked() already said no more automatic reloads.
    }
  };
  /** Set when the server said a newer client is out but gave no build number to mark. */
  let unknownBuild: string | undefined;
  const updatingKey = `kc.updating.${options.scope}`;
  const reload = () => {
    // A page that reloads by itself never does it under a player who has gone into play
    // since it began: the prompt waits for them (Refresh, a tap, is their word).
    if (auto && !settling && inPlay()) {
      applying = false;
      notify();
      return;
    }
    mark(serverBuild ?? unknownBuild);
    try {
      env.sessionStorage?.setItem(updatingKey, '1');
    } catch {
      // No storage: the next page's loading screen just says Loading.
    }
    options.onUpdating?.();
    env.location.reload();
    // A page that is still here a moment later was kept by the leave prompt (unsaved edits,
    // the maker chose Stay): the update is not applied. Forget the mark so the next moment
    // the page is not in play takes it.
    setTimeout(() => {
      // Once only: a very slow load must not turn into a loop of reloads.
      if (leaving || stayed) return;
      stayed = true;
      applying = false;
      try {
        env.sessionStorage?.removeItem?.(markKey);
        env.sessionStorage?.removeItem?.(updatingKey);
      } catch {
        // No storage.
      }
      notify();
      maybe();
    }, STAY_CHECK_MS);
  };
  let leaving = false;
  let stayed = false;
  env.addEventListener('pagehide', () => {
    leaving = true;
  });
  // The page that comes back from a reload for an update says so on its loading screen.
  try {
    if (env.sessionStorage?.getItem(updatingKey)) {
      env.sessionStorage.removeItem?.(updatingKey);
      options.onUpdating?.();
    }
  } catch {
    // No storage.
  }

  const readServerBuild = async (): Promise<number | undefined> => {
    if (!options.buildUrl || !env.fetch) return undefined;
    const answer = await bounded(
      env
        .fetch(options.buildUrl, { cache: 'no-store' })
        .then(async (res) => (res.ok ? ((await res.json()) as { build?: unknown }) : undefined)),
      REQUEST_BOUND_MS,
    );
    const n = Number(answer?.build);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const olderThanServer = () =>
    serverBuild !== undefined && options.build !== undefined && serverBuild > options.build;

  /** A newer version is known: a page not in play takes it now, one in play shows its prompt. */
  const learn = () => {
    pending = true;
    notify();
    maybe();
  };
  const maybe = () => {
    if (!pending || settling || applying || inPlay()) return;
    run(true);
  };

  const found = (worker: PwaRegistration['waiting'], hadOlder: boolean) => {
    // A first install is not an update: no older version of this scope is there for it to
    // replace, whatever worker of another scope controls the page.
    if (!worker || !hadOlder) return;
    waiting = worker;
    if (!settling) lateOrNow(worker);
  };
  /**
   * A worker turned up after the start check ended (a slow install). When the server's build
   * is not newer than this page it is only a new worker for a page that is already the new
   * build: it takes over, with no prompt and no reload. Otherwise the update is known.
   */
  const lateOrNow = (worker: NonNullable<PwaRegistration['waiting']>) => {
    // Without a build number to compare there is nothing to check: the update is known.
    if (!options.buildUrl || options.build === undefined) learn();
    else void late(worker);
  };
  const late = async (worker: NonNullable<PwaRegistration['waiting']>): Promise<void> => {
    const build = await readServerBuild();
    if (build !== undefined) serverBuild = build;
    // The page came fresh from the server: when the build cannot be read, or the page has
    // already reloaded for this build, it is as new as it can get and only the worker changes.
    if (build === undefined || !olderThanServer() || marked(build)) {
      if (waiting === worker) waiting = null;
      await takeOver(worker, 'stay', REQUEST_BOUND_MS);
      return;
    }
    learn();
  };
  const watch = (registration: PwaRegistration, hadOlder: boolean) => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') found(registration.waiting, hadOlder);
    });
  };

  const registered = container
    ? container
        .register(options.url, { scope: options.scope })
        .then((registration) => {
          current = registration;
          // An install already under way when this resolved is a first install when no
          // worker of this scope is active yet.
          watch(registration, !!registration.active);
          // `updatefound` fires for a first install too: an update only when a worker of this
          // scope already runs.
          registration.addEventListener('updatefound', () =>
            watch(registration, !!registration.active),
          );
          return registration;
        })
        .catch(() => undefined)
    : Promise.resolve(undefined);

  /** The new worker takes over (a message), and the page hears of it. True when it did. */
  const takeOver = (
    worker: NonNullable<PwaRegistration['waiting']>,
    then: 'reload' | 'stay',
    ms = UPDATE_WAIT_MS,
    /** The start check's own take-over stops reloading when the loading screen gave up. */
    startCheck = false,
  ): Promise<boolean> =>
    new Promise((resolve) => {
      let done = false;
      const end = (took: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(took);
      };
      const timer = setTimeout(() => end(false), ms);
      container?.addEventListener('controllerchange', () => {
        if (done) return;
        end(true);
        if (then === 'reload' && !(startCheck && abandoned)) reload();
      });
      worker.postMessage({ type: 'skip-waiting' });
    });

  /** Looks for a newer worker once, and waits for one that is installing (within the bound). */
  const newerWorker = async (
    registration: PwaRegistration,
  ): Promise<PwaRegistration['waiting']> => {
    // A first install has no older worker to replace: nothing to look for, no wait.
    if (!registration.active) return null;
    await bounded(registration.update?.(), REQUEST_BOUND_MS);
    if (registration.waiting) return registration.waiting;
    const installing = registration.installing;
    if (!installing || !registration.active) return null;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), INSTALL_BOUND_MS);
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed') {
          clearTimeout(timer);
          resolve(registration.waiting);
        } else if (installing.state === 'redundant') {
          clearTimeout(timer);
          resolve(null);
        }
      });
    });
  };

  const settle = async (): Promise<'display' | 'reloading'> => {
    try {
      const [build, registration] = await Promise.all([
        readServerBuild(),
        bounded(registered, REQUEST_BOUND_MS),
      ]);
      serverBuild = build;
      if (!registration || abandoned) return 'display';
      const stale = olderThanServer();
      const mayReload = stale && !marked(serverBuild);
      const worker = await newerWorker(registration);
      if (abandoned) return 'display';
      if (worker && registration.active) {
        options.onUpdating?.();
        waiting = null;
        if (mayReload) {
          mark(serverBuild);
          // Takes over, and the page loads the new build; if it does not take over in
          // time, the app displays as it is.
          return (await takeOver(worker, 'reload', UPDATE_WAIT_MS, true)) ? 'reloading' : 'display';
        }
        // The page is already the new build: only the worker changes, no reload.
        await takeOver(worker, 'stay', REQUEST_BOUND_MS);
        return 'display';
      }
      if (mayReload && !abandoned) {
        // The page came from a cache and no worker waits (the worker is already the new
        // one, or it was installed just now): load the page again, once.
        options.onUpdating?.();
        reload();
        return 'reloading';
      }
    } catch {
      // Whatever went wrong, the app displays.
    }
    return 'display';
  };

  const settled = settle().then((result) => {
    settling = false;
    if (result === 'display') {
      // A worker found while the check ran, and not taken, is an update like any other.
      if (waiting) lateOrNow(waiting);
    }
    return result;
  });

  const checkBuild = async (force = false): Promise<void> => {
    const t = Date.now();
    if (!force && lastCheck && t - lastCheck < RECHECK_MS) return;
    lastCheck = t;
    const build = await readServerBuild();
    if (build === undefined) return;
    serverBuild = build;
    if (!olderThanServer() || marked(build)) return;
    learn();
  };
  env.addEventListener('visibilitychange', () => {
    if (env.document?.visibilityState === 'visible' && !settling) void checkBuild();
  });

  const handle: ServiceWorkerHandle = {
    updateReady: () => pending && inPlay(),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    settled,
    checkBuild,
    giveUp() {
      abandoned = true;
      settling = false;
    },
    markNewer() {
      // One automatic reload per build; with no build number known, one for the visit.
      const key = serverBuild ?? 'unknown';
      if (marked(key)) return;
      unknownBuild = 'unknown';
      if (!pending) learn();
    },
    playChanged() {
      notify();
      maybe();
    },
    apply: () => run(false),
  };
  function run(isAuto: boolean): void {
    auto = isAuto;
    applying = true;
    if (!container) return reload();
    if (waiting && current && !current.waiting) {
      // Another tab already told the new worker to take over: it runs now, and this page
      // only has to load what it serves.
      return reload();
    }
    if (waiting) {
      // If it does not take over in time, a later update may try again.
      void takeOver(waiting, 'reload').then((took) => {
        if (!took) applying = false;
      });
      return;
    }
    const registration = current;
    if (!registration?.update) return reload();
    // No worker waits: this page may have come from a newer build than the worker. Look
    // for the new worker and let it take over, so the banner does not come back.
    let done = false;
    const plain = () => {
      if (done) return;
      done = true;
      reload();
    };
    const timer = setTimeout(plain, UPDATE_WAIT_MS);
    const take = () => {
      const worker = registration.waiting;
      if (!worker || done) return false;
      done = true;
      clearTimeout(timer);
      // If it does not take over, reload anyway.
      void takeOver(worker, 'reload').then((took) => {
        if (!took) reload();
      });
      return true;
    };
    registration
      .update()
      .then(() => {
        if (take()) return;
        const installing = registration.installing;
        if (!installing) return plain();
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed') {
            if (!take()) plain();
          } else if (installing.state === 'redundant') plain();
        });
      })
      .catch(plain);
  }
  return handle;
}

// ------------------------------------------------------------------------- the bar colour

/** What `followManifestColour` reads of the page. */
export interface ColourDoc {
  querySelector(
    selector: string,
  ): { content: string; getAttribute(name: string): string | null } | null;
}

/**
 * Makes the page's `<meta name="theme-color">` the manifest's `theme_color`. The browser
 * takes the meta tag ahead of the manifest for its bar and an installed app's title bar, and
 * the tag in index.html is fixed, so it would never follow the colour set in the editor.
 */
export async function followManifestColour(
  doc: ColourDoc,
  fetchJson: (url: string) => Promise<{ theme_color?: unknown; name?: unknown }>,
  /** Told the app's name, as the manifest has it (the loading screen shows it). */
  onName?: (name: string) => void,
): Promise<void> {
  try {
    const link = doc.querySelector('link[rel="manifest"]');
    const meta = doc.querySelector('meta[name="theme-color"]');
    const href = link?.getAttribute('href');
    if (!href || !meta) return;
    const manifest = await fetchJson(href);
    if (typeof manifest.name === 'string' && manifest.name) onName?.(manifest.name);
    const colour = manifest.theme_color;
    if (typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour)) meta.content = colour;
  } catch {
    // Offline or no manifest: the colour in the page stays.
  }
}
