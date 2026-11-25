import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { paintTerrainBrush, STARTER_SPAWN, tileCellOf } from '@mmorpg/sdk';
import { maps, portals, tilesets } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { decodePng } from '../support/png.js';
import { testServer, type TestServer } from '../support/server.js';
import { keepSidePanel3d } from '../support/editor.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The terrain brush (E14), end to end: a designer makes a tileset of the LPC terrain sheet,
 * imports its 34 terrains from the Tiled file, paints grass, sand over it and water over the
 * sand in the map editor, saves and reloads unchanged; a player enters the map and the edges
 * between the terrains are blended: each edge cell shows both terrains and no cell is a hole.
 */

const root = resolve(import.meta.dirname, '../..');
const TMP = resolve(root, 'tests/.tmp');
const TILE = 32;
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'tove@example.com';
const PLAYER = 'ulf@example.com';
const MAP = 21;
const SHEET = resolve(root, 'assets/lpc-packs/lpc-terrains/terrain-v7.png');
const TSX = resolve(root, 'assets/lpc-packs/lpc-terrains/terrain-v7.tsx');
const OTHER_TSX = resolve(
  root,
  'assets/lpc-packs/lpc-revised-4-seasons-tilesets/lpc-tileset-terrain-summer.tsx',
);
const WIDTH = 12;
const HEIGHT = 10;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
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

type Shot = { width: number; height: number; rgba: Uint8Array };

function colour(img: Shot, [cx, cy]: [number, number], r = 2): number[] {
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

/** The average colour of one cell of the sheet (counting from 1) where it is opaque. */
function sheetColour(cell: number): number[] {
  const sheet = decodePng(readFileSync(SHEET));
  const col = (cell - 1) % 32;
  const row = Math.floor((cell - 1) / 32);
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = row * TILE; y < (row + 1) * TILE; y++)
    for (let x = col * TILE; x < (col + 1) * TILE; x++) {
      const i = (y * sheet.width + x) * 4;
      if (sheet.rgba[i + 3]! < 250) continue;
      for (let k = 0; k < 3; k++) sum[k] = sum[k]! + sheet.rgba[i + k]!;
      n++;
    }
  return sum.map((v) => v / n);
}

const LAYERS = ['ground0', 'ground1', 'ground2'] as const;

