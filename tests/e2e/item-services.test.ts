import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { itemDefs, tokens } from '@mmorpg/module-items';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.3b in the browser: an item's tooltip says when it expires, what it is bound to and that
 * it is one of a kind; the bag shows each token with its cap and says when a cap stopped a
 * gain; an item that runs out leaves the bag with a notice.
 */

const root = resolve(import.meta.dirname, '../..');
const SOON = { timeout: 15_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

const LANTERN = 9201; // expires 2 hours after it is got
const PASSPORT = 9202; // bound to the account
const CROWN = 9203; // one of a kind
const SPARK = 9204; // expires 1 second after it is got

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  const item = (row: Record<string, unknown>) =>
    c.saveDraft(itemDefs, itemDefs.schema.parse({ kind: 'misc', ...row }), a);
  await item({ id: LANTERN, name: 'Rental Lantern', expires_after_s: 7200 });
  await item({
    id: PASSPORT,
    name: 'Family Passport',
    bound_on_pickup: true,
    bind_to: 'account',
    tradable: false,
    auctionable: false,
  });
  await item({ id: CROWN, name: 'Founder Crown', one_of_a_kind: true });
  await item({ id: SPARK, name: 'Spark Lamp', expires_after_s: 1 });
  await c.saveDraft(
    tokens,
    tokens.schema.parse({ key: 'honor', name: 'Honor', cap: 100, source: 'Won in battle' }),
    a,
  );
  await c.saveDraft(tokens, tokens.schema.parse({ key: 'tickets', name: 'Tickets' }), a);
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(email: string, name: string): Promise<{ page: Page; id: number }> {
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 720 } })
  ).newPage();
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
  const id = await page.evaluate(
    () =>
      (
        globalThis as unknown as {
          mmorpgDebug: { game: { getState(): { world: { characterId: number } } } };
        }
      ).mmorpgDebug.game.getState().world.characterId,
  );
  return { page, id };
}

const give = (character: number, item: number) =>
  ts.server.executeCommand('inventory.give', { character, item, quantity: 1 });

describe('item services in the client (B6.3b)', () => {
  it(
    'shows expiry, binding and one-of-a-kind on the tooltip, tokens with caps, and the notices',
    { timeout: 180_000 },
    async () => {
      const { page, id } = await join('ana@example.com', 'Ana');
      for (const item of [LANTERN, PASSPORT, CROWN]) {
        expect(await give(id, item)).toMatchObject({ ok: true });
      }
      // A second crown is refused by the server: still one.
      expect(await give(id, CROWN)).toMatchObject({ ok: false });
      await page.keyboard.press('KeyI');
      const bag = page.locator('#inventory-bag');
      await bag.waitFor();
      await bag.locator('[role="tab"][data-tab="misc"]').click();
      const tip = page.locator('#item-tip');
      const lines = async (item: number) => {
        const slot = bag.locator(`[data-bag="misc"][data-item="${item}"]`);
        await slot.waitFor(SOON);
        await slot.hover();
        await tip.waitFor(SOON);
        return tip.locator('div').allTextContents();
      };
      const lantern = await lines(LANTERN);
      expect(lantern.some((l) => /^Expires in (2 h|1 h \d+ min)$/.test(l))).toBe(true);
      expect(await lines(PASSPORT)).toContain('Bound to your account');
      expect(await lines(CROWN)).toContain('One of a kind');
      expect(await bag.locator(`[data-item="${CROWN}"]`).count()).toBe(1);

      // Tokens: every token with its cap; a gain past the cap stops there and says so.
      const honor = bag.locator('#bag-tokens [data-token="honor"]');
      await honor.waitFor(SOON);
      expect(await honor.getAttribute('data-cap')).toBe('100');
      expect(await honor.textContent()).toContain('0 / 100');
      expect(await bag.locator('#bag-tokens [data-token="tickets"]').textContent()).toContain(
        'Tickets 0',
      );
      await ts.server.executeCommand('inventory.give-token', {
        character: id,
        token: 'honor',
        amount: 80,
      });
      await expect.poll(() => honor.getAttribute('data-amount'), SOON).toBe('80');
      await ts.server.executeCommand('inventory.give-token', {
        character: id,
        token: 'honor',
        amount: 50,
      });
      await expect.poll(() => honor.getAttribute('data-amount'), SOON).toBe('100');
      await expect.poll(() => bag.textContent(), SOON).toContain('Honor is at its limit. 30 lost.');
      expect(await honor.textContent()).toContain('100 / 100');
      expect(await honor.getAttribute('title')).toContain('Won in battle');

      // An item that runs out leaves the bag, and the bag says so.
      await give(id, SPARK);
      await bag.locator(`[data-bag="misc"][data-item="${SPARK}"]`).waitFor(SOON);
      await expect
        .poll(() => bag.locator(`[data-bag="misc"][data-item="${SPARK}"]`).count(), SOON)
        .toBe(0);
      await expect.poll(() => bag.textContent(), SOON).toContain('Spark Lamp ran out and is gone.');
      expect(errors).toEqual([]);
      await page.context().close();
    },
  );
});
