import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { STARTER_SPAWN } from '@mmorpg/sdk';
import { maps, portals, tilesets } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { decodePng } from '../support/png.js';
import { testServer, type TestServer } from '../support/server.js';
import { keepSidePanel3d } from '../support/editor.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * More than one tileset on a map, end to end: a designer paints tiles from two tilesets on
 * one map in the editor (the second joins the map when its first tile is painted), refuses
 * to take one off while tiles use it, saves and publishes; a player enters the map and each
 * tile is drawn from its own tileset's image.
 */

const root = resolve(import.meta.dirname, '../..');
const TMP = resolve(root, 'tests/.tmp');
const TILE = 32;
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'cleo@example.com';
const PLAYER = 'raf@example.com';
const MAP = 20;
/** The game's LPC tiles (8 x 8 cells: cell 1 is green grass) and the LPC castle floors (10 x 10: cell 71 is orange). */
const MEADOW_PNG = resolve(root, 'packages/client-web/public/assets/lpc-tiles/demo.png');
const CASTLE_PNG = resolve(root, 'assets/lpc-packs/lpc-base-assets/tiles/castlefloors.png');
const GRASS = [49, 130, 53];
const ORANGE = [202, 116, 46];
/** The tile ids on the map: a cell of the second tileset has the set above bit 12. */
const GRASS_ID = 1;
const ORANGE_ID = (1 << 12) | 71;
const AT_GRASS = [3, 3] as const;
const AT_ORANGE = [5, 3] as const;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const meadow = (await ts.server.assets.put(readFileSync(MEADOW_PNG), 'image/png')).hash;
  const castle = (await ts.server.assets.put(readFileSync(CASTLE_PNG), 'image/png')).hash;
  await ts.server.content.saveDraft(
    tilesets,
    tilesets.schema.parse({ key: 'meadow', image: meadow, columns: 8, rows: 8, cell_px: 32 }),
    a,
  );
  await ts.server.content.saveDraft(
    tilesets,
    tilesets.schema.parse({ key: 'castle', image: castle, columns: 10, rows: 10, cell_px: 32 }),
    a,
  );
  // An empty map of the meadow tileset, and a gate to it where players appear.
  await ts.server.content.saveDraft(
    maps,
    maps.schema.parse({ id: MAP, width: 12, height: 10, tilesets: ['meadow'] }),
    a,
  );
  await ts.server.content.saveDraft(
    portals,
    portals.schema.parse({
      id: 91,
      map: 1,
      x: STARTER_SPAWN.x,
      y: STARTER_SPAWN.y,
      target_map: MAP,
      target_x: 6.5 * TILE,
      target_y: 7.5 * TILE,
    }),
    a,
  );
  expect((await ts.server.content.publish(a)).issues).toEqual([]);
  await signUp(ts, DESIGNER);
  await ts.server.executeCommand('accounts.role', { email: DESIGNER, role: 'publisher' });
  await signUp(ts, PLAYER);
  [browser, editorApp, gameApp] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startApp('client-web', ts.server.url()),
  ]);
  await mkdir(TMP, { recursive: true });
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

/** Where a map point lands on the game's canvas. */
async function screen(page: Page, x: number, y: number): Promise<[number, number]> {
  const ndc = (await page.evaluate(
    `window.mmorpgDebug.stage.view.project({ x: ${x}, y: ${y} }, 0)`,
  )) as { x: number; y: number };
  const { width, height } = page.viewportSize()!;
  return [Math.round(((ndc.x + 1) / 2) * width), Math.round(((1 - ndc.y) / 2) * height)];
}

function colour(
  img: { width: number; height: number; rgba: Uint8Array },
  [cx, cy]: [number, number],
  r = 2,
): number[] {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = cy - r; y <= cy + r; y++)
    for (let x = cx - r; x <= cx + r; x++) {
      const i = (y * img.width + x) * 4;
      for (let k = 0; k < 3; k++) sum[k] = sum[k]! + img.rgba[i + k]!;
      n++;
    }
  return sum.map((v) => v / n);
}

const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));