describe('the terrain brush', () => {
  it(
    'imports terrains, paints grass, sand and water with blended edges, saves, reloads and plays',
    { timeout: 300_000 },
    async () => {
      const errors: string[] = [];
      const editor = await (
        await browser.newContext({ viewport: { width: 1280, height: 800 } })
      ).newPage();
      editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await keepSidePanel3d(editor);
      await editor.goto(editorApp.url);
      await logIn(editor, DESIGNER);

      // ---- The tileset editor: make a tileset of the sheet and import its terrains.
      await editor.getByRole('button', { name: 'Assets', exact: true }).click();
      await editor.getByLabel('Tags for these files').fill('tiles');
      await editor.getByLabel(/^Files/).setInputFiles(SHEET);
      await editor.getByRole('status').filter({ hasText: 'Uploaded 1 file.' }).waitFor();
      await editor
        .locator('[data-asset="terrain-v7"]')
        .getByRole('button', { name: 'Make tileset' })
        .click();
      await editor.locator('[data-tileset="terrain-v7"]').waitFor();
      await editor.getByText('32 × 64 = 2048 tiles').waitFor();

      const importer = editor.getByLabel('Import terrains from a Tiled file');
      // A file for another image (a different width) is refused with a reason.
      await importer.setInputFiles(OTHER_TSX);
      await editor.getByRole('alert').filter({ hasText: '64 cells wide' }).waitFor();

      await importer.setInputFiles(TSX);
      await editor
        .getByRole('status')
        .filter({ hasText: 'Imported 34 terrains from terrain-v7.tsx' })
        .waitFor();
      const list = editor.getByRole('list', { name: 'Terrains' });
      expect(await list.locator('li').count()).toBe(34);

      // A terrain's tiles show on the sheet with their corners: Dirt_Tan's cell 2 has its
      // top left, top right and bottom left corners; its fill (cell 98) has all four.
      // An import shows the first terrain it brought in.
      expect(
        await editor
          .getByRole('button', { name: 'Show terrain Dirt_Tan on the sheet' })
          .getAttribute('aria-pressed'),
      ).toBe('true');
      const corners = (cell: number) =>
        editor
          .getByRole('gridcell', { name: `Tile ${cell}`, exact: true })
          .locator('.corners')
          .getAttribute('data-tile-corners');
      expect(await corners(2)).toBe('7');
      expect(await corners(98)).toBe('15');
      expect(await corners(97)).toBe('10');
      await editor
        .getByRole('gridcell', { name: 'Tile 5', exact: true })
        .locator('.corners')
        .waitFor({ state: 'detached' });

      // Rename and delete; and a terrain from a 3 x 6 block whose top left is the chosen tile.
      // Typed key by key: the field keeps focus, shows the whole name and is wide enough to read.
      const nameBox = editor.getByLabel('Terrain 8 name');
      await nameBox.fill('');
      await nameBox.pressSequentially('Pit stop');
      expect(await nameBox.inputValue()).toBe('Pit stop');
      expect(await editor.locator('input:focus').getAttribute('aria-label')).toBe('Terrain 8 name');
      expect((await nameBox.boundingBox())!.width).toBeGreaterThanOrEqual(140);
      await nameBox.fill('Pit');
      await editor.getByRole('button', { name: 'Delete terrain Lava' }).click();
      expect(await list.locator('li').count()).toBe(33);
      await editor.getByRole('gridcell', { name: 'Tile 1', exact: true }).click();
      await editor.getByLabel('New terrain name').fill('Block');
      await editor.getByRole('button', { name: /^Add the 3 × 6 block at tile 1$/ }).click();
      await expect
        .poll(() => list.locator('li').last().textContent())
        .toContain('4 fill · 12 edges');
      await editor.getByRole('button', { name: 'Delete terrain Block' }).click();
      expect(await list.locator('li').count()).toBe(33);

      await editor.getByRole('button', { name: 'Save tileset' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved tileset terrain-v7' }).waitFor();
      const [saved] = await ts.server.content.drafts(tilesets);
      const terrains = saved!.row.terrains;
      expect(terrains).toHaveLength(33);
      expect(terrains.map((t) => t.name)).toContain('Pit');
      expect(terrains.map((t) => t.name)).not.toContain('Lava');
      expect(terrains.find((t) => t.name === 'Dirt_Tan')!.tiles).toContainEqual({
        id: 2,
        corners: 7,
      });
      const indexOf = (name: string) => terrains.findIndex((t) => t.name === name);
      const GRASS = indexOf('Grass');
      const SAND = indexOf('Sand');
      const WATER = indexOf('Water');
      expect([GRASS, SAND, WATER].every((i) => i >= 0)).toBe(true);

      // ---- The map editor.
      const a = { author: 'test' };
      await ts.server.content.saveDraft(
        maps,
        maps.schema.parse({
          id: MAP,
          name: 'Shore',
          width: WIDTH,
          height: HEIGHT,
          tilesets: ['terrain-v7'],
        }),
        a,
      );
      await ts.server.content.saveDraft(
        portals,
        portals.schema.parse({
          id: 92,
          map: 1,
          x: STARTER_SPAWN.x,
          y: STARTER_SPAWN.y,
          target_map: MAP,
          target_x: 6.5 * TILE,
          target_y: 9.5 * TILE,
        }),
        a,
      );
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
      const snapshot = () =>
        editor.evaluate(() => {
          const doc = (
            globalThis as unknown as {
              mapEditorDebug: { doc: { grid: { tiles: Record<string, Uint16Array> } } };
            }
          ).mapEditorDebug.doc;
          return Object.fromEntries(
            ['ground0', 'ground1', 'ground2'].map((l) => [l, Array.from(doc.grid.tiles[l]!)]),
          ) as Record<(typeof LAYERS)[number], number[]>;
        });
      const tool = editor.getByRole('radiogroup', { name: 'Tool' });
      await tool.getByRole('radio', { name: 'Terrain', exact: true }).click();
      const terrain = (name: string) =>
        editor
          .getByRole('listbox', { name: 'Terrains' })
          .getByRole('option', { name, exact: true });
      const layer = (label: string) => editor.getByLabel('Paint layer').selectOption({ label });
      const size = (n: number) => editor.getByLabel('Brush size').selectOption(String(n));

      // The brush works on a ground layer, with the sizes every brush has.
      expect(await editor.getByLabel('Paint layer').locator('option').allTextContents()).toEqual([
        'Ground',
        'Decoration',
        'Upper',
      ]);
      expect(await editor.getByLabel('Brush size').locator('option').allTextContents()).toEqual([
        '1',
        '2',
        '3',
        '5',
        '7',
      ]);

      const strokes: {
        layer: (typeof LAYERS)[number];
        terrain: number;
        size: number;
        at: [number, number][];
      }[] = [
        {
          layer: 'ground0',
          terrain: GRASS,
          size: 5,
          at: [2, 6, 10].flatMap((x) => [2, 6, 9].map((y) => [x, y] as [number, number])),
        },
        { layer: 'ground1', terrain: SAND, size: 5, at: [[6, 5]] },
        { layer: 'ground2', terrain: WATER, size: 1, at: [[6, 5]] },
      ];
      const labelOf = { ground0: 'Ground', ground1: 'Decoration', ground2: 'Upper' } as const;
      for (const s of strokes) {
        await layer(labelOf[s.layer]);
        await size(s.size);
        await terrain(terrains[s.terrain]!.name).click();
        for (const [x, y] of s.at) await click(x, y);
      }

      // What the editor painted is what the SDK helper paints for the same strokes.
      const expected = Object.fromEntries(
        LAYERS.map((l) => [l, new Uint16Array(WIDTH * HEIGHT)]),
      ) as Record<(typeof LAYERS)[number], Uint16Array>;
      for (const s of strokes) {
        for (const [x, y] of s.at) {
          for (const c of paintTerrainBrush(
            { width: WIDTH, height: HEIGHT, tiles: expected[s.layer] },
            terrains,
            s.terrain,
            x,
            y,
            s.size,
          ))
            expected[s.layer][c.y * WIDTH + c.x] = c.tile;
        }
      }
      const painted = await snapshot();
      for (const l of LAYERS) expect(painted[l]).toEqual(Array.from(expected[l]));
      // Grass fills the ground; the sand patch is 5 x 5 fill with a ring of edges around it;
      // water is one cell of fill with its own ring on top.
      const grass = terrains[GRASS]!;
      const sand = terrains[SAND]!;
      const water = terrains[WATER]!;
      expect(painted.ground0.every((t) => grass.fill.includes(t))).toBe(true);
      expect(painted.ground1.filter((t) => sand.fill.includes(t))).toHaveLength(25);
      expect(painted.ground1.filter((t) => t !== 0)).toHaveLength(49);
      expect(painted.ground2.filter((t) => water.fill.includes(t))).toHaveLength(1);
      expect(painted.ground2.filter((t) => t !== 0)).toHaveLength(9);

      // Shift-click erases the water; undo brings it back as one step.
      await layer('Upper');
      await size(1);
      await terrain('Water').click();
      await editor.keyboard.down('Shift');
      await click(6, 5);
      await editor.keyboard.up('Shift');
      expect((await snapshot()).ground2.every((t) => t === 0)).toBe(true);
      await editor.getByRole('button', { name: 'Undo', exact: true }).click();
      expect((await snapshot()).ground2).toEqual(painted.ground2);

      // Saved and reloaded, the map is unchanged.
      await editor.getByRole('button', { name: 'Save', exact: true }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Saved \d+ chunks\./ })
        .waitFor();
      await editor.reload();
      await logIn(editor, DESIGNER).catch(() => {});
      await open();
      expect(await snapshot()).toEqual(painted);

      await editor.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await editor.getByLabel('Publish note').fill('a shore');
      await editor.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor();

      // ---- The game: a player walks in and the edges are blended.
      const game = await (
        await browser.newContext({ viewport: { width: 960, height: 540 } })
      ).newPage();
      game.on('pageerror', (e) => errors.push(`game: ${e.message}`));
      await game.goto(gameApp.url);
      await game
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await logIn(game, PLAYER);
      await game.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await game.locator('.slot-empty').first().click();
      await game.getByLabel('New character name').fill('Ulf');
      await game.getByRole('button', { name: 'Create', exact: true }).click();
      await game
        .locator('.character[data-name="Ulf"]')
        .getByRole('button', { name: 'Play' })
        .click();
      const hud = game.locator('#world');
      await hud.waitFor({ timeout: 30_000 });
      await game.getByRole('button', { name: 'Use portal' }).click();
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 10_000 }).toBe(String(MAP));
      await expect
        .poll(() => game.evaluate('Boolean(window.mmorpgDebug.world.mapView)'), {
          timeout: 10_000,
        })
        .toBe(true);
      await game.evaluate("document.getElementById('ui').style.display = 'none'");
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 0');
      await game.evaluate(
        'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))',
      );
      const png = await game.locator('#stage').screenshot();
      await writeFile(resolve(TMP, 'terrain-brush-game.png'), png);
      const shot = decodePng(png) as Shot;
      const refs = {
        grass: sheetColour(tileCellOf(grass.fill[0]!)),
        sand: sheetColour(tileCellOf(sand.fill[0]!)),
        water: sheetColour(tileCellOf(water.fill[0]!)),
      };
      const nearest = (c: number[]) =>
        Object.entries(refs).sort((p, q) => distance(c, p[1]) - distance(c, q[1]))[0]![0];
      /** What a point of a cell shows: `fx` and `fy` are 0 to 1 across the cell. */
      const at = async (tx: number, ty: number, fx = 0.5, fy = 0.5) =>
        colour(shot, await screen(game, (tx + fx) * TILE, (ty + fy) * TILE));

      expect(nearest(await at(1, 1))).toBe('grass');
      // Sand over grass: the sand patch's left edge cell is grass on its left and sand on
      // its right; its top edge cell is grass above and sand below.
      expect([nearest(await at(3, 5, 0.15)), nearest(await at(3, 5, 0.85))]).toEqual([
        'grass',
        'sand',
      ]);
      expect([nearest(await at(6, 2, 0.5, 0.15)), nearest(await at(6, 2, 0.5, 0.85))]).toEqual([
        'grass',
        'sand',
      ]);
      // Sand all through the patch under the water's ring.
      expect(nearest(await at(4, 5))).toBe('sand');
      // Water over sand: sand on the left of the water's left edge cell, water on its right.
      expect([nearest(await at(5, 5, 0.15)), nearest(await at(5, 5, 0.85))]).toEqual([
        'sand',
        'water',
      ]);
      expect(nearest(await at(6, 5))).toBe('water');
      // No hole. Nothing in the sand patch (cells 4 to 8 across, 3 to 7 down) shows the grass
      // below it, at the middle of the cell or near any corner; the player stands over a few
      // cells at the bottom edge. And no cell of the map shows the empty background.
      const empty = colour(shot, [6, 6]);
      for (let y = 1; y <= 8; y++) {
        for (let x = 0; x < WIDTH; x++) {
          const inSand = x >= 4 && x <= 8 && y >= 3 && y <= 7;
          const underPlayer = y === 7 && x >= 5 && x <= 7;
          for (const [fx, fy] of [
            [0.5, 0.5],
            [0.2, 0.2],
            [0.8, 0.2],
            [0.2, 0.8],
            [0.8, 0.8],
          ] as const) {
            const c = await at(x, y, fx, fy);
            if (!underPlayer)
              expect(distance(c, empty), `cell ${x},${y} is empty`).toBeGreaterThan(80);
            // Grass is the one green thing here; the shore and the sand are brown, water blue.
            const green = c[1]! > c[0]! + 20 && c[1]! > c[2]! + 20;
            if (inSand && !underPlayer)
              expect(green, `cell ${x},${y} shows grass at ${fx},${fy}: ${c}`).toBe(false);
          }
        }
      }
      expect(errors).toEqual([]);
    },
  );
});
