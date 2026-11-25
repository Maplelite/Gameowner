import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { zodDef } from '@mmorpg/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules } from '../src/index.js';
import { SERVER_RESTART, serverSettingsSchema } from '../src/config.js';
import {
  isHttpsUrl,
  SITE_CSP,
  SITE_FILES,
  SITE_SOURCE,
  siteDirOf,
  siteInfo,
  siteSettingsSchema,
} from '../src/net/site.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The game's own website (owner, 14 November: "an all new website"): with the website on, `/` is
 * packages/site with a strict policy, its files are under /site/web/, the game is at /play/, the
 * editor at /editor/ and Painter at /painter/; `/api/site/info` says the game's name, the owner's
 * texts, links and news and the server's status, and `/api/site/tools` shows the team Editor and
 * Painter. With the website off nothing of it exists.
 */

const ROOT = resolve(import.meta.dirname, '../../..');
const SITE = join(ROOT, SITE_SOURCE);
const NAME = 'Mossgate Test Realm';

let root: string;
let on: TestServer;
let noPainter: TestServer;
let off: TestServer;
const cookies: Record<string, string> = {};

async function write(path: string, text: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, text);
}

beforeAll(async () => {
  await resetDatabase();
  root = await mkdtemp(join(tmpdir(), 'site-'));
  const client = join(root, 'client');
  await write(join(client, 'index.html'), '<title>game</title>');
  await write(join(client, 'bundle/index-abc.js'), 'game()');
  await write(join(client, 'assets/lpc/manifest.json'), '{"sheets":[]}');
  await write(join(root, 'editor/index.html'), '<title>the editor</title>');
  const accounts = await loadEnabledModules(await discoverModules([join(ROOT, 'modules')]), [
    'accounts',
  ]);
  const limits = {
    routeRateLimits: {
      'POST /api/accounts/register': { perSecond: 1000, burst: 1000 },
      'POST /api/accounts/login': { perSecond: 1000, burst: 1000 },
      'POST /api/accounts/verify': { perSecond: 1000, burst: 1000 },
    },
  };
  const base = { clientDir: client, editorDir: join(root, 'editor'), ...limits };
  on = testServer(accounts, { ...base, website: true });
  noPainter = testServer(accounts, { ...base, website: true, painter: false });
  off = testServer(accounts, base);
  await on.server.start();
  await noPainter.server.start();
  await off.server.start();
  await on.server.settings.set('accounts', { legal: { gameName: NAME } });
  for (const [name, role] of [
    ['designer', 'designer'],
    ['player', ''],
  ] as const) {
    cookies[name] = await signUp(on, `${name}@example.com`);
    if (role) {
      await on.server.executeCommand('accounts.role', { email: `${name}@example.com`, role });
    }
  }
  cookies.noPainterDesigner = await signUp(noPainter, 'designer2@example.com');
  await noPainter.server.executeCommand('accounts.role', {
    email: 'designer2@example.com',
    role: 'designer',
  });
}, 120_000);

afterAll(async () => {
  await on?.server.stop();
  await noPainter?.server.stop();
  await off?.server.stop();
  await rm(root, { recursive: true, force: true });
});

const get = (ts: TestServer, path: string, headers: Record<string, string> = {}) =>
  fetch(ts.server.url(path), { headers, redirect: 'manual' });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response) => (await res.json()) as any;

describe('the website switch has one source', () => {
  it('is a server app / environment setting, not one the editor saves over it', () => {
    expect('website' in serverSettingsSchema.shape).toBe(false);
    expect(SERVER_RESTART).not.toContain('website');
  });

  it('finds packages/site by default; SITE_DIR (siteDir) names another folder', () => {
    expect(siteDirOf('')).toBe(SITE);
    expect(siteDirOf('/somewhere/else')).toBe('/somewhere/else');
  });
});

