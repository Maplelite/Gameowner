import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { objectSets } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const art = (p: string) => resolve(root, 'packages/client-web/public/assets', p);
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'olive@example.com';
const PLAYER = 'pip@example.com';

beforeAll(async () => {
  await resetDatabase();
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

describe('object creator', () => {
  it(
    'makes an object from two sources and a quick publish shows it in the game',
    { timeout: 240_000 },
    async () => {
      const errors: string[] = [];
      const editor = await (
        await browser.newContext({ viewport: { width: 1400, height: 1000 } })
      ).newPage();
      editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await editor.goto(editorApp.url);
      await logIn(editor, DESIGNER);

      // Nothing changed yet: the top-bar button is greyed out.
      const quick = editor.getByRole('button', { name: 'Publish to live game' });
      await expect(quick.isDisabled()).resolves.toBe(true);

      // Two source images in the library.
      await editor.getByRole('button', { name: 'Assets', exact: true }).click();
      await editor
        .getByLabel(/^Files/)
        .setInputFiles([art('lpc-tiles/demo.png'), art('lpc-objects/demo-objects.png')]);
      await editor.getByRole('status').filter({ hasText: 'Uploaded 2 files' }).waitFor();

      await editor.getByRole('button', { name: 'Object creator', exact: true }).click();
      await editor.getByLabel('Name', { exact: true }).fill('Mixed bush');
      const grid = editor.getByTestId('object-grid');
      const source = editor.getByTestId('source-image');
      const pick = async (name: string, bx: number, by: number, cell: string) => {
        await editor.locator(`[data-source-name="${name}"] button`).click();
        await source.click({ position: { x: bx * 32 + 16, y: by * 32 + 16 } });
        await grid.locator(`[data-cell="${cell}"]`).click();
      };
      await pick('demo', 0, 0, '0,0');
      await pick('demo', 1, 0, '1,0');
      await pick('demo-objects', 0, 0, '0,1');
      await pick('demo-objects', 1, 0, '1,1');
      await expect(grid.locator('[data-filled="true"]').count()).resolves.toBe(4);
      // Move a block by dragging, erase one, undo the erase.
      await grid.locator('[data-cell="1,1"]').dragTo(grid.locator('[data-cell="1,0"]'));
      await expect(grid.locator('[data-cell="1,1"]').getAttribute('data-filled')).resolves.toBe(
        'false',
      );
      await editor.getByRole('button', { name: 'Eraser' }).click();
      await grid.locator('[data-cell="0,0"]').click();
      await editor.getByRole('button', { name: 'Undo' }).click();
      await expect(grid.locator('[data-cell="0,0"]').getAttribute('data-filled')).resolves.toBe(
        'true',
      );
      await editor.getByRole('button', { name: 'Eraser' }).click();
      await pick('demo-objects', 1, 0, '1,1');
      await editor.getByRole('button', { name: 'Save object' }).click();
      await editor.getByRole('status').filter({ hasText: 'Saved Mixed bush' }).waitFor();
      await editor.locator('[data-made="made-mixed-bush"]').waitFor();

      const [set] = (await ts.server.content.drafts(objectSets)).map((r) => r.row);
      expect(set).toMatchObject({ key: 'made-mixed-bush', width: 64, height: 64 });
      expect(set!.objects[0]).toMatchObject({ foot: { x: 32, y: 64 }, sprite: { w: 64, h: 64 } });
      expect(set!.composition!.cells).toHaveLength(4);
      expect(new Set(set!.composition!.cells.map((c) => c.source)).size).toBe(2);

      // In the map editor palette; place it.
      await editor.getByRole('button', { name: 'Maps', exact: true }).click();
      await editor.locator('[data-map-row="1"]').click();
      const canvas = editor.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      await editor
        .getByRole('listbox', { name: 'Objects' })
        .getByRole('option', { name: 'Mixed bush' })
        .click();
      const mini = (await editor.getByLabel('Minimap').boundingBox())!;
      await editor.mouse.click(mini.x + mini.width / 2, mini.y + mini.height / 2);
      const box = (await canvas.boundingBox())!;
      await editor.mouse.click(box.x + box.width / 2 + 64, box.y + box.height / 2);
      await editor.locator('[data-object="made-mixed-bush"]').waitFor();
      await editor.locator('.map-editor[data-unsaved="false"]').waitFor();

      // The top-bar button: confirm, publish, players see it.
      await expect(quick.isDisabled()).resolves.toBe(false);
      await quick.click();
      await editor.getByRole('dialog', { name: 'Publish to live game' }).waitFor();
      await editor.getByRole('button', { name: 'Confirm publish' }).click();
      await editor
        .getByRole('status')
        .filter({ hasText: /Published: players see it now \(version \d+\)/ })
        .waitFor();
      await editor.getByRole('button', { name: 'Undo this publish' }).waitFor();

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
      await game.getByLabel('New character name').fill('Pip');
      await game.getByRole('button', { name: 'Create', exact: true }).click();
      await game
        .locator('.character[data-name="Pip"]')
        .getByRole('button', { name: 'Play' })
        .click();
      await game.locator('#world[data-character="Pip"]').waitFor({ timeout: 30_000 });
      await expect
        .poll(() =>
          game.evaluate(
            () =>
              (globalThis as unknown as { mmorpgDebug: { world: { objectCount: number } } })
                .mmorpgDebug.world.objectCount,
          ),
        )
        .toBe(1);
      expect(errors).toEqual([]);

      // Delete is refused while a map uses the object.
      await editor.getByRole('button', { name: 'Object creator', exact: true }).click();
      await editor
        .locator('[data-made="made-mixed-bush"]')
        .getByRole('button', { name: 'Delete' })
        .click();
      await editor.getByRole('alert').filter({ hasText: 'Can not delete' }).waitFor();
    },
  );
});
