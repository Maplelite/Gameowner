import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import type { WorldApi } from '@mmorpg/module-core-world';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The bar menu (B5.9k, owner: "when adding something to hotbar show a menu that displays all 3
 * of them and all 5 buttons for each. Tapping the specific hot bar button equips it on that
 * button and remove previous if any. Same for items and everything else."): on a phone and on
 * a tablet, by touch only, a skill and a potion go on a chosen button of each of the three
 * bars, one replaces another, one comes off, and each is found in play on its bar and button.
 */

const root = resolve(import.meta.dirname, '../..');
const art = resolve(root, 'docs/art');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];

interface Combat {
  entityOf(characterId: number): number | undefined;
  damage(target: number, amount: number, options?: { source?: number | null }): number;
}
interface Skills {
  learn(characterId: number, skill: number): Promise<unknown>;
}
interface Mobs {
  spawn(spaceId: string, mob: number, at: { x: number; y: number }): EntityId | undefined;
}

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      characters: '^0.1.0',
      skills: '^0.1.0',
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
    },
  },
  register() {},
  start(c) {
    ctx = c;
  },
});

const SLASH = 1;
const POTION = 2;
const SLIME = 1;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  expect(await ts.server.seed()).toEqual(expect.arrayContaining(['core-world', 'characters']));
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 100 }),
    a,
  );
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_mp', kind: 'base', default_value: 200 }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', label: 'HP', max_stat: 'max_hp', color: '#e5484d' }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({
      key: 'mp',
      label: 'MP',
      max_stat: 'max_mp',
      color: '#3e63dd',
      hud_slot: 1,
    }),
    a,
  );
  // A skill with an MP cost, and a potion used from the bar through inventory.
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'max_hp' }), a);
  const skill = c.typeOf('skills.skill')!.def;
  await c.saveDraft(
    skill,
    skill.schema.parse({
      id: SLASH,
      name: 'Slash',
      job: 0,
      sp_per_level: 0,
      cost: { mp: 10 },
      casting: { active_ms: [0], recovery_ms: 150 },
      targeting: { shape: 'arc', range: 60 },
    }) as never,
    a,
  );
  await c.saveDraft(
    useDefs,
    useDefs.schema.parse({
      key: 'potion',
      effects: [{ type: 'combat.heal', params: { amount: 30 } }],
    }),
    a,
  );
  await c.saveDraft(
    itemDefs,
    itemDefs.schema.parse({
      id: POTION,
      name: 'Potion',
      kind: 'consumable',
      max_stack: 100,
      use: 'potion',
    }),
    a,
  );
  // A monster that stands still and hits nobody: the skill's target.
  const mob = c.typeOf('mobs.mob')!.def;
  await c.saveDraft(
    mob,
    mob.schema.parse({ id: SLIME, hp: 5000, wander_radius: 0, touch_damage: 0 }) as never,
    a,
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Signs up, makes a character and plays; on a touch screen every button is tapped. */
async function join(email: string, name: string, options: BrowserContextOptions): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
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

type Debug = {
  mmorpgDebug: {
    game: { getState(): { world: { characterId: number } | null } };
    world: {
      net?: {
        self(): { x: number; y: number } | undefined;
        remote(id: number): unknown;
      };
    };
  };
};
const characterIdOf = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Debug).mmorpgDebug.game.getState().world!.characterId,
  );

type Held = { kind: string; ref: string };
/** What each slot holds on the server, read from the page (`GET /api/skills/:id/hotbar`). */
async function onServer(page: Page, id: number): Promise<Map<number, Held>> {
  const got = (await page.evaluate(`fetch('/api/skills/${id}/hotbar').then((r) => r.json())`)) as {
    slots: { slot: number; kind: string; ref: number }[];
  };
  return new Map(got.slots.map((s) => [s.slot, { kind: s.kind, ref: String(s.ref) }]));
}
/** What the server holds in one slot (`empty` when nothing). */
const heldOn = async (page: Page, id: number, slot: number): Promise<Held> =>
  (await onServer(page, id)).get(slot) ?? { kind: 'empty', ref: '' };

/** A box from the page itself: a HUD part under a window is hidden but keeps its box. */
const boxOf = (l: Locator) =>
  l.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width };
  });

const menu = (page: Page) => page.locator('#bar-menu');
/** Button `i` of bar `n` in the menu. */
const button = (page: Page, n: number, i: number) =>
  menu(page).locator(`.bar-menu-bar[data-bar="${n}"] .bar-menu-button`).nth(i);
/** The button holds this, on the server and in the menu. */
async function holds(page: Page, id: number, n: number, i: number, want: Held) {
  const b = button(page, n, i);
  const slot = Number(await b.getAttribute('data-slot'));
  expect(slot).toBe(5 * n + i);
  await expect.poll(() => heldOn(page, id, slot), SOON).toEqual(want);
  await expect.poll(() => b.getAttribute('data-kind'), SOON).toBe(want.kind);
  expect(await b.getAttribute('data-ref')).toBe(want.ref);
}