describe('the page at /', () => {
  it('is packages/site/index.html, with a strict policy and the security headers', async () => {
    const res = await get(on, '/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('content-security-policy')).toBe(SITE_CSP);
    expect(SITE_CSP).toContain("default-src 'self'");
    expect(SITE_CSP).toContain("script-src 'self'");
    expect(SITE_CSP).toContain("frame-ancestors 'none'");
    expect(SITE_CSP).toContain('frame-src https://discord.com');
    expect(SITE_CSP).not.toContain('unsafe-inline');
    expect(SITE_CSP).not.toContain('unsafe-eval');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    const html = await res.text();
    expect(html).toBe(await readFile(join(SITE, 'index.html'), 'utf8'));
    expect(html).not.toContain('<title>game</title>');
    expect(html).toContain('<script type="module" src="/site/web/site.js"></script>');
  });

  it('has no inline script, style attribute or event handler, so the policy holds', async () => {
    const html = await (await get(on, '/')).text();
    // Every script names its file.
    for (const tag of html.match(/<script\b[^>]*>/g) ?? []) expect(tag).toContain(' src=');
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle=/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    // The script sets text, never HTML.
    const script = await readFile(join(SITE, 'site.js'), 'utf8');
    expect(script).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
    expect(script).not.toMatch(/\.style\b|setAttribute\(\s*'style'/);
  });

  it('serves its own files under /site/web/ and nothing else of the folder', async () => {
    const js = await get(on, '/site/web/site.js');
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await js.text()).toBe(await readFile(join(SITE, 'site.js'), 'utf8'));
    expect((await get(on, '/site/web/site.css')).headers.get('content-type')).toBe(
      'text/css; charset=utf-8',
    );
    expect((await get(on, '/site/web/assets/art/town.webp')).status).toBe(200);
    expect(
      (await get(on, '/site/web/assets/font/press-start-2p-latin-400-normal.woff2')).status,
    ).toBe(200);
    expect([...SITE_FILES]).toEqual(['site.css', 'site.js', 'assets']);
    for (const path of [
      '/site/web/README.md',
      '/site/web/package.json',
      '/site/web/nothing.js',
      '/site/web/../package.json',
      '/site/web/assets/../README.md',
      '/site/hub/index.html',
      '/site/index.html',
    ]) {
      expect((await get(on, path)).status, path).toBe(404);
    }
    // The page itself only at /.
    for (const path of ['/site/web/', '/site/web/index.html']) {
      const res = await get(on, path);
      expect([path, res.status, res.headers.get('location')]).toEqual([path, 302, '/']);
    }
  });
});

describe('the game, the editor and Painter beside the website', () => {
  it('puts the game at /play, with every old /client link and other spellings going there (owner, 13 November)', async () => {
    expect(await (await get(on, '/play/')).text()).toBe('<title>game</title>');
    expect(await (await get(on, '/play/account/verify?token=x')).text()).toBe(
      '<title>game</title>',
    );
    for (const [from, to] of [
      ['/play', '/play/'],
      ['/play?x=1', '/play/?x=1'],
      ['/Play', '/play/'],
      ['/PLAY/account/sign-in', '/play/account/sign-in'],
      ['/client', '/play/'],
      ['/client/', '/play/'],
      ['/client?x=1', '/play/?x=1'],
      ['/client/account/verify?token=a', '/play/account/verify?token=a'],
      ['/Client/', '/play/'],
      ['/CLIENT/account/verify?token=a', '/play/account/verify?token=a'],
    ] as const) {
      const res = await get(on, from);
      expect([from, res.status, res.headers.get('location')]).toEqual([from, 301, to]);
    }
    // The game's own files stay where its pages ask for them.
    expect(await (await get(on, '/bundle/index-abc.js')).text()).toBe('game()');
    expect((await get(on, '/assets/lpc/manifest.json')).status).toBe(200);
  });

  it('sends old game links (mails sent before the website) to the game at /play, for good', async () => {
    const res = await get(on, '/account/verify?token=abc');
    expect([res.status, res.headers.get('location')]).toEqual([
      301,
      '/play/account/verify?token=abc',
    ]);
  });

  it('keeps the editor at /editor/, and /Editor and /EDITOR go there', async () => {
    const res = await get(on, '/editor/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>the editor</title>');
    for (const [from, to] of [
      ['/Editor', '/editor/'],
      ['/Editor/', '/editor/'],
      ['/EDITOR', '/editor/'],
      ['/Editor/maps?x=1', '/editor/maps?x=1'],
    ] as const) {
      const r = await get(on, from);
      expect([from, r.status, r.headers.get('location')]).toEqual([from, 301, to]);
    }
  });

  it('serves Painter at /painter/ where it is on, and not where it is off', async () => {
    expect((await get(on, '/painter/')).status).toBe(200);
    expect((await get(on, '/painter/pixel-studio.config.json')).status).toBe(200);
    expect((await get(noPainter, '/painter/')).status).toBe(404);
  });

  it('keeps the server routes, and an unknown path is a 404', async () => {
    expect((await get(on, '/healthz')).status).toBe(200);
    for (const path of ['/api/nothing/here', '/api/site/nothing', '/nothing-here', '/news']) {
      expect((await get(on, path)).status, path).toBe(404);
    }
    // The old website's requests are not answered here.
    for (const path of ['/api/session', '/api/public/games', '/site/hub/hub.config.json']) {
      expect((await get(on, path)).status, path).toBe(404);
    }
  });
});

describe('GET /api/site/info', () => {
  it('says the game name from the accounts setting, the status, and empty texts by default', async () => {
    const res = await get(on, '/api/site/info');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const info = await json(res);
    expect(info).toEqual({
      name: NAME,
      tagline: '',
      description: '',
      social: [],
      news: [],
      newsletter: null,
      discord: { invite: null, serverId: null },
      status: {
        online: true,
        maintenance: false,
        playersOnline: 0,
        version: expect.any(String),
      },
      play: '/play/',
      editor: true,
      painter: true,
      legal: {
        terms: '/api/accounts/legal/terms',
        privacy: '/api/accounts/legal/privacy',
        delete: '/api/accounts/legal/delete',
      },
    });
    expect(info.status.version).not.toBe('');
    // Painter off: the page offers no Painter.
    expect((await json(await get(noPainter, '/api/site/info'))).painter).toBe(false);
  });

  it('shows what the owner set: tagline, description, only the links that are set, news newest first, the newsletter', async () => {
    await on.server.settings.set('website', {
      tagline: 'Sail to the islands',
      description: 'An island world.\nMade by us.',
      social: {
        discord: 'https://discord.gg/abc',
        youtube: 'https://youtube.com/@game',
        x: '',
        twitch: 'https://twitch.tv/game',
      },
      news: [
        { title: 'Older', date: '2026-10-01', text: 'First.' },
        { title: 'Newest', date: '2026-11-10', text: 'Third.', link: 'https://example.com/n' },
        { title: 'Middle', date: '2026-11-01', text: 'Second.' },
      ],
      newsletter: 'https://example.com/letter',
    });
    try {
      const info = await json(await get(on, '/api/site/info'));
      expect(info.tagline).toBe('Sail to the islands');
      expect(info.description).toBe('An island world.\nMade by us.');
      expect(info.social).toEqual([
        { id: 'discord', label: 'Discord', url: 'https://discord.gg/abc' },
        { id: 'youtube', label: 'YouTube', url: 'https://youtube.com/@game' },
        { id: 'twitch', label: 'Twitch', url: 'https://twitch.tv/game' },
      ]);
      expect(info.news.map((n: { title: string }) => n.title)).toEqual([
        'Newest',
        'Middle',
        'Older',
      ]);
      expect(info.news[0]).toEqual({
        title: 'Newest',
        date: '2026-11-10',
        text: 'Third.',
        link: 'https://example.com/n',
      });
      expect(info.news[1].link).toBeNull();
      expect(info.newsletter).toBe('https://example.com/letter');
    } finally {
      await on.server.settings.set('website', {});
    }
  });

  it('says maintenance when only staff may play', async () => {
    const facts = { name: 'x', version: '1', playersOnline: 3, maintenance: true };
    const info = siteInfo(facts, siteSettingsSchema.parse({}), { editor: true, painter: false });
    expect(info.status).toEqual({
      online: false,
      maintenance: true,
      playersOnline: 3,
      version: '1',
    });
  });

  it('is not there with the website off, where the game is at /', async () => {
    expect(await (await get(off, '/')).text()).toBe('<title>game</title>');
    expect((await get(off, '/api/site/info')).status).toBe(404);
    expect((await get(off, '/site/web/site.js')).status).toBe(404);
  });
});

describe('GET /api/site/tools', () => {
  it('is 401 signed out', async () => {
    const res = await get(on, '/api/site/tools');
    expect(res.status).toBe(401);
  });

  it('shows a player no tools', async () => {
    const res = await get(on, '/api/site/tools', { cookie: cookies.player! });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ editor: false, painter: false, server: false });
  });

  it('shows the team (a role with editor.view) the Editor and Painter', async () => {
    const res = await get(on, '/api/site/tools', { cookie: cookies.designer! });
    expect(await json(res)).toEqual({ editor: true, painter: true, server: false });
  });

  it('shows no Painter where Painter is off', async () => {
    const res = await get(noPainter, '/api/site/tools', { cookie: cookies.noPainterDesigner! });
    expect(await json(res)).toEqual({ editor: true, painter: false, server: false });
  });
});

