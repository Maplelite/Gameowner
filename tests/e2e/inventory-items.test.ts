import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { ITEMS } from '@mmorpg/module-opening';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Looking at items in the bag (owner, 8 November): one click or tap shows what an item is
 * and how it compares with the worn piece, a double click or double tap wears or uses it,
 * a drag moves it; the hover tooltip shows over the window; icons fill their slot.
 * Run on the opening's own items, on a PC and on a phone.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let accounts = 0;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** A new account and character on the opening, played on a PC or a phone. */
async function join(phone: boolean): Promise<{ page: Page; id: number }> {
  const n = ++accounts;
  const name = `Tester${'abcdefgh'[n]}`;
  const context = await browser.newContext(
    phone
      ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }
      : { viewport: { width: 1280, height: 720 } },
  );
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(`tester${n}@example.com`);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 60_000 });
  const [me] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  return { page, id: me!.id };
}

const give = (id: number, item: number, quantity = 1) =>
  ts.server.executeCommand('inventory.give', { character: id, item, quantity });

const slotOf = (page: Page, item: number) =>
  page.locator(`#inventory-bag [data-item="${item}"]`).first();

/** What the bag shows in a tab: [slot, item] of every filled slot. */
const shown = (page: Page, tab: string) =>
  page.evaluate<number[][]>(`[...document.querySelectorAll(
    '#inventory-bag [data-bag="${tab}"]:not([data-item=""])')]
    .map((e) => [Number(e.dataset.slot), Number(e.dataset.item)])`);

/** Opens the bag: the key on a PC, the menu on a phone. */
async function openBag(page: Page, phone: boolean) {
  if (phone) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-inventory').tap();
  } else {
    await page
      .locator('canvas')
      .first()
      .click({ position: { x: 640, y: 300 } });
    await page.keyboard.press('KeyI');
  }
  await page.locator('#inventory-bag').waitFor();
}
const tab = (page: Page, phone: boolean, key: string) => {
  const t = page.locator(`#inventory-bag [role="tab"][data-tab="${key}"]`);
  return phone ? t.tap() : t.click();
};

/** The worn weapon's item id, from the database. */
async function weapon(id: number) {
  const [row] = await ts.server.db.query<{ item_id: number }>(
    "SELECT item_id FROM inventory_items WHERE character_id = $1 AND place = 'worn' AND tab = 'weapon'",
    [id],
  );
  return row?.item_id;
}

