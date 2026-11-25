import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.4's done-when in the browser: one player writes a mail with gold and a sword to another
 * character, from the mailbox window (the Mail key on a PC, the bag's Mail button on a phone held
 * sideways); the other sees the new-mail notice, reads it and takes the gold and the sword
 * in a fast double click, which gives them once.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let inventory: InventoryApi;
let chars: CharactersApi;

const POTION = 1;
const SWORD = 2;

const probe = defineModule({
  manifest: {
    id: 'mail-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    inventory = c.modules.api<InventoryApi>('inventory')!;
    chars = c.modules.api<CharactersApi>('characters')!;
  },
});

/** A designer and publisher calling the editor's routes, as the editor's forms do. */
async function editor() {
  const cookie = await signUp(ts, 'dee@example.com');
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role });
  }
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBe(200);
    return JSON.parse(text) as Record<string, unknown>;
  };
}

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const call = await editor();
  const save = (type: string, key: string | number, row: Record<string, unknown>) =>
    call('PUT', `/content/${type}/${encodeURIComponent(String(key))}`, { row, revision: 0 });
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('item.potion.name', 'Red Potion');
  await text('item.sword.name', 'Iron Sword');
  await save('characters.stat-def', 'attack', { key: 'attack', kind: 'base' });
  await save('combat.weapon-type', 'bare_hands', { key: 'bare_hands', hands: 0, damage_max: '5' });
  await save('combat.weapon-type', 'sword', { key: 'sword', damage_max: 'a.stat(attack) + 10' });
  await save('items.item', POTION, {
    id: POTION,
    name: 'item.potion.name',
    kind: 'consumable',
    max_stack: 100,
    value: 20,
  });
  await save('items.item', SWORD, {
    id: SWORD,
    name: 'item.sword.name',
    kind: 'equipment',
    equip_type: 'weapon',
    weapon_type: 'sword',
    stats: [{ stat: 'attack', base: 17, variance: 5 }],
    look: [{ layer: 'weapon_main', part: 'lpc.{body}.weapon_sword_longsword.longsword' }],
    value: 400,
  });
  expect(await call('POST', '/publish', { note: 'mail' })).toMatchObject({ ok: true });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** A phone held sideways (owner, phone-orientation). */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

/** Signs up, makes a character and plays; on a touch screen every button is tapped. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<{ page: Page; id: number }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await press(page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page.getByRole('button', { name: 'Create', exact: true }));
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  const [found] = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  return { page, id: found!.id };
}

const gold = (id: number) => chars.gold.balance(id);
const count = (id: number, item: number) => inventory.count(id, item);

/** A player in the world, with a confirmed email (play first would hold the mail back). */
async function player(email: string, name: string, options?: BrowserContextOptions) {
  const joined = await join(email, name, options);
  await ts.server.executeCommand('accounts.verify', { email });
  return joined;
}

/** Inside the viewport, whatever the size. */
async function fits(page: Page, window: Locator) {
  const box = (await window.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
}

/** Opens the mailbox: the Mail key on a computer, the menu's Mail entry on a phone. */
async function openMailbox(page: Page, touch: boolean) {
  if (touch) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-mail').tap();
  } else await page.keyboard.press('KeyM');
  await page.locator('#mail').waitFor({ timeout: 10_000 });
}

