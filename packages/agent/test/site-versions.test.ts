import { mkdtemp, mkdir, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ensureSite,
  goBackSite,
  installSite,
  readSiteState,
  siteCurrent,
} from '../src/site-versions.js';

/**
 * The website updates apart from the game (owner, 16 November): its own folder, a version for
 * each website release, `current` moved to the one served, and Go back.
 */

let home: string;
let app: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'site-versions-'));
  app = join(home, 'app');
  await mkdir(join(app, 'packages/site'), { recursive: true });
  for (const f of ['index.html', 'site.js', 'site.css']) {
    await writeFile(join(app, 'packages/site', f), `app ${f}`);
  }
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** A website release's zip as tools/site/build.mjs makes it. */
async function siteZip(name: string, files: Record<string, string>): Promise<string> {
  const entries: Record<string, Uint8Array> = {};
  for (const [f, text] of Object.entries(files))
    entries[`kichicreator-site/site/${f}`] = strToU8(text);
  const file = join(home, `${name}.zip`);
  await writeFile(file, zipSync(entries));
  return file;
}

const served = (f: string) => readFile(join(siteCurrent(home), f), 'utf8');

describe('the website’s own versions', () => {
  it('starts from the website that came with the app, once', async () => {
    await ensureSite(home, app, 'server-2026.11.16');
    expect(await served('index.html')).toBe('app index.html');
    expect(await readSiteState(home)).toEqual({ version: 'server-2026.11.16', previous: null });
    // A game update brings another app: the website stays as it was.
    await writeFile(join(app, 'packages/site/index.html'), 'newer app page');
    await ensureSite(home, app, 'server-2026.11.17');
    expect(await served('index.html')).toBe('app index.html');
  });

  it('serves a website release, goes back, and keeps only two versions', async () => {
    await ensureSite(home, app, 'server-2026.11.16');
    const first = await siteZip('a', { 'index.html': 'site a', 'site.js': 'a', 'site.css': 'a' });
    expect(await installSite(home, first, 'site-2026.11.17')).toEqual({
      version: 'site-2026.11.17',
      previous: 'server-2026.11.16',
    });
    expect(await served('index.html')).toBe('site a');
    expect(await readlink(siteCurrent(home))).toBe(join('versions', 'site-2026.11.17'));
    // Back to the one before, and forward again.
    expect(await goBackSite(home)).toEqual({
      version: 'server-2026.11.16',
      previous: 'site-2026.11.17',
    });
    expect(await served('index.html')).toBe('app index.html');
    expect(await goBackSite(home)).toEqual({
      version: 'site-2026.11.17',
      previous: 'server-2026.11.16',
    });
    // A third version: the oldest goes.
    const second = await siteZip('b', { 'index.html': 'site b', 'site.js': 'b', 'site.css': 'b' });
    await installSite(home, second, 'site-2026.11.18');
    expect(await served('index.html')).toBe('site b');
    const { readdir } = await import('node:fs/promises');
    expect((await readdir(join(home, 'site/versions'))).sort()).toEqual([
      'site-2026.11.17',
      'site-2026.11.18',
    ]);
  });

  it('changes nothing when the zip is not a website, or the name is not a version', async () => {
    await ensureSite(home, app, 'server-2026.11.16');
    const bad = await siteZip('bad', { 'readme.txt': 'nope' });
    await expect(installSite(home, bad, 'site-2026.11.17')).rejects.toThrow(/not a website/);
    expect(await served('index.html')).toBe('app index.html');
    const good = await siteZip('good', { 'index.html': 'x', 'site.js': 'x', 'site.css': 'x' });
    await expect(installSite(home, good, '../escape')).rejects.toThrow(
      /not a website version name/,
    );
    expect(await readSiteState(home)).toEqual({ version: 'server-2026.11.16', previous: null });
    await expect(goBackSite(home)).rejects.toThrow(/no earlier website version/);
  });
});
