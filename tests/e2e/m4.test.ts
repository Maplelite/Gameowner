import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { STARTER_SPAWN } from '@mmorpg/sdk';
import { portals } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection, keepSidePanel3d } from '../support/editor.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'maya@example.com';
const PLAYER = 'mira@example.com';

beforeAll(async () => {
  await resetDatabase();
  // The game as `pnpm dev` runs it, seeded as a new game (pnpm db:seed) and published.
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  await signUp(ts, DESIGNER);
  await ts.server.executeCommand('accounts.role', { email: DESIGNER, role: 'publisher' });
  await signUp(ts, PLAYER);
  [browser, editorApp, gameApp] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startApp('client-web', ts.server.url()),
  ]);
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

/** The open map's view in the editor (the dev build's debug handle). */
const editorView = (page: Page) =>
  page.evaluate(
    () =>
      (
        globalThis as unknown as {
          mapEditorDebug: { view: { x: number; y: number; zoom: number } };
        }
      ).mapEditorDebug.view,
  );

/** Gives a portal in the open map's list its target and label; fields save when left. */
async function aimPortal(page: Page, id: number, target: [number, number, number], label: string) {
  const [map, x, y] = target;
  const field = (name: string) => page.getByLabel(`Portal ${id} ${name}`, { exact: true });
  await field('target map').fill(String(map));
  await field('target x').fill(String(x));
  await field('target y').fill(String(y));
  await field('label').fill(label);
  await field('target map').focus();
  await expect
    .poll(async () => (await ts.server.content.draft(portals, id))?.row, { timeout: 10_000 })
    .toMatchObject({ target_map: map, target_x: x, target_y: y, label });
}

