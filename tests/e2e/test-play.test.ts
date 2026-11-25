import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase, withClient } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'maya@example.com';
const PLAYER = 'mira@example.com';
let playerCookie: string;

beforeAll(async () => {
  await resetDatabase();
  // The game as `pnpm dev` runs it, seeded and published, on a test server.
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), {
    autoTick: true,
    serverRole: 'test',
  });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  await signUp(ts, DESIGNER);
  await ts.server.executeCommand('accounts.role', { email: DESIGNER, role: 'designer' });
  playerCookie = await signUp(ts, PLAYER);
  [browser, editorApp, gameApp] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startApp('client-web', ts.server.url()),
  ]);
  // Play from here opens the game client where this server's editor says it is.
  await ts.server.settings.set('editor', { playUrl: gameApp.url });
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await editorApp?.close();
  await gameApp?.close();
  await ts?.server.stop();
});

async function logIn(page: Page, email: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

/** What a test could change in a character: where it is and what it has. */
const characterRows = () =>
  withClient(
    async (db) =>
      (
        await db.query(
          'SELECT id, account_id, name, map_id, x, y, level, exp, job_id, gold, ap, deleted_at FROM characters ORDER BY id',
        )
      ).rows,
  );

describe('play from here (B4.8b)', () => {
  it(
    'plays an unpublished map from the editor, in a copy only its maker can enter',
    { timeout: 240_000 },
    async () => {
      const errors: string[] = [];
      const version = ts.server.content.activeVersion;

      // A live player is in the game on the published starter field.
      const live = await (
        await browser.newContext({ viewport: { width: 960, height: 600 } })
      ).newPage();
      live.on('pageerror', (e) => errors.push(`live: ${e.message}`));
      await live.goto(gameApp.url);
      await live
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await logIn(live, PLAYER);
      await live.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      // A test server says so on every screen.
      await expect.poll(() => live.locator('#server-role').textContent()).toBe('Test server');
      await live.locator('.slot-empty').first().click();
      await live.getByLabel('New character name').fill('Mira');
      await live.getByRole('button', { name: 'Create', exact: true }).click();
      await live
        .locator('.character[data-name="Mira"]')
        .getByRole('button', { name: 'Play' })
        .click();
      await live.locator('#world[data-map="1"]').waitFor({ timeout: 30_000 });
      const before = await characterRows();

      // The designer builds a new map and saves it, without publishing.
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const editor = await context.newPage();
      editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await editor.goto(editorApp.url);
      await logIn(editor, DESIGNER);
      await expect.poll(() => editor.locator('.server-role').textContent()).toBe('Test server');
      await editor.getByRole('button', { name: 'Maps', exact: true }).click();
      await editor
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      await editor.getByLabel('Id', { exact: true }).fill('7');
      await editor.getByLabel('Name').fill('game.map.glade');
      await editor.getByLabel('Width (tiles)').fill('20');
      await editor.getByLabel('Height (tiles)').fill('16');
      await editor.getByRole('button', { name: 'Create and open' }).click();
      const canvas = editor.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const box = (await canvas.boundingBox())!;
      const at = (tx: number, ty: number) => ({
        x: box.x + (tx + 1) * 32 + 16,
        y: box.y + (ty + 1) * 32 + 16,
      });
      const tool = (name: string) =>
        editor
          .getByRole('radiogroup', { name: 'Tool' })
          .getByRole('radio', { name, exact: true })
          .click();
      await editor
        .getByRole('listbox', { name: 'Tiles' })
        .getByRole('option', { name: 'grass', exact: true })
        .click();
      await tool('Fill');
      await editor.mouse.click(at(0, 0).x, at(0, 0).y);
      // Not saved yet: the map has no layers in the drafts.
      const chunksOf7 = async () =>
        (await ts.server.content.drafts(mapChunks)).filter((d) => d.row.map === 7);
      expect(await chunksOf7()).toEqual([]);
      // Where the test starts: a tile in the middle of the glade.
      await tool('Start');
      await editor.mouse.click(at(5, 8).x, at(5, 8).y);
      // Play from here saves the map first, then opens the game in a tab of its own.
      const opened = context.waitForEvent('page');
      await editor.getByRole('button', { name: 'Play from here' }).click();
      const game = await opened;
      game.on('pageerror', (e) => errors.push(`game: ${e.message}`));
      await editor.locator('[data-test-play]').waitFor({ timeout: 30_000 });
      expect(ts.server.content.activeVersion).toBe(version);
      expect((await ts.server.content.draft(maps, 7))?.row.width).toBe(20);
      // It saved the fill first, and the test play runs on it: the copy's glade is grass
      // where the test starts, as the editor painted it.
      expect((await chunksOf7()).length).toBeGreaterThan(0);
      const world = (ts.server as unknown as { loaded: Map<string, { api: unknown }> }).loaded.get(
        'core-world',
      )!.api as WorldApi;
      const glade = world.list().find((i) => i.copy !== null && i.mapId === 7)!;
      const grass = glade.grid.tiles.ground0[8 * 20 + 5]!;
      expect(grass).toBeGreaterThan(0);
      expect(glade.grid.tiles.ground0[0]).toBe(grass);

      // The designer stands on the unpublished map, at the start, and walks.
      const hud = game.locator('#world');
      await hud.waitFor({ timeout: 60_000 });
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 10_000 }).toBe('7');
      await expect.poll(() => game.locator('#test-play').isVisible()).toBe(true);
      const self = () =>
        game.evaluate(
          () =>
            (
              globalThis as unknown as {
                mmorpgDebug: { world: { net?: { self(): { x: number; y: number } | undefined } } };
              }
            ).mmorpgDebug.world.net?.self() ?? { x: 0, y: 0 },
        );
      await expect.poll(async () => (await self()).x).toBe(5 * 32 + 16);
      expect((await self()).y).toBe(8 * 32 + 16);
      await game.keyboard.down('ArrowRight');
      await expect.poll(async () => (await self()).x, { timeout: 10_000 }).toBeGreaterThan(260);
      await game.keyboard.up('ArrowRight');
      await writeFile(resolve(dir, 'test-play-glade.png'), await game.screenshot());

      // Nobody else gets in: the live player cannot download the map or join the copy.
      const link = await editor.getByLabel('Invite link').inputValue();
      const [, id, code] = /#test-play=([\w-]+)\.([\w-]+)/.exec(link)!;
      const asPlayer = (path: string, body?: unknown) =>
        fetch(ts.server.url(path), {
          method: body ? 'POST' : 'GET',
          headers: {
            cookie: playerCookie,
            ...(body !== undefined && { 'content-type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      expect((await asPlayer('/api/core-world/maps/7')).status).toBe(404);
      expect((await fetch(ts.server.url('/api/core-world/maps/7'))).status).toBe(404);
      expect((await asPlayer(`/api/sessions/test-plays/${id}/join`, { code })).status).toBe(403);
      expect(await live.locator('#world').getAttribute('data-others')).toBe('0');
      expect(await live.locator('#world').getAttribute('data-map')).toBe('1');

      // Stopped from the editor: the game goes back to the list, the copy and its character go.
      await editor.getByRole('button', { name: 'Stop test play' }).click();
      await game
        .locator('#game[data-screen="characters"]')
        .waitFor({ state: 'attached', timeout: 30_000 });
      await expect
        .poll(() => game.getByText('The test play ended.').isVisible(), { timeout: 10_000 })
        .toBe(true);
      const left = await withClient((db) =>
        db.query('SELECT count(*)::int AS n FROM characters WHERE test_play'),
      );
      expect(left.rows[0].n).toBe(0);
      // Not one live character changed, and the live content version is the same.
      expect(await characterRows()).toEqual(before);
      expect(ts.server.content.activeVersion).toBe(version);
      expect(errors).toEqual([]);
    },
  );
});
