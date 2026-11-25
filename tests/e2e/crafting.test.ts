import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { CraftingApi } from '@mmorpg/module-crafting';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.10's done-when in the browser: a crafter NPC made with the editor's routes offers a
 * Craft button; the crafting window lists the recipes with what is held and missing; a craft
 * with a timer shows its bar and makes the product; gear is taken apart; and a gathering node
 * the player stands by offers the context button, which gathers it and leaves it empty. On a
 * PC and on a phone held sideways.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let inventory: InventoryApi;
let chars: CharactersApi;
let crafting: CraftingApi;

const ORE = 1;
const BAR = 2;
const SWORD = 3;
const SMITH = 1;
const MINING = 2;
const CRAFTER = 1;

const probe = defineModule({
  manifest: {
    id: 'crafting-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0', characters: '^0.1.0', crafting: '^0.1.0' },
  },
  start(c) {
    crafting = c.modules.api<CraftingApi>('crafting')!;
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
  const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
    row: { map_id: number; x: number; y: number };
  };
  const start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('npc.hale.name', 'Hale');
  await text('npc.hale.greeting', 'Bring me metal and I will make something of it.');
  await text('item.ore.name', 'Copper Ore');
  await text('item.bar.name', 'Copper Bar');
  await text('item.sword.name', 'Iron Sword');
  await text('craft.smith.name', 'Smithing');
  await text('craft.mining.name', 'Mining');
  await text('node.copper.name', 'Copper Vein');
  await save('characters.stat-def', 'attack', { key: 'attack', kind: 'base' });
  await save('combat.weapon-type', 'bare_hands', { key: 'bare_hands', hands: 0, damage_max: '5' });
  await save('combat.weapon-type', 'sword', { key: 'sword', damage_max: 'a.stat(attack) + 10' });
  await save('items.item', ORE, {
    id: ORE,
    name: 'item.ore.name',
    kind: 'material',
    max_stack: 50,
    value: 8,
  });
  await save('items.item', BAR, {
    id: BAR,
    name: 'item.bar.name',
    kind: 'material',
    max_stack: 50,
    value: 30,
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
  await save('crafting.profession', SMITH, {
    id: SMITH,
    name: 'craft.smith.name',
    max_level: 5,
    xp_per_level: 2,
  });
  await save('crafting.profession', MINING, {
    id: MINING,
    name: 'craft.mining.name',
    kind: 'gathering',
    max_level: 5,
    xp_per_level: 2,
  });
  await save('crafting.recipe', 1, {
    id: 1,
    profession: SMITH,
    product: BAR,
    ingredients: [{ item: ORE, quantity: 2 }],
    gold: 10,
    craft_ms: 700,
  });
  await save('crafting.node', 1, {
    id: 1,
    name: 'node.copper.name',
    profession: MINING,
    level: 2,
    item: ORE,
    min_amount: 3,
    max_amount: 3,
    gather_ms: 600,
    respawn_seconds: 2,
  });
  await save('crafting.disassembly', 1, {
    id: 1,
    results: [{ item: ORE, min: 4, max: 4 }],
  });
  await save('npcs.npc', CRAFTER, {
    id: CRAFTER,
    name: 'npc.hale.name',
    sprite:
      'body=lpc.male.body@body.olive head=lpc.male.heads_human_male@body.olive hair_front=lpc.male.hair_plain@hair.blonde torso=lpc.male.torso_clothes_longsleeve@cloth.purple legs=lpc.male.legs_pants@cloth.brown',
    greeting: 'npc.hale.greeting',
    roles: [{ role: 'crafting', params: { profession: String(SMITH) } }],
    marker: 'talk',
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  await save('npcs.placement', 1, {
    id: 1,
    npc: CRAFTER,
    map: start.map,
    x: start.x + 40,
    y: start.y,
    facing: 'down',
  });
  await save('crafting.placement', 1, {
    id: 1,
    node: 1,
    map: start.map,
    x: start.x,
    y: start.y,
    radius: 60,
  });
  expect(await call('POST', '/publish', { note: 'crafting' })).toMatchObject({ ok: true });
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

type Shown = { entity: number; npc: number };
type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      npcs: { shown(): Shown[] };
      net?: { remote(id: number): { x: number; y: number; z: number } | undefined };
    };
  };
};

/** Where on the page the shopkeeper's body is drawn. */
async function keeperAt(page: Page): Promise<{ x: number; y: number }> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (npc) =>
            (globalThis as unknown as Debug).mmorpgDebug.world.npcs
              .shown()
              .some((s) => s.npc === npc),
          CRAFTER,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
  return page.evaluate((npc) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const entity = world.npcs.shown().find((s) => s.npc === npc)!.entity;
    const at = world.net!.remote(entity)!;
    const ndc = stage.view.project(at, at.z + 24);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  }, CRAFTER);
}

