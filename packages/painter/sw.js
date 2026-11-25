// KichiCreator Painter's service worker: lets the app be installed and open offline.
// Network first, so a new version is used as soon as it is published; every app file
// fetched is kept, and used when there is no network. Only this folder's own files are
// handled: GitHub, a game server and anything else go straight to the network.
// One cache per published version (the page registers sw.js?v=<version from version.json>).
const CACHE = `kcp-${new URL(self.location.href).searchParams.get('v') || 'dev'}`;
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'pixel-studio.config.json', 'version.json', 'src/app/main.js', 'assets/app/slime.png', 'assets/app/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && /^(kcp-|pixel-studio-)/.test(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (req.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  // Only the app's own files: pages, scripts, styles, images, the manifest and settings.
  // A server interface in the same folder (no file extension) is never cached.
  const appFile = req.mode === 'navigate' || /\.(html|js|css|svg|png|json|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/');
  if (!appFile) return;
  e.respondWith((async () => {
    try {
      // Ask the server every time (cheap when nothing changed), so a new version is never
      // held back by the browser's own short-term cache.
      const res = req.mode === 'navigate' ? await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : await fetch(req, { cache: 'no-cache' });
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: url.pathname.endsWith('/') || url.pathname.endsWith('.html') });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await caches.match('index.html')) || Response.error();
      throw err;
    }
  })());
});