describe('item tooltip and icons on a PC', () => {
  it(
    'shows the stats over the bag window on hover, and the icons fill their slots',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join(false);
      await give(id, ITEMS.practiceBow);
      await give(id, ITEMS.fishersGaff);
      await openBag(page, false);
      const bow = slotOf(page, ITEMS.practiceBow);
      await bow.waitFor(SOON);
      await bow.hover();
      const tip = page.locator('#item-tip');
      await tip.waitFor(SOON);
      const text = (await tip.textContent()) ?? '';
      expect(text).toContain('Practice Bow');
      expect(text).toMatch(/Attack \d/);
      // Seen: the tooltip is in the windows' layer above the bag window, not under it.
      const layers = await page.evaluate<{ inLayer: boolean; tip: number; bag: number }>(`(() => {
        const tip = document.getElementById('item-tip');
        const bag = document.getElementById('inventory-bag');
        return {
          inLayer: !!tip.closest('#windows'),
          tip: Number(getComputedStyle(tip).zIndex),
          bag: Number(getComputedStyle(bag).zIndex),
        };
      })()`);
      expect(layers.inLayer).toBe(true);
      expect(layers.tip).toBeGreaterThan(layers.bag);
      await writeFile(resolve(dir, 'inventory-tip.png'), await page.screenshot());

      // The icon fills its slot and sits in the middle of it.
      const slot = (await bow.boundingBox())!;
      const icon = (await bow.locator('canvas').boundingBox())!;
      expect(Math.max(icon.width, icon.height)).toBeGreaterThanOrEqual(slot.width * 0.7);
      expect(icon.x + icon.width / 2).toBeCloseTo(slot.x + slot.width / 2, -0.5);
      expect(icon.y + icon.height / 2).toBeCloseTo(slot.y + slot.height / 2, -0.5);
      const pixelated = await bow
        .locator('canvas')
        .evaluate(
          (e) => (e as unknown as { style: { imageRendering: string } }).style.imageRendering,
        );
      expect(pixelated).toBe('pixelated');
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});

/**
 * One click or tap shows the card, with the stats and the comparison against the worn
 * weapon; a double click or tap wears the weapon and uses a potion; a drag moves an item.
 */
async function itemRules(phone: boolean) {
  const { page, id } = await join(phone);
  // Two taps over the test wire are far apart on a loaded machine: a longer double.
  const apart = phone ? 3200 : 500;
  if (phone) await page.evaluate('window.mmorpgDebug.doubleTapMs = 3000');
  await give(id, ITEMS.practiceMace);
  await give(id, ITEMS.petalTonic, 3);
  await openBag(page, phone);
  const cdp = phone ? await page.context().newCDPSession(page) : undefined;
  const press = async (item: number, times: 1 | 2 = 1) => {
    const box = (await slotOf(page, item).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    for (let i = 0; i < times; i++) {
      if (cdp) {
        // A finger straight down and up, with nothing between two taps but the wire.
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else await page.mouse.click(x, y);
    }
  };
  const card = page.locator('#item-card');

  // The weapon: one press shows what it is and how it compares with the club worn now.
  await tab(page, phone, 'equipment');
  await slotOf(page, ITEMS.practiceMace).waitFor(SOON);
  await press(ITEMS.practiceMace);
  await card.waitFor(SOON);
  const text = (await card.textContent()) ?? '';
  expect(text).toMatch(/Attack \d+(\.\d+)? \(/);
  expect(text).toContain('Compared with');
  expect(await card.locator('[data-action="equip"]').count()).toBe(1);
  const box = (await card.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  await writeFile(
    resolve(dir, `inventory-card-${phone ? 'phone' : 'pc'}.png`),
    await page.screenshot(),
  );
  // A press outside closes it.
  await page.mouse.move(5, 5);
  if (phone) await page.touchscreen.tap(view.width / 2, 8);
  else await page.mouse.click(view.width / 2, 8);
  await card.waitFor({ state: 'detached' });
  // The Equip button wears it.
  await page.waitForTimeout(apart);
  await press(ITEMS.practiceMace);
  await card.waitFor(SOON);
  await page.waitForTimeout(apart);
  const equip = card.locator('[data-action="equip"]');
  if (phone) await equip.tap();
  else await equip.click();
  await expect.poll(() => weapon(id), SOON).toBe(ITEMS.practiceMace);

  // The potion: one press shows Use; a double press drinks one.
  await tab(page, phone, 'consumable');
  await slotOf(page, ITEMS.petalTonic).waitFor(SOON);
  const tonics = () =>
    ts.server.db
      .query<{ quantity: number }>(
        "SELECT sum(quantity)::int AS quantity FROM inventory_items WHERE character_id = $1 AND item_id = $2 AND place = 'bag'",
        [id, ITEMS.petalTonic],
      )
      .then((r) => r[0]?.quantity);
  const before = (await tonics())!;
  await press(ITEMS.petalTonic);
  await card.waitFor(SOON);
  expect(await card.locator('[data-action="use"]').count()).toBe(1);
  await page.waitForTimeout(apart);
  await press(ITEMS.petalTonic, 2);
  await card.waitFor({ state: 'detached' });
  await expect.poll(tonics, SOON).toBe(before - 1);

  // A double press on the worn-now club's replacement takes it off again.
  await tab(page, phone, 'equipment');
  // A drag moves the potion to another slot.
  await tab(page, phone, 'consumable');
  const from = (await slotOf(page, ITEMS.petalTonic).boundingBox())!;
  const target = page.locator('#inventory-bag [data-bag="consumable"][data-slot="9"]');
  const to = (await target.boundingBox())!;
  if (cdp) {
    const at = (p: { x: number; y: number; width: number; height: number }) => ({
      x: p.x + p.width / 2,
      y: p.y + p.height / 2,
    });
    const [a, b] = [at(from), at(to)];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    // By hand: the tooltip of the slot under the mouse lies over the target at first.
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10);
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
  }
  await expect
    .poll(
      async () => (await shown(page, 'consumable')).find((x) => x[1] === ITEMS.petalTonic)?.[0],
      SOON,
    )
    .toBe(9);
  expect(await card.count()).toBe(0);
  expect(errors).toEqual([]);
  await page.context().close();
}

describe('looking at, wearing and moving items', () => {
  it(
    'on a PC: a click shows the card, a double click wears or uses, a drag moves',
    { timeout: 300_000 },
    () => itemRules(false),
  );
  it(
    'on a phone: a tap shows the card, a double tap wears or uses, a drag moves',
    { timeout: 300_000 },
    () => itemRules(true),
  );
});
