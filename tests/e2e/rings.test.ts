import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { MAPS, RINGS, ringItemId } from '@mmorpg/module-opening';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Label and chat rings (B6.13): a player wearing a label ring and a chat ring from the cash shop
 * shows their name and their chat bubble in the rings' colours. Screenshot in
 * tests/.tmp/rings-on.png.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let inventory: InventoryApi;
const bodies = new Map<number, EntityId>();

const probe = defineModule({
  manifest: {
    id: 'rings-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    inventory = c.modules.api<InventoryApi>('inventory')!;
  },
});
beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  // As the deploy image starts (GAME_WORLD=opening, SEED_EMPTY=1).
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

describe('label and chat rings', () => {
  it(
    'colour the wearer\u2019s name and chat bubble for everyone',
    { timeout: 240_000 },
    async () => {
      const errors: string[] = [];
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 720 } })
      ).newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('ringer@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Ringer');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Ringer"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 60_000 });
      // Past the waking scene: Escape closes it.
      await page.locator('#dialogue[data-narration]').waitFor({ timeout: 30_000 });
      await page.keyboard.press('Escape');
      await expect.poll(() => page.locator('#dialogue').count(), { timeout: 15_000 }).toBe(0);
      const [me] = await ts.server.db.query<{ id: number }>(
        "SELECT id FROM characters WHERE name = 'Ringer'",
      );
      const id = me!.id;
      // The Gold Label Ring and the Night Chat Ring, worn.
      const gold = RINGS.find((r) => r.key === 'gold_label_ring')!;
      const night = RINGS.find((r) => r.key === 'night_chat_ring')!;
      const idOf = ringItemId;
      await inventory.add(
        id,
        [{ item: idOf('gold_label_ring') }, { item: idOf('night_chat_ring') }],
        {
          reason: 'gm',
          request: 'rings-test',
        },
      );
      for (const i of await inventory.contents(id)) {
        if (i.itemId === idOf('gold_label_ring') || i.itemId === idOf('night_chat_ring')) {
          await inventory.equip(id, i.tab, i.slot, undefined, {
            reason: 'test',
            request: `wear-${i.id}`,
          });
        }
      }
      expect(inventory.ringOf(id, 'label')?.color).toBe(gold.color);
      expect(inventory.ringOf(id, 'chat')?.color).toBe(night.color);
      await page.keyboard.press('Enter');
      await page.locator('#chat-input').fill('Look at my rings!');
      await page.keyboard.press('Enter');
      const bubble = page.locator('#chat-bubbles .bubble[data-ring]').first();
      await expect
        .poll(() => bubble.getAttribute('data-ring'), { timeout: 15_000 })
        .toBe(night.color);
      // The name in the label ring's colour.
      const tagColour = () =>
        page.evaluate(
          (e) =>
            (
              globalThis as unknown as {
                mmorpgDebug: { world: { players: { tagOf(e: number): { color: string } | null } } };
              }
            ).mmorpgDebug.world.players.tagOf(e)?.color ?? null,
          bodies.get(id)!,
        );
      await expect.poll(tagColour, { timeout: 15_000 }).toBe(gold.color);
      await page.waitForTimeout(800);
      await page.screenshot({ path: resolve(root, 'tests/.tmp/rings-on.png') });
      expect(errors).toEqual([]);
    },
  );
});
