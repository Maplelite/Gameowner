import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { decodeChunks, STARTER_TILES as T, type LayerName } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import editor from '@mmorpg/module-editor';
import world, { mapChunks } from '@mmorpg/module-core-world';
import p2d from '@mmorpg/module-p2d';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { keepSidePanel3d } from '../support/editor.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'mara@example.com';

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([accounts, p2d, world, editor]);
  await ts.server.start();
  await signUp(ts, EMAIL);
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'designer' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

/** Every layer of the map open in the page, from the dev build's debug handle. */
const snapshot = (page: Page) =>
  page.evaluate(() => {
    const doc = (
      globalThis as unknown as {
        mapEditorDebug: {
          doc: {
            grid: {
              tiles: Record<string, Uint16Array>;
              height: Uint8Array;
              ramp: Uint8Array;
              region: Uint16Array;
              collision: Uint8Array;
            };
            changedChunks(): unknown[];
          };
        };
      }
    ).mapEditorDebug.doc;
    const g = doc.grid;
    return {
      layers: {
        ...Object.fromEntries(Object.entries(g.tiles).map(([k, v]) => [k, Array.from(v)])),
        height: Array.from(g.height),
        ramp: Array.from(g.ramp),
        region: Array.from(g.region),
        collision: Array.from(g.collision),
      } as Record<string, number[]>,
      unsaved: doc.changedChunks().length,
    };
  });

describe('map editor (B4.4)', () => {
  it(
    'builds a map from scratch, saves it, and reloads it unchanged',
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await keepSidePanel3d(page);
      await page.goto(app.url);
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: 'Maps', exact: true }).click();

      // A new 20x16 map, opened in the editor under its edit lock.
      await page
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      await page.getByLabel('Id', { exact: true }).fill('5');
      await page.getByLabel('Name').fill('Test field');
      await page.getByLabel('Width (tiles)').fill('20');
      await page.getByLabel('Height (tiles)').fill('16');
      await page.getByRole('button', { name: 'Create and open' }).click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const box = (await canvas.boundingBox())!;
      // The view starts one tile in from the map's corner, at 32 screen pixels per tile.
      const at = (tx: number, ty: number) => ({
        x: box.x + (tx + 1) * 32 + 16,
        y: box.y + (ty + 1) * 32 + 16,
      });
      const click = async (tx: number, ty: number) => {
        const p = at(tx, ty);
        await page.mouse.click(p.x, p.y);
      };
      const drag = async (from: [number, number], to: [number, number]) => {
        const a = at(...from);
        const b = at(...to);
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 12 });
        await page.mouse.up();
      };
      const tool = (name: string) =>
        page
          .getByRole('radiogroup', { name: 'Tool' })
          .getByRole('radio', { name, exact: true })
          .click();
      const tile = (name: string) =>
        page
          .getByRole('listbox', { name: 'Tiles' })
          .getByRole('option', { name, exact: true })
          .click();

      // Grass everywhere, a path across, a pond with a sandy shore.
      await tile('grass');
      await tool('Fill');
      await click(0, 0);
      await tile('path');
      await tool('Brush');
      await drag([2, 5], [10, 5]);
      await tile('water');
      await tool('Autotile');
      await click(14, 10);
      // A raised platform with a ramp, a wall, a region and a portal.
      await tool('Height');
      await page.getByLabel('Height mode').selectOption('set');
      await page.getByLabel('Height amount').fill('64');
      await page.getByLabel('Brush size').selectOption('3');
      await click(5, 10);
      await tool('Ramp');
      await page.getByLabel('Brush size').selectOption('1');
      await click(5, 12);
      await tool('Collision');
      await click(3, 3);
      await page.getByRole('button', { name: 'New region' }).click();
      await expect.poll(() => page.getByRole('radio', { name: /Region 1/ }).isChecked()).toBe(true);
      await click(8, 8);
      await tool('Portal');
      await click(12, 3);
      await page.locator('[data-portal]').waitFor();

      let s = await snapshot(page);
      const ix = (tx: number, ty: number) => ty * 20 + tx;
      expect(s.layers.ground0![ix(0, 0)]).toBe(T.grass);
      expect(s.layers.ground0![ix(6, 5)]).toBe(T.path);
      expect(s.layers.ground0![ix(14, 10)]).toBe(T.water);
      expect(s.layers.ground0![ix(15, 11)]).toBe(T.sand);
      expect(s.layers.height![ix(4, 9)]).toBe(64);
      expect(s.layers.ramp![ix(5, 12)]).toBe(1);
      expect(s.layers.region![ix(8, 8)]).toBe(1);
      // Tile (3, 3) holds cells 6-7 across and down; the click at its centre is cell (7, 7).
      expect(s.layers.collision![7 * 40 + 7]).toBe(1);
      expect(s.layers.collision![6 * 40 + 6]).toBe(0);

      // Undo takes back the last stroke, redo brings it back.
      await tool('Brush');
      await tile('flowers');
      await click(1, 14);
      expect((await snapshot(page)).layers.ground0![ix(1, 14)]).toBe(T.flowers);
      await page.getByRole('button', { name: 'Undo' }).click();
      expect((await snapshot(page)).layers.ground0![ix(1, 14)]).toBe(T.grass);
      await page.getByRole('button', { name: 'Redo' }).click();
      expect((await snapshot(page)).layers.ground0![ix(1, 14)]).toBe(T.flowers);

      // Copy the pond and paste it at the pointer.
      await tool('Select');
      await drag([13, 9], [15, 11]);
      await page.getByRole('button', { name: 'Copy' }).click();
      const target = at(2, 12);
      await page.mouse.move(target.x, target.y);
      await page.keyboard.press('Control+v');
      await expect
        .poll(async () => (await snapshot(page)).layers.ground0![ix(3, 13)])
        .toBe(T.water);
      s = await snapshot(page);
      expect(s.layers.ground0![ix(2, 12)]).toBe(T.sand);

      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page
        .getByRole('status')
        .filter({ hasText: /Saved \d+ chunks\./ })
        .waitFor();
      const before = await snapshot(page);
      expect(before.unsaved).toBe(0);
      const dir = resolve(root, 'tests/.tmp');
      await mkdir(dir, { recursive: true });
      await writeFile(resolve(dir, 'map-editor.png'), await page.screenshot());

      // The server holds the same map.
      const rows = (await ts.server.content.drafts(mapChunks)).filter((r) => r.row.map === 5);
      const stored = decodeChunks(
        { width: 20, height: 16, tileSize: 32 },
        rows.map((r) => ({ ...r.row, layer: r.row.layer as LayerName })),
      );
      expect(Array.from(stored.tiles.ground0)).toEqual(before.layers.ground0);
      expect(Array.from(stored.collision)).toEqual(before.layers.collision);

      // Reloaded, it is unchanged and has nothing to save.
      await page.reload();
      await page.getByRole('button', { name: 'Maps', exact: true }).click();
      await page.locator('[data-map-row="5"]').click();
      await canvas.waitFor();
      await expect.poll(async () => (await snapshot(page)).layers).toEqual(before.layers);
      expect((await snapshot(page)).unsaved).toBe(0);
      await page
        .locator('.map-statusbar [data-status="saved"]')
        .getByText(/^All changes saved/)
        .waitFor();
      expect(errors).toEqual([]);
    },
  );
});
