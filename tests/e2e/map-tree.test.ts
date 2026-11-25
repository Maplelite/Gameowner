import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The map tree and Map properties: maps inside maps in the map list, the context menu, moving
 * up and down, renaming and changing the type in Map properties, and deleting a map with its
 * rows.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'tess@example.com';
let cookie: string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled));
  await ts.server.start();
  cookie = await signUp(ts, EMAIL);
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: EMAIL, role });
  }
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(ts.server.url(`/api/editor${path}`), {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  expect(res.status, `${method} ${path}: ${text}`).toBe(200);
  return JSON.parse(text) as Json;
}

const rowsOf = async (type: string, where = '') =>
  (await api('GET', `/content/${type}${where}`)).rows as { key: string; row: Json }[];
const mapRow = async (id: number) =>
  (await rowsOf('core-world.map')).find((r) => r.row.id === id)?.row as Json;

describe('the map tree and Map properties', () => {
  it(
    'nests maps, moves them, edits their properties and deletes one',
    { timeout: 300_000 },
    async () => {
      const errors: string[] = [];
      const page: Page = await browser.newPage({
        viewport: { width: 1500, height: 900 },
        deviceScaleFactor: 1,
      });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(app.url);
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await openSection(page, 'Maps');
      const list = page.getByRole('complementary', { name: 'Map list' });
      const tree = list.getByRole('tree', { name: 'Maps' });
      const item = (name: string) => tree.getByRole('treeitem').filter({ hasText: name });
      const menu = page.getByRole('menu');

      const made = page.getByRole('dialog', { name: 'New map' });
      const makeMap = async (id: number, name: string, inside: 'new' | number) => {
        if (inside === 'new') await list.getByRole('button', { name: 'New map' }).click();
        else {
          await page.locator(`[data-map-row="${inside}"]`).click({ button: 'right' });
          await menu.getByRole('menuitem', { name: 'New map inside this one' }).click();
          // The dialog starts with the map picked.
          expect(await made.getByLabel('Inside').inputValue()).toBe(String(inside));
        }
        await made.getByLabel('Id', { exact: true }).fill(String(id));
        await made.getByLabel('Name').fill(name);
        await made.getByLabel('Width (tiles)').fill('20');
        await made.getByLabel('Height (tiles)').fill('12');
        await made.getByRole('button', { name: 'Create and open' }).click();
        await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
        await page.locator(`[data-map-row="${id}"]`).waitFor();
      };

      // ---- Map A at the top, B and C inside it, D inside B.
      await makeMap(1, 'Alpha', 'new');
      await makeMap(2, 'Beta', 1);
      await makeMap(3, 'Gamma', 1);
      await makeMap(4, 'Delta', 2);
      expect((await mapRow(2)).parent).toBe(1);
      expect((await mapRow(4)).parent).toBe(2);
      expect((await mapRow(1)).parent).toBeNull();

      // ---- Nested and indented; the arrow collapses and expands.
      await expect.poll(() => item('Alpha').first().getAttribute('aria-level')).toBe('1');
      expect(await item('Beta').first().getAttribute('aria-level')).toBe('2');
      expect(await item('Delta').first().getAttribute('aria-level')).toBe('3');
      expect(await item('Alpha').first().getAttribute('aria-expanded')).toBe('true');
      expect(await item('Gamma').first().getAttribute('aria-expanded')).toBeNull();
      await list.getByRole('button', { name: 'Collapse Alpha' }).click();
      await expect.poll(() => page.locator('[data-map-row="2"]').count()).toBe(0);
      expect(await item('Alpha').first().getAttribute('aria-expanded')).toBe('false');
      await list.getByRole('button', { name: 'Expand Alpha' }).click();
      await page.locator('[data-map-row="2"]').waitFor();
      // A search keeps the match with its ancestors.
      await list.getByLabel('Find a map').fill('Delta');
      await expect.poll(() => tree.getByRole('treeitem').count()).toBe(3);
      await list.getByLabel('Find a map').fill('');

      // ---- The menu closes on Escape and on a click elsewhere.
      await page.locator('[data-map-row="3"]').click({ button: 'right' });
      await menu.waitFor();
      expect(await menu.getByRole('menuitem').allTextContents()).toEqual([
        'Open',
        'New map inside this one',
        'Properties…',
        'Move up',
        'Move down',
        'Delete map…',
      ]);
      await page.keyboard.press('Escape');
      await expect.poll(() => menu.count()).toBe(0);
      await list.getByRole('button', { name: 'Map 3 actions' }).click();
      await menu.waitFor();
      await page.getByRole('heading', { name: 'Maps' }).click();
      await expect.poll(() => menu.count()).toBe(0);

      // ---- Properties: rename and make B an instance.
      await page.locator('[data-map-row="2"]').click({ button: 'right' });
      await page.screenshot({ path: resolve(dir, 'map-tree-menu.png') });
      await menu.getByRole('menuitem', { name: 'Properties…' }).click();
      const props = page.getByRole('dialog', { name: 'Map properties' });
      await props.waitFor();
      await props.getByLabel('Name').fill('Beta cave');
      await props.getByLabel('Map type').selectOption('instance');
      await props.getByLabel('Start point x (tiles)').fill('5');
      await props.getByLabel('Start point y (tiles)').fill('4');
      await props.getByLabel('Return town').selectOption('1');
      await props.getByLabel('PvP zone').selectOption('lawless');
      await page.screenshot({ path: resolve(dir, 'map-properties.png') });
      await props.getByRole('button', { name: 'Save' }).click();
      await props.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const beta = await mapRow(2);
      expect(beta).toMatchObject({
        kind: 'instance',
        spawn_x: 160,
        spawn_y: 128,
        return_map: 1,
        parent: 1,
      });
      const zones = await api('GET', '/content/pvp.zone');
      expect(
        zones.rows.find((z: Json) => z.row.map === 2)?.row,
        'the PvP zone is saved as a pvp.zone row',
      ).toMatchObject({ map: 2, rule: 'lawless' });
      const strings = await api('GET', '/strings?locale=en');
      expect(
        strings.rows.find((s: Json) => s.key === beta.name)?.text,
        'the name is saved as text',
      ).toBe('Beta cave');
      await props.getByRole('button', { name: 'Close' }).click();
      await item('Beta cave').first().waitFor();

      // A start point outside the map is refused in plain words.
      await page.locator('[data-map-row="2"]').click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Properties…' }).click();
      await props.getByLabel('Start point x (tiles)').fill('99');
      await props.getByRole('button', { name: 'Save' }).click();
      await props.getByRole('alert').filter({ hasText: 'inside the map' }).waitFor();
      await props.getByRole('button', { name: 'Close' }).click();

      // ---- Move up and down among B and C.
      const order = async () =>
        (await rowsOf('core-world.map'))
          .filter((r) => r.row.parent === 1)
          .sort((a, b) => a.row.sort - b.row.sort || a.row.id - b.row.id)
          .map((r) => r.row.id);
      expect(await order()).toEqual([2, 3]);
      await page.locator('[data-map-row="3"]').click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Move up' }).click();
      await expect.poll(order).toEqual([3, 2]);
      const ids = () =>
        tree
          .locator('[data-map-row]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-map-row')));
      await expect.poll(ids).toEqual(['1', '3', '2', '4']);
      await page.locator('[data-map-row="3"]').click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Move down' }).click();
      await expect.poll(order).toEqual([2, 3]);
      await expect.poll(ids).toEqual(['1', '2', '4', '3']);

      // ---- Something on B, then delete B: its rows go, D moves up to A.
      await api('POST', '/leases', { resource: 'map:2' });
      await api('PUT', '/content/core-world.region/1', {
        row: { id: 1, map: 2, name: 'Cave', kind: 'safe', data: {} },
        revision: 0,
      });
      await page.locator('[data-map-row="2"]').click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor();
      const box = (await canvas.boundingBox())!;
      await page.getByLabel('Search tiles').fill('gra');
      await page.getByRole('listbox', { name: 'Tiles' }).getByRole('option').first().click();
      await page.mouse.click(box.x + 3 * 32 + 48, box.y + 3 * 32 + 48);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect
        .poll(async () => (await rowsOf('core-world.map-chunk', '?map=2')).length)
        .toBeGreaterThan(0);
      await page.locator('[data-map-row="2"]').click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Delete map…' }).click();
      const sure = page.getByRole('alertdialog', { name: 'Delete map' });
      expect(await sure.textContent()).toContain('Beta cave');
      expect(await sure.textContent()).toContain('child map moves up one level');
      await sure.getByRole('button', { name: 'Cancel' }).click();
      expect(await mapRow(2)).toBeTruthy();
      await page.locator('[data-map-row="2"]').click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Delete map…' }).click();
      await sure.getByRole('button', { name: 'Delete map' }).click();
      await expect.poll(() => page.locator('[data-map-row="2"]').count()).toBe(0);
      expect(await mapRow(2)).toBeUndefined();
      expect(await rowsOf('core-world.map-chunk', '?map=2')).toEqual([]);
      expect(await rowsOf('core-world.region', '?map=2')).toEqual([]);
      expect((await mapRow(4)).parent).toBe(1);
      expect(await item('Delta').first().getAttribute('aria-level')).toBe('2');
      expect(errors).toEqual([]);
    },
  );
});
