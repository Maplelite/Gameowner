/**
 * This bundle's build number, sent in the handshake (design 2.26.4, B3.10b). A deploy may
 * set `CLIENT_BUILD`; otherwise `vite build` numbers the bundle by the minutes since 2026
 * began, so every new build is higher than the one before. The dev server is build 1. The
 * server's `minClientBuild` (the settings screen) set to a build's number asks every older
 * client to refresh; `vite build` writes the number to `build.json` beside the bundle.
 */
export function buildNumber(
  command: 'build' | 'serve',
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
): number {
  const set = Number(env.CLIENT_BUILD ?? env.VITE_CLIENT_BUILD);
  if (Number.isInteger(set) && set > 0) return set;
  if (command !== 'build') return 1;
  return Math.max(2, Math.floor((now - Date.UTC(2026, 0, 1)) / 60_000));
}