describe('M4 acceptance (B4.8)', () => {
  it(
    'builds a map from scratch, links it, publishes, and a player walks in it',
    { timeout: 240_000 },
    async () => {
      const errors: string[] = [];
      const editor = await (
        await browser.newContext({ viewport: { width: 1400, height: 900 } })
      ).newPage();
      editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await keepSidePanel3d(editor);
      await editor.goto(editorApp.url);
      await logIn(editor, DESIGNER);

      // A new 20x16 meadow.
      await editor.getByRole('button', { name: 'Maps', exact: true }).click();
      await editor
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      await editor.getByLabel('Id', { exact: true }).fill('7');
      await editor.getByLabel('Name').fill('game.map.meadow');
      await editor.getByLabel('Width (tiles)').fill('20');
      await editor.getByLabel('Height (tiles)').fill('16');
      await editor.getByRole('button', { name: 'Create and open' }).click();
      const canvas = editor.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      let box = (await canvas.boundingBox())!;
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
        await editor.mouse.move(b.x, b.y, { steps: 16 });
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

      // Grass, a path across, flowers, a fence along the north, and the way back at the west end.
      await tile('grass');
      await tool('Fill');
      await click(0, 0);
      await tile('path');
      await tool('Brush');
      await drag([1, 8], [18, 8]);
      // Flowers go on the decoration layer, over the grass.
      await editor.getByLabel('Paint layer').selectOption('ground1');
      await tile('flowers');
      await drag([5, 11], [9, 11]);
      await editor.getByLabel('Paint layer').selectOption('ground0');
      await tool('Collision');
      await drag([0, 2], [19, 2]);
      await tool('Portal');
      await click(2, 8);
      await editor.locator('[data-portal]').waitFor();
      const back = Number(await editor.locator('[data-portal]').getAttribute('data-portal'));
      await aimPortal(
        editor,
        back,
        [1, STARTER_SPAWN.x + 120, STARTER_SPAWN.y],
        'game.portal.field',
      );
      await editor.getByRole('button', { name: 'Save' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Saved \d+ chunks\./ })
        .waitFor();
      await writeFile(resolve(dir, 'm4-editor-meadow.png'), await editor.screenshot());

      // On the starter field, a portal where new characters appear leads to the meadow.
      await editor.getByRole('button', { name: 'Back to maps' }).click();
      await editor.locator('[data-map-row="1"]').click();
      await canvas.waitFor({ timeout: 30_000 });
      await tool('Portal');
      box = (await canvas.boundingBox())!;
      const mini = (await editor.getByLabel('Minimap').boundingBox())!;
      await editor.mouse.click(mini.x + mini.width / 2, mini.y + mini.height / 2);
      await expect.poll(async () => (await editorView(editor)).x).toBeGreaterThan(500);
      const view = await editorView(editor);
      await editor.mouse.click(
        box.x + (STARTER_SPAWN.x + 4 - view.x) * view.zoom,
        box.y + (STARTER_SPAWN.y + 4 - view.y) * view.zoom,
      );
      const gate = editor.locator('[data-portal]');
      await gate.waitFor();
      const gateId = Number(await gate.getAttribute('data-portal'));
      const placed = (await ts.server.content.draft(portals, gateId))!.row;
      expect(Math.hypot(placed.x - STARTER_SPAWN.x, placed.y - STARTER_SPAWN.y)).toBeLessThan(
        placed.radius,
      );
      await aimPortal(editor, gateId, [7, 300, 272], 'game.portal.meadow');

      // Text for the new keys, then publish.
      await openSection(editor, 'Text');
      await editor.getByLabel('Missing only').check();
      for (const [key, text] of [
        ['game.map.meadow', 'Meadow'],
        ['game.portal.meadow', 'To the meadow'],
        ['game.portal.field', 'Back to the field'],
      ] as const) {
        const input = editor.getByLabel(`Text of ${key}`, { exact: true });
        await input.fill(text);
        await input.press('Enter');
        await editor
          .getByRole('status')
          .filter({ hasText: `Saved ${key} (en)` })
          .waitFor();
      }
      await editor.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await editor.getByLabel('Publish note').fill('the meadow');
      await editor.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Published version \d+/ })
        .waitFor();

      // A player walks from the field into the meadow, across it, and back.
      const game = await (
        await browser.newContext({ viewport: { width: 960, height: 600 } })
      ).newPage();
      game.on('pageerror', (e) => errors.push(`game: ${e.message}`));
      await game.goto(`${gameApp.url}`);
      await game
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await logIn(game, PLAYER);
      await game.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await game.locator('.slot-empty').first().click();
      await game.getByLabel('New character name').fill('Mira');
      await game.getByRole('button', { name: 'Create', exact: true }).click();
      await game
        .locator('.character[data-name="Mira"]')
        .getByRole('button', { name: 'Play' })
        .click();
      const hud = game.locator('#world');
      await hud.waitFor({ timeout: 30_000 });
      const use = game.getByRole('button', { name: 'Use portal' });
      await expect.poll(() => use.textContent(), { timeout: 10_000 }).toContain('To the meadow');
      await use.click();
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 10_000 }).toBe('7');

      const self = () =>
        game.evaluate(
          () =>
            (
              globalThis as unknown as {
                mmorpgDebug: { world: { net?: { self(): { x: number } | undefined } } };
              }
            ).mmorpgDebug.world.net?.self()?.x ?? 0,
        );
      await expect.poll(self).toBe(300);
      await game.keyboard.down('ArrowLeft');
      // The button shows only while the player stands by the portal (x 56 to 104), a third of
      // a second of walking: stop there, polled often, then read it.
      await expect.poll(self, { timeout: 10_000, interval: 20 }).toBeLessThan(102);
      await game.keyboard.up('ArrowLeft');
      await expect
        .poll(() => use.textContent(), { timeout: 10_000 })
        .toContain('Back to the field');
      expect(await self()).toBeLessThan(110);
      await game.waitForTimeout(300);
      await writeFile(resolve(dir, 'm4-meadow.png'), await game.screenshot());
      await game.keyboard.press('e');
      await expect.poll(() => hud.getAttribute('data-map'), { timeout: 10_000 }).toBe('1');
      expect(errors).toEqual([]);
    },
  );
});
