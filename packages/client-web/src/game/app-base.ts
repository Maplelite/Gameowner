/**
 * Where the game's pages live (W0w). Normally at `/`; with the website at the front of the address
 * the server puts the game at `/play` (owner, 13 November; `/client` before, which the server now
 * redirects to `/play`). The page's own address says which, so one build serves both, and the
 * emailed links (`/account/verify`, `/account/reset`) and the cleaned address after them stay
 * inside the game.
 */

/** `/play` when the page is under it, else the empty base. */
export function appBase(pathname: string): '' | '/play' {
  return pathname === '/play' || pathname.startsWith('/play/') ? '/play' : '';
}

/** A page of the app, such as `/account/verify`, under the base of `pathname`. */
export function appPage(pathname: string, page: string): string {
  return `${appBase(pathname)}${page}`;
}

/** The app's start page: `/` or `/play/`. */
export function appRoot(pathname: string): string {
  const base = appBase(pathname);
  return base ? `${base}/` : '/';
}
