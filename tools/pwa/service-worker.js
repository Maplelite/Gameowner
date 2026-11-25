/* global self, caches */
/*
 * The service worker of a web app (B9.3). The build writes it as sw.js next to the app, with
 * CONFIG filled in. It keeps only the app shell: the built scripts, styles and fonts and the
 * offline page, in a cache named after the build, so a start is fast and a new build starts
 * a new cache. Everything else (the API, game content, sign-in pages, the WebSocket, anything
 * a cookie or token goes with) never touches it and goes to the network as if it were not
 * here. Game content has one store, the IndexedDB cache of B3.10b.
 *
 * A new version waits until a page tells it to take over: skipWaiting only runs when the
 * page sends 'skip-waiting' (a page not in play sends it at once, behind the loading screen;
 * one in play, when the player accepts the prompt). The build before it keeps its cache and
 * answers from it too, so a page still open on that build (another tab) goes on loading its
 * scripts, styles and fonts; the builds before that are deleted.
 */
// eslint-disable-next-line no-undef
const CONFIG = __PWA_CONFIG__;

const PREFIX = `${CONFIG.app}-shell-`;
const CACHE = `${PREFIX}${CONFIG.build}`;
const OFFLINE = `${CONFIG.scope}offline.html`;
/** The server's own paths: never answered from here, pages included. */
const SERVER = /^\/(api|ws|healthz|metrics|local-admin|assets)(\/|$)/;

/** A shell file: the build's own files, and the ones the build listed. */
function isShell(path) {
  if (CONFIG.shell.includes(path)) return true;
  return CONFIG.folders.some((folder) => path.startsWith(CONFIG.scope + folder));
}

/** Whether a response may be kept: a plain answer for everyone, with no cookie or token. */
function keepable(res) {
  if (!res.ok || res.type !== 'basic') return false;
  if (res.headers.has('set-cookie')) return false;
  if (/no-store|private/i.test(res.headers.get('cache-control') || '')) return false;
  return !/cookie|authorization/i.test(res.headers.get('vary') || '');
}

/** The caches of the builds before this one, the newest first (names end in the build number). */
async function previous() {
  const number = (name) => Number(name.slice(PREFIX.length));
  const mine = number(CACHE);
  return (await caches.keys())
    .filter((name) => name.startsWith(PREFIX) && name !== CACHE && number(name) < mine)
    .sort((a, b) => number(b) - number(a));
}

/** A kept answer: from this build's cache, else from the build before it. */
async function kept(request) {
  const own = await caches.match(request, { cacheName: CACHE });
  if (own) return own;
  for (const name of await previous()) {
    const hit = await caches.match(request, { cacheName: name });
    if (hit) return hit;
  }
  return undefined;
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([...CONFIG.shell, OFFLINE])));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = (await previous())[0];
      for (const name of await caches.keys()) {
        // Never a newer build's cache (its worker is installing).
        const older = Number(name.slice(PREFIX.length)) < Number(CACHE.slice(PREFIX.length));
        if (name.startsWith(PREFIX) && older && name !== keep) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (!path.startsWith(CONFIG.scope) || SERVER.test(path)) return;
  if (CONFIG.leave.some((other) => path.startsWith(other))) return;
  // A request that carries a token is not ours to keep or serve.
  if (request.headers.has('authorization')) return;

  if (request.mode === 'navigate') {
    // The page itself always comes from the server; the offline page stands in when it
    // cannot be reached.
    event.respondWith(
      fetch(request).catch(
        async () => (await caches.match(OFFLINE, { cacheName: CACHE })) || Response.error(),
      ),
    );
    return;
  }
  if (!isShell(path) || url.search !== '') return;
  event.respondWith(
    (async () => {
      const hit = await kept(request);
      if (hit) return hit;
      const res = await fetch(request);
      if (keepable(res)) {
        const cache = await caches.open(CACHE);
        await cache.put(request, res.clone());
      }
      return res;
    })(),
  );
});