describe('the Website settings group', () => {
  it('is listed in the editor Settings tab with a description on every field, only where the website is on', async () => {
    const groups = await on.server.configAdmin.groups();
    const site = groups.find((g) => g.id === 'website');
    expect(site).toBeDefined();
    expect((await off.server.configAdmin.groups()).map((g) => g.id)).not.toContain('website');
    // Every field says what it is for (the form shows it).
    const describe_ = (s: unknown): string | undefined =>
      zodDef(s as never).description as string | undefined;
    for (const [key, field] of Object.entries(siteSettingsSchema.shape)) {
      expect(describe_(field), key).toBeTruthy();
    }
    for (const [key, field] of Object.entries(
      (siteSettingsSchema.shape.social.unwrap() as { shape: Record<string, unknown> }).shape,
    )) {
      expect(describe_(field), key).toBeTruthy();
    }
  });

  it('takes only https addresses for the links and the newsletter, and real dates', async () => {
    const save = async (values: Record<string, unknown>) => {
      const group = (await on.server.configAdmin.group('website'))!;
      return on.server.configAdmin.save('website', values, {
        by: 'test',
        revision: group.revision,
      });
    };
    for (const bad of [
      'http://discord.gg/abc',
      'javascript:alert(1)',
      'https://',
      'https://user:pw@example.com/',
      'ftp://example.com',
      'discord.gg/abc',
      'https://exa mple.com',
    ]) {
      expect((await save({ social: { discord: bad } })).ok, bad).toBe(false);
      expect((await save({ newsletter: bad })).ok, bad).toBe(false);
      expect(
        (await save({ news: [{ title: 'a', date: '2026-11-01', text: '', link: bad }] })).ok,
        bad,
      ).toBe(false);
    }
    for (const date of ['2026-02-30', '11/01/2026', '2026-1-1', '']) {
      expect((await save({ news: [{ title: 'a', date, text: '' }] })).ok, date).toBe(false);
    }
    const many = Array.from({ length: 21 }, (_, i) => ({ title: `n${i}`, date: '2026-11-01' }));
    expect((await save({ news: many })).ok).toBe(false);
    const ok = await save({
      social: { discord: 'https://discord.gg/abc' },
      newsletter: '',
      news: [{ title: 'a', date: '2026-11-01', text: '' }],
    });
    expect(ok.ok).toBe(true);
    expect((await json(await get(on, '/api/site/info'))).social).toEqual([
      { id: 'discord', label: 'Discord', url: 'https://discord.gg/abc' },
    ]);
    await on.server.settings.set('website', {});
    expect(isHttpsUrl('https://discord.gg/abc')).toBe(true);
    expect(isHttpsUrl('http://discord.gg/abc')).toBe(false);
  });
});
