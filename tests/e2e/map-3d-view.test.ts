import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The map editor's 3D view: beside the map (default), in the side panel, or off; a draggable
 * divider; a resizable side panel with collapsible sections; the 2D canvas still paints true.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'ina@example.com';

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

const TMP = resolve(import.meta.dirname, '../.tmp');

const layerCells = (page: Page) =>
  page.evaluate(() => {
    const doc = (
      globalThis as unknown as {
        mapEditorDebug: { doc: { grid: { tiles: Record<string, Uint16Array> } } };
      }
    ).mapEditorDebug.doc;
    return Object.fromEntries(Object.entries(doc.grid.tiles).map(([k, v]) => [k, Array.from(v)]));
  });

describe('map editor 3D view', () => {
  it(
    'puts the 3D view beside the map, in the side panel, or off',
    { timeout: 240_000 },
    async () => {
      await mkdir(TMP, { recursive: true });
      const page = await browser.newPage({
        viewport: { width: 1400, height: 900 },
        deviceScaleFactor: 1,
      });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(app.url);
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await openSection(page, 'Maps');
      await page
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      await page.getByLabel('Id', { exact: true }).fill('71');
      await page.getByLabel('Name').fill('Three D');
      await page.getByLabel('Width (tiles)').fill('30');
      await page.getByLabel('Height (tiles)').fill('20');
      await page.getByRole('button', { name: 'Create and open' }).click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const guide = page.getByRole('region', { name: 'How to use the map editor' });
      if (await guide.count()) await guide.getByRole('button', { name: 'Got it' }).click();

      const group = page.getByRole('radiogroup', { name: '3D view' });
      const three = page.getByLabel('3D preview');
      const shot = (name: string) => page.screenshot({ path: resolve(TMP, `3d-view-${name}.png`) });

      // Beside the map by default: visible without scrolling, wide, to the right of the 2D canvas.
      expect(
        await group.getByRole('radio', { name: 'Beside the map' }).getAttribute('aria-checked'),
      ).toBe('true');
      await three.waitFor();
      const vp = page.viewportSize()!;
      const box3 = (await three.boundingBox())!;
      // The centre is 630px wide at 1400: the 3D view takes 58% of it (365), more than the map.
      expect(box3.width).toBeGreaterThanOrEqual(350);
      expect(box3.y + box3.height).toBeLessThanOrEqual(vp.height);
      const box2 = (await canvas.boundingBox())!;
      expect(box2.width).toBeGreaterThanOrEqual(240);
      expect(box3.width).toBeGreaterThan(box2.width);
      expect(box3.x).toBeGreaterThanOrEqual(box2.x + box2.width - 1);

      // Painting in the narrower 2D canvas lands on the right tile.
      const at = (tx: number, ty: number) => ({
        x: box2.x + (tx + 1) * 32 + 16,
        y: box2.y + (ty + 1) * 32 + 16,
      });
      const before = await layerCells(page);
      await page.getByLabel('Search tiles').fill('gra');
      await page.getByRole('listbox', { name: 'Tiles' }).getByRole('option').first().click();
      await page.keyboard.press('b');
      await page.mouse.click(at(5, 4).x, at(5, 4).y);
      const after = await layerCells(page);
      const changed: number[] = [];
      for (const [k, v] of Object.entries(after)) {
        v.forEach((n, i) => {
          if (n !== before[k]![i]) changed.push(i);
        });
      }
      expect(changed.length).toBeGreaterThan(0);
      expect(new Set(changed)).toEqual(new Set([4 * 30 + 5]));
      await shot('beside-1400x900');

      // Dragging the divider changes the 3D width; the keyboard moves it too.
      const divider = page.getByRole('separator', { name: 'Resize the 3D view' });
      const d = (await divider.boundingBox())!;
      await page.mouse.move(d.x + d.width / 2, d.y + 100);
      await page.mouse.down();
      await page.mouse.move(d.x + d.width / 2 + 100, d.y + 100, { steps: 8 });
      await page.mouse.up();
      const wider = (await three.boundingBox())!;
      expect(wider.width).toBeLessThan(box3.width - 60);
      await divider.focus();
      await page.keyboard.press('ArrowLeft');
      await expect
        .poll(async () => (await three.boundingBox())!.width)
        .toBeGreaterThan(wider.width + 10);
      // The 2D canvas keeps painting true at its new width.
      const nowBox = (await canvas.boundingBox())!;
      expect(nowBox.x).toBe(box2.x);

      // The side panel resizes by its left edge and its sections collapse.
      const side = page.locator('aside.map-side');
      const w0 = (await side.boundingBox())!.width;
      const edge = page.getByRole('separator', { name: 'Resize the side panel' });
      const e = (await edge.boundingBox())!;
      await page.mouse.move(e.x + e.width / 2, e.y + 200);
      await page.mouse.down();
      await page.mouse.move(e.x + e.width / 2 - 100, e.y + 200, { steps: 6 });
      await page.mouse.up();
      expect((await side.boundingBox())!.width).toBeGreaterThan(w0 + 80);
      const things = page.getByRole('button', { name: 'On this map' });
      expect(await things.getAttribute('aria-expanded')).toBe('true');
      await things.click();
      expect(await things.getAttribute('aria-expanded')).toBe('false');
      expect(await page.getByLabel('Filter by kind').count()).toBe(0);
      await things.click();

      // The overlay bar: follow the pointer toggles, reset camera is a button.
      const follow = page.getByRole('button', { name: 'Follow the pointer' });
      expect(await follow.getAttribute('aria-pressed')).toBe('true');
      await follow.click();
      expect(await follow.getAttribute('aria-pressed')).toBe('false');
      await follow.click();
      await page.getByRole('button', { name: 'Reset camera' }).click();

      // In the side panel: at the top of it, above the minimap.
      await group.getByRole('radio', { name: 'In the side panel' }).click();
      await three.waitFor();
      expect(await page.getByRole('separator', { name: 'Resize the 3D view' }).count()).toBe(0);
      const p3 = (await three.boundingBox())!;
      const sideBox = (await side.boundingBox())!;
      const mini = (await page.locator('.minimap').boundingBox())!;
      expect(p3.y + p3.height).toBeLessThanOrEqual(mini.y + 1);
      expect(p3.y).toBeLessThan(sideBox.y + 40);
      expect(p3.width).toBeGreaterThan(sideBox.width - 40);
      await shot('panel-1400x900');

      // Off: no 3D view at all.
      await group.getByRole('radio', { name: 'Off' }).click();
      await expect.poll(() => three.count()).toBe(0);
      await shot('off-1400x900');

      // The choice survives a reload.
      await page.reload();
      await page
        .getByTestId('map-canvas')
        .waitFor({ timeout: 30_000 })
        .catch(async () => {
          await openSection(page, 'Maps');
          await page.locator('[data-map-row="71"]').click();
          await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
        });
      expect(
        await page
          .getByRole('radiogroup', { name: '3D view' })
          .getByRole('radio', { name: 'Off' })
          .getAttribute('aria-checked'),
      ).toBe('true');
      await page
        .getByRole('radiogroup', { name: '3D view' })
        .getByRole('radio', { name: 'Beside the map' })
        .click();
      await three.waitFor();

      // Screenshots at 1920x1080 in each choice.
      await page.setViewportSize({ width: 1920, height: 1080 });
      await shot('beside-1920x1080');
      for (const [label, name] of [
        ['In the side panel', 'panel'],
        ['Off', 'off'],
      ] as const) {
        await page
          .getByRole('radiogroup', { name: '3D view' })
          .getByRole('radio', { name: label })
          .click();
        await shot(`${name}-1920x1080`);
      }
      expect(errors).toEqual([]);
      await page.close();
    },
  );
});
