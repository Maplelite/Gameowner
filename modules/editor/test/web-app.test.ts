import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import accounts from '@mmorpg/module-accounts';
import themes from '@mmorpg/module-themes';
import editor, {
  buildManifest,
  iconProblem,
  pngSize,
  MASKABLE_SCALE,
  defaultIconBytes,
  readPicture,
  renderIcon,
  scalePicture,
  shortNameOf,
  type AppSettings,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/** The apps' manifests and icons (B9.3). */

const NONE: AppSettings = {
  appName: '',
  appShortName: '',
  appIcon: '',
  appThemeColour: '',
  appBackgroundColour: '',
};
const ASSETS = resolve(import.meta.dirname, '../../../packages/client-web/public/assets');
/** A real picture of the credited art: the LPC item sheet, 512 by 512 with see-through parts. */
const sheetBytes = () => readFileSync(resolve(ASSETS, 'lpc-items/items.png'));
const pixel = (png: PNG, x: number, y: number) => {
  const at = (y * png.width + x) * 4;
  return [...png.data.subarray(at, at + 4)];
};

describe('the manifests', () => {
  it('follow the settings: the game full screen and sideways, the editor standalone', () => {
    const settings = { ...NONE, appName: 'Sample Realm Online', appShortName: 'Realm' };
    const theme = { themeColour: '#1b1f2a', backgroundColour: '#0e1016' };
    const game = buildManifest({ kind: 'game', settings, gameName: 'Ignored', theme });
    expect(game).toMatchObject({
      name: 'Sample Realm Online',
      short_name: 'Realm',
      start_url: '/',
      scope: '/',
      display: 'fullscreen',
      orientation: 'landscape',
      theme_color: '#1b1f2a',
      background_color: '#0e1016',
    });
    const ed = buildManifest({ kind: 'editor', settings, gameName: 'Ignored', theme });
    expect(ed).toMatchObject({
      name: 'Sample Realm Online Editor',
      short_name: 'Editor',
      start_url: '/editor/',
      scope: '/editor/',
      display: 'standalone',
    });
    expect(ed.orientation).toBeUndefined();
    for (const m of [game, ed]) {
      expect(m.icons.map((i) => [i.sizes, i.purpose])).toEqual([
        ['192x192', 'any'],
        ['512x512', 'any'],
        ['512x512', 'maskable'],
      ]);
    }
  });

  it('use the game name when no app name is set, and set colours over the theme', () => {
    const theme = { themeColour: '#1b1f2a', backgroundColour: '#0e1016' };
    const plain = buildManifest({ kind: 'game', settings: NONE, gameName: 'Sample Realm', theme });
    expect(plain).toMatchObject({ name: 'Sample Realm', short_name: 'Sample Realm' });
    const set = buildManifest({
      kind: 'editor',
      settings: { ...NONE, appThemeColour: '#112233', appBackgroundColour: '#445566' },
      gameName: 'Sample Realm',
      theme,
    });
    expect(set).toMatchObject({
      name: 'Sample Realm Editor',
      theme_color: '#112233',
      background_color: '#445566',
    });
    expect(buildManifest({ kind: 'game', settings: NONE, gameName: '' }).name).toBe('KichiCreator');
  });

  it('shorten a long name to 12 letters at a word, and change an icon address with the icon', () => {
    expect(shortNameOf('Dragons of the Northern Reach')).toBe('Dragons of');
    expect(shortNameOf('Supercalifragilistic')).toBe('Supercalifra');
    const a = buildManifest({ kind: 'game', settings: NONE, gameName: 'G' });
    const b = buildManifest({
      kind: 'game',
      settings: { ...NONE, appIcon: 'a'.repeat(64) },
      gameName: 'G',
    });
    const c = buildManifest({
      kind: 'game',
      settings: { ...NONE, appBackgroundColour: '#445566' },
      gameName: 'G',
    });
    const srcs = [a, b, c].map((m) => m.icons[0]!.src);
    expect(new Set(srcs).size).toBe(3);
  });
});

describe('the icons', () => {
  it('check the picture: square, and at least 512 pixels', () => {
    expect(iconProblem(512, 512)).toBeUndefined();
    expect(iconProblem(1024, 1024)).toBeUndefined();
    expect(iconProblem(512, 256)).toBe('not_square');
    expect(iconProblem(256, 256)).toBe('too_small');
    expect(iconProblem(2048, 2048)).toBeUndefined();
    expect(iconProblem(2049, 2049)).toBe('too_large');
  });

  it('read the size from the header, without decoding', () => {
    const png = new PNG({ width: 3, height: 5 });
    const bytes = PNG.sync.write(png);
    expect(pngSize(bytes)).toEqual({ width: 3, height: 5 });
    expect(pngSize(Buffer.from('not a picture at all, no'))).toBeUndefined();
  });

  it('give the same short name the editor’s preview shows', () => {
    expect(shortNameOf('Sample Realm')).toBe('Sample Realm');
    expect(shortNameOf('Sample Realm Online')).toBe('Sample Realm');
    expect(shortNameOf('Supercalifragilistic')).toBe('Supercalifra');
  });

  it('are copied into the server release beside src/ (the default icon is not in src/)', () => {
    const build = readFileSync(
      resolve(import.meta.dirname, '../../../tools/server-app/build.mjs'),
      'utf8',
    );
    expect(build).toMatch(/p\.dir, 'assets'/);
    expect(defaultIconBytes().length).toBeGreaterThan(100);
  });

  it('come out at 192, 512, a padded maskable 512 and an opaque 180 apple icon', () => {
    const picture = readPicture(sheetBytes())!;
    const decode = (file: Parameters<typeof renderIcon>[1]) =>
      PNG.sync.read(renderIcon(picture, file, '#336699'));
    const small = decode('192.png');
    const big = decode('512.png');
    const mask = decode('maskable-512.png');
    const apple = decode('apple-touch-icon.png');
    // The default icon is an opaque picture: its own dark shows inside the safe edge.
    const shield = readPicture(
      readFileSync(resolve(import.meta.dirname, '../assets/default-app-icon.png')),
    )!;
    const shieldMask = PNG.sync.read(renderIcon(shield, 'maskable-512.png', '#336699'));
    expect([small.width, small.height]).toEqual([192, 192]);
    expect([big.width, big.height]).toEqual([512, 512]);
    expect([mask.width, mask.height]).toEqual([512, 512]);
    expect([apple.width, apple.height]).toEqual([180, 180]);

    // The plain icon keeps the picture, see-through parts included (the sheet's corner).
    expect(pixel(big, 0, 0)[3]).toBe(0);
    // The maskable one: background all round the picture, kept inside the middle.
    const inner = Math.round(512 * MASKABLE_SCALE) & ~1;
    const edge = (512 - inner) / 2;
    expect(pixel(mask, 0, 0)).toEqual([0x33, 0x66, 0x99, 255]);
    expect(pixel(mask, edge - 1, 256)).toEqual([0x33, 0x66, 0x99, 255]);
    expect(pixel(mask, 511, 511)).toEqual([0x33, 0x66, 0x99, 255]);
    // The picture's own pixels start at the safe edge: its see-through corner shows the
    // background, and something of the picture shows in the middle.
    expect(pixel(shieldMask, edge + 2, edge + 2)).toEqual([0x0e, 0x10, 0x16, 255]);
    expect(pixel(shieldMask, edge - 2, edge - 2)).toEqual([0x33, 0x66, 0x99, 255]);
    // No pixel of the picture is outside the middle 56%.
    let outside = 0;
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const inMiddle = x >= edge && x < edge + inner && y >= edge && y < edge + inner;
        const p = pixel(mask, x, y);
        if (!inMiddle && (p[0] !== 0x33 || p[1] !== 0x66 || p[2] !== 0x99)) outside++;
      }
    }
    expect(outside).toBe(0);
    // The apple icon has no see-through part: it is set on the background.
    expect(pixel(apple, 0, 0)).toEqual([0x33, 0x66, 0x99, 255]);
    let see = 0;
    for (let i = 3; i < apple.data.length; i += 4) if (apple.data[i] !== 255) see++;
    expect(see).toBe(0);
  });

  it('are made from the average of the pixels they cover', () => {
    const picture = readPicture(sheetBytes())!;
    const half = scalePicture(picture, 256);
    // A 2x2 block of one opaque colour stays that colour; mixed blocks are between.
    expect(half.width).toBe(256);
    // Two columns of opaque black and white average to grey, not to either of them.
    const bw = new Uint8Array(2 * 2 * 4);
    for (let i = 0; i < 4; i++) bw.set(i % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4);
    const grey = scalePicture({ width: 2, height: 2, data: bw }, 1);
    expect([...grey.data]).toEqual([128, 128, 128, 255]);
    const same = scalePicture(picture, 512);
    expect([...same.data.subarray(0, 4)]).toEqual([...picture.data.subarray(0, 4)]);
  });
});