async function openSkills(page: Page): Promise<Locator> {
  await page.locator('#menu-button').tap();
  await page.locator('#menu-equipment').tap();
  await page.locator('#equipment-skills').tap();
  const win = page.locator('#skills-window');
  await win.waitFor(SOON);
  return win;
}
/** The skills window's card for the skill, and its Put on the skill bar. */
async function putSkill(page: Page, win: Locator) {
  await win.locator(`.skill-row[data-skill="${SLASH}"] .skill-name`).tap();
  const card = page.locator('#skill-card');
  await card.waitFor(SOON);
  expect(await card.locator('#skills-slots').count()).toBe(0);
  expect(await card.locator('.skills-slot').count()).toBe(0);
  expect(await card.locator('.card-bar').count()).toBe(1);
  await card.locator('.card-bar').tap();
  await menu(page).waitFor(SOON);
  await win.waitFor({ state: 'detached' });
}
/** The bag's potion, its card, and Put on bar. */
async function putPotion(page: Page) {
  const bag = page.locator('#inventory-bag');
  if (!(await bag.count())) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-inventory').tap();
    await bag.waitFor(SOON);
  }
  await bag.locator('[role="tab"][data-tab="consumable"]').tap();
  const potion = bag.locator(`[data-bag="consumable"][data-item="${POTION}"]`);
  await potion.waitFor(SOON);
  await potion.tap();
  const card = page.locator('#item-card');
  await card.waitFor(SOON);
  await card.locator('[data-action="bar"]').tap();
  await menu(page).waitFor(SOON);
  await bag.waitFor({ state: 'detached' });
  expect(await menu(page).textContent()).toContain('Put Potion on the skill bar');
}
async function closeMenu(page: Page) {
  await page.locator('#bar-menu-close').tap();
  await menu(page).waitFor({ state: 'detached' });
}

const SKILL: Held = { kind: 'skill', ref: String(SLASH) };
const ITEM: Held = { kind: 'item', ref: String(POTION) };
const EMPTY: Held = { kind: 'empty', ref: '' };

