import { mkdtemp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mirrorSite } from '../src/site-mirror.js';

/**
 * The website's copy for the web server to answer from while the app restarts (owner,
 * 15 November: the website stays up while the game server updates, OG6).
 */
describe('the website copy', () => {
  async function setup() {
    const dir = await mkdtemp(join(tmpdir(), 'mirror-'));
    const site = join(dir, 'app/packages/site');
    await mkdir(join(site, 'assets'), { recursive: true });
    await writeFile(join(site, 'index.html'), '<!doctype html><title>Play</title>');
    await writeFile(join(site, 'site.js'), 'console.log(1)');
    await writeFile(join(site, 'site.css'), 'body{}');
    await writeFile(join(site, 'assets/hero.png'), 'png');
    const info = { name: 'Kichi', status: { online: true, maintenance: false, playersOnline: 7 } };
    const fetchImpl = (async () => new Response(JSON.stringify(info))) as typeof fetch;
    return { dir, app: join(dir, 'app'), mirror: join(dir, 'mirror'), fetchImpl };
  }

  it('lays out the pages as the app serves them, with the info said as maintenance', async () => {
    const s = await setup();
    await mirrorSite({ appDir: s.app, mirror: s.mirror, port: 3000, fetchImpl: s.fetchImpl });
    const live = join(s.mirror, 'live');
    expect(await readFile(join(live, 'index.html'), 'utf8')).toContain('<title>Play</title>');
    expect(await readFile(join(live, 'site/web/site.js'), 'utf8')).toBe('console.log(1)');
    expect(await readFile(join(live, 'site/web/assets/hero.png'), 'utf8')).toBe('png');
    const info = JSON.parse(await readFile(join(live, 'info.json'), 'utf8'));
    expect(info).toEqual({
      name: 'Kichi',
      status: { online: false, maintenance: true, playersOnline: 0 },
    });
    // The web server is another user: everything can be read by others.
    expect((await stat(join(live, 'site/web/site.js'))).mode & 0o004).toBeTruthy();
    expect((await stat(join(live, 'site/web/assets'))).mode & 0o005).toBe(0o005);
  });

  it('replaces the copy whole on the next start, and leaves the old one when the info fails', async () => {
    const s = await setup();
    await mirrorSite({ appDir: s.app, mirror: s.mirror, port: 3000, fetchImpl: s.fetchImpl });
    await writeFile(join(s.app, 'packages/site/site.js'), 'console.log(2)');
    await mirrorSite({ appDir: s.app, mirror: s.mirror, port: 3000, fetchImpl: s.fetchImpl });
    expect(await readFile(join(s.mirror, 'live/site/web/site.js'), 'utf8')).toBe('console.log(2)');
    const down = (async () => new Response('', { status: 503 })) as typeof fetch;
    await writeFile(join(s.app, 'packages/site/site.js'), 'console.log(3)');
    await expect(
      mirrorSite({ appDir: s.app, mirror: s.mirror, port: 3000, fetchImpl: down }),
    ).rejects.toThrow(/503/);
    expect(await readFile(join(s.mirror, 'live/site/web/site.js'), 'utf8')).toBe('console.log(2)');
  });
});
