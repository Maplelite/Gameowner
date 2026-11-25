import { chmod, cp, lstat, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The website stays up while the game server updates (owner, 15 November; PLAN OG6). An update
 * stops the whole app while the launcher swaps the program folders, so the website's own files
 * would be gone with it. After the website starts, the app copies its files and what the home
 * page asks the server (`/api/site/info`) to a folder outside the program folders; the web
 * server in front (Caddy, docs/vps.md) answers from that copy whenever the app does not answer,
 * so the home page shows at once, saying the server is in maintenance, instead of waiting.
 *
 * The copy is laid out as the app serves the site: `index.html` at the top, the rest under
 * `site/web/`, and the info as `info.json`. It is written beside the old one and moved in at
 * the end, so the web server never reads half a copy.
 */

/** Where the installer asks for the copy (the systemd unit sets it); unset, there is none. */
export const SITE_MIRROR_ENV = 'KICHI_SITE_MIRROR';

export async function mirrorSite(o: {
  /** The program folder the website runs from (`packages/site` inside it). */
  appDir: string;
  /** The website's own folder when it has one (site-versions.ts); else the program folder's. */
  siteDir?: string;
  /** The folder the web server reads. */
  mirror: string;
  /** The running website's port, to ask for the info. */
  port: number;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  // The website's own folder is `site/current`, a link to the version served. Copied as it is,
  // the copy would hold a link, and making the copy readable would change the version's own
  // folder through it (the fault of 17 November: the version folder left at 0644, its files
  // unreadable). So the copy is made from the folder the link names, and holds plain files.
  const site = await realpath(o.siteDir ?? join(o.appDir, 'packages/site'));
  const next = join(o.mirror, 'next');
  const live = join(o.mirror, 'live');
  await rm(next, { recursive: true, force: true });
  await mkdir(join(next, 'site'), { recursive: true });
  await cp(site, join(next, 'site/web'), { recursive: true });
  await cp(join(site, 'index.html'), join(next, 'index.html'));
  // The info as the running site gives it, said as maintenance: nobody can play right now.
  const res = await (o.fetchImpl ?? fetch)(`http://127.0.0.1:${o.port}/api/site/info`, {
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`the website answered ${res.status} for its info`);
  const info = (await res.json()) as Record<string, unknown> & { status?: object };
  const status = { ...(info.status ?? {}), online: false, maintenance: true, playersOnline: 0 };
  await writeFile(join(next, 'info.json'), JSON.stringify({ ...info, status }));
  await readable(next);
  // Moved in whole: the old copy goes aside first, then the new one takes its name.
  const old = join(o.mirror, 'old');
  await rm(old, { recursive: true, force: true });
  await rename(live, old).catch(() => undefined);
  await rename(next, live);
  await rm(old, { recursive: true, force: true });
  await chmod(o.mirror, 0o755);
}

/**
 * The web server runs as its own user: every folder and file of the copy can be read. A link
 * is never followed (chmod would change what it names, outside the copy); the copy holds none,
 * and one found is taken out.
 */
async function readable(dir: string): Promise<void> {
  const { readdir } = await import('node:fs/promises');
  await chmod(dir, 0o755);
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    const info = await lstat(p);
    if (info.isSymbolicLink()) await rm(p, { force: true });
    else if (info.isDirectory()) await readable(p);
    else await chmod(p, 0o644);
  }
}
