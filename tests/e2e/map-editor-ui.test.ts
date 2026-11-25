import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { keepSidePanel3d } from '../support/editor.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The map editor's screen: toolbar labels and tips, status bar, help, and the list of placed
 * things with click to select.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'ina@example.com';
const LOOK = [
  'body=lpc.male.body@body.olive',
  'head=lpc.male.heads_human_male@body.olive',
  'hair_front=lpc.male.hair_plain@hair.blonde',
  'torso=lpc.male.torso_clothes_longsleeve@cloth.purple',
  'legs=lpc.male.legs_pants@cloth.brown',
  'feet=lpc.male.feet_shoes_basic@cloth.leather',
].join(' ');

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled));
  await ts.server.start();
  await ts.server.seed();
  await signUp(ts, EMAIL);
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: EMAIL, role });
  }
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

describe('map editor screen', () => {
  it(
    'shows labelled tools, a status bar and a list of placed things',
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await keepSidePanel3d(page);
      await page.goto(app.url);
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await page.getByRole('button', { name: 'Maps', exact: true }).click();
      await page
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      await page.getByLabel('Id', { exact: true }).fill('70');
      await page.getByLabel('Name').fill('Screen test');
      await page.getByLabel('Width (tiles)').fill('30');
      await page.getByLabel('Height (tiles)').fill('20');
      await page.getByRole('button', { name: 'Create and open' }).click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const box = (await canvas.boundingBox())!;
      const at = (tx: number, ty: number) => ({
        x: box.x + (tx + 1) * 32 + 16,
        y: box.y + (ty + 1) * 32 + 16,
      });

      // The first-time guide shows, and "?" brings it back after it is dismissed.
      const guide = page.getByRole('region', { name: 'How to use the map editor' });
      await guide.waitFor();
      await guide.getByRole('button', { name: 'Got it' }).click();
      await expect.poll(() => guide.count()).toBe(0);
      await page.getByRole('button', { name: 'Map editor help', exact: true }).click();
      await guide.waitFor();

      // Every tool has a name, a key and a one-sentence tip.
      const brush = page.getByRole('radio', { name: 'Brush', exact: true });
      expect(await brush.getAttribute('title')).toMatch(/^Paints the chosen tile/);
      expect(await brush.locator('kbd').textContent()).toBe('B');
      expect(await brush.getAttribute('aria-checked')).toBe('true');
      const radios = page.getByRole('radiogroup', { name: 'Tool' }).getByRole('radio');
      expect(await radios.count()).toBe(24);
      for (const r of await radios.all()) {
        expect((await r.getAttribute('title'))!.length).toBeGreaterThan(15);
        expect((await r.locator('.tool-name').textContent())!.length).toBeGreaterThan(0);
        expect((await r.locator('kbd').textContent())!.length).toBe(1);
      }
      await page.keyboard.press('n');
      expect(
        await page.getByRole('radio', { name: 'NPC', exact: true }).getAttribute('aria-checked'),
      ).toBe('true');

      // The status bar follows the pointer in tiles.
      const status = page.locator('footer.map-statusbar');
      expect(await status.locator('[data-status="tool"]').textContent()).toBe('NPC');
      await page.mouse.move(at(12, 7).x, at(12, 7).y);
      await expect
        .poll(() => status.locator('[data-status="coords"]').textContent())
        .toBe('x 12, y 7');
      expect(await status.locator('[data-status="map"]').textContent()).toContain(
        'Screen test · 30×20 tiles',
      );

      // A tile search narrows the palette; the picked tile is shown large with its name.
      await page.getByLabel('Search tiles').fill('gra');
      const tiles = page.getByRole('listbox', { name: 'Tiles' }).getByRole('option');
      expect(await tiles.count()).toBeGreaterThan(0);
      await tiles.first().click();
      expect((await page.getByTestId('picked-tile-name').textContent())!.toLowerCase()).toContain(
        'gra',
      );
      await page.getByLabel('Search tiles').fill('');
      expect(await tiles.first().locator('canvas').getAttribute('width')).toBe('40');

      // An NPC is placed; the list gives its kind, name and tile.
      await page.getByLabel('New NPC name').fill('Greeter');
      await page.getByLabel('New NPC sprite').fill(LOOK);
      await page.getByRole('button', { name: 'Make NPC' }).click();
      const choice = page
        .getByRole('listbox', { name: 'NPCs' })
        .getByRole('option', { name: 'Greeter' });
      await expect.poll(() => choice.count()).toBe(1);
      await choice.click();
      await page.mouse.click(at(12, 7).x, at(12, 7).y);
      const row = page.locator('li[data-thing="NPC"]');
      await row.waitFor();
      expect(await row.locator('.thing-kind').textContent()).toBe('NPC');
      expect(await row.locator('.thing-name').textContent()).toContain('Greeter');
      expect(await row.locator('.thing-pos').textContent()).toBe('x 12, y 7');
      expect(await status.locator('[data-status="saved"]').textContent()).toBe(
        'All changes saved as a draft: players do not see it yet',
      );

      // Filtering by kind hides it; clicking the row selects it and centres the canvas on it.
      await page.getByLabel('Filter by kind').selectOption('Event');
      await expect.poll(() => row.count()).toBe(0);
      await page.getByLabel('Filter by kind').selectOption('NPC');
      await row.waitFor();
      await row.locator('.thing-main').click();
      await expect.poll(() => row.getAttribute('class')).toContain('selected');
      const view = () =>
        page.evaluate(
          () =>
            (
              globalThis as unknown as {
                mapEditorDebug: { view: { x: number; y: number; zoom: number } };
              }
            ).mapEditorDebug.view,
        );
      // The NPC stands at the centre of tile 12,7: 12.5 x 32 = 400, 7.5 x 32 = 240 pixels.
      await expect
        .poll(async () => {
          const v = await view();
          const now = (await canvas.boundingBox())!;
          return [
            Math.round(v.x + now.width / 2 / v.zoom),
            Math.round(v.y + now.height / 2 / v.zoom),
          ];
        })
        .toEqual([400, 240]);

      // Unsaved paint shows in the status bar and Save clears it with a plain message.
      await page.keyboard.press('b');
      await page.mouse.click(at(3, 3).x, at(3, 3).y);
      await expect
        .poll(() => status.locator('[data-status="saved"]').textContent())
        .toBe('Unsaved changes');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page
        .getByRole('status')
        .filter({ hasText: 'Saved as a draft: players do not see it yet.' })
        .waitFor();

      // The ? key lists the shortcuts.
      await page.keyboard.press('?');
      await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor();
      expect(errors).toEqual([]);
      await page.close();
    },
  );
});
