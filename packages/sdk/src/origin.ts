import type { HttpRequest } from './services.js';

/**
 * A browser's change must come from the app's own page (the editor's settings screen,
 * B4.2c; a test play, B4.8b). Browsers say where a request comes from (`sec-fetch-site`):
 * only `same-origin` passes, so another site cannot make the change with the person's
 * cookie, whatever proxies do to the Host header. A browser too old to say is checked by
 * its Origin instead. A request with neither is not from a web page.
 */
export function sameOrigin(req: HttpRequest): boolean {
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin' || site === 'none';
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  const host = req.headers.host;
  if (typeof origin !== 'string' || typeof host !== 'string') return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
