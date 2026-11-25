import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * E15 in the game: an NPC with `talk: false` (a goat) stands there drawn from its sheet, but a
 * click on it opens nothing and sends no talk, the context key never offers it, and the
 * server would refuse anyway. A talking NPC beside it still works.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let start: { map: number; x: number; y: number };

const GOAT = 41;
const KEEPER = 42;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const cookie = await signUp(ts, 'dee@example.com');
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role });
  }
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBe(200);
    return JSON.parse(text) as Record<string, unknown>;
  };
  const save = (type: string, key: number, row: Record<string, unknown>) =>
    call('PUT', `/content/${type}/${key}`, { row, revision: 0 });
  const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
    row: { map_id: number; x: number; y: number };
  };
  start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  await call('PUT', `/strings/en/${encodeURIComponent('npc.keeper.name')}`, { text: 'Mira' });
  await call('PUT', `/strings/en/${encodeURIComponent('npc.keeper.greeting')}`, {
    text: 'Welcome, traveller.',
  });
  await call('PUT', `/strings/en/${encodeURIComponent('npc.goat.name')}`, { text: 'Goat' });
  // The goat: a sheet look, no greeting, no fight, and it does not talk. It stands nearest.
  await save('npcs.npc', GOAT, {
    id: GOAT,
    name: 'npc.goat.name',
    sprite: 'sheet:snail',
    fight: null,
    talk: false,
  });
  await save('npcs.npc', KEEPER, {
    id: KEEPER,
    name: 'npc.keeper.name',
    sprite: 'sheet:slime',
    greeting: 'npc.keeper.greeting',
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  await save('npcs.placement', 41, {
    id: 41,
    npc: GOAT,
    map: start.map,
    x: start.x + 40,
    y: start.y,
    facing: 'down',
  });
  await save('npcs.placement', 42, {
    id: 42,
    npc: KEEPER,
    map: start.map,
    x: start.x - 60,
    y: start.y,
    facing: 'down',
  });
  // The goat has no greeting and no roles, and publish does not warn about it.
  const published = await call('POST', '/publish', { note: 'animals' });
  expect(published).toMatchObject({ ok: true });
  expect(JSON.stringify(published)).not.toContain('empty box');
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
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

type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      npcs: {
        shown(): { entity: number; npc: number }[];
        counts: { talks: number; dialogues: number; refused: number };
      };
      target?: { tapped: number | undefined };
      drawnBodies(): Record<number, { kind: string }>;
      net?: { remote(id: number): { x: number; y: number; z: number } | undefined };
    };
  };
};

const shown = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.npcs.shown());
const counts = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.npcs.counts);

async function entityOf(page: Page, npc: number): Promise<number> {
  await expect
    .poll(async () => (await shown(page)).some((s) => s.npc === npc), { timeout: 20_000 })
    .toBe(true);
  return (await shown(page)).find((s) => s.npc === npc)!.entity;
}

const screenOf = (page: Page, entity: number) =>
  page.evaluate((id) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const at = world.net!.remote(id)!;
    const ndc = stage.view.project(at, at.z + 24);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  }, entity);

describe('an animal that does not talk (E15)', () => {
  it(
    'is drawn from its sheet, but a click and the context key open nothing',
    { timeout: 240_000 },
    async () => {
      const page = await join('ana@example.com', 'Ana');
      const goat = await entityOf(page, GOAT);
      const keeper = await entityOf(page, KEEPER);
      await expect
        .poll(
          async () =>
            (
              await page.evaluate(() =>
                (globalThis as unknown as Debug).mmorpgDebug.world.drawnBodies(),
              )
            )[goat]?.kind,
          { timeout: 20_000 },
        )
        .toBe('sheet');

      // The goat is nearest, but the context key offers the keeper and never the goat.
      await page.locator('#npc-talk').waitFor();
      expect(await page.locator('#npc-talk').textContent()).toBe('Talk to Mira (E)');

      // A click on the goat speaks to nobody: no talk sent, no dialogue.
      const onGoat = await screenOf(page, goat);
      await page.mouse.click(onGoat.x, onGoat.y);
      await page.waitForTimeout(1200);
      // The tap did land on the goat (not on empty ground), and still opened nothing.
      expect(
        await page.evaluate(
          () => (globalThis as unknown as Debug).mmorpgDebug.world.target?.tapped,
        ),
      ).toBe(goat);
      expect(await counts(page)).toMatchObject({ talks: 0, dialogues: 0, refused: 0 });
      expect(await page.locator('#dialogue').count()).toBe(0);

      // The same click on the keeper opens its dialogue, so the test could tell.
      const onKeeper = await screenOf(page, keeper);
      await page.mouse.click(onKeeper.x, onKeeper.y);
      await page.locator('#dialogue').waitFor({ timeout: 10_000 });
      expect(await page.locator('#dialogue-name').textContent()).toBe('Mira');
      expect(await counts(page)).toMatchObject({ talks: 1, dialogues: 1 });
      expect(errors).toEqual([]);
    },
  );
});
