// Keeping an opened copy up to date. version.json says which version is published; the
// service worker is registered with that version (sw.js?v=…), so a new version installs a
// new worker with a fresh cache. When the version differs from the one this browser last
// ran, the loading screen says so, the old offline files are dropped and the page reloads
// once with the new ones.
import { isEmbedded } from './host.js';

const SEEN = 'kcp.version';
export let appVersion = 'dev';

export async function checkForUpdate(status = () => {}) {
  let version = null;
  try {
    const res = await fetch(new URL('../../version.json', import.meta.url), { cache: 'no-store' });
    if (res.ok) version = (await res.json()).version;
  } catch { /* offline: carry on with what we have */ }
  if (!version) { appVersion = localStorage.getItem(SEEN) || 'offline'; registerWorker(appVersion); return 'offline'; }
  appVersion = version;
  const seen = localStorage.getItem(SEEN);
  localStorage.setItem(SEEN, version);
  if (seen && seen !== version && !sessionStorage.getItem(`kcp.updated.${version}`)) {
    sessionStorage.setItem(`kcp.updated.${version}`, '1');
    status(`Updating to ${version}…`, 0.35);
    try {
      for (const k of await caches.keys()) if (/^(kcp-|pixel-studio-)/.test(k)) await caches.delete(k);
    } catch { /* no cache storage */ }
    status(`Updating to ${version}…`, 0.6);
    await registerWorker(version, true);
    status('Starting the new version…', 0.9);
    location.reload();
    return 'reloading';
  }
  registerWorker(version);
  return version;
}

async function registerWorker(version, wait = false) {
  if (!('serviceWorker' in navigator) || isEmbedded() || !window.isSecureContext) return;
  try {
    const url = new URL(`../../sw.js?v=${encodeURIComponent(version)}`, import.meta.url);
    const reg = await navigator.serviceWorker.register(url, { scope: new URL('../../', import.meta.url).pathname });
    if (wait) {
      // Give the new worker a moment to take over (it skips waiting); never hang on it.
      await Promise.race([
        new Promise((ok) => { if (reg.active && !reg.installing && !reg.waiting) ok(); else navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); }),
        new Promise((ok) => setTimeout(ok, 3000)),
      ]);
    }
  } catch { /* the app works without it */ }
}