describe('the routes', () => {
  let ts: TestServer;
  beforeEach(async () => {
    await resetDatabase();
    ts = testServer([accounts, themes, editor]);
    await ts.server.start();
  });
  afterEach(async () => ts.server.stop());
  const get = (path: string) => fetch(ts.server.url(path));

  it('serve the manifests to anyone, with the game name and the theme colours', async () => {
    const res = await get('/api/editor/app/game.webmanifest');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/manifest+json');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const game = (await res.json()) as Record<string, unknown>;
    expect(game).toMatchObject({
      name: 'Sample Realm',
      display: 'fullscreen',
      orientation: 'landscape',
    });
    expect(game.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    const ed = (await (await get('/api/editor/app/editor.webmanifest')).json()) as Record<
      string,
      unknown
    >;
    expect(ed).toMatchObject({
      name: 'Sample Realm Editor',
      short_name: 'Editor',
      display: 'standalone',
    });
    // Settings change it at once.
    await ts.server.settings.set('editor', { appName: 'Moon Realm', appThemeColour: '#abcdef' });
    const next = (await (await get('/api/editor/app/game.webmanifest')).json()) as Record<
      string,
      unknown
    >;
    expect(next).toMatchObject({ name: 'Moon Realm', theme_color: '#abcdef' });
  });

  it('serve the default icons, and a picked picture’s once it is picked', async () => {
    const manifest = async () =>
      (await (await get('/api/editor/app/game.webmanifest')).json()) as {
        icons: { src: string }[];
      };
    const before = await manifest();
    const first = await get(before.icons[0]!.src);
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('image/png');
    expect(first.headers.get('cache-control')).toContain('immutable');
    const defaultIcon = PNG.sync.read(Buffer.from(await first.arrayBuffer()));
    expect(defaultIcon.width).toBe(192);

    const cookie = await signUp(ts, 'dee@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
    const up = await fetch(ts.server.url('/api/editor/assets'), {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Icon', tags: [], data: sheetBytes().toString('base64') }),
    });
    const { asset } = (await up.json()) as { asset: { hash: string } };
    await ts.server.settings.set('editor', { appIcon: asset.hash });
    const after = await manifest();
    expect(after.icons[0]!.src).not.toBe(before.icons[0]!.src);
    const picked = PNG.sync.read(Buffer.from(await (await get(after.icons[0]!.src)).arrayBuffer()));
    // The sheet has see-through parts; the default icon has none.
    expect(pixel(picked, 0, 0)[3]).toBe(0);
    expect(pixel(defaultIcon, 0, 0)[3]).toBe(255);
    // An address made for another icon is not kept for good.
    const old = await get(before.icons[0]!.src);
    expect(old.headers.get('cache-control')).toBe('no-cache');
    expect((await get('/api/editor/app/icon/apple-touch-icon.png')).status).toBe(200);
    expect((await get('/api/editor/app/icon/999.png')).status).toBe(404);
  });

  it('use the default icon when the picked picture is too small to be one', async () => {
    const cookie = await signUp(ts, 'dee@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
    const tiles = readFileSync(resolve(ASSETS, 'lpc-tiles/demo.png'));
    const up = await fetch(ts.server.url('/api/editor/assets'), {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Tiles', tags: [], data: tiles.toString('base64') }),
    });
    const { asset } = (await up.json()) as { asset: { hash: string } };
    await ts.server.settings.set('editor', { appIcon: asset.hash });
    const icon = PNG.sync.read(
      Buffer.from(await (await get('/api/editor/app/icon/512.png')).arrayBuffer()),
    );
    expect(pixel(icon, 0, 0)).toEqual([0x0e, 0x10, 0x16, 255]);
  });

  const upload = async (data: Buffer, name = 'Pic') => {
    const cookie = await signUp(ts, `u${Math.random().toString(36).slice(2)}@example.com`);
    const email = (await (
      await fetch(ts.server.url('/api/accounts/me'), { headers: { cookie } })
    ).json()) as {
      email?: string;
    };
    await ts.server.executeCommand('accounts.role', { email: email.email, role: 'designer' });
    const up = await fetch(ts.server.url('/api/editor/assets'), {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, tags: [], data: data.toString('base64') }),
    });
    return up.status === 200 || up.status === 201
      ? ((await up.json()) as { asset: { hash: string } }).asset.hash
      : undefined;
  };

  it('decode a picked picture once for a burst of asks, all four files from it', async () => {
    const hash = await upload(sheetBytes());
    expect(hash).toBeDefined();
    await ts.server.settings.set('editor', { appIcon: hash });
    const read = vi.spyOn(PNG.sync, 'read');
    try {
      const files = ['192.png', '512.png', 'maskable-512.png', 'apple-touch-icon.png'];
      const replies = await Promise.all(
        Array.from({ length: 12 }, (_, i) => get(`/api/editor/app/icon/${files[i % 4]}`)),
      );
      expect(replies.every((r) => r.status === 200)).toBe(true);
      const decodes = read.mock.calls.length;
      // One decode for the asset, plus the library's own reads of it, never one per ask.
      expect(decodes).toBeLessThanOrEqual(3);
    } finally {
      read.mockRestore();
    }
  });

  it('use the default icon for a picture over the size cap, without decoding it', async () => {
    const big = new PNG({ width: 2100, height: 2100 });
    big.data.fill(0);
    for (let i = 0; i < big.data.length; i += 4) {
      big.data[i + 1] = 255;
      big.data[i + 3] = 255;
    }
    const hash = await upload(PNG.sync.write(big, { deflateLevel: 1 }), 'Big');
    expect(hash).toBeDefined();
    await ts.server.settings.set('editor', { appIcon: hash });
    const read = vi.spyOn(PNG.sync, 'read');
    try {
      const icon = PNG.sync.read(
        Buffer.from(await (await get('/api/editor/app/icon/512.png')).arrayBuffer()),
      );
      expect(pixel(icon, 0, 0)).toEqual([0x0e, 0x10, 0x16, 255]);
      // The only decode is this test's own, of the reply.
      expect(read.mock.calls.length).toBe(1);
    } finally {
      read.mockRestore();
    }
  });

  it('use the default icon when the picked asset is no picture, and limit the default-icon route', async () => {
    const hash = await upload(Buffer.from('{"not":"a picture"}'), 'Data');
    await ts.server.settings.set('editor', { appIcon: hash ?? 'f'.repeat(64) });
    const icon = PNG.sync.read(
      Buffer.from(await (await get('/api/editor/app/icon/512.png')).arrayBuffer()),
    );
    expect(pixel(icon, 0, 0)).toEqual([0x0e, 0x10, 0x16, 255]);
    const res = await get('/api/editor/app/default-icon.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    const many = await Promise.all(
      Array.from({ length: 200 }, () => get('/api/editor/app/default-icon.png')),
    );
    expect(many.some((r) => r.status === 429)).toBe(true);
  });
});
