import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { keepSidePanel3d } from '../support/editor.js';

/**
 * NPC movement in the browser: in the map editor an NPC is placed, set to walk a path with the
 * Path tool (points added, one moved, one removed with Delete, a wait set in the panel), given
 * an idle animation in its form, and published; in the game it walks those points in order and
 * plays the chosen animation while it waits.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let editorApp: { url: string; close(): Promise<void> };
let gameApp: { url: string; close(): Promise<void> };
const DESIGNER = 'dee@example.com';
let cookie: string;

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
  ts = testServer(await loadEnabledModules(sources, enabled), {
    autoTick: true,
    serverRole: 'test',
  });
  await ts.server.start();
  await ts.server.seed();
  cookie = await signUp(ts, DESIGNER);
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: DESIGNER, role });
  }
  [browser, editorApp, gameApp] = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startApp('client-web', ts.server.url()),
  ]);
  await mkdir(dir, { recursive: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await editorApp?.close();
  await gameApp?.close();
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

const rowsOf = async (type: string, where = ''): Promise<Json[]> =>
  ((await api('GET', `/content/${type}${where}`)).rows as { row: Json }[]).map((r) => r.row);

type Debug = {
  mmorpgDebug: {
    world: {
      npcs: { shown(): { entity: number; npc: number }[] };
      drawnBodies(): Record<number, { kind: string; animation?: string }>;
      net?: { remote(id: number): { x: number; y: number } | undefined };
    };
  };
};

/** Signs up, makes a character and plays. */
async function joinGame(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto(gameApp.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

describe('an NPC that walks a path (editor to game)', () => {
  it(
    'is placed, given a path and an idle animation in the editor, and walks it in the game',
    { timeout: 420_000 },
    async () => {
      const errors: string[] = [];
      const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
      const page = await context.newPage();
      // The map is clicked far across: the 3D view stays in the side panel.
      await keepSidePanel3d(page);
      page.on('pageerror', (e) => errors.push(`editor: ${e.message}`));
      await page.goto(editorApp.url);
      await page.getByLabel('Email').fill(DESIGNER);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();

      // ---- A map with grass.
      await page.getByRole('button', { name: 'Maps', exact: true }).click();
      await page
        .getByRole('complementary', { name: 'Map list' })
        .getByRole('button', { name: 'New map' })
        .click();
      await page.getByLabel('Id', { exact: true }).fill('7');
      await page.getByLabel('Name').fill('Path square');
      await page.getByLabel('Width (tiles)').fill('20');
      await page.getByLabel('Height (tiles)').fill('16');
      await page.getByRole('button', { name: 'Create and open' }).click();
      const canvas = page.getByTestId('map-canvas');
      await canvas.waitFor({ timeout: 30_000 });
      const box = (await canvas.boundingBox())!;
      const at = (tx: number, ty: number) => ({
        x: box.x + (tx + 1) * 32 + 16,
        y: box.y + (ty + 1) * 32 + 16,
      });
      const tool = (name: string) =>
        page
          .getByRole('radiogroup', { name: 'Tool' })
          .getByRole('radio', { name, exact: true })
          .click();
      await page
        .getByRole('listbox', { name: 'Tiles' })
        .getByRole('option', { name: 'grass', exact: true })
        .click();
      await tool('Fill');
      await page.mouse.click(at(0, 0).x, at(0, 0).y);

      // ---- An NPC dressed as a person, placed at tile 5,5.
      await tool('NPC');
      await page.getByLabel('New NPC name').fill('Walker');
      await page.getByLabel('New NPC sprite').fill(LOOK);
      await page.getByRole('button', { name: 'Make NPC' }).click();
      await expect
        .poll(async () => (await rowsOf('npcs.npc')).map((r) => r.name))
        .toEqual(['npcs.npc.1.name']);
      await page
        .getByRole('listbox', { name: 'NPCs' })
        .getByRole('option')
        .filter({ hasText: '#1' })
        .first()
        .click();
      const placements = () => rowsOf('npcs.placement', '?map=7');
      await page.mouse.click(at(5, 5).x, at(5, 5).y);
      await expect
        .poll(async () => (await placements()).map((p) => [p.x, p.y, p.movement]))
        .toEqual([[176, 176, 'stand']]);

      // ---- Its form: the movement and idle animation are dropdowns, with a preview.
      await page.mouse.dblclick(at(5, 5).x, at(5, 5).y);
      const form = page.getByRole('dialog', { name: 'NPC form' });
      await form.waitFor();
      expect(await form.getByLabel('Movement').inputValue()).toBe('stand');
      expect(await form.getByLabel('Movement').locator('option').allTextContents()).toEqual([
        'Stand still',
        'Wander in an area',
        'Walk a path',
      ]);
      await form.getByLabel('Movement').selectOption('path');
      await form.getByLabel('Idle animation').selectOption('combat_idle');
      await expect
        .poll(() => form.getByLabel('Animation preview').getAttribute('data-drawn'), {
          timeout: 60_000,
        })
        .toMatch(/^combat_idle:/);
      await form.getByRole('button', { name: 'Save', exact: true }).click();
      await expect
        .poll(async () => (await placements()).map((p) => [p.movement, p.idle_animation]))
        .toEqual([['path', 'combat_idle']]);
      await form.getByRole('button', { name: 'Close' }).click();

      // ---- The Path tool: three points, a fourth taken away with Delete, one dragged.
      await tool('Path');
      await page.mouse.click(at(5, 5).x, at(5, 5).y);
      for (const [tx, ty] of [
        [9, 5],
        [9, 9],
        [5, 9],
        [12, 12],
      ] as const) {
        await page.mouse.click(at(tx, ty).x, at(tx, ty).y);
      }
      await expect.poll(async () => (await placements())[0].path.length).toBe(4);
      await page.keyboard.press('Delete');
      await expect.poll(async () => (await placements())[0].path.length).toBe(3);
      // The NPC is still there: Delete took the point.
      expect((await placements()).length).toBe(1);
      // Drag the third point two tiles west.
      await page.mouse.move(at(5, 9).x, at(5, 9).y);
      await page.mouse.down();
      await page.mouse.move(at(3, 9).x, at(3, 9).y, { steps: 10 });
      await page.mouse.up();
      await expect
        .poll(async () => (await placements())[0].path.map((p: Json) => [p.x, p.y]))
        .toEqual([
          [304, 176],
          [304, 304],
          [112, 304],
        ]);
      // A wait of two seconds at the second point, set in the panel.
      const wait = page.getByLabel('Wait at point 2 (seconds)');
      await wait.fill('2');
      await wait.blur();
      await expect
        .poll(async () => (await placements())[0].path.map((p: Json) => p.wait_ms))
        .toEqual([0, 2000, 0]);

      // ---- Published, with new players starting on this map.
      const kit = await api('GET', '/content/characters.starting-kit/default');
      await api('PUT', '/content/characters.starting-kit/default', {
        row: { ...kit.row, map_id: 7, x: 64, y: 64 },
        revision: kit.revision,
      });
      const published = await ts.server.content.publish({ author: 'test' });
      expect(published.issues.filter((i) => i.severity === 'error')).toEqual([]);

      // ---- In the game it walks the points in order, and plays the idle animation at rest.
      const game = await joinGame('ana@example.com', 'Ana');
      game.on('pageerror', (e) => errors.push(`game: ${e.message}`));
      await expect
        .poll(
          () =>
            game.evaluate(
              () => (globalThis as unknown as Debug).mmorpgDebug.world.npcs.shown().length,
            ),
          { timeout: 30_000 },
        )
        .toBe(1);
      const entity = await game.evaluate(
        () => (globalThis as unknown as Debug).mmorpgDebug.world.npcs.shown()[0]!.entity,
      );
      const points = [
        { x: 304, y: 176 },
        { x: 304, y: 304 },
        { x: 112, y: 304 },
      ];
      const order: number[] = [];
      const animations = new Set<string>();
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline && !(order.length >= 4 && animations.has('combat_idle'))) {
        const seen = await game.evaluate((id) => {
          const w = (globalThis as unknown as Debug).mmorpgDebug.world;
          return { at: w.net!.remote(id), animation: w.drawnBodies()[id]?.animation };
        }, entity);
        if (seen.animation) animations.add(seen.animation);
        const near = seen.at
          ? points.findIndex((p) => Math.hypot(p.x - seen.at!.x, p.y - seen.at!.y) < 8)
          : -1;
        if (near >= 0 && order[order.length - 1] !== near) order.push(near);
        await game.waitForTimeout(100);
      }
      expect(order.slice(0, 4)).toEqual([0, 1, 2, 0]);
      expect(animations.has('walk')).toBe(true);
      expect(animations.has('combat_idle')).toBe(true);
      expect(errors).toEqual([]);
    },
  );
});