describe('more than one tileset on a map', () => {
  it(
    'paints two tilesets in the editor, saves, publishes, and the game draws each from its own image',
    { timeout: 240_000 },
    async () => {
      const errors: string[] = [];
      const editor = await (
        await browser.newContext({ viewport: { width: 1280, height: 800 } })
      ).newPage();
      editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await keepSidePanel3d(editor);
      await editor.goto(editorApp.url);
      await logIn(editor, DESIGNER);
      const open = async () => {
        await editor.getByRole('button', { name: 'Maps', exact: true }).click();
        await editor.locator(`[data-map-row="${MAP}"]`).click();
        await editor.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
      };
      await open();
      const canvas = editor.getByTestId('map-canvas');
      const box = (await canvas.boundingBox())!;
      const click = async (tx: number, ty: number) =>
        editor.mouse.click(box.x + (tx + 1) * TILE + 16, box.y + (ty + 1) * TILE + 16);
      const tab = (name: string) =>
        editor.getByRole('tablist', { name: 'Tilesets' }).getByRole('tab', { name });
      const tile = (name: string) =>
        editor
          .getByRole('listbox', { name: 'Tiles' })
          .getByRole('option', { name, exact: true })
          .click();
      const listed = () =>
        editor
          .getByRole('list', { name: 'Tilesets on this map' })
          .locator('[data-tileset-key]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-tileset-key')));
      const cellOf = (tx: number, ty: number) =>
        editor.evaluate(
          ([x, y]) =>
            (
              globalThis as unknown as {
                mapEditorDebug: {
                  doc: { grid: { tile(l: string, x: number, y: number): number } };
                };
              }
            ).mapEditorDebug.doc.grid.tile('ground0', x!, y!),
          [tx, ty],
        );

      // The map lists the meadow tileset; its grass goes down as a plain cell number.
      expect(await listed()).toEqual(['meadow']);
      await tile('tile 1');
      await click(...AT_GRASS);
      expect(await cellOf(...AT_GRASS)).toBe(GRASS_ID);

      // Choosing a tile of the castle tileset changes nothing until it is painted.
      await tab('castle').click();
      await tile('tile 71');
      expect(await listed()).toEqual(['meadow']);
      await click(...AT_ORANGE);
      expect(await listed()).toEqual(['meadow', 'castle']);
      expect(await cellOf(...AT_ORANGE)).toBe(ORANGE_ID);

      // Undo and redo take a tile off and put it back, whichever tileset it is from.
      await editor.getByRole('button', { name: 'Undo', exact: true }).click();
      expect(await cellOf(...AT_ORANGE)).toBe(0);
      await editor.getByRole('button', { name: 'Redo', exact: true }).click();
      expect(await cellOf(...AT_ORANGE)).toBe(ORANGE_ID);

      // A tileset cannot be removed while tiles use it.
      await editor.getByRole('button', { name: 'Remove tileset castle' }).click();
      await editor.getByRole('alert').filter({ hasText: 'still from castle' }).waitFor();
      expect(await listed()).toEqual(['meadow', 'castle']);

      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Saved \d+ chunks\./ })
        .waitFor();
      const [draft] = (await ts.server.content.drafts(maps)).filter((m) => m.row.id === MAP);
      expect(draft!.row.tilesets).toEqual(['meadow', 'castle']);

      // Reloaded, the editor shows both tilesets and both tiles.
      await editor.reload();
      await logIn(editor, DESIGNER).catch(() => {});
      await open();
      expect(await listed()).toEqual(['meadow', 'castle']);
      expect(await cellOf(...AT_GRASS)).toBe(GRASS_ID);
      expect(await cellOf(...AT_ORANGE)).toBe(ORANGE_ID);

      await editor.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await editor.getByLabel('Publish note').fill('two tilesets');
      await editor.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor();

      // A player goes through the gate and sees each tile in its own tileset's colours.
      const game = await (
        await browser.newContext({ viewport: { width: 640, height: 360 } })
      ).newPage();
      game.on('pageerror', (e) => errors.push(`game: ${e.message}`));
      await game.goto(gameApp.url);
      await game
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await logIn(game, PLAYER);
      await game.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await game.locator('.slot-empty').first().click();
      await game.getByLabel('New character name').fill('Raf');
      await game.getByRole('button', { name: 'Create', exact: true }).click();
      await game
        .locator('.character[data-name="Raf"]')
        .getByRole('button', { name: 'Play' })
        .click();
      const hud = game.locator('#world');
      await hud.waitFor({ timeout: 30_000 });
      await game.getByRole('button', { name: 'Use portal' }).click();
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 10_000 }).toBe(String(MAP));
      await expect
        .poll(
          () =>
            game.evaluate(
              'window.mmorpgDebug.world.mapView?.tileset.parts?.length ?? 0',
            ) as Promise<number>,
          { timeout: 10_000 },
        )
        .toBe(2);
      await game.evaluate("document.getElementById('ui').style.display = 'none'");
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 0');
      await game.evaluate(
        'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))',
      );
      const png = await game.locator('#stage').screenshot();
      await writeFile(resolve(TMP, 'map-tilesets-game.png'), png);
      const shot = decodePng(png);
      const centre = (t: readonly [number, number]) =>
        screen(game, (t[0] + 0.5) * TILE, (t[1] + 0.5) * TILE);
      const grass = colour(shot, await centre(AT_GRASS));
      const orange = colour(shot, await centre(AT_ORANGE));
      expect(distance(grass, GRASS), `grass drawn as ${grass}`).toBeLessThan(40);
      expect(distance(orange, ORANGE), `orange drawn as ${orange}`).toBeLessThan(40);
      expect(errors).toEqual([]);
    },
  );
});
