import {
  registerServiceWorker,
  revealWhenReady,
  type PwaEnv,
  type ServiceWorkerHandle,
  type ServiceWorkerOptions,
  type SplashControl,
} from '@mmorpg/shared';

/**
 * The editor's rule for a newer build (B3.10c; the admin's decision from the owner's words "I
 * understand if I am already on that"). Behind the loading screen, before anything shows, the
 * start check takes a newer build silently: the new worker takes over, the page reloads at most
 * once for a build, and opening the editor never shows the bar. Once the first view has shown,
 * the editor never reloads by itself for an update: a form may hold a draft that no mark tells
 * of, and a reload would throw it away. A newer build that arrives while the editor is open
 * shows the bar, and the maker's Refresh takes it (a form that marks its unsaved edits still
 * gets its leave prompt then).
 */
export interface EditorUpdates {
  worker: ServiceWorkerHandle | undefined;
  /** Takes the loading screen away when the first view is ready and the start check is done. */
  revealApp(first: Promise<void>): Promise<void>;
}

export function editorUpdates(
  env: PwaEnv,
  splash: SplashControl,
  /** The worker's options; none when the editor runs without a worker (dev server, `?sw=off`). */
  options: Omit<ServiceWorkerOptions, 'inPlay'> | undefined,
): EditorUpdates {
  /** The first view has shown: from now on only the maker's Refresh reloads the page. */
  let shown = false;
  const worker = options && registerServiceWorker(env, { ...options, inPlay: () => shown });
  return {
    worker,
    async revealApp(first) {
      await revealWhenReady({
        // The editor shows from the moment the loading screen starts to go: no reload by
        // itself can slip in between.
        splash: {
          ...splash,
          hide: () => {
            shown = true;
            splash.hide();
          },
        },
        settled: worker?.settled,
        first,
        giveUp: () => worker?.giveUp(),
      });
      // An update learned before this showed is now the bar's.
      worker?.playChanged();
    },
  };
}