const count = (id: number, item: number) => inventory.count(id, item);

/** Walks the whole trip on a page; `touch` taps instead of clicking. */
async function trip(page: Page, id: number, touch: boolean, shot: string) {
  await chars.gold.change(id, 100, 'test');
  const press = (l: Locator) => (touch ? l.tap() : l.click());

  // A node stands where the player does: the context button offers it, and it gathers.
  // On a phone the Action button gathers the node in reach (B5.9h).
  const gatherButton = page.locator(touch ? '#touch-attack[data-context="1"]' : '#node-gather');
  await gatherButton.waitFor({ timeout: 20_000 });
  if (!touch) {
    expect(await gatherButton.textContent()).toContain('Copper Vein');
    expect(await gatherButton.getAttribute('data-ready')).toBe('1');
  }
  // The node asks for Mining 2: the button says so (a PC's), and a press tells why it did
  // nothing (with no window open), until the level is there.
  if (!touch) {
    expect(await gatherButton.textContent()).toContain('needs Mining 2');
    expect(await gatherButton.getAttribute('data-low')).toBe('1');
  }
  await press(gatherButton);
  const notice = page.locator('#node-notice');
  await notice.waitFor({ timeout: 5000 });
  expect(await notice.textContent()).toContain('level 2');
  expect(await notice.getAttribute('data-refused')).toBe('1');
  expect(await count(id, ORE)).toBe(0);
  await crafting.setLevel(id, MINING, 2);
  if (!touch) {
    await expect.poll(() => gatherButton.getAttribute('data-low'), { timeout: 10_000 }).toBe('0');
    expect(await gatherButton.textContent()).toContain('Gather Copper Vein');
  } else await page.waitForTimeout(500);
  await press(gatherButton);
  await page.locator('#gather-stop').waitFor({ timeout: 5000 });
  expect(await count(id, ORE)).toBe(0);
  await expect.poll(() => count(id, ORE), { timeout: 10_000 }).toBe(3);
  // The result shows with no window open.
  await expect.poll(() => notice.textContent()).toContain('Gathered 3 x Copper Ore');
  // The node is empty for its time, and the button says so.
  if (touch) {
    // An empty node is not what the Action button gathers (the crafter beside it is next).
    await page.waitForTimeout(500);
  } else {
    await expect.poll(() => gatherButton.getAttribute('data-ready')).toBe('0');
    expect(await gatherButton.textContent()).toContain('(empty)');
  }

  // Speak to the crafter, and choose its Craft button.
  const dialogue = page.locator('#dialogue');
  for (let i = 0; i < 3 && !(await dialogue.isVisible()); i++) {
    const at = await keeperAt(page);
    if (touch) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    await dialogue.waitFor({ timeout: 6000 }).catch(() => {});
  }
  await dialogue.waitFor({ timeout: 10_000 });
  const craftButton = page.locator('.dialogue-choice[data-choice="role:crafting"]');
  expect(await craftButton.textContent()).toBe('Craft');
  await press(craftButton);
  const window = page.locator('#crafting');
  await window.waitFor({ timeout: 10_000 });
  await page.locator('#dialogue').waitFor({ state: 'detached' });
  expect(await page.locator('#crafting-title').textContent()).toBe('Crafting');
  expect(await page.locator('#crafting-gold').getAttribute('data-gold')).toBe('100');
  const box = (await window.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  // Professions and their levels show.
  expect(await page.locator('[data-profession="1"]').textContent()).toContain('Smithing');
  expect(await page.locator('[data-profession="2"]').getAttribute('data-level')).toBe('2');

  // The recipe shows what is held; with 3 of 2 ore it can be crafted.
  await press(page.locator('[data-recipe="1"]'));
  const need = page.locator('[data-ingredient="1"]');
  expect(await need.textContent()).toContain('Copper Ore: 3 of 2');
  expect(await need.getAttribute('data-short')).toBe('0');
  const craft = page.locator('#crafting-craft');
  expect(await craft.isEnabled()).toBe(true);
  await press(craft);
  // The bar runs while the craft waits; nothing is taken until it ends.
  await page.locator('#crafting-bar').waitFor({ timeout: 5000 });
  expect(await count(id, BAR)).toBe(0);
  await expect.poll(() => count(id, BAR), { timeout: 10_000 }).toBe(1);
  expect(await count(id, ORE)).toBe(1);
  await expect.poll(() => page.locator('#crafting-notice').textContent()).toContain('Made 1');
  expect(await page.locator('#crafting-gold').getAttribute('data-gold')).toBe('90');
  expect(await page.locator('[data-profession="1"]').textContent()).toContain('1 of 2');
  // Now one ore is short: the window says so and the button is off.
  await expect.poll(() => need.getAttribute('data-short')).toBe('1');
  expect(await need.textContent()).toContain('Missing');
  expect(await craft.isEnabled()).toBe(false);
  await writeFile(resolve(dir, shot), await page.screenshot());
  // The bag changes while the window is open: the counts follow with no reopening.
  await inventory.add(id, [{ item: ORE }], { reason: 'test' });
  await expect.poll(() => need.getAttribute('data-short'), { timeout: 10_000 }).toBe('0');
  expect(await craft.isEnabled()).toBe(true);

  // Taking gear apart gives what the table says.
  await inventory.add(id, [{ item: SWORD, grade: 'normal' }], { reason: 'test' });
  await press(page.locator('[data-tab-button="take-apart"]'));
  await press(page.locator('#crafting [data-item="3"]'));
  // The fee and what the table gives show before anything is broken.
  const preview = page.locator('#crafting-preview');
  await expect.poll(() => preview.textContent()).toContain('4 x Copper Ore');
  expect(await preview.textContent()).toContain('Fee: 0 gold');
  await press(page.locator('#crafting-take-apart'));
  await expect.poll(() => count(id, SWORD)).toBe(0);
  expect(await count(id, ORE)).toBe(6);
  await expect
    .poll(() => page.locator('#crafting-notice').textContent())
    .toContain('4 x Copper Ore');
  // Gear with upgrades asks twice: the first press only arms the button.
  await inventory.add(id, [{ item: SWORD, grade: 'normal', upgrades: 2 }], { reason: 'test' });
  await press(page.locator('#crafting [data-item="3"]'));
  const takeApart = page.locator('#crafting-take-apart');
  await press(takeApart);
  await expect.poll(() => takeApart.getAttribute('data-confirm')).toBe('1');
  expect(await count(id, SWORD)).toBe(1);
  await press(takeApart);
  await expect.poll(() => count(id, SWORD)).toBe(0);
  expect(await count(id, ORE)).toBe(10);

  // Escape (or Close) puts the window away.
  if (touch) await press(page.locator('#crafting-close'));
  else await page.keyboard.press('Escape');
  await window.waitFor({ state: 'detached' });
  expect(await count(id, BAR)).toBe(1);

  // The node comes back after its time.
  if (!touch) {
    await expect.poll(() => gatherButton.getAttribute('data-ready'), { timeout: 10_000 }).toBe('1');
  }

  // The context key gathers it too (a phone has the button).
  if (!touch) {
    await page.keyboard.press('KeyE');
    await page.locator('#gather-stop').waitFor({ timeout: 5000 });
    await expect.poll(() => count(id, ORE), { timeout: 10_000 }).toBe(13);
  }
}

describe('the crafting window and gathering in the browser (B6.10)', () => {
  it(
    'gathers a node by its button, crafts with a timer, and takes gear apart',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('ana@example.com', 'Ana');
      await trip(page, id, false, 'crafting.png');
      expect(errors).toEqual([]);
    },
  );

  it(
    'does the same on a phone, with taps, in a window that fits the screen',
    { timeout: 240_000 },
    async () => {
      const { page, id } = await join('bo@example.com', 'Bowen', PHONE);
      await trip(page, id, true, 'crafting-phone.png');
      expect(errors).toEqual([]);
    },
  );
});
