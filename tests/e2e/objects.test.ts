import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { mapObjects, objectSets } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { keepSidePanel3d } from '../support/editor.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const atlas = resolve(root, 'packages/client-web/public/assets/lpc-objects/demo-objects');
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

describe('object sets and placement (B4.5b)', () => {
  it('a tree placed in the map editor stands in the game', { timeout: 180_000 }, async () => {
    const errors: string[] = [];
    const editor = await (
      await browser.newContext({ viewport: { width: 1400, height: 860 } })
    ).newPage();
    editor.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
    await keepSidePanel3d(editor);
    await editor.goto(editorApp.url);
    await logIn(editor, DESIGNER);

    // Import the demo object atlas (B2.13's trees and props) as an object set.
    await editor.getByRole('button', { name: 'Assets', exact: true }).click();
    await editor.getByLabel('Atlas image').setInputFiles(`${atlas}.png`);
    await editor.getByLabel('Atlas JSON').setInputFiles(`${atlas}.json`);
    await editor.getByRole('button', { name: 'Import atlas' }).click();
    await editor
      .getByRole('status')
      .filter({ hasText: /Imported \d+ objects as demo-objects/ })
      .waitFor();
    // What glows comes with it (B2.17): the lamp's head, its pool of light and its beam.
    const art = JSON.parse(await readFile(`${atlas}.json`, 'utf8')) as {
      objects: Record<string, Record<string, unknown>>;
    };
    const twin = art.objects['lamp-post-twin']!;
    const [set] = (await ts.server.content.drafts(objectSets)).map((r) => r.row);
    expect(set!.objects.find((o) => o.id === 'lamp-post-twin')).toMatchObject({
      glow: twin.glow,
      light: twin.light,
      shaft: twin.shaft,
    });
    expect(set!.objects.find((o) => o.id === 'oak')).toMatchObject({ glow: null, light: null });

    // Place an oak just east of where new characters appear on the starter field.
    await editor.getByRole('button', { name: 'Maps', exact: true }).click();
    await editor.locator('[data-map-row="1"]').click();
    const canvas = editor.getByTestId('map-canvas');
    await canvas.waitFor({ timeout: 30_000 });
    await editor
      .getByRole('listbox', { name: 'Objects' })
      .getByRole('option', { name: 'Oak' })
      .click();
    // Centre the view on the middle of the map through the minimap.
    const mini = (await editor.getByLabel('Minimap').boundingBox())!;
    await editor.mouse.click(mini.x + mini.width / 2, mini.y + mini.height / 2);
    const box = (await canvas.boundingBox())!;
    await editor.mouse.click(box.x + box.width / 2 + 64, box.y + box.height / 2);
    await editor.locator('[data-object="oak"]').waitFor();
    const [oak] = (await ts.server.content.drafts(mapObjects)).map((r) => r.row);
    expect(oak).toMatchObject({ map: 1, set: 'demo-objects', object: 'oak' });
    expect(Math.abs(oak!.x - 1088)).toBeLessThan(40);
    expect(Math.abs(oak!.y - 768)).toBeLessThan(40);
    const dir = resolve(root, 'tests/.tmp');
    await mkdir(dir, { recursive: true });
    await writeFile(resolve(dir, 'objects-editor.png'), await editor.screenshot());

    // Publish, then play.
    await editor.getByRole('button', { name: 'Publish', exact: true }).first().click();
    await editor.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
    await editor
      .getByRole('status')
      .filter({ hasText: /Published version \d+/ })
      .waitFor();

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
    await game.locator('.character[data-name="Pip"]').getByRole('button', { name: 'Play' }).click();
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
    await game.waitForTimeout(500);
    await writeFile(resolve(dir, 'objects-game.png'), await game.screenshot());
    expect(errors).toEqual([]);
  });
});
