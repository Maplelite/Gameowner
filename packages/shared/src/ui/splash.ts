/**
 * The loading screen's script side (B3.10c). The markup and style are in each app's index.html
 * (tools/loading), so the screen shows before any script loads; this sets its status line and
 * the game's name, and takes it away once the app's first screen is ready to draw and the
 * start check (the service worker, the build number) is done. It never stays for ever: when
 * the bound passes the app displays.
 */

/** What this reads of the page (a `document`, or a fake in tests). */
export interface SplashDoc {
  getElementById(id: string): SplashNode | null;
}

export interface SplashNode {
  textContent: string | null;
  classList: { add(name: string): void };
  setAttribute(name: string, value: string): void;
  querySelector(selector: string): SplashNode | null;
  style: { width: string; animation?: string };
  remove(): void;
}

export interface SplashControl {
  /** The one status line. */
  status(text: string): void;
  /** The name under the logo (the game's, once known). */
  name(text: string): void;
  /** The bar: 0 to 1. */
  progress(fraction: number): void;
  /** The script is running and has its own bound: the page's no-script give-up stops. */
  keep?(): void;
  /** Fades the screen away and takes it out of the page. */
  hide(): void;
}

/** How long the fade takes before the element is removed. */
const FADE_MS = 450;

/** The page's loading screen; every call does nothing when the page has none. */
export function splashControl(doc: SplashDoc): SplashControl {
  const root = () => doc.getElementById('splash');
  return {
    status(text) {
      const node = root()?.querySelector('.splash-status');
      if (node) node.textContent = text;
    },
    name(text) {
      const node = root()?.querySelector('.splash-name');
      if (node) node.textContent = text;
      root()?.setAttribute('aria-label', text ? `Loading ${text}` : 'Loading');
    },
    progress(fraction) {
      const fill = root()?.querySelector('.splash-fill');
      if (!fill) return;
      // The slow fill of the style stops where the script takes over.
      fill.style.animation = 'none';
      fill.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
    },
    keep() {
      const node = root();
      if (node) node.style.animation = 'none';
    },
    hide() {
      const node = root();
      if (!node) return;
      node.classList.add('gone');
      setTimeout(() => node.remove(), FADE_MS);
    },
  };
}

/** The longest the screen stays, whatever the app and the check are waiting for. */
export const SPLASH_BOUND_MS = 12_000;

/**
 * Shows the app when the start check is over ('display') and the first screen is ready, or
 * when the bound passes, whichever comes first. A check that ends in a reload keeps the
 * screen up (the page is about to load again). Returns when it has decided.
 */
export function revealWhenReady(options: {
  splash: SplashControl;
  /** The start check (`registerServiceWorker(...).settled`); omit when the app has none. */
  settled?: Promise<'display' | 'reloading'>;
  /** Resolves when the app's first screen is ready to draw. */
  first: Promise<void>;
  /** Called when the bound passes before the check ends: it stops reloading the page. */
  giveUp?: () => void;
  boundMs?: number;
}): Promise<void> {
  const { splash, settled, first, giveUp, boundMs = SPLASH_BOUND_MS } = options;
  // The CSS give-up is for a page whose script never runs; from here the bound below rules.
  splash.keep?.();
  return new Promise((resolve) => {
    let done = false;
    let checked = false;
    const show = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      splash.progress(1);
      splash.hide();
      resolve();
    };
    const timer = setTimeout(() => {
      // Only a start check still running is given up: one that ended says display, and
      // later updates must still reload the page.
      if (!checked) giveUp?.();
      show();
    }, boundMs);
    void (settled ?? Promise.resolve('display' as const)).then(
      (result) => (checked = result === 'display'),
      () => (checked = true),
    );
    void Promise.all([settled ?? Promise.resolve('display' as const), first]).then(([result]) => {
      if (result === 'display') show();
      // 'reloading': the page loads again; the bound still ends the wait if it does not.
    }, show);
  });
}
