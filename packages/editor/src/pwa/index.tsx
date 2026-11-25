import { useEffect, useState, useSyncExternalStore } from 'react';
import { Download, Share, X } from 'lucide-react';
import {
  createInstallStore,
  installOffer,
  followManifestColour,
  gameAppInstalled,
  gameAppInstalledNow,
  retireServiceWorkers,
  shouldRegisterServiceWorker,
  splashControl,
  type PwaEnv,
} from '@mmorpg/shared';
import { editorUpdates } from './updates.js';

/**
 * The editor as an app a phone or a PC installs from its browser (B9.3): an Install button
 * in the top bar, the two steps on an iPhone or iPad, and the service worker (written by
 * `vite build` as /editor/sw.js) that keeps only the editor's scripts and styles. A new
 * version is taken behind the loading screen when the page starts (B3.10c), silently, before
 * anything shows. Once the editor shows, it never reloads by itself for an update (a form may
 * hold a draft no mark tells of): a newer build that arrives while it is open shows the bar,
 * and Refresh takes it (`updates.ts`). Imported first by main.tsx, so the install prompt the
 * browser sends early is not missed.
 */

const env = window as unknown as PwaEnv;
const store = createInstallStore(env, 'editor');
/** The loading screen of index.html. */
export const splash = splashControl(document);
const updates = editorUpdates(
  env,
  splash,
  shouldRegisterServiceWorker(
    env,
    import.meta.env.PROD,
    import.meta.env.VITE_SERVICE_WORKER === 'off',
  )
    ? {
        url: `${import.meta.env.BASE_URL}sw.js`,
        scope: import.meta.env.BASE_URL,
        build: Math.max(1, Math.floor(Number(import.meta.env.VITE_CLIENT_BUILD ?? 1)) || 1),
        buildUrl: `${import.meta.env.BASE_URL}build.json`,
        onUpdating: () => splash.status('Updating…'),
      }
    : undefined,
);
const worker = updates.worker;

/** Takes the loading screen away when the editor's first view is ready and the check is done. */
export function revealApp(first: Promise<void>): void {
  void updates.revealApp(first);
}

// A build made without a worker also removes the one an earlier build left in the browser.
if (import.meta.env.PROD && import.meta.env.VITE_SERVICE_WORKER === 'off')
  retireServiceWorkers(env);
// The bar colour is the manifest's (the owner's setting), not the one fixed in index.html.
if (import.meta.env.PROD) {
  void followManifestColour(document, (url) => fetch(url).then((r) => r.json()));
}

/** The install offer of the top bar: a button, or on iPhone and iPad a card with the steps. */
export function InstallApp() {
  const offer = useSyncExternalStore(store.subscribe, () => installOffer(store.get()));
  // On a phone with the game app installed there is one app, the game: the editor opens
  // from its settings window, so the editor offers no install of its own (B9.3b).
  const [gameApp, setGameApp] = useState(() => gameAppInstalledNow(env));
  useEffect(() => {
    let live = true;
    void gameAppInstalled(env).then((yes) => live && yes && setGameApp(true));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    // Shown once: the next visit does not offer it again.
    if (offer && !gameApp) store.markShown();
  }, [offer, gameApp]);
  if (gameApp) {
    return (
      <span id="install-note" className="muted">
        The editor opens from the game app.
      </span>
    );
  }
  if (!offer) return null;
  const close = (
    <button
      id="install-dismiss"
      type="button"
      className="small"
      aria-label="Not now"
      title="Not now"
      onClick={() => store.dismiss()}
    >
      <X aria-hidden="true" size={14} />
    </button>
  );
  if (offer === 'button') {
    return (
      <span id="install-offer" className="install-offer" data-offer="button">
        <button
          id="install-button"
          type="button"
          className="small"
          onClick={() => void store.prompt()}
        >
          <Download aria-hidden="true" size={14} /> Install the editor
        </button>
        {close}
      </span>
    );
  }
  return (
    <div id="install-card" className="install-card" role="note" data-offer="ios-steps">
      <div>
        <strong>Add the editor to your home screen</strong>
        <ol>
          <li>
            Tap Share <Share aria-label="Share" size={14} />
          </li>
          <li>Choose Add to Home Screen</li>
        </ol>
      </div>
      {close}
    </div>
  );
}

/**
 * A new version of the editor is out: the open editor never reloads by itself, the maker
 * refreshes when ready. A strip above the work area, or under the form on the sign-in
 * (`signIn`): in the page's flow, it covers nothing.
 */
export function UpdateBar({ signIn = false }: { signIn?: boolean }) {
  const waiting = useSyncExternalStore(
    (fn) => worker?.subscribe(fn) ?? (() => undefined),
    () => worker?.updateReady() ?? false,
  );
  if (!waiting) return null;
  return (
    <div
      id="update-banner"
      className={signIn ? 'update-banner update-banner-flow' : 'update-banner'}
      role="status"
    >
      <span>
        {signIn
          ? 'A new version of the editor is out.'
          : 'A new version of the editor is out. Save your edits, then refresh.'}
      </span>
      <button type="button" className="primary small" onClick={() => worker?.apply()}>
        Refresh
      </button>
    </div>
  );
}