async function run(email: string, name: string, options: BrowserContextOptions, shot: string) {
  const page = await join(email, name, options);
  await page.locator('#touch').waitFor();
  const id = await characterIdOf(page);
  await ctx.modules.api<Skills>('skills')!.learn(id, SLASH);
  await ts.server.executeCommand('inventory.give', { character: id, item: POTION, quantity: 5 });

  // 1. The skills window from the Menu, the skill, Put on the skill bar: the menu, three bars of
  // five, slots 0 to 14 in order, each showing what the server says it holds.
  let win = await openSkills(page);
  await putSkill(page, win);
  const m = menu(page);
  expect(await m.locator('.bar-menu-bar').count()).toBe(3);
  const buttons = m.locator('.bar-menu-button');
  expect(await buttons.count()).toBe(15);
  const server = await onServer(page, id);
  for (let s = 0; s < 15; s++) {
    const b = buttons.nth(s);
    expect(await b.getAttribute('data-slot')).toBe(String(s));
    expect(await b.getAttribute('data-exists')).toBe('true');
    const want = server.get(s) ?? EMPTY;
    expect(await b.getAttribute('data-kind'), `slot ${s}`).toBe(want.kind);
    expect(await b.getAttribute('data-ref'), `slot ${s}`).toBe(want.ref);
  }

  // 2. The skill on bar 1 button 2; the menu stays open. For the owner: the menu, skill in hand.
  await button(page, 0, 1).tap();
  await holds(page, id, 0, 1, SKILL);
  expect(await button(page, 0, 1).textContent()).toContain('Slash');
  await m.waitFor();
  await page.screenshot({ path: resolve(art, shot) });
  // Closed, the skills window is back; then bar 2 button 4 and bar 3 button 4.
  await closeMenu(page);
  win = page.locator('#skills-window');
  await win.waitFor(SOON);
  await putSkill(page, win);
  await button(page, 1, 3).tap();
  await holds(page, id, 1, 3, SKILL);
  await button(page, 2, 3).tap();
  await holds(page, id, 2, 3, SKILL);
  await closeMenu(page);
  await page.locator('#skills-window').waitFor(SOON);

  // 3. The potion from the bag, on bar 1 button 5, bar 2 button 1 and bar 3 button 5, one after
  // another while the menu stays open. Closed, the bag is back.
  await putPotion(page);
  for (const [n, i] of [
    [0, 4],
    [1, 0],
    [2, 4],
  ] as const) {
    await button(page, n, i).tap();
    await holds(page, id, n, i, ITEM);
  }
  expect(await button(page, 2, 4).getAttribute('aria-label')).toContain('Potion');
  await closeMenu(page);
  await page.locator('#inventory-bag').waitFor(SOON);

  // 4. Replace: the potion on bar 1 button 2, which holds the skill.
  await putPotion(page);
  await button(page, 0, 1).tap();
  await holds(page, id, 0, 1, ITEM);
  await closeMenu(page);
  await page.locator('#inventory-bag').getByRole('button', { name: 'Close' }).tap();
  await page.locator('#inventory-bag').waitFor({ state: 'detached' });

  // 5. Take off: Skill bar beside the points opens the menu in take-off mode; a tap empties
  // bar 2 button 4, and a tap on an empty button changes nothing.
  win = await openSkills(page);
  await win.locator('#skills-edit-bar').tap();
  await m.waitFor(SOON);
  expect(await page.locator('#bar-menu-off').getAttribute('aria-pressed')).toBe('true');
  await button(page, 1, 3).tap();
  await holds(page, id, 1, 3, EMPTY);
  const before = await onServer(page, id);
  await button(page, 1, 2).tap();
  await holds(page, id, 1, 2, EMPTY);
  expect(await onServer(page, id)).toEqual(before);
  await closeMenu(page);
  win = page.locator('#skills-window');
  await win.waitFor(SOON);
  await win.getByRole('button', { name: 'Close' }).tap();
  await win.waitFor({ state: 'detached' });

  // 6. In play, page by page: each slot on its bar and button.
  const arc = (i: number) => page.locator(`[data-slot="arc-${i}"]`);
  const now = () => page.locator('#touch-page-now').textContent();
  const toPage = async (p: string) => {
    while ((await now()) !== p) {
      const was = await now();
      await page.locator('#touch-page-other').tap();
      await expect.poll(now, SOON).not.toBe(was);
    }
  };
  const shows = async (i: number, want: Held) => {
    await expect.poll(() => arc(i).getAttribute('data-kind'), SOON).toBe(want.kind);
    expect(await arc(i).getAttribute('data-ref')).toBe(want.kind === 'empty' ? '0' : want.ref);
  };
  await toPage('1');
  await shows(1, ITEM);
  await shows(4, ITEM);
  await toPage('2');
  await shows(0, ITEM);
  await shows(3, EMPTY);
  await toPage('3');
  await shows(3, SKILL);
  await shows(4, ITEM);
  // On page 3 a tap on button 5 drinks a potion, and button 4 casts.
  const me = ctx.modules.api<Combat>('combat')!.entityOf(id)!;
  ctx.modules.api<Combat>('combat')!.damage(me, 50);
  expect(await arc(4).getAttribute('data-count')).toBe('5');
  await arc(4).tap();
  await expect.poll(() => arc(4).getAttribute('data-count'), SOON).toBe('4');
  const mp = async () =>
    Number(await page.locator('#hud-bar .hud-resource[data-key="mp"]').getAttribute('data-value'));
  // A monster beside the player for the skill to hit, once the page has heard of it.
  const here = await page.evaluate(() =>
    (globalThis as unknown as Debug).mmorpgDebug.world.net!.self()!,
  );
  const space = ctx.modules.api<WorldApi>('core-world')!.spaceOf(me as EntityId)!.id;
  const slime = ctx.modules.api<Mobs>('mobs')!.spawn(space, SLIME, { x: here.x + 24, y: here.y })!;
  await expect
    .poll(
      () =>
        page.evaluate(
          (e) => (globalThis as unknown as Debug).mmorpgDebug.world.net?.remote(e) !== undefined,
          slime,
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
  const mp0 = await mp();
  await arc(3).tap();
  await expect.poll(mp, SOON).toBeLessThan(mp0);

  // 7. As on the screen: each button from its bar's Action ring, over the button's width, as
  // the arc's button from the Action button, over its width.
  win = await openSkills(page);
  await win.locator('#skills-edit-bar').tap();
  await m.waitFor(SOON);
  const action = await boxOf(page.locator('#touch-attack'));
  for (let n = 0; n < 3; n++) {
    const ring = await boxOf(m.locator(`.bar-menu-bar[data-bar="${n}"] .bar-menu-action`));
    for (let i = 0; i < 5; i++) {
      const b = await boxOf(button(page, n, i));
      const hud = await boxOf(arc(i));
      const where = `bar ${n + 1} button ${i + 1}`;
      expect(Math.abs((b.x - ring.x) / b.w - (hud.x - action.x) / hud.w), where).toBeLessThan(0.05);
      expect(Math.abs((b.y - ring.y) / b.w - (hud.y - action.y) / hud.w), where).toBeLessThan(0.05);
    }
  }
  await closeMenu(page);
  expect(errors).toEqual([]);
  await page.context().close();
}

describe('the bar menu (B5.9k)', () => {
  it('on a phone: a skill and a potion on a chosen button of each bar, replaced, taken off, found in play', async () => {
    await run(
      'bar-phone@example.com',
      'Barphone',
      { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
      'b5.9k-bar-menu-phone.png',
    );
  }, 300_000);

  it('on an iPad: the same', async () => {
    await run(
      'bar-tablet@example.com',
      'Bartablet',
      { viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true },
      'b5.9k-bar-menu-tablet.png',
    );
  }, 300_000);
});
