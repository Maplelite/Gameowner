import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.9's done-when in the browser: an NPC whose event shows text page by page in the dialogue
 * box with its own sprite beside it, fills in the player's name, and asks a question with
 * choices that branch (one branch gives an item), on a PC and on a phone. The server decides
 * every step; the box only shows it and sends the player's picks.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let inventory: InventoryApi;
/** Where new characters start. */
let start: { map: number; x: number; y: number };

const MIRA = 1;
const MIRA_EVENT = 50;
const GEM = 900;
const MIRA_LOOK = [
  'body=lpc.male.body@body.olive',
  'head=lpc.male.heads_human_male@body.olive',
  'hair_front=lpc.male.hair_plain@hair.blonde',
  'torso=lpc.male.torso_clothes_longsleeve@cloth.purple',
  'legs=lpc.male.legs_pants@cloth.brown',
  'feet=lpc.male.feet_shoes_basic@cloth.leather',
].join(' ');

const probe = defineModule({
  manifest: {
    id: 'events-dialogue-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0' },
  },
  start(c) {
    inventory = c.modules.api<InventoryApi>('inventory')!;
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
  const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
    row: { map_id: number; x: number; y: number };
  };
  start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('npc.mira.name', 'Mira');
  await text('talk.hello', 'Welcome, {player}.');
  await text('talk.more', 'Take your time. I have a gift for you.');
  await text('talk.ask', 'Do you want a gem?');
  await text('talk.yes', 'Yes please');
  await text('talk.no', 'No thanks');
  await text('talk.give', 'Here you go.');
  await text('talk.later', 'Maybe later.');
  await text('talk.greeting', 'Hello.');
  await save('items.item', GEM, { id: GEM, kind: 'material', max_stack: 100 });
  await save('npcs.npc', MIRA, {
    id: MIRA,
    name: 'npc.mira.name',
    sprite: MIRA_LOOK,
    greeting: 'talk.greeting',
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  // The event Mira runs when spoken to: two pages, a question with two choices, each a branch.
  await save('events.event', MIRA_EVENT, {
    id: MIRA_EVENT,
    map: start.map,
    x: start.x + 200,
    y: start.y,
  });
  const at = (command: string, params: Record<string, unknown>, indent = 0) => ({
    command,
    params,
    indent,
  });
  await save('events.page', 501, {
    id: 501,
    event: MIRA_EVENT,
    trigger: 'none',
    commands: [
      at('events.show-text', { pages: ['talk.hello', 'talk.more'] }),
      at('events.choices', { text: 'talk.ask', choices: ['talk.yes', 'talk.no'], cancel: 1 }),
      at('events.when', { index: 0 }),
      at('inventory.give', { item: GEM }, 1),
      at('events.show-text', { pages: ['talk.give'] }, 1),
      at('events.when', { index: 1 }),
      at('events.show-text', { pages: ['talk.later'] }, 1),
      at('events.end', {}),
    ],
  });
  await save('npcs.placement', 1, {
    id: 1,
    npc: MIRA,
    map: start.map,
    x: start.x + 40,
    y: start.y,
    facing: 'down',
    event: MIRA_EVENT,
  });
  expect(await call('POST', '/publish', { note: 'talk' })).toMatchObject({ ok: true });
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
): Promise<Page> {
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
  return page;
}

const carried = async (name: string) => {
  const rows = await ts.server.db.query<{ id: number }>(
    'SELECT id FROM characters WHERE name = $1',
    [name],
  );
  return inventory.countLoaded(rows[0]!.id, GEM);
};

const words = (page: Page) => page.locator('#dialogue-text');

describe('an NPC talking through its event (B6.9)', () => {
  it(
    'shows two pages with its portrait and the player’s name, then a question whose choice gives an item',
    { timeout: 240_000 },
    async () => {
      const page = await join('ana@example.com', 'Ana');
      await page.locator('#npc-talk').waitFor({ timeout: 20_000 });
      await page.keyboard.press('KeyE');
      const box = page.locator('#dialogue');
      await box.waitFor({ timeout: 10_000 });
      expect(await page.locator('#dialogue-name').textContent()).toBe('Mira');
      // Page one: the server filled in the player's name.
      await expect.poll(() => words(page).textContent()).toBe('Welcome, Ana.');
      await page.locator('#dialogue-portrait[data-drawn="1"]').waitFor({ timeout: 10_000 });
      await writeFile(resolve(dir, 'event-dialogue.png'), await page.screenshot());
      expect(await box.getAttribute('data-pages')).toBe('2');
      // The key reads on to page two, then Next on the last page answers the event.
      await page.keyboard.press('KeyE');
      await expect
        .poll(() => words(page).textContent())
        .toBe('Take your time. I have a gift for you.');
      await page.getByRole('button', { name: 'Next' }).click();
      // The question joins the same box, with its two choices.
      await expect.poll(() => words(page).textContent()).toBe('Do you want a gem?');
      expect(await box.getAttribute('data-pages')).toBe('3');
      expect(await page.locator('.dialogue-choice').allTextContents()).toEqual([
        'Yes please',
        'No thanks',
      ]);
      expect(await carried('Ana')).toBe(0);
      await page.locator('.dialogue-choice[data-choice="0"]').click();
      await expect.poll(() => words(page).textContent()).toBe('Here you go.');
      await expect.poll(() => carried('Ana'), { timeout: 10_000 }).toBe(1);
      // Reading the last page ends the event and the box closes.
      await page.getByRole('button', { name: 'Next' }).click();
      await box.waitFor({ state: 'detached', timeout: 10_000 });
      expect(errors).toEqual([]);
    },
  );

  it(
    'on a phone the same box fits the screen, and the other choice gives nothing',
    { timeout: 180_000 },
    async () => {
      const page = await join('bo@example.com', 'Bowen', PHONE);
      // The Action button talks to the NPC in reach (B5.9h).
      const talk = page.locator('#touch-attack[data-context="1"]');
      await talk.waitFor({ timeout: 20_000 });
      await talk.tap();
      const box = page.locator('#dialogue');
      await box.waitFor({ timeout: 10_000 });
      await expect.poll(() => words(page).textContent()).toBe('Welcome, Bowen.');
      await page.locator('#dialogue-portrait[data-drawn="1"]').waitFor({ timeout: 10_000 });
      await page.getByRole('button', { name: 'Next' }).tap();
      await expect
        .poll(() => words(page).textContent())
        .toBe('Take your time. I have a gift for you.');
      await page.getByRole('button', { name: 'Next' }).tap();
      await expect.poll(() => words(page).textContent()).toBe('Do you want a gem?');
      const rect = (await box.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(844);
      expect(rect.y + rect.height).toBeLessThanOrEqual(390);
      for (const b of await page.locator('.dialogue-choice').all()) {
        const r = (await b.boundingBox())!;
        expect(r.height).toBeGreaterThanOrEqual(30);
        expect(r.y + r.height).toBeLessThanOrEqual(390);
      }
      await page.waitForTimeout(300);
      await writeFile(resolve(dir, 'event-dialogue-phone.png'), await page.screenshot());
      await page.locator('.dialogue-choice[data-choice="1"]').tap();
      await expect.poll(() => words(page).textContent()).toBe('Maybe later.');
      await page.getByRole('button', { name: 'Next' }).tap();
      await box.waitFor({ state: 'detached', timeout: 10_000 });
      expect(await carried('Bowen')).toBe(0);
      expect(errors).toEqual([]);
    },
  );
});
