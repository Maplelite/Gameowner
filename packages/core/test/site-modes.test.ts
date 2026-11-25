import { chmod, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerSite, siteApp, type SiteHost } from '../src/net/site.js';
import { serveWebApps } from '../src/net/static.js';
import { ensureSite } from '../../agent/src/site-versions.js';
import { mirrorSite } from '../../agent/src/site-mirror.js';

/**
 * The live fault of 17 November (X1): after an update the website's version folder was at 0644
 * (no x), so /site/web/site.css, site.js and the art answered 404 while `/` still showed the page
 * read at start. Its cause: the copy for the web server (site-mirror.ts) copied `site/current`,
 * a link, as a link, and then made the copy readable with chmod 0644 on it, which changed the
 * version folder the link names.
 */

const asRoot = process.getuid?.() === 0;
let home: string;
let app: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'site-modes-'));
  app = join(home, 'app');
  const site = join(app, 'packages/site');
  await mkdir(join(site, 'assets'), { recursive: true });
  await writeFile(join(site, 'index.html'), '<title>Play</title>');
  await writeFile(join(site, 'site.js'), 'go()');
  await writeFile(join(site, 'site.css'), 'body{}');
  await writeFile(join(site, 'assets/hero.png'), 'png');
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const modeOf = async (p: string) => (await stat(p)).mode & 0o777;

async function serve(dir: string) {
  const server = Fastify();
  const host = {
    app: server,
    dir,
    http: { route: () => undefined },
  } as unknown as SiteHost;
  await registerSite(host);
  serveWebApps(server, [siteApp(dir)]);
  return server;
}

describe('the website files stay readable (X1)', () => {
  it('the copy for the web server leaves the version folder it is made from as it was', async () => {
    const dir = await ensureSite(home, app, 'server-2026.11.17');
    const version = await realpath(dir);
    expect(await modeOf(version)).toBe(0o755);
    await mirrorSite({
      appDir: app,
      siteDir: dir,
      mirror: join(home, 'mirror'),
      port: 3000,
      fetchImpl: (async () => new Response('{}')) as typeof fetch,
    });
    // Before the fix this was 0644: the mirror's chmod went through the link it had copied.
    expect(await modeOf(version)).toBe(0o755);
    // The copy holds plain folders, not a link back into the website's folder.
    const web = join(home, 'mirror/live/site/web');
    expect((await stat(web)).isDirectory()).toBe(true);
    expect(await realpath(web)).not.toBe(version);
  });

  // Only root reads inside a folder at 0644 (no x), as the server does on the VPS; a test runner
  // that is not root cannot even make the copy, so this runs as root only.
  it.skipIf(!asRoot)(
    'a site copied from folders at 0644 is opened up and still serves site.css 200',
    async () => {
      const site = join(app, 'packages/site');
      await chmod(join(site, 'assets'), 0o644);
      await chmod(site, 0o644);
      const dir = await ensureSite(home, app, 'server-2026.11.17');
      const version = await realpath(dir);
      expect(await modeOf(version)).toBe(0o755);
      expect(await modeOf(join(version, 'assets'))).toBe(0o755);
      expect(await modeOf(join(version, 'site.css'))).toBe(0o644);
      const server = await serve(dir);
      try {
        expect((await server.inject('/site/web/site.css')).statusCode).toBe(200);
        expect((await server.inject('/site/web/site.js')).statusCode).toBe(200);
        expect((await server.inject('/site/web/assets/hero.png')).statusCode).toBe(200);
        expect((await server.inject('/')).statusCode).toBe(200);
      } finally {
        await server.close();
        await chmod(site, 0o755);
      }
    },
  );

  it('a version already left at 0644 is mended at the next start', async () => {
    const dir = await ensureSite(home, app, 'server-2026.11.17');
    const version = await realpath(dir);
    await chmod(join(version, 'assets'), 0o644);
    await chmod(version, 0o644);
    await ensureSite(home, app, 'server-2026.11.18');
    expect(await modeOf(version)).toBe(0o755);
    expect(await modeOf(join(version, 'assets'))).toBe(0o755);
  });

  it('the page is read from disk at each request, so a change or a fault shows at once', async () => {
    const dir = await ensureSite(home, app, 'server-2026.11.17');
    const server = await serve(dir);
    try {
      await writeFile(join(dir, 'index.html'), '<title>New</title>');
      expect((await server.inject('/')).body).toContain('New');
      await rm(join(await realpath(dir), 'index.html'));
      expect((await server.inject('/')).statusCode).toBe(503);
    } finally {
      await server.close();
    }
  });

  it.skipIf(asRoot)(
    'the start fails, naming the file, when the website cannot be read',
    async () => {
      const dir = join(home, 'plain');
      await mkdir(dir);
      for (const f of ['index.html', 'site.js', 'site.css']) await writeFile(join(dir, f), f);
      await chmod(join(dir, 'site.css'), 0o200);
      await expect(serve(dir)).rejects.toThrow(/site\.css .* cannot be read/);
    },
  );

  it('a link inside the website folder is not followed by the copy', async () => {
    const outside = join(home, 'outside');
    await mkdir(outside);
    await chmod(outside, 0o700);
    await symlink(outside, join(app, 'packages/site/assets/elsewhere'));
    await mirrorSite({
      appDir: app,
      mirror: join(home, 'mirror'),
      port: 3000,
      fetchImpl: (async () => new Response('{}')) as typeof fetch,
    });
    expect(await modeOf(outside)).toBe(0o700);
  });
});
