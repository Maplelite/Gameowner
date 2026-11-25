import { useSyncExternalStore } from 'react';
import {
  createInstallStore,
  markGameAppRuns,
  installOffer,
  followManifestColour,
  registerServiceWorker,
  retireRootWorker,
  retireServiceWorkers,
  revealWhenReady,
  shouldRegisterServiceWorker,
  splashControl,
  type InstallOffer,
  type PwaEnv,
  type ServiceWorkerHandle,
} from '@mmorpg/shared';
import { appRoot } from '../game/app-base.js';
import { useGame } from '../game/state.js';
import { followGame } from './follow-game.js';

/**
 * The game as an app a phone installs from its browser (B9.3): the install offer and the
 * service worker (`tools/pwa`, written by `vite build` as sw.js). This file is imported
 * first, so the install prompt the browser sends early is not missed. The worker keeps only
 * the app's scripts, styles and fonts; the game's content has one cache, B3.10b's.
 */

const env = window as unknown as PwaEnv;
const store = createInstallStore(env, 'game');
// The editor, opened in a tab, learns from this that the game app is on the phone.
markGameAppRuns(env);

/** The loading screen of index.html (B3.10c). */
export const splash = splashControl(document);
/** This page's own build number (the server's `build.json` has the newest). */
const PAGE_BUILD = Math.max(1, Math.floor(Number(import.meta.env.VITE_CLIENT_BUILD ?? 1)) || 1);

/** Off in the dev server (no build), on a page without HTTPS, `?sw=off` and VITE_SERVICE_WORKER=off. */
const worker: ServiceWorkerHandle | undefined = shouldRegisterServiceWorker(
  env,
  import.meta.env.PROD,
  import.meta.env.VITE_SERVICE_WORKER === 'off',
)
  ? registerServiceWorker(env, {
      url: `${import.meta.env.BASE_URL}sw.js`,
      // With the website at the front of the address the game is at /play and its worker
      // covers only that, never the website's pages (W0w).
      scope: appRoot(window.location.pathname),
      build: PAGE_BUILD,
      buildUrl: `${appRoot(window.location.pathname)}build.json`,
      // In the world a reload would cost the player something: there the page asks first.
      inPlay: () => useGame.getState().screen === 'world',
      // The words are a registered string (translated by the game's table once it is loaded); the
      // table is read when needed so this first-imported file takes no part in its start-up.
      onUpdating: () =>
        void import('../game/api.js').then(({ t }) => splash.status(t('core.update.updating'))),
    })
  : undefined;

// The workers earlier versions registered for / (before the website came to the front) and for
// /client/ (before the game moved to /play/) are retired by the game at /play/.
if (worker) retireRootWorker(env, appRoot(window.location.pathname));
// The page learns of a newer build while it is open: the screen it is on decides whether it
// loads it by itself (not in the world) or asks (in the world, B3.10c).
if (worker) useGame.subscribe(followGame(worker));

/**
 * Takes the loading screen away once the app's first screen is ready to draw (`first`) and
 * the start check behind it is done, within a bound.
 */
export function revealApp(first: Promise<void>): void {
  void revealWhenReady({
    splash,
    settled: worker?.settled,
    first,
    giveUp: () => worker?.giveUp(),
  });
}

// A build made without a worker also removes the one an earlier build left in the browser.
if (import.meta.env.PROD && import.meta.env.VITE_SERVICE_WORKER === 'off')
  retireServiceWorkers(env);
// The bar colour is the manifest's (the owner's setting), not the one fixed in index.html.
if (import.meta.env.PROD) {
  void followManifestColour(
    document,
    (url) => fetch(url).then((r) => r.json()),
    // The loading screen names the game once the server's manifest says it.
    (name) => splash.name(name),
  );
}

/** What to offer now: the Install button, the iPhone steps, or nothing. */
export function useInstallOffer(always = false): InstallOffer {
  return useSyncExternalStore(store.subscribe, () => installOffer(store.get(), always));
}

export const installApp = () => store.prompt();
export const dismissInstall = () => store.dismiss();
/** The offer is on screen: later visits do not show it again (it is shown once). */
export const offerShown = () => store.markShown();

/** The page has a service worker: it takes updates (the banner is for pages in play). */
export const hasWorker = (): boolean => worker !== undefined;

/** A new version of the app is installed and waits for the player's word. */
export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (fn) => worker?.subscribe(fn) ?? (() => undefined),
    () => worker?.updateReady() ?? false,
  );
}

/** Refresh: the waiting version takes over (the player said yes), then the page reloads. */
export function refreshApp(): void {
  if (worker) worker.apply();
  else location.reload();
}
