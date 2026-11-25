import {
  chmod,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { unpackRelease } from './update.js';

/**
 * The website updates apart from the game (owner, 16 November: "Admin got game and website
 * should be entirely seperate", and yes to updating them independently). The app keeps the
 * website's files in a folder of their own, outside the program folders, one folder for each
 * version under `site/versions/`, and `site/current` names the one the website serves. A game
 * update changes the program folders only, so the website stays as it was; a website update
 * puts a new version beside the others and moves `current` to it, and the website serves it at
 * once (it reads its files from disk at each request). Going back moves `current` to the
 * version before.
 *
 * The first time, the website that came with the app is copied in as the first version.
 */

/** The zip a website release holds (tools/site/build.mjs). */
export const SITE_ZIP = 'kichicreator-site.zip';
/** The files a website version must have to be served. */
const NEEDED = ['index.html', 'site.js', 'site.css'];
/** At most this much unpacked: a website is small. */
const SITE_UNPACKED_MAX = 200_000_000;

export const siteRoot = (home: string) => join(home, 'site');
/** The folder the website serves: a link to the version in use. */
export const siteCurrent = (home: string) => join(siteRoot(home), 'current');
const versionsDir = (home: string) => join(siteRoot(home), 'versions');
const stateFile = (home: string) => join(siteRoot(home), 'site.json');

export interface SiteState {
  /** The version the website serves. */
  version: string;
  /** The version before it, for Go back, or null. */
  previous: string | null;
}

/** A version's name as a folder name: only the plain letters a release name has. */
function folderOf(tag: string): string {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(tag)) throw new Error(`${tag} is not a website version name.`);
  return tag;
}

export async function readSiteState(home: string): Promise<SiteState | null> {
  try {
    const s = JSON.parse(await readFile(stateFile(home), 'utf8')) as Partial<SiteState>;
    return typeof s.version === 'string'
      ? { version: s.version, previous: typeof s.previous === 'string' ? s.previous : null }
      : null;
  } catch {
    return null;
  }
}

async function hasSite(dir: string): Promise<boolean> {
  for (const f of NEEDED) {
    try {
      if (!(await stat(join(dir, f))).isFile()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Every folder of a version at least 0755 and every file at least 0644, so the website can
 * read them whoever made them (17 November: a version folder left at 0644 made site.css,
 * site.js and the art answer 404). Links are never followed. A folder is opened up before it
 * is read, so a folder that cannot be entered is mended too.
 */
export async function openUp(dir: string): Promise<void> {
  const info = await lstat(dir);
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    if ((info.mode & 0o755) !== 0o755) await chmod(dir, (info.mode & 0o7777) | 0o755);
    for (const name of await readdir(dir)) await openUp(join(dir, name));
  } else if ((info.mode & 0o644) !== 0o644) {
    await chmod(dir, (info.mode & 0o7777) | 0o644);
  }
}

/** Points `current` at a version, in one step (a new link moved over the old one). */
async function pointAt(home: string, tag: string): Promise<void> {
  const next = join(siteRoot(home), 'current.next');
  await rm(next, { force: true });
  await symlink(join('versions', folderOf(tag)), next, 'dir');
  await rename(next, siteCurrent(home));
}

/**
 * The website's folder, made the first time from the website that came with the app (its
 * version is the app's). Answers the folder the website serves.
 */
export async function ensureSite(
  home: string,
  appDir: string,
  appVersion: string,
): Promise<string> {
  const state = await readSiteState(home);
  if (state) {
    // Mends a version left unreadable before (it heals the servers that had the fault).
    const served = await realpath(siteCurrent(home)).catch(() => null);
    if (served) await openUp(served).catch(() => undefined);
    if (await hasSite(siteCurrent(home))) return siteCurrent(home);
  }
  const tag = folderOf(appVersion || 'bundled');
  const dir = join(versionsDir(home), tag);
  await rm(dir, { recursive: true, force: true });
  await mkdir(versionsDir(home), { recursive: true });
  await cp(join(appDir, 'packages/site'), dir, { recursive: true });
  await openUp(dir); // cp keeps the modes of the app's folders, whatever they are
  if (!(await hasSite(dir))) throw new Error('The app has no website to start from.');
  await pointAt(home, tag);
  await writeFile(stateFile(home), JSON.stringify({ version: tag, previous: null }));
  return siteCurrent(home);
}

/**
 * Puts a downloaded website release in place and serves it: unpacked beside the others,
 * checked for the files a website needs, then `current` moves to it. Nothing changes for
 * visitors until the last step, and a zip that is not a website changes nothing.
 */
export async function installSite(home: string, zipFile: string, tag: string): Promise<SiteState> {
  const folder = folderOf(tag);
  const unpacked = join(siteRoot(home), 'unpacked');
  try {
    await unpackRelease(zipFile, unpacked, SITE_UNPACKED_MAX, ['site']);
    const files = join(unpacked, 'site');
    await openUp(files).catch(() => undefined); // a missing folder is said just below
    if (!(await hasSite(files))) {
      throw new Error(`${tag} is not a website: it has no ${NEEDED.join(', ')}.`);
    }
    const dir = join(versionsDir(home), folder);
    await rm(dir, { recursive: true, force: true });
    await mkdir(versionsDir(home), { recursive: true });
    await rename(files, dir);
  } finally {
    await rm(unpacked, { recursive: true, force: true });
  }
  const before = await readSiteState(home);
  await pointAt(home, folder);
  const state: SiteState = { version: folder, previous: before?.version ?? null };
  await writeFile(stateFile(home), JSON.stringify(state));
  await tidy(home, state);
  return state;
}

/** Back to the version before: `current` moves to it. */
export async function goBackSite(home: string): Promise<SiteState> {
  const before = await readSiteState(home);
  if (!before?.previous) throw new Error('There is no earlier website version to go back to.');
  if (!(await hasSite(join(versionsDir(home), folderOf(before.previous))))) {
    throw new Error(`The website version ${before.previous} is no longer on this server.`);
  }
  await pointAt(home, before.previous);
  const state: SiteState = { version: before.previous, previous: before.version };
  await writeFile(stateFile(home), JSON.stringify(state));
  return state;
}

/** Only the version served and the one before are kept. */
async function tidy(home: string, state: SiteState): Promise<void> {
  const keep = new Set([state.version, state.previous]);
  for (const name of await readdir(versionsDir(home)).catch(() => [] as string[])) {
    if (!keep.has(name)) await rm(join(versionsDir(home), name), { recursive: true, force: true });
  }
}

/** Which version `current` points at, from the link itself (for checks). */
export async function servedVersion(home: string): Promise<string | null> {
  try {
    return (await readlink(siteCurrent(home))).split(/[\\/]/).pop() ?? null;
  } catch {
    return null;
  }
}
