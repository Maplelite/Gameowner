# tools/pwa

The service worker and the offline page of the game and the editor (B9.3, B3.10c), written
into each build by `vite build` (`vite-plugin.ts`): `sw.js` (`service-worker.js` with the
build number and the shell's file list filled in) and `offline.html`.

- **The shell** is `bundle/` (scripts, styles), `fonts/` and `brand/` (the loading screen's art,
  `tools/loading`), cache-first in `<app>-shell-<build>`. Pages come from the network (the
  offline page when it cannot be reached). The API, `/assets/*`, the WebSocket, queries, tokens
  and cookie answers never touch it.
- **A new build waits** until a page sends `skip-waiting` (the page's start check, a page not
  in play, or the update banner's Refresh; see `packages/shared/src/ui/pwa.ts`).
- **The build before is kept.** When a worker activates it deletes the caches of builds older
  than the one before it, and answers a shell file from its own cache and then from the build
  before's, so a page still open on that build (another tab) goes on loading its scripts,
  styles and fonts. Never a newer build's cache (its worker is installing).
- Tests: `service-worker.test.ts` runs the worker for real in a sandbox (the cache rules, the
  new build waiting, the build before kept and answering for an open older page).
