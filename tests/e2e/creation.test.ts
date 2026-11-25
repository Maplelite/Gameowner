import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import type { Browser } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { defineModule } from '@mmorpg/sdk';
import { ITEMS } from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The visual character creator in the opening world: the large preview, the settings rows
 * with their arrows, a change showing on the preview at once, the weapon row, and the
 * created character wearing the same look in the game (on a PC and on a phone).
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let inventory: InventoryApi;

const probe = defineModule({
  manifest: {
    id: 'creation-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0' },
  },
  start(c) {
    inventory = c.modules.api<InventoryApi>('inventory')!;
  },
});

type Look = Record<string, { part: string; palette?: string } | undefined>;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const drawn = (page: Page) =>
  page.locator('#creation-preview').evaluate((el) => el.getAttribute('data-drawn') ?? '');

async function signUpInBrowser(page: Page, email: string) {
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  // The creator opens from an empty slot (owner, 7 November).
  await page.locator('.slot-empty').first().click();
  await page.locator('#creation-preview').waitFor({ timeout: 60_000 });
}

describe('the character creator', () => {
  for (const [label, viewport, touch] of [
    ['on a PC', { width: 1280, height: 800 }, false],
    ['on a phone', { width: 740, height: 360 }, true],
  ] as const) {
    it(
      `shows the choices and the preview, changes with each choice, and creates the look ${label}`,
      { timeout: 240_000 },
      async () => {
        const email = `creator-${touch ? 'phone' : 'pc'}@example.com`;
        const name = touch ? 'Phonie' : 'Pcie';
        const page = await (
          await browser.newContext({ viewport, hasTouch: touch, isMobile: touch })
        ).newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await signUpInBrowser(page, email);

        // The settings, the preview, the name, the weapon line.
        await page.getByRole('heading', { name: 'Character settings' }).waitFor();
        for (const row of [
          'Body',
          'Skin',
          'Hair',
          'Hair colour',
          'Shirt',
          'Legs',
          'Feet',
          'Weapon',
        ]) {
          await page.getByLabel(row, { exact: true }).waitFor();
        }
        await page.locator('#weapon-paths').waitFor();
        expect(await page.locator('#rolled [data-stat]').count()).toBe(5);
        // The settings sit beside the character, or under it where the screen is narrow.
        const stage = (await page.locator('#creation-preview').boundingBox())!;
        const panel = (await page.getByLabel('Character settings').boundingBox())!;
        expect(panel.x > stage.x + stage.width - 1 || panel.y > stage.y + stage.height - 1).toBe(
          true,
        );

        // A change shows on the preview at once.
        const start = await drawn(page);
        expect(start).toContain('lpc.male.body');
        await page.getByRole('button', { name: 'Next Hair', exact: true }).click();
        await expect.poll(() => drawn(page)).not.toBe(start);
        const afterHair = await drawn(page);
        // The skin tone's swatch (the ear colours have a Brown too).
        await page
          .locator('[data-category="skin"]')
          .getByRole('button', { name: 'Brown', exact: true })
          .click();
        await expect.poll(() => drawn(page)).not.toBe(afterHair);
        // Ears and a tail are part of every character (owner, 16 November): each row is
        // there and changes the preview.
        await expect.poll(() => drawn(page)).toContain('head_ears_');
        await expect.poll(() => drawn(page)).toContain('tail_');
        const beforeEars = await drawn(page);
        await page.getByLabel('Ears', { exact: true }).selectOption({ label: 'Wolf ears' });
        await expect.poll(() => drawn(page)).toContain('head_ears_wolf');
        await page.getByLabel('Ear colour', { exact: true }).selectOption({ label: 'White' });
        await expect.poll(() => drawn(page)).toContain('hair.white');
        await page
          .getByLabel('Tail', { exact: true })
          .selectOption({ label: 'Fluffy tail, ginger' });
        await expect.poll(() => drawn(page)).toContain('tail_wolf_fluffy.ginger');
        expect(await drawn(page)).not.toBe(beforeEars);
        await page.getByLabel('Shirt', { exact: true }).selectOption({ label: 'Teal' });
        await expect.poll(() => drawn(page)).toContain('cloth.teal');
        await page.getByLabel('Feet', { exact: true }).selectOption({ label: 'Brown boots' });
        await expect.poll(() => drawn(page)).toContain('feet_boots_basic');
        await page.getByLabel('Weapon', { exact: true }).selectOption({ label: 'Practice Mace' });
        if (process.env.CREATION_SHOTS) {
          await page.screenshot({
            path: `${process.env.CREATION_SHOTS}/creation-${touch ? 'phone' : 'pc'}.png`,
          });
        }
        // The character turns.
        await page.getByRole('button', { name: 'Face right' }).click();
        await expect
          .poll(() => page.locator('#creation-preview').getAttribute('data-direction'))
          .toBe('right');
        const picked = JSON.parse(await drawn(page)) as Look;
        expect(picked.hair_front?.part).toBe('lpc.male.hair_bob');
        expect(picked.torso?.palette).toBe('cloth.teal');

        // Create it, play it, and see the same look in the game.
        await page.getByLabel('New character name').fill(name);
        await page.getByRole('button', { name: 'Create', exact: true }).click();
        // Made: back to the slots, the character standing in its own, the rest empty.
        const row = page.locator(`.character[data-name="${name}"]`);
        await row.waitFor();
        expect(await page.locator('#create-character').count()).toBe(0);
        expect(await page.locator('.slot-empty').count()).toBe(2);
        await row.locator('.character-portrait').waitFor();
        if (process.env.CREATION_SHOTS) {
          await page.screenshot({
            path: `${process.env.CREATION_SHOTS}/select-${touch ? 'phone' : 'pc'}.png`,
          });
        }
        await row.getByRole('button', { name: 'Play' }).click();
        await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 60_000 });
        const looks = await page.evaluate(() => {
          const world = (
            globalThis as unknown as {
              mmorpgDebug: {
                world: { net?: { you: number }; drawnLooks(): Record<number, unknown> };
              };
            }
          ).mmorpgDebug.world;
          return { you: world.net?.you, looks: world.drawnLooks() };
        });
        await expect
          .poll(async () =>
            page.evaluate(() => {
              const w = (
                globalThis as unknown as {
                  mmorpgDebug: {
                    world: { net?: { you: number }; drawnLooks(): Record<number, unknown> };
                  };
                }
              ).mmorpgDebug.world;
              return JSON.stringify(w.drawnLooks()[w.net!.you]);
            }),
          )
          .toContain('hair_bob');
        const inGame = JSON.parse(
          await page.evaluate(() => {
            const w = (
              globalThis as unknown as {
                mmorpgDebug: {
                  world: { net?: { you: number }; drawnLooks(): Record<number, unknown> };
                };
              }
            ).mmorpgDebug.world;
            return JSON.stringify(w.drawnLooks()[w.net!.you]);
          }),
        ) as Look;
        expect(looks.you).toBeDefined();
        for (const layer of ['body', 'head', 'hair_front', 'torso', 'legs', 'feet']) {
          expect(inGame[layer]).toEqual(picked[layer]);
        }
        // The picked weapon is the one worn.
        const [me] = await ts.server.db.query<{ id: number }>(
          'SELECT id FROM characters WHERE name = $1',
          [name],
        );
        await expect
          .poll(async () => (await inventory.worn(me!.id)).weapon?.itemId, { timeout: 20_000 })
          .toBe(ITEMS.practiceMace);
        expect(errors).toEqual([]);
        await page.context().close();
      },
    );
  }
});