/** Ana mails a sword and gold to Bowen, who takes them. */
async function trip(options: BrowserContextOptions, touch: boolean, shot: string, who: string[]) {
  const press = (l: Locator) => (touch ? l.tap() : l.click());
  const [from, to] = who as [string, string];
  const ana = await player(`${from.toLowerCase()}@example.com`, from, options);
  const bow = await player(`${to.toLowerCase()}@example.com`, to, options);
  await chars.gold.change(ana.id, 500, 'test');
  await inventory.add(ana.id, [{ item: SWORD }], { reason: 'test' });

  // Ana writes the mail.
  await openMailbox(ana.page, touch);
  const mailbox = ana.page.locator('#mail');
  await fits(ana.page, mailbox);
  expect(await ana.page.locator('#mail-gold-now').getAttribute('data-gold')).toBe('500');
  await press(ana.page.locator('[data-tab-button="write"]'));
  await ana.page.locator('#mail-to').fill(to);
  await ana.page.locator('#mail-subject').fill('A sword for you');
  await ana.page.locator('#mail-text').fill('Use it well.');
  await ana.page.locator('#mail-gold').fill('60');
  await press(mailbox.locator(`[data-item="${SWORD}"]`));
  expect(await mailbox.locator(`[data-item="${SWORD}"]`).getAttribute('data-picked')).toBe('1');
  await ana.page.waitForTimeout(300);
  await writeFile(resolve(dir, shot), await ana.page.screenshot());
  await fits(ana.page, mailbox);
  await press(ana.page.locator('#mail-send'));
  await expect
    .poll(() => ana.page.locator('#mail-status').textContent(), { timeout: 15_000 })
    .toContain('Mail sent');
  // The sword and the gold plus postage left Ana's bag and purse; the mailbox shows the new gold.
  expect(await count(ana.id, SWORD)).toBe(0);
  expect(await gold(ana.id)).toBe(430);
  await expect.poll(() => ana.page.locator('#mail-gold-now').getAttribute('data-gold')).toBe('430');
  await press(ana.page.locator('#mail-close'));
  await mailbox.waitFor({ state: 'detached' });

  // Bowen sees the notice, opens the mailbox from it and reads the letter.
  const notice = bow.page.locator('#mail-new');
  await notice.waitFor({ timeout: 15_000 });
  expect(await notice.getAttribute('data-unread')).toBe('1');
  expect(await notice.textContent()).toContain('New mail (1)');
  await press(notice);
  const inbox = bow.page.locator('#mail');
  await inbox.waitFor();
  await notice.waitFor({ state: 'detached' });
  await fits(bow.page, inbox);
  const letter = inbox.locator('[data-mail]').first();
  expect(await letter.getAttribute('data-read')).toBe('0');
  expect(await letter.textContent()).toContain('A sword for you');
  expect(await letter.textContent()).toContain(`From ${from}`);
  expect(await letter.textContent()).toContain('60 gold');
  await press(letter);
  await expect.poll(() => bow.page.locator('#mail-body').textContent()).toBe('Use it well.');
  // A phone shows the letter instead of the list; a computer shows both.
  if (!touch) expect(await letter.getAttribute('data-read')).toBe('1');

  // A fast double click on Take gives it once.
  const take = bow.page.locator('#mail-take');
  const b = (await take.boundingBox())!;
  if (touch) {
    expect(b.height).toBeGreaterThanOrEqual(34);
    await bow.page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await bow.page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  } else {
    await take.dblclick();
  }
  await expect
    .poll(() => bow.page.locator('#mail-status').textContent(), { timeout: 15_000 })
    .toContain('You got 60 gold');
  await bow.page.waitForTimeout(600);
  expect(await count(bow.id, SWORD)).toBe(1);
  expect(await gold(bow.id)).toBe(60);
  expect(await bow.page.locator('#mail-letter').count()).toBe(1);
  await expect.poll(() => take.isDisabled()).toBe(true);
  // Taken mail can be deleted.
  await press(bow.page.locator('#mail-delete'));
  await expect.poll(() => inbox.locator('[data-mail]').count()).toBe(0);
  await press(bow.page.locator('#mail-close'));
  await inbox.waitFor({ state: 'detached' });
  expect(await count(bow.id, SWORD)).toBe(1);
}

describe('the mailbox in the browser (B6.4)', () => {
  it(
    'mails a sword and gold to another character, who takes them once, on a computer',
    { timeout: 240_000 },
    async () => {
      await trip({ viewport: { width: 1280, height: 720 } }, false, 'mail.png', ['Ana', 'Bowen']);
      expect(errors).toEqual([]);
    },
  );

  it(
    'does the same on a phone, with taps, in a window that fits the screen',
    { timeout: 240_000 },
    async () => {
      await trip(PHONE, true, 'mail-phone.png', ['Cyra', 'Dane']);
      expect(errors).toEqual([]);
    },
  );
});
