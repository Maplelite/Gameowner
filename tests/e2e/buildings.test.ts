import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { STARTER_SPAWN } from '@mmorpg/sdk';
import { BUILDING_TILES } from '@mmorpg/shared';
import { chunkRows, mapChunks, maps, portals } from '@mmorpg/module-core-world';
import { createInteriorMap } from '../../packages/client-web/src/demo/room.js';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { decodePng } from '../support/png.js';
import { testServer, type TestServer } from '../support/server.js';
import { keepSidePanel3d } from '../support/editor.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * Buildings (B2.18) end to end: a designer builds a small house in the map editor (walls, a
 * door, windows and a hip roof with the roof tool, a portal at the door into the house's
 * room), publishes it, and a player sees it in the game: the roof is there and sloped (two
 * shades from the sun), the house is cut away while the player stands behind it and the
 * player shows through, the walls block, the door and windows are in the front wall, and the
 * door leads into the room. Then the town-square shot is saved for the owner. Software GL
 * here, so small viewports.
 */

const root = resolve(import.meta.dirname, '../..');
const TMP = resolve(root, 'tests/.tmp');
/** The owner's copy; rewritten only with UPDATE_ART=1, so a test run leaves docs alone. */
const ART = resolve(root, 'docs/art/buildings.png');
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'bea@example.com';
const PLAYER = 'tom@example.com';
const B = BUILDING_TILES;
const TILE = 32;
/** The street's ground, and the house's eave: walls three tiles high. */
const GROUND = 0;
const EAVE = GROUND + 96;
/** The house: tiles 8..10 x 6..8, its front (south) wall on row 8. */
const HOUSE = [8, 6, 10, 8] as const;
/** Where the player arrives: the street behind (north of) the house. */
const BEHIND = { x: 9.5 * TILE, y: 170 };

