import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import accounts from '@mmorpg/module-accounts';
import editor from '@mmorpg/module-editor';
import world, { maps, tilesets } from '@mmorpg/module-core-world';
import p2d from '@mmorpg/module-p2d';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'tess@example.com';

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

describe('tileset importer (B4.5)', () => {
  it(
    'turns a PNG into a tileset with collision and height flags',
    { timeout: 120_000 },
    async () => {
      // The game's LPC tiles (B2.11): 8x8 cells of 32 pixels, the stone wall at tile 14.
      await mkdir(dir, { recursive: true });
      const file = resolve(dir, 'meadow.png');
      await copyFile(
        resolve(import.meta.dirname, '../../packages/client-web/public/assets/lpc-tiles/demo.png'),
        file,
      );

      const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(app.url);
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: 'Assets', exact: true }).click();

      // Upload, then make a tileset of it.
      await page.getByLabel('Tags for these files').fill('tiles');
      await page.getByLabel(/^Files/).setInputFiles(file);
      await page.getByRole('status').filter({ hasText: 'Uploaded 1 file.' }).waitFor();
      const card = page.locator('[data-asset="meadow"]');
      // The preview really loads from the server's asset store.
      await expect
        .poll(() =>
          card
            .getByRole('img')
            .evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth),
        )
        .toBe(256);
      await card.getByRole('button', { name: 'Make tileset' }).click();
      await page.locator('[data-tileset="meadow"]').waitFor();
      await expect.poll(() => page.getByText('8 × 8 = 64 tiles').count()).toBe(1);

      await page.getByRole('gridcell', { name: 'Tile 14' }).click();
      await page.getByLabel('Tile name').fill('stone');
      await page.getByLabel('Solid (blocks movement)').check();
      await page.getByLabel('Tile height').fill('48');
      await expect
        .poll(() => page.getByRole('gridcell', { name: 'Tile 14' }).textContent())
        .toBe('SH48');
      // The lit window (tile 22) glows on maps with bloom (B2.17).
      await page.getByRole('gridcell', { name: 'Tile 22' }).click();
      await page.getByLabel('Tile glow').fill('1.5');
      await expect
        .poll(() => page.getByRole('gridcell', { name: 'Tile 22' }).textContent())
        .toBe('G');
      await page.getByRole('button', { name: 'Save tileset' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved tileset meadow' }).waitFor();

      const [saved] = await ts.server.content.drafts(tilesets);
      expect(saved!.row).toMatchObject({ key: 'meadow', columns: 8, rows: 8, cell_px: 32 });
      expect(saved!.row.tiles).toEqual([
        expect.objectContaining({ id: 14, name: 'stone', solid: true, height: 48, ramp: false }),
        expect.objectContaining({ id: 22, solid: false, emissive: 1.5 }),
      ]);

      // Painting the stone in the map editor blocks its cells and raises the ground.
      await ts.server.content.saveDraft(
        maps,
        maps.schema.parse({ id: 3, name: 'Meadow', width: 12, height: 10 }),
        { author: 'test' },
      );
      await page.getByRole('button', { name: 'Maps', exact: true }).click();
      await page.locator('[data-map-row="3"]').click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      await page
        .getByRole('tablist', { name: 'Tilesets' })
        .getByRole('tab', { name: 'meadow' })
        .click();
      await page
        .getByRole('listbox', { name: 'Tiles' })
        .getByRole('option', { name: 'stone', exact: true })
        .click();
      await page
        .getByRole('radiogroup', { name: 'Tool' })
        .getByRole('radio', { name: 'Brush', exact: true })
        .click();
      const box = (await canvas.boundingBox())!;
      await page.mouse.click(box.x + 5 * 32 + 16, box.y + 5 * 32 + 16); // tile (4, 4)
      const cell = await page.evaluate(() => {
        const g = (
          globalThis as unknown as {
            mapEditorDebug: {
              doc: {
                grid: {
                  tile(l: string, x: number, y: number): number;
                  heightAt(x: number, y: number): number;
                  solidCell(x: number, y: number): boolean;
                };
              };
            };
          }
        ).mapEditorDebug.doc.grid;
        return {
          tile: g.tile('ground0', 4, 4),
          height: g.heightAt(4, 4),
          solid: [g.solidCell(8, 8), g.solidCell(9, 9)],
          open: g.solidCell(10, 10),
        };
      });
      expect(cell).toEqual({ tile: (1 << 12) | 14, height: 48, solid: [true, true], open: false });
      // The map now lists the tileset after the starter one, and tile ids say which is which.
      const [map] = (await ts.server.content.drafts(maps)).filter((m) => m.row.id === 3);
      expect(map!.row.tilesets).toEqual(['', 'meadow']);
      await writeFile(resolve(dir, 'tileset.png'), await page.screenshot());

      // The map's atmosphere (B2.17) is edited in its generated form: no hand-written UI.
      const field = (path: string) => page.locator(`[id="field-${path}"]`);
      await openSection(page, 'Content');
      await page
        .getByRole('navigation', { name: 'Content types' })
        .getByRole('button', { name: /^map( ?lock)?$/ })
        .click();
      await page.locator('tr[data-key="3"]').click();
      await field('atmosphere.fog.density').fill('0.4');
      await field('atmosphere.fog.color').fill('#c8d0d8');
      await field('atmosphere.sun.shadows').fill('0.5');
      await field('atmosphere.particles').getByRole('button', { name: 'Add' }).click();
      await field('atmosphere.particles.0.kind').selectOption('fireflies');
      await field('atmosphere.particles.0.count').fill('25');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      // A map is edited under its lock; the map editor may have let it go.
      const lock = page.getByRole('button', { name: 'Take the lock and save' });
      const done = page.getByRole('status').filter({ hasText: /Saved \(revision \d+\)/ });
      await done.or(lock).first().waitFor();
      if (await lock.isVisible()) await lock.click();
      await done.waitFor();
      const [atmospheric] = (await ts.server.content.drafts(maps)).filter((m) => m.row.id === 3);
      expect(atmospheric!.row.atmosphere).toMatchObject({
        fog: { density: 0.4, color: '#c8d0d8', start: 4 },
        sun: { shadows: 0.5, azimuth: 215 },
        particles: [{ kind: 'fireflies', count: 25, region: 0 }],
      });
      expect(errors).toEqual([]);
    },
  );
});
