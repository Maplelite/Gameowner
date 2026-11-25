import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { MapGrid, STARTER_SPAWN } from '@mmorpg/sdk';
import { chunkRows, mapChunks, maps, portals } from '@mmorpg/module-core-world';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const EMAIL = 'pia@example.com';

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  // A small second map, a gate where new characters appear, and a way back. The meadow
  // has its own look (B2.17): mist, a sun casting shadows, and tilt-shift.
  await c.saveDraft(
    maps,
    maps.schema.parse({
      id: 2,
      width: 24,
      height: 18,
      tilt_shift: true,
      atmosphere: { fog: { density: 0.5 }, sun: { shadows: 0.4 } },
    }),
    a,
  );
  for (const row of chunkRows(2, new MapGrid({ width: 24, height: 18, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    portals,
    portals.schema.parse({
      id: 1,
      map: 1,
      x: STARTER_SPAWN.x,
      y: STARTER_SPAWN.y,
      target_map: 2,
      target_x: 300,
      target_y: 300,
      label: 'game.portal.meadow',
    }),
    a,
  );
  await c.saveDraft(
    portals,
    portals.schema.parse({
      id: 2,
      map: 2,
      x: 340,
      y: 300,
      radius: 24,
      target_map: 1,
      target_x: STARTER_SPAWN.x + 120,
      target_y: STARTER_SPAWN.y,
    }),
    a,
  );
  await ts.server.strings.setTranslation('game.portal.meadow', 'en', 'To the meadow');
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await signUp(ts, EMAIL);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const hud = (page: Page) => page.locator('#world');

/** What the client draws of the map's own look. */
const look = (page: Page) =>
  page.evaluate(`(() => {
    const s = window.mmorpgDebug.stage;
    return {
      atmosphere: s.atmosphere.active,
      shadows: s.atmosphere.effects.shadows,
      post: s.post.active,
      targets: s.post.allocated,
    };
  })()`);

describe('portals in play (B3.14)', () => {
  it(
    'walks onto another map through a portal and back, without a reload',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${client.url}`);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByLabel('Email').fill(EMAIL);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Pia');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      await page
        .locator('.character[data-name="Pia"]')
        .getByRole('button', { name: 'Play' })
        .click();
      await hud(page).waitFor({ timeout: 30_000 });
      expect(await hud(page).getAttribute('data-map')).toBe('1');
      // The starter field has no atmosphere: it draws as it always did.
      expect(await look(page)).toEqual({
        atmosphere: false,
        shadows: false,
        post: false,
        targets: false,
      });

      // New characters appear on the gate: its button offers the way, with its text.
      const use = page.getByRole('button', { name: 'Use portal' });
      await expect.poll(() => use.textContent(), { timeout: 10_000 }).toContain('To the meadow');
      await writeFile(resolve(dir, 'portal-gate.png'), await page.screenshot());
      await use.click();
      await expect.poll(() => hud(page).getAttribute('data-map'), { timeout: 10_000 }).toBe('2');
      // The meadow's atmosphere and tilt-shift arrive with it.
      await expect
        .poll(() => look(page), { timeout: 10_000 })
        .toEqual({ atmosphere: true, shadows: true, post: true, targets: true });

      // On the meadow the way back is a few steps east: walk there and press E.
      await expect.poll(() => use.count()).toBe(0);
      await page.keyboard.down('ArrowRight');
      await expect.poll(() => use.count(), { timeout: 5000 }).toBe(1);
      await page.keyboard.up('ArrowRight');
      await writeFile(resolve(dir, 'portal-meadow.png'), await page.screenshot());
      expect(await use.textContent()).toMatch(/\(E\)$/);
      // The key is the player's `interact` key (B2.19b): the button names the key it has
      // now (or none), and only that key uses the portal. Each use is counted.
      await page.evaluate(`(() => {
        const w = window.mmorpgDebug.world;
        const use = w.usePortal.bind(w);
        window.portalUses = 0;
        w.usePortal = () => { window.portalUses++; use(); };
      })()`);
      const rebind = (keys: string[]) =>
        page.evaluate(`window.mmorpgDebug.input.rebind('interact', ${JSON.stringify(keys)})`);
      await rebind([]);
      await expect.poll(() => use.textContent()).toMatch(/\(None\)$/);
      await page.keyboard.press('e');
      await rebind(['KeyF']);
      await expect.poll(() => use.textContent()).toMatch(/\(F\)$/);
      await page.keyboard.press('e');
      expect(await page.evaluate('window.portalUses')).toBe(0);
      expect(await hud(page).getAttribute('data-map')).toBe('2');
      await page.keyboard.press('f');
      expect(await page.evaluate('window.portalUses')).toBe(1);
      await expect.poll(() => hud(page).getAttribute('data-map'), { timeout: 10_000 }).toBe('1');
      // Back on the field, the meadow's look is gone, and its screen targets are freed.
      await expect
        .poll(() => look(page), { timeout: 10_000 })
        .toEqual({ atmosphere: false, shadows: false, post: false, targets: false });
      // Back beside the gate, out of its reach.
      await expect.poll(() => use.count()).toBe(0);
      expect(errors).toEqual([]);
    },
  );
});