/** The town shot's sun: west slopes lit, east slopes in shade, shadows up and to the right. */
const SUN = { azimuth: 245, elevation: 42, shadows: 0.5, softness: 0.45, shading: 1 };
/** The house's room: its own map, entered by the door. */
const ROOM = 10;
/** Where the door's portal puts a player: inside the room's doorway. */
const INSIDE = { x: 7.5 * TILE, y: 9.2 * TILE };
/** The room's floor and the top of its walls (createInteriorMap). */
const ROOM_FLOOR = 16;
const ROOM_WALL = ROOM_FLOOR + 96;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  // A street of 16 x 12 tiles with the town's sun, and a gate to it where players appear.
  const a = { author: 'test' };
  await ts.server.content.saveDraft(
    maps,
    maps.schema.parse({ id: 9, width: 16, height: 12, atmosphere: { sun: SUN } }),
    a,
  );
  // The room inside the house, a map of its own.
  await ts.server.content.saveDraft(
    maps,
    maps.schema.parse({ id: ROOM, width: 15, height: 12 }),
    a,
  );
  for (const row of chunkRows(ROOM, createInteriorMap()))
    await ts.server.content.saveDraft(mapChunks, row, a);
  await ts.server.content.saveDraft(
    portals,
    portals.schema.parse({
      id: 90,
      map: 1,
      x: STARTER_SPAWN.x,
      y: STARTER_SPAWN.y,
      target_map: 9,
      target_x: BEHIND.x,
      target_y: BEHIND.y,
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

type Img = { width: number; height: number; rgba: Uint8Array };
type Rgb = [number, number, number];

/** Mean colour of a square around a canvas point. */
function colour(img: Img, [cx, cy]: [number, number], r = 3): Rgb {
  let [red, green, blue, n] = [0, 0, 0, 0];
  for (let y = Math.max(0, cy - r); y <= Math.min(img.height - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(img.width - 1, cx + r); x++) {
      const i = (y * img.width + x) * 4;
      red += img.rgba[i]!;
      green += img.rgba[i + 1]!;
      blue += img.rgba[i + 2]!;
      n++;
    }
  return [red / n, green / n, blue / n];
}

const lum = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Where a map point (pixels, height z) lands on the game's canvas. */
async function screen(page: Page, x: number, y: number, z: number): Promise<[number, number]> {
  const ndc = (await page.evaluate(
    `window.mmorpgDebug.stage.view.project({ x: ${x}, y: ${y} }, ${z})`,
  )) as { x: number; y: number };
  const { width, height } = page.viewportSize()!;
  return [Math.round(((ndc.x + 1) / 2) * width), Math.round(((1 - ndc.y) / 2) * height)];
}

/** Where a map point lands in a screenshot of the editor's 3D preview. */
async function onPreview(
  page: Page,
  img: Img,
  x: number,
  y: number,
  z: number,
): Promise<[number, number]> {
  const ndc = (await page.evaluate(
    `window.mapEditorDebug.preview.project({ x: ${x}, y: ${y} }, ${z})`,
  )) as { x: number; y: number };
  return [Math.round(((ndc.x + 1) / 2) * img.width), Math.round(((1 - ndc.y) / 2) * img.height)];
}

/** Red roof tiles, lit or shaded: far more red than green (brick and doors are not). */
const roofRed = (c: Rgb) => c[0] > 1.8 * c[1] && c[0] > 1.8 * c[2];

/** Pixels that are brighter in `b` than in `a` by more than `by` (luminance). */
function brighter(a: Img, b: Img, by: number): number {
  let n = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    const la = 0.2126 * a.rgba[i]! + 0.7152 * a.rgba[i + 1]! + 0.0722 * a.rgba[i + 2]!;
    const lb = 0.2126 * b.rgba[i]! + 0.7152 * b.rgba[i + 1]! + 0.0722 * b.rgba[i + 2]!;
    if (lb - la > by) n++;
  }
  return n;
}

/** Lets a few frames draw. */
const frames = (page: Page) =>
  page.evaluate(
    'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))',
  );

describe('buildings (B2.18)', () => {
  it(
    'builds a house with a hip roof in the editor; the game shows it sloped, solid, and cut away behind it',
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
      await editor.getByRole('button', { name: 'Maps', exact: true }).click();
      await editor.locator('[data-map-row="9"]').click();
      const canvas = editor.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const box = (await canvas.boundingBox())!;
      const at = (tx: number, ty: number) => ({
        x: box.x + (tx + 1) * 32 + 16,
        y: box.y + (ty + 1) * 32 + 16,
      });
      const click = async (tx: number, ty: number) => {
        const p = at(tx, ty);
        await editor.mouse.click(p.x, p.y);
      };
      const drag = async (from: [number, number], to: [number, number]) => {
        const a = at(...from);
        const b = at(...to);
        await editor.mouse.move(a.x, a.y);
        await editor.mouse.down();
        await editor.mouse.move(b.x, b.y, { steps: 8 });
        await editor.mouse.up();
      };
      const tool = (name: string) =>
        editor
          .getByRole('radiogroup', { name: 'Tool' })
          .getByRole('radio', { name, exact: true })
          .click();
      const tile = (name: string) =>
        editor
          .getByRole('listbox', { name: 'Tiles' })
          .getByRole('option', { name, exact: true })
          .click();

      // A cobbled street.
      await tile('blue cobbles');
      await tool('Fill');
      await click(0, 0);

      // The roof tool: a brick house three tiles square, walls three tiles high, a red hip
      // roof rising a tile to a stone cap.
      await tool('Roof');
      await editor.getByLabel('Roof shape').selectOption('hip');
      await editor.getByLabel('Wall height').fill('96');
      await editor.getByLabel('Roof pitch').fill('32');
      await editor.getByLabel('Roof height').fill('32');
      await editor.getByLabel('Roof tile').selectOption({ label: 'red roof' });
      await editor.getByLabel('Eave tile').selectOption({ label: 'red roof' });
      await editor.getByLabel('Top tile').selectOption({ label: 'roof cap' });
      await editor.getByLabel('Wall tile').selectOption({ label: 'brick wall' });
      await drag([HOUSE[0], HOUSE[1]], [HOUSE[2], HOUSE[3]]);

      // A door and two windows at the foot of the front wall.
      await tool('Wall');
      await tile('door');
      await click(9, 8);
      await tile('flower window');
      await click(8, 8);
      await click(10, 8);

      const doc = () =>
        editor.evaluate(() => {
          const d = (
            globalThis as unknown as {
              mapEditorDebug: {
                doc: {
                  grid: {
                    heightAt(x: number, y: number): number;
                    roofAt(x: number, y: number): number;
                    wallAt(x: number, y: number): number;
                    tile(l: string, x: number, y: number): number;
                    solidCell(x: number, y: number): boolean;
                  };
                };
              };
            }
          ).mapEditorDebug.doc.grid;
          return {
            height: d.heightAt(9, 7),
            roof: d.roofAt(9, 7),
            cap: d.tile('overhead', 9, 7),
            eave: d.tile('overhead', 8, 6),
            walls: [d.wallAt(8, 8), d.wallAt(9, 8), d.wallAt(10, 8)],
            solid: d.solidCell(18, 14) && !d.solidCell(18, 18),
          };
        });
      expect(await doc()).toEqual({
        height: EAVE,
        // Eave 96, rising 32 (8 steps of 4), a hip.
        roof: EAVE | (8 << 8),
        cap: B.roofCap,
        eave: B.redRoof,
        walls: [B.flowerWindow, B.door, B.flowerWindow],
        solid: true,
      });

      // The 3D preview shows the roof where the pointer is, once its camera has come to rest
      // there: red slopes, the one turned from the sun darker, and the stone cap on top.
      await editor.mouse.move(at(9, 7).x, at(9, 7).y);
      await expect
        .poll(
          () =>
            editor.evaluate(`(() => {
              const v = window.mapEditorDebug.preview;
              return Math.hypot(v.goal.x - v.focus.x, v.goal.y - v.focus.y) < 0.5 &&
                v.goal.x === ${9.5 * TILE} && v.goal.y === ${7.5 * TILE};
            })()`),
          { timeout: 10_000 },
        )
        .toBe(true);
      const preview = decodePng(await editor.getByLabel('3D preview').screenshot());
      await writeFile(resolve(TMP, 'buildings-editor.png'), await editor.screenshot());
      const pv = async (x: number, y: number, z: number) =>
        colour(preview, await onPreview(editor, preview, x * TILE, y * TILE, z), 1);
      const [pWest, pEast, pCap] = [
        await pv(8.4, 7.5, EAVE + 19),
        await pv(10.6, 7.5, EAVE + 13),
        await pv(9.5, 7.5, EAVE + 32),
      ];
      expect(roofRed(pWest), `west slope ${pWest}`).toBe(true);
      expect(roofRed(pEast), `east slope ${pEast}`).toBe(true);
      expect(lum(pEast) / lum(pWest)).toBeLessThan(0.85);
      // The cap is grey stone, not a dark slab of its mortar.
      expect(Math.max(...pCap) - Math.min(...pCap)).toBeLessThan(40);
      expect(lum(pCap)).toBeGreaterThan(90);

      // A portal on the street in front of the door leads into the house's room.
      await tool('Portal');
      await click(9, 9);
      const door = editor.locator('[data-portal]');
      await door.waitFor();
      const doorId = Number(await door.getAttribute('data-portal'));
      const field = (name: string) =>
        editor.getByLabel(`Portal ${doorId} ${name}`, { exact: true });
      await field('target map').fill(String(ROOM));
      await field('target x').fill(String(INSIDE.x));
      await field('target y').fill(String(Math.round(INSIDE.y)));
      await field('target map').focus();
      await expect
        .poll(async () => (await ts.server.content.draft(portals, doorId))?.row, {
          timeout: 10_000,
        })
        .toMatchObject({ x: 9.5 * TILE, y: 9.5 * TILE, target_map: ROOM });

      await editor.getByRole('button', { name: 'Save' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Saved \d+ chunks\./ })
        .waitFor();
      const saved = (await ts.server.content.drafts(mapChunks)).filter((r) => r.row.map === 9);
      expect(new Set(saved.map((r) => r.row.layer))).toEqual(
        new Set(['ground0', 'height', 'collision', 'overhead', 'wall', 'roof']),
      );
      await editor.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await editor.getByLabel('Publish note').fill('a house');
      await editor.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor();

      // A player goes through the gate and arrives on the street behind the house.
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
      await game.getByLabel('New character name').fill('Tom');
      await game.getByRole('button', { name: 'Create', exact: true }).click();
      await game
        .locator('.character[data-name="Tom"]')
        .getByRole('button', { name: 'Play' })
        .click();
      const hud = game.locator('#world');
      await hud.waitFor({ timeout: 30_000 });
      await game.getByRole('button', { name: 'Use portal' }).click();
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 10_000 }).toBe('9');
      const debug = (expr: string) => game.evaluate(`window.mmorpgDebug.world.${expr}`);
      const self = async () => (await debug('net?.self()')) as { x: number; y: number };
      await expect.poll(async () => (await self()).y, { timeout: 10_000 }).toBeCloseTo(BEHIND.y, 0);

      // Behind it the house is cut away: its roof and walls draw thinly (40%, as the overhead
      // fade of design 3.2).
      await expect
        .poll(() => debug('mapView?.cutawayAlpha'), { timeout: 10_000 })
        .toBeCloseTo(0.4, 2);
      expect(await debug('mapView?.cutawayTiles')).toEqual([...HOUSE]);
      await game.evaluate("document.getElementById('ui').style.display = 'none'");
      // Time stopped, so every shot below is the same frame but for what each one changes.
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 0');
      await frames(game);
      const shoot = async (name: string) => {
        const png = await game.locator('#stage').screenshot();
        await writeFile(resolve(TMP, `buildings-${name}.png`), png);
        return decodePng(png);
      };
      const faded = await shoot('behind');
      // The player shows through: hidden, its pixels behind the house change.
      await debug('characters.group.visible = false');
      await frames(game);
      const nobody = await shoot('behind-nobody');
      await debug('characters.group.visible = true');
      // The whole house: the cut-away off.
      await game.evaluate(`(() => {
        const v = window.mmorpgDebug.world.mapView;
        v.material.uniforms.cutAlpha.value = 1;
        v.overheadMaterial.uniforms.cutAlpha.value = 1;
      })()`);
      await frames(game);
      const whole = await shoot('whole');

      // The roof is there: red slopes over the house, a stone cap on top.
      const west = await screen(game, 8.4 * TILE, 7.5 * TILE, EAVE + 19);
      const east = await screen(game, 10.6 * TILE, 7.5 * TILE, EAVE + 13);
      const cap = await screen(game, 9.5 * TILE, 7.5 * TILE, EAVE + 32);
      const south = await screen(game, 9.5 * TILE, 8.4 * TILE, EAVE + 19);
      for (const p of [west, east, south])
        expect(roofRed(colour(whole, p, 2)), `roof at ${p}: ${colour(whole, p, 2)}`).toBe(true);
      const c = colour(whole, cap, 2);
      expect(Math.max(...c) - Math.min(...c), `cap ${c}`).toBeLessThan(40);
      // Sloped: the slope facing the sun is lit, the one facing away in shade (half the light,
      // about 0.73 once on screen in sRGB).
      expect(lum(colour(whole, east, 2)) / lum(colour(whole, west, 2))).toBeLessThan(0.82);
      // Cut away: the roof in front of the player lets it show through, and it is drawn there.
      const body = await screen(game, BEHIND.x, BEHIND.y, GROUND + 24);
      expect(distance(colour(faded, south, 4), colour(whole, south, 4))).toBeGreaterThan(25);
      expect(distance(colour(faded, body, 3), colour(nobody, body, 3))).toBeGreaterThan(15);
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 1');

      // The walls block: walking south into the house stops at its back wall (the body, 8
      // pixels round, at 184), and stays there while the key is held.
      await game.keyboard.down('ArrowDown');
      await expect.poll(async () => (await self()).y, { timeout: 10_000 }).toBeGreaterThan(180);
      for (let i = 0; i < 10; i++) await frames(game);
      expect((await self()).y).toBeLessThan(HOUSE[1] * TILE - 7);
      await game.keyboard.up('ArrowDown');

      // Round the east side to the front: the door and the windows are in the front wall.
      // Polled often, so the walk stops close to where it is meant to.
      const walk = async (key: string, done: (p: { x: number; y: number }) => boolean) => {
        await game.keyboard.down(key);
        await expect
          .poll(async () => done(await self()), { timeout: 15_000, interval: 20 })
          .toBe(true);
        await game.keyboard.up(key);
      };
      await walk('ArrowRight', (p) => p.x > 11.6 * TILE);
      await walk('ArrowDown', (p) => p.y > 9.3 * TILE);
      await expect.poll(() => debug('mapView?.cutawayAlpha'), { timeout: 10_000 }).toBe(1);
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 0');
      await frames(game);
      const front = await shoot('front');
      // The same frame with the wall layer emptied: plain brick where the door and windows were.
      await game.evaluate(`(() => {
        const v = window.mmorpgDebug.world.mapView;
        window.savedWalls = v.grid.wall.slice();
        v.grid.wall.fill(0);
        v.rebuildChunk(0, 0);
      })()`);
      await frames(game);
      const plain = await shoot('front-plain');
      await game.evaluate(`(() => {
        const v = window.mmorpgDebug.world.mapView;
        v.grid.wall.set(window.savedWalls);
        v.rebuildChunk(0, 0);
      })()`);
      const face = (x: number, z: number) => screen(game, x * TILE, (HOUSE[3] + 1) * TILE, z);
      for (const [name, x] of [
        ['window', 8.5],
        ['door', 9.5],
        ['window', 10.5],
      ] as const) {
        const p = await face(x, 24);
        expect(
          distance(colour(front, p, 2), colour(plain, p, 2)),
          `${name} at ${x}`,
        ).toBeGreaterThan(20);
        // Above the door or window, the plain wall is the plain wall beside it.
        const q = await face(x, 80);
        expect(
          distance(colour(front, q, 2), colour(plain, q, 2)),
          `wall over ${name}`,
        ).toBeLessThan(4);
      }
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 1');

      // In at the door: its portal leads into the room, tall walls with dark tops.
      await game.evaluate("document.getElementById('ui').style.display = ''");
      await walk('ArrowLeft', (p) => p.x < 9.8 * TILE);
      const there = await self();
      // Within the door portal's reach (24 pixels round the street in front of the door).
      expect(Math.hypot(there.x - 9.5 * TILE, there.y - 9.5 * TILE)).toBeLessThan(24);
      // There the player stands whole in front of the wall: its head, which leans back toward
      // the wall with the camera's pitch, is drawn, not cut off by the wall behind it.
      await game.evaluate("document.getElementById('ui').style.display = 'none'");
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 0');
      await frames(game);
      const tilt = (50 * Math.PI) / 180;
      const head = await screen(
        game,
        there.x,
        there.y - 40 * Math.sin(tilt),
        GROUND + 40 * Math.cos(tilt),
      );
      const atDoor = await shoot('door');
      await debug('characters.group.visible = false');
      await frames(game);
      const doorNobody = await shoot('door-nobody');
      await debug('characters.group.visible = true');
      expect(distance(colour(atDoor, head, 1), colour(doorNobody, head, 1))).toBeGreaterThan(15);
      await game.evaluate('window.mmorpgDebug.stage.timeScale = 1');
      await game.evaluate("document.getElementById('ui').style.display = ''");
      const use = game.getByRole('button', { name: 'Use portal' });
      await use.waitFor({ timeout: 10_000 });
      await use.click();
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 10_000 }).toBe(String(ROOM));
      await expect.poll(async () => (await self()).y, { timeout: 10_000 }).toBeCloseTo(INSIDE.y, 0);
      await game.evaluate("document.getElementById('ui').style.display = 'none'");
      for (let i = 0; i < 20; i++) await frames(game);
      const room = await shoot('room');
      // A side wall's top halfway up the room is near black; the back wall's face, under it,
      // is the lit LPC wall, so the walls stand tall; the floor is lit wood.
      const top = colour(room, await screen(game, 0.5 * TILE, 5.5 * TILE, ROOM_WALL), 2);
      const wall = colour(room, await screen(game, 7.5 * TILE, TILE, ROOM_FLOOR + 48), 2);
      const floor = colour(room, await screen(game, 4.5 * TILE, 6.5 * TILE, ROOM_FLOOR), 2);
      expect(lum(top), `top ${top}`).toBeLessThan(45);
      expect(lum(wall), `wall ${wall}`).toBeGreaterThan(110);
      expect(lum(floor), `floor ${floor}`).toBeGreaterThan(lum(top) * 1.8);
      expect(errors).toEqual([]);
    },
  );

  it(
    'builds the town-square shot from map data and saves it for the owner',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.goto(`${gameApp.url}?demo=town`);
      const hud = page.locator('#hud');
      await hud.filter({ hasText: /9 characters/ }).waitFor({ state: 'attached', timeout: 45_000 });
      // No swings (a weapon in hand bakes a new look), then every look baked: the count of
      // bakes stays put over a few frames.
      await page.evaluate('for (const w of window.mmorpgDebug.crowd.walkers) w.swingIn = Infinity');
      const bakes = async () => Number(await hud.getAttribute('data-bakes'));
      await expect
        .poll(
          async () => {
            const before = await bakes();
            for (let i = 0; i < 8; i++) await frames(page);
            return before > 0 && (await bakes()) === before;
          },
          { timeout: 60_000 },
        )
        .toBe(true);
      await page.evaluate("document.getElementById('ui').style.display = 'none'");
      // Stopped, so the shots below differ only by what each one changes.
      await page.evaluate('window.mmorpgDebug.stage.timeScale = 0');
      for (let i = 0; i < 10; i++) await frames(page);
      const shot = await page.screenshot();
      await writeFile(resolve(TMP, 'buildings-town.png'), shot);
      if (process.env.UPDATE_ART === '1') await writeFile(ART, shot);
      const img = decodePng(shot);
      const effects = (await page.evaluate('window.mmorpgDebug.stage.atmosphere.effects')) as {
        shadows: boolean;
        shading: boolean;
      };
      expect(effects).toMatchObject({ shadows: true, shading: true });
      // Every object of the square stands in it: the statue, the lamp posts and the rest.
      const placed = (await page.evaluate('window.mmorpgDebug.placed')) as {
        placed: number;
        of: number;
      };
      expect(placed.of).toBeGreaterThan(20);
      expect(placed.placed).toBe(placed.of);
      expect(await page.evaluate('window.mmorpgDebug.objects.size')).toBe(placed.of);
      const atlas = (await page.evaluate(
        'Object.keys(window.mmorpgDebug.objects.atlas.objects)',
      )) as string[];
      expect(atlas).toEqual(expect.arrayContaining(['statue', 'lamp-post', 'lamp-post-twin']));
      // Walls four tiles high on ground 16 (town.ts).
      const EAVE_T = 16 + 128;
      const town = (x: number, y: number, z: number) => screen(page, x * TILE, y * TILE, z);
      // The blue hip right of the street: its west slope lit, its east slope in shade.
      const west = colour(img, await town(24.4, 11.5, EAVE_T + 19), 3);
      const east = colour(img, await town(26.6, 11.5, EAVE_T + 13), 3);
      expect(lum(east) / lum(west)).toBeLessThan(0.82);
      expect(west[2]).toBeGreaterThan(west[0]);
      // The slate gable over the timber house, its ridge running north: two slopes, two
      // shades, and its gable end at the front in timber.
      const gWest = colour(img, await town(12.6, 17, EAVE_T + 26), 3);
      const gEast = colour(img, await town(16.4, 17, EAVE_T + 26), 3);
      expect(lum(gEast) / lum(gWest)).toBeLessThan(0.82);
      const gable = colour(img, await town(14.5, 20, EAVE_T + 24), 3);
      expect(gable[0], `timber gable ${gable}`).toBeGreaterThan(gable[2] + 30);

      // Roofs cast sun shadows: with their casters hidden, the ground they shade lights up.
      await page.evaluate(`(() => {
        for (const m of window.mmorpgDebug.map.group.children)
          if (m.name.startsWith('roofs:')) for (const c of m.children) c.visible = false;
      })()`);
      await frames(page);
      const unroofed = decodePng(await page.screenshot());
      await writeFile(resolve(TMP, 'buildings-town-no-roof-shadows.png'), await page.screenshot());
      expect(brighter(img, unroofed, 8)).toBeGreaterThan(2000);
      await page.evaluate(`(() => {
        for (const m of window.mmorpgDebug.map.group.children)
          if (m.name.startsWith('roofs:')) for (const c of m.children) c.visible = true;
      })()`);

      // Lit windows glow at dusk with bloom (B2.17's emissive flag): warm, never white.
      const lit = await town(28.5, 8, 16 + 40);
      await page.evaluate(`window.mmorpgDebug.atmosphere({
        ...window.mmorpgDebug.town,
        sun: { ...window.mmorpgDebug.town.sun, elevation: 12, shading: 0.6 },
        glow: { bloom: 1.2 },
      })`);
      for (let i = 0; i < 4; i++) await frames(page);
      const dusk = decodePng(await page.screenshot());
      await writeFile(resolve(TMP, 'buildings-town-dusk.png'), await page.screenshot());
      const glow = colour(dusk, lit, 2);
      expect(glow[0], `lit window ${glow}`).toBeGreaterThan(glow[2] + 40);
      expect(Math.min(...glow), `lit window ${glow}`).toBeLessThan(215);
      expect(lum(glow)).toBeGreaterThan(lum(colour(img, lit, 2)) * 0.8);
      expect(errors).toEqual([]);
    },
  );

  it(
    'draws a room with tall walls whose tops are dark, and furniture on the floor',
    { timeout: 60_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${gameApp.url}?demo=interior`);
      await page
        .locator('#hud')
        .filter({ hasText: /[1-9]\d* draws/ })
        .waitFor({ state: 'attached', timeout: 30_000 });
      await page.evaluate("document.getElementById('ui').style.display = 'none'");
      await frames(page);
      const shot = await page.screenshot();
      await writeFile(resolve(TMP, 'buildings-interior.png'), shot);
      const img = decodePng(shot);
      // A side wall's top halfway up the room is near black (LPC interiors); the back wall's
      // face under it is the lit panelled wall, so the walls stand tall; the floor is lit wood.
      const top = colour(img, await screen(page, 0.5 * TILE, 5.5 * TILE, ROOM_WALL), 3);
      const wall = colour(img, await screen(page, 7.5 * TILE, TILE, ROOM_FLOOR + 48), 3);
      const floor = colour(img, await screen(page, 9.5 * TILE, 7.5 * TILE, ROOM_FLOOR), 3);
      expect(lum(top)).toBeLessThan(45);
      expect(lum(wall)).toBeGreaterThan(110);
      expect(lum(floor)).toBeGreaterThan(lum(top) * 1.8);
      // The back wall carries its skirting and moulding (a wall-layer stack): the face's
      // foot and top differ from its plain middle.
      const skirting = colour(img, await screen(page, 7.5 * TILE, TILE, ROOM_FLOOR + 6), 2);
      expect(distance(skirting, wall)).toBeGreaterThan(30);
      // The furniture stands on the floor, every piece at the floor's height.
      expect(
        await page.evaluate(
          'Object.keys(window.mmorpgDebug.objects.atlas.objects).includes("bookcase")',
        ),
      ).toBe(true);
      expect(await page.evaluate('window.mmorpgDebug.objects.size')).toBe(5);
      const heights = (await page.evaluate(`(() => {
        const s = window.mmorpgDebug.objects.sprites;
        const a = s.mesh.geometry.getAttribute('iPos');
        return Array.from({ length: s.size }, (_, i) => a.getZ(i));
      })()`)) as number[];
      expect(heights).toEqual([16, 16, 16, 16, 16]);
      expect(errors).toEqual([]);
    },
  );
});
