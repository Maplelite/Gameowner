import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import type { AuctionApi } from '../../modules/auction/src/index.js';
import type { CashApi } from '../../modules/cash-shop/src/index.js';
import { rewards, seasons } from '../../modules/season-pass/src/index.js';
import { hotTimeSlots, type HotTimeApi } from '../../modules/hot-time/src/index.js';
import type { GuildsApi } from '../../modules/guilds/src/index.js';
import type { WantedApi } from '../../modules/wanted/src/index.js';
import { eggs, species, type PetsApi } from '../../modules/pets/src/index.js';
import { summonDefs } from '../../modules/summons/src/index.js';
import {
  defineModule,
  standardEvents,
  type ContentRow,
  type ContentTypeDef,
  type EntityId,
  type ModuleContext,
} from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { itemDefs, useDefs } from '@mmorpg/module-items';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { QuestsApi } from '@mmorpg/module-quests';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { lootTables } from '@mmorpg/module-loot';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The HUD layout sweep (owner, 8 November: "buttons never collide"). Every element the HUD
 * draws is measured on the page (its `data-slot` box and the bars, the EXP bar and its percent,
 * the quest tracker, the chat, the target frame, the open windows), at every screen and every
 * size pair, and no two may overlap by more than 2 px (a window with a window or with any
 * part of the HUD too), and none may leave the screen. Phones: 740x360, 844x390 and 932x430
 * (notched), and tablets in the touch layout (B5.9j): 1024x768, 1180x820 and 1366x1024 (the
 * last two with an iPad's home bar), each at Interface 50/80/100/120/150 by Controls
 * 50/100/150/200 (and in the light theme at three of those pairs), then with the settings and quests windows (one at a time: opening one closes
 * the other; on a tablet each at Controls 50, 100 and 200). Every tablet size first checks that
 * the touch layout is on, so a tablet that fell back to the PC layout fails. Computers: 1280x720 and
 * 1920x1080 at every Interface size, with both windows (side by side where there is room,
 * else the one opened last alone). Run it after every client change that touches the HUD.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];
const bodies = new Map<number, EntityId>();
let apis: { combat: CombatApi; world: WorldApi; quests: QuestsApi; inventory: InventoryApi };

interface Mobs {
  spawn(spaceId: string, mob: number, at: { x: number; y: number }): EntityId | undefined;
  despawn(entity: EntityId): void;
}

const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};
const SLASH = 1;
const POTION = 2;
const SLIME = 1;
const Q_SLIMES = 1;
const BOOT = 3;
const MOUSE = 2;

/** The auction house's API, from a social-layer probe (the main probe is gameplay). */
let auctionApi: AuctionApi;
let cashApi: CashApi;
let wantedApi: WantedApi;
let guildsApi: GuildsApi;
let hotApi: HotTimeApi;
let petsApi: PetsApi;
const socialProbe = defineModule({
  manifest: {
    id: 'phone-hud-social-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      auction: '^0.1.0',
      'cash-shop': '^0.1.0',
      guilds: '^0.1.0',
      'hot-time': '^0.1.0',
      wanted: '^0.1.0',
      pets: '^0.1.0',
    },
  },
  start(c) {
    petsApi = c.modules.api<PetsApi>('pets')!;
    auctionApi = c.modules.api<AuctionApi>('auction')!;
    cashApi = c.modules.api<CashApi>('cash-shop')!;
    wantedApi = c.modules.api<WantedApi>('wanted')!;
    guildsApi = c.modules.api<GuildsApi>('guilds')!;
    hotApi = c.modules.api<HotTimeApi>('hot-time')!;
  },
});

const probe = defineModule({
  manifest: {
    id: 'phone-hud-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      characters: '^0.1.0',
      skills: '^0.1.0',
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
      quests: '^0.1.0',
      inventory: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    ctx = c;
    apis = {
      combat: c.modules.api<CombatApi>('combat')!,
      world: c.modules.api<WorldApi>('core-world')!,
      quests: c.modules.api<QuestsApi>('quests')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
    };
  },
});
const mobs = () => ctx.modules.api<Mobs>('mobs')!;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  // Cut from the game (owner, 25 November) but still in the tree: loaded here for its window.
  ts = testServer(
    [...(await loadEnabledModules(sources, [...enabled, 'wanted'])), probe, socialProbe],
    {
      autoTick: true,
    },
  );
  await ts.server.start();
  await ts.server.seed();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 25 }),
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
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'max_hp' }), a);
  const skill = c.typeOf('skills.skill')!.def;
  for (const [id, name] of [
    [SLASH, 'Slash'],
    [SLASH + 10, 'Bash'],
  ] as const) {
    await c.saveDraft(
      skill,
      skill.schema.parse({
        id,
        name,
        job: 0,
        sp_per_level: 0,
        cost: { mp: 1 },
        casting: { active_ms: [0], recovery_ms: 150 },
        targeting: { shape: 'arc', range: 60 },
      }) as never,
      a,
    );
  }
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
  await c.saveDraft(
    itemDefs,
    itemDefs.schema.parse({ id: BOOT, name: 'Old Boot', kind: 'misc', max_stack: 10 }),
    a,
  );
  const mob = c.typeOf('mobs.mob')!.def;
  await c.saveDraft(
    mob,
    mob.schema.parse({
      id: SLIME,
      name: 'mob.slime.name',
      hp: 5000,
      wander_radius: 0,
      touch_damage: 0,
    }) as never,
    a,
  );
  // A mouse that drops a boot and 25 gold every time, for Pick.
  await c.saveDraft(
    lootTables,
    lootTables.schema.parse({
      key: 'mouse',
      entries: [{ item: BOOT, chance: 100 }],
      gold_chance: 100,
      gold_min: 25,
      gold_max: 25,
    }),
    a,
  );
  await c.saveDraft(
    mob,
    mob.schema.parse({
      id: MOUSE,
      hp: 10,
      loot_table: 'mouse',
      wander_radius: 0,
      touch_damage: 0,
    }) as never,
    a,
  );
  const quest = c.typeOf('quests.quest')!.def;
  await c.saveDraft(
    quest,
    quest.schema.parse({
      id: Q_SLIMES,
      name: 'quest.slimes.name',
      summary: 'quest.slimes.summary',
      level: 1,
      heading: 'main',
      steps: [{ objectives: [{ kind: 'kill', mob: SLIME, count: 2 }] }],
    }) as never,
    a,
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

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
    ui: {
      getState(): { uiSize: number; setSetting(key: string, value: unknown): void };
    };
    hudButtons: { register(spot: string, button: unknown): () => void };
    world: {
      hud: { setSlot(slot: number, kind: string, ref: number): void };
      net?: { self(): { x: number; y: number } | undefined };
    };
  };
};
const dbg = <T>(page: Page, fn: (d: Debug['mmorpgDebug']) => T) =>
  page.evaluate(`(${fn.toString()})(globalThis.mmorpgDebug)`) as Promise<T>;
const idOf = (page: Page) => dbg(page, (d) => d.game.getState().world!.characterId);
const setSetting = (page: Page, key: string, value: unknown) =>
  page.evaluate(
    ([k, v]) =>
      (globalThis as unknown as Debug).mmorpgDebug.ui.getState().setSetting(k as string, v),
    [key, value] as const,
  );

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  round: boolean;
}
const mid = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;

/** A phone's notch and rounded corners: the safe-area insets, as the browser would set them. */
async function insets(page: Page, i: { top: number; right: number; bottom: number; left: number }) {
  await page.evaluate(`(() => {
    const v = ${JSON.stringify(i)};
    const ui = document.getElementById('ui');
    const scale = Number(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale') || 1);
    for (const side of ['top', 'right', 'bottom', 'left']) {
      ui.style.setProperty('--safe-' + side, v[side] / scale + 'px');
    }
    window.dispatchEvent(new Event('resize'));
  })()`);
}

/** Parts of the HUD whose own box matters besides the `data-slot` ones. */
const EXTRA = [
  '#hud-bar',
  '#hud-level',
  '.hud-resource',
  '#hud-exp',
  '#skill-bar',
  '#menu-bar',
  '#quest-tracker',
  '#chat',
  '#chat-peek',
  '#target-panel',
  '#server-role',
  '#map-coords',
  '#quest-toast',
  '#hint',
  '#boss-bar',
  '#hud-gold',
  '#touch-page',
  '#touch-dpad',
  '#touch-attack',
  '#touch-pickup',
  '#top-menu',
  '#settings[role="dialog"]',
  '#quest-log',
  '#pvp-window',
  '#stats-window',
  '#rankings-window',
  '#season-pass-window',
  '#pets-window',
  '#bar-menu[role="dialog"]',
  '#guild-window',
  '#guild-center',
  '#inventory-storage',
  '#guild-invite',
  '#guild-symbol-window',
  '#trade-window',
  '#trade-invite',
  '#auction-window',
  '#cash-shop',
  '#dye-window',
  '#cash-won',
  '#use-prompt',
  '#megaphone-banner',
  '#wanted-window',
  '#hot-time',
];

/** Everything the HUD shows now: its boxes, with a name each. */
async function parts(page: Page): Promise<(Box & { name: string; id: number })[]> {
  return (await page.evaluate(`((extra) => {
    const out = [];
    const seen = new Set();
    const add = (el, name) => {
      if (seen.has(el)) return;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.display === 'none' || style.visibility === 'hidden') return;
      seen.add(el);
      el.dataset.sweep = String(out.length);
      out.push({ name, id: out.length, x: r.left, y: r.top, w: r.width, h: r.height,
        round: el.dataset.shape === 'round' });
    };
    for (const el of document.querySelectorAll('#ui [data-slot]')) {
      const slot = el.dataset.slot;
      if (/^[0-9]+$/.test(slot) || el.closest('[role="dialog"]:not([data-slot])')) continue;
      if (el.parentElement.closest('[data-slot="chat-open"]')) continue;
      add(el, slot);
    }
    for (const sel of extra) for (const el of document.querySelectorAll('#ui ' + sel)) add(el, sel);
    return out;
  })(${JSON.stringify(EXTRA)})`)) as (Box & { name: string; id: number })[];
}

/** How far two boxes go into each other (round buttons are circles); 0 when apart. */
function depth(a: Box, b: Box): number {
  if (a.round && b.round) {
    const p = mid(a);
    const q = mid(b);
    return Math.max(0, (a.w + b.w) / 2 - Math.hypot(p.x - q.x, p.y - q.y));
  }
  const x = Math.min(right(a), right(b)) - Math.max(a.x, b.x);
  const y = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
  return x > 0 && y > 0 ? Math.min(x, y) : 0;
}

/** Whether one element holds the other (a bar's number inside the bar is no collision). */
function nested(page: Page, a: number, b: number): Promise<boolean> {
  return page.evaluate(`((i, j) => {
    const x = document.querySelector('[data-sweep="' + i + '"]');
    const y = document.querySelector('[data-sweep="' + j + '"]');
    return x.contains(y) || y.contains(x);
  })(${a}, ${b})`) as Promise<boolean>;
}

/** The two windows the sweep opens. */
const SETTINGS = '#settings[role="dialog"]';
const QUESTS = '#quest-log';

/** Which of the two windows are on the screen now. */
async function windowsOpen(page: Page): Promise<{ settings: boolean; quests: boolean }> {
  return {
    settings: (await page.locator(SETTINGS).count()) > 0,
    quests: (await page.locator(QUESTS).count()) > 0,
  };
}

/**
 * Finds every collision and every element off the screen at one size, once the layout has
 * settled: a slow machine can take more than the fixed wait to move or close a window after the
 * size changed under it, so the sweep measures again for up to 2.5 s and keeps only what stays.
 */
async function sweep(page: Page, label: string, w: number, h: number): Promise<string[]> {
  let found = await sweepOnce(page, label, w, h);
  for (let i = 0; i < 12 && found.length > 0; i++) {
    await page.waitForTimeout(200);
    found = await sweepOnce(page, label, w, h);
  }
  return found;
}

/** Finds every collision and every element off the screen at one size, as it is now. */
async function sweepOnce(page: Page, label: string, w: number, h: number): Promise<string[]> {
  await page.evaluate(
    `document.querySelectorAll('[data-sweep]').forEach((e) => e.removeAttribute('data-sweep'))`,
  );
  const all = await parts(page);
  const found: string[] = [];
  for (const p of all) {
    if (p.x < -1 || p.y < -1 || right(p) > w + 1 || bottom(p) > h + 1) {
      found.push(`${label}: ${p.name} is off the screen ${JSON.stringify([p.x, p.y, p.w, p.h])}`);
    }
  }
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]!;
      const b = all[j]!;
      // Every pair: a window with a window, a window with the HUD, the HUD with itself. The
      // HUD a window covers is hidden (not measured), never drawn under it.
      const d = depth(a, b);
      if (d > 2 && !(await nested(page, a.id, b.id))) {
        found.push(
          `${label}: ${a.name} and ${b.name} overlap by ${d.toFixed(1)} px ${JSON.stringify([
            [a.x, a.y, a.w, a.h],
            [b.x, b.y, b.w, b.h],
          ])}`,
        );
      }
    }
  }
  return found;
}

/** The bar menu's own parts (B5.9k): what must sit wholly inside its frame, apart. */
const MENU_PARTS = [
  '#bar-menu > div:first-child strong',
  '#bar-menu-close',
  '#bar-menu-off',
  '#bar-menu .bar-menu-bar',
  '#bar-menu .bar-menu-label',
  '#bar-menu .bar-menu-button',
];

/** Waits until the bar menu stops moving: its frame and first button the same two frames apart. */
async function settled(page: Page): Promise<void> {
  const read = () =>
    page.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const box = (s) => { const r = document.querySelector(s)?.getBoundingClientRect();
        return r ? [r.left, r.top, r.width, r.height].join() : ''; };
      done(box('#bar-menu') + '|' + box('.bar-menu-button'));
    })))`) as Promise<string>;
  let last = '';
  await expect
    .poll(
      async () => {
        const now = await read();
        const same = now === last && now !== '|';
        last = now;
        return same;
      },
      { timeout: 10_000, interval: 0 },
    )
    .toBe(true);
}

/**
 * Inside the bar menu (B5.9k): the title, the X, Take off, the bars, their labels and the 15
 * buttons each wholly inside the frame, no two of them overlapping (circles as circles), and
 * each button at least 28 screen pixels across. Gives the findings and the smallest button.
 */
async function menuInside(page: Page, label: string): Promise<{ found: string[]; button: number }> {
  const got = (await page.evaluate(`((sels) => {
    const frame = document.querySelector('#bar-menu').getBoundingClientRect();
    const out = [];
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        out.push({ name: sel + (el.dataset.slot !== undefined ? '[' + el.dataset.slot + ']' : el.dataset.bar !== undefined ? '[bar ' + el.dataset.bar + ']' : ''),
          sel, x: r.left, y: r.top, w: r.width, h: r.height, round: el.dataset.shape === 'round',
          el: out.length });
      }
    }
    return { frame: { x: frame.left, y: frame.top, w: frame.width, h: frame.height }, out };
  })(${JSON.stringify(MENU_PARTS)})`)) as {
    frame: { x: number; y: number; w: number; h: number };
    out: (Box & { name: string; sel: string })[];
  };
  const found: string[] = [];
  const f = got.frame;
  for (const p of got.out) {
    if (
      p.x < f.x - 0.5 ||
      p.y < f.y - 0.5 ||
      right(p) > f.x + f.w + 0.5 ||
      bottom(p) > f.y + f.h + 0.5
    ) {
      found.push(
        `${label}: ${p.name} is not wholly inside the bar menu ${JSON.stringify([p.x, p.y, p.w, p.h])}`,
      );
    }
  }
  const counts = (sel: string) => got.out.filter((p) => p.sel.endsWith(sel)).length;
  if (counts('.bar-menu-button') !== 15 || counts('.bar-menu-label') !== 3) {
    found.push(
      `${label}: the bar menu shows ${counts('.bar-menu-button')} buttons and ${counts('.bar-menu-label')} labels`,
    );
  }
  // No two apart parts overlap; a bar holds its own label and buttons.
  const flat = got.out.filter((p) => !p.sel.endsWith('.bar-menu-bar'));
  for (let i = 0; i < flat.length; i++) {
    for (let j = i + 1; j < flat.length; j++) {
      const d = depth(flat[i]!, flat[j]!);
      if (d > 0.5)
        found.push(`${label}: ${flat[i]!.name} and ${flat[j]!.name} overlap by ${d.toFixed(1)} px`);
    }
  }
  const bars = got.out.filter((p) => p.sel.endsWith('.bar-menu-bar'));
  for (let i = 0; i < bars.length; i++) {
    for (let j = i + 1; j < bars.length; j++) {
      const d = depth(bars[i]!, bars[j]!);
      if (d > 0.5)
        found.push(`${label}: ${bars[i]!.name} and ${bars[j]!.name} overlap by ${d.toFixed(1)} px`);
    }
  }
  const buttons = got.out.filter((p) => p.sel.endsWith('.bar-menu-button'));
  const button = Math.min(...buttons.map((b) => Math.min(b.w, b.h)));
  if (button < 28) found.push(`${label}: a bar menu button is ${button.toFixed(1)} px across`);
  return { found, button };
}

/** The smallest bar menu button the sweep measured, and where. */
const smallest = { px: Infinity, where: '' };
function noteSmallest(px: number, where: string) {
  if (px < smallest.px) Object.assign(smallest, { px, where });
}

/** Opens the bar menu with the skill in hand: the skills window from the Menu, the skill, its card's button. */
async function openBarMenu(page: Page): Promise<void> {
  await page.locator('#menu-button').tap();
  await page.locator('#menu-equipment').tap();
  await page.locator('#equipment-skills').tap();
  const skills = page.locator('#skills-window');
  await skills.waitFor({ timeout: 10_000 });
  await skills.locator(`.skill-row[data-skill="${SLASH}"] .skill-name`).tap();
  await page.locator('#skill-card .card-bar').tap();
  await page.locator('#bar-menu').waitFor({ timeout: 10_000 });
}

const INTERFACE = [50, 80, 100, 120, 150];
const CONTROLS = [50, 100, 150, 200];
const PHONES: [
  string,
  number,
  number,
  { top: number; right: number; bottom: number; left: number },
][] = [
  ['740x360', 740, 360, { top: 0, right: 0, bottom: 0, left: 0 }],
  ['844x390', 844, 390, { top: 0, right: 0, bottom: 0, left: 0 }],
  ['notched 932x430', 932, 430, { top: 0, right: 47, bottom: 21, left: 47 }],
];
/** Tablets held sideways, in the touch layout (B5.9j): an iPad with a Home button, then two with a home bar. */
const TABLETS: typeof PHONES = [
  ['tablet 1024x768', 1024, 768, { top: 0, right: 0, bottom: 0, left: 0 }],
  ['tablet 1180x820', 1180, 820, { top: 0, right: 0, bottom: 20, left: 0 }],
  ['tablet 1366x1024', 1366, 1024, { top: 0, right: 0, bottom: 20, left: 0 }],
];
/** Every touch screen the sweep measures. */
const TOUCH_SCREENS = [...PHONES, ...TABLETS];
const isTablet = (name: string) => TABLETS.some(([n]) => n === name);

/**
 * At a tablet size, the touch layout must be on (B5.9j): `#touch` with its five arc buttons and
 * the Action button. A tablet that fell back to the PC layout is a finding, never a quiet pass.
 */
async function touchOn(page: Page, label: string): Promise<string[]> {
  const got = (await page.evaluate(`({
    touch: document.querySelectorAll('#touch').length,
    arc: document.querySelectorAll('#ui [data-slot^="arc-"]').length,
    action: document.querySelectorAll('#touch-attack').length,
  })`)) as { touch: number; arc: number; action: number };
  return got.touch === 1 && got.arc === 5 && got.action === 1
    ? []
    : [`${label}: the touch layout is off (${JSON.stringify(got)})`];
}

/** The sweep at a touch screen's size: on a tablet, the touch layout checked first. */
async function touchSweep(page: Page, name: string, label: string, w: number, h: number) {
  return [
    ...(isTablet(name) ? await touchOn(page, label) : []),
    ...(await sweep(page, label, w, h)),
  ];
}

describe('the HUD layout sweep', () => {
  it(
    'no two elements overlap and none leave the screen on a phone or a tablet, at every size pair',
    { timeout: 1_800_000 },
    async () => {
      const page = await join('ana@example.com', 'Anika', PHONE);
      const id = await idOf(page);
      await page.locator('#touch').waitFor();
      // A target, a tracked quest and chat lines, so the busiest screen is checked. The target
      // panel is off by default (owner, 14 November); switched on here, so its slot is swept.
      await ts.server.settings.set('targeting', { targetPanel: true });
      // The frame-rate overlay is on too (owner, 15 November: it sat on the Menu and the bars).
      await setSetting(page, 'overlay', true);
      await page.locator('#frame-overlay').waitFor();
      const me = bodies.get(id)!;
      const here = apis.world.position(me)!;
      const slime = mobs().spawn(apis.world.spaceOf(me)!.id, SLIME, { x: here.x + 24, y: here.y })!;
      await apis.quests.start(id, Q_SLIMES);
      await page.locator('#quest-tracker').waitFor({ timeout: 20_000 });
      await page.locator('#touch-attack').tap();
      await page.locator('#target-panel').waitFor({ timeout: 15_000 });
      const found: string[] = [];
      // The quest toast is up for a few seconds: look at it first, at the corner sizes.
      await page
        .locator('#quest-toast')
        .waitFor({ timeout: 5000 })
        .catch(() => undefined);
      for (const [name, w, h] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of [50, 150]) {
          await setSetting(page, 'uiSize', ui);
          await page.waitForTimeout(80);
          found.push(
            ...(await touchSweep(page, name, `${name} interface ${ui} with the toast`, w, h)),
          );
        }
      }
      // Another player talks, so the phone's chat lines are on the screen too.
      const other = await join('bo@example.com', 'Bowen', {
        viewport: { width: 1280, height: 720 },
      });
      for (const n of [1, 2, 3, 4, 5]) {
        await other.keyboard.press('Enter');
        await other.locator('#chat-input').fill(`line ${n}`);
        await other.keyboard.press('Enter');
        await other.waitForTimeout(1100);
      }
      await page.locator('#chat-peek .chat-peek-line').nth(2).waitFor({ timeout: 10_000 });
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const controls of CONTROLS) {
            await setSetting(page, 'uiSize', ui);
            await setSetting(page, 'controlsSize', controls);
            await page.waitForTimeout(60);
            await insets(page, inset);
            await page.waitForTimeout(120);
            const label = `${name} interface ${ui} controls ${controls}`;
            found.push(...(await touchSweep(page, name, label, w, h)));
            // For the report (B5.9j): two tablets' HUDs.
            const shot =
              name === 'tablet 1180x820' && ui === 100 && controls === 100
                ? 'b5.9j-tablet-1180x820-ui100-c100.png'
                : name === 'tablet 1366x1024' && ui === 50 && controls === 200
                  ? 'b5.9j-tablet-1366x1024-ui50-c200.png'
                  : '';
            if (shot) await page.screenshot({ path: resolve(dir, shot) });
          }
        }
      }
      // The light theme (owner, 14 November: the controls' bug showed in both themes): the
      // same screens at the corner size pairs and at 100%.
      await setSetting(page, 'colorMode', 'light');
      await expect.poll(() => page.locator('#ui').getAttribute('data-mode')).toBe('light');
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const [ui, controls] of [
          [50, 50],
          [100, 100],
          [150, 200],
        ] as const) {
          await setSetting(page, 'uiSize', ui);
          await setSetting(page, 'controlsSize', controls);
          await page.waitForTimeout(60);
          await insets(page, inset);
          await page.waitForTimeout(120);
          const label = `light ${name} interface ${ui} controls ${controls}`;
          found.push(...(await touchSweep(page, name, label, w, h)));
        }
      }
      await setSetting(page, 'colorMode', 'dark');
      // The settings window and the quests window (B2.19c), at every phone and every
      // interface size. A phone has room for one window: opening one closes the other, and
      // the HUD under the open one is hidden, never drawn under it.
      await setSetting(page, 'uiSize', 100);
      await setSetting(page, 'controlsSize', 100);
      /** Opens a window from the Menu button, the open one closed first by its X. */
      const openFromMenu = async (entry: 'settings' | 'quests') => {
        const open = await windowsOpen(page);
        if (open.settings) await page.locator('#settings-title button').tap();
        if (open.quests) await page.locator('#quest-log-close').tap();
        await page.locator('#menu-button').tap();
        await page.locator(`#menu-${entry}`).tap();
        await page.locator(entry === 'settings' ? SETTINGS : QUESTS).waitFor();
      };
      await openFromMenu('settings');
      // From the menu again with the settings window open: the quests window takes its place.
      await page.locator('#menu-button').tap();
      await page.locator('#menu-quests').tap();
      await page.locator(QUESTS).waitFor();
      expect(await windowsOpen(page)).toEqual({ settings: false, quests: true });
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(page, 'uiSize', ui);
          await page.waitForTimeout(80);
          await insets(page, inset);
          await page.waitForTimeout(300);
          const label = `${name} interface ${ui}`;
          // The one open window, after the size changed under it.
          expect(await windowsOpen(page), label).toEqual({ settings: false, quests: true });
          found.push(...(await touchSweep(page, name, `${label} with the quests window`, w, h)));
          // Each window opened at this size, alone.
          await openFromMenu('settings');
          await page.waitForTimeout(300);
          expect(await windowsOpen(page), label).toEqual({ settings: true, quests: false });
          found.push(...(await touchSweep(page, name, `${label} with the settings window`, w, h)));
          if (name === 'tablet 1180x820' && ui === 100) {
            await page.screenshot({ path: resolve(dir, 'b5.9j-tablet-1180x820-settings.png') });
          }
          // The settings window at the smallest and largest Controls sizes too (B2.19d), each
          // opened at that size.
          for (const controls of [50, 200]) {
            await setSetting(page, 'controlsSize', controls);
            await openFromMenu('settings');
            await page.waitForTimeout(300);
            expect(await windowsOpen(page), label).toEqual({ settings: true, quests: false });
            found.push(
              ...(await touchSweep(
                page,
                name,
                `${label} controls ${controls} with the settings window`,
                w,
                h,
              )),
            );
            // On a tablet the quests window too, opened at this Controls size (B5.9j).
            if (isTablet(name)) {
              await openFromMenu('quests');
              await page.waitForTimeout(300);
              expect(await windowsOpen(page), label).toEqual({ settings: false, quests: true });
              found.push(
                ...(await touchSweep(
                  page,
                  name,
                  `${label} controls ${controls} with the quests window`,
                  w,
                  h,
                )),
              );
            }
          }
          await setSetting(page, 'controlsSize', 100);
          await openFromMenu('quests');
          await page.waitForTimeout(300);
          expect(await windowsOpen(page), label).toEqual({ settings: false, quests: true });
          found.push(
            ...(await touchSweep(page, name, `${label} with the quests window opened`, w, h)),
          );
        }
      }
      // The bar menu (B5.9k), opened with the skill in hand, at every phone, every Interface
      // size and every Controls size: swept with the HUD, and its own parts checked inside it.
      await page.locator('#quest-log-close').tap();
      await page.locator(QUESTS).waitFor({ state: 'detached' });
      await ctx.modules
        .api<{ learn(c: number, s: number): Promise<unknown> }>('skills')!
        .learn(id, SLASH);
      await setSetting(page, 'uiSize', 100);
      await openBarMenu(page);
      for (const [name, w, h, inset] of PHONES) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const controls of CONTROLS) {
            await setSetting(page, 'uiSize', ui);
            await setSetting(page, 'controlsSize', controls);
            await insets(page, inset);
            await settled(page);
            const label = `${name} interface ${ui} controls ${controls} with the bar menu`;
            expect(await page.locator('#bar-menu').count(), label).toBe(1);
            found.push(...(await sweep(page, label, w, h)));
            const inside = await menuInside(page, label);
            found.push(...inside.found);
            noteSmallest(inside.button, label);
          }
        }
      }
      console.log(
        `the smallest bar menu button: ${smallest.px.toFixed(1)} px at ${smallest.where}`,
      );
      mobs().despawn(slime);
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'the bar menu fits a tablet in the touch layout, at every Interface and Controls size (B5.9k)',
    { timeout: 900_000 },
    async () => {
      const TABLETS = [
        [1024, 768],
        [1180, 820],
        [1366, 1024],
      ] as const;
      const [w0, h0] = TABLETS[0];
      const page = await join('tab@example.com', 'Tabitha', {
        viewport: { width: w0, height: h0 },
        isMobile: true,
        hasTouch: true,
      });
      const id = await idOf(page);
      await page.locator('#touch').waitFor();
      await ctx.modules
        .api<{ learn(c: number, s: number): Promise<unknown> }>('skills')!
        .learn(id, SLASH);
      await openBarMenu(page);
      const found: string[] = [];
      // The tablet HUD itself is B5.9j's: its own findings are listed, not counted here.
      const others: string[] = [];
      for (const [w, h] of TABLETS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const controls of CONTROLS) {
            await setSetting(page, 'uiSize', ui);
            await setSetting(page, 'controlsSize', controls);
            await settled(page);
            const label = `${w}x${h} interface ${ui} controls ${controls} with the bar menu`;
            expect(await page.locator('#bar-menu').count(), label).toBe(1);
            for (const f of await sweep(page, label, w, h)) {
              (f.includes('bar-menu') ? found : others).push(f);
            }
            const inside = await menuInside(page, label);
            found.push(...inside.found);
            noteSmallest(inside.button, label);
          }
        }
      }
      console.log(
        `the smallest bar menu button: ${smallest.px.toFixed(1)} px at ${smallest.where}`,
      );
      if (others.length)
        console.log(`tablet HUD findings outside the bar menu:\n${others.join('\n')}`);
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'the guild window and the guild invite fit every phone, tablet and computer (b77b)',
    { timeout: 2_400_000 },
    async () => {
      const gold = ctx.modules.api<{
        gold: { change(c: number, n: number, why: string): Promise<unknown> };
      }>('characters')!.gold;
      await ts.server.settings.set('guilds', { atCenter: false, minLevel: 1 });
      // Guild skills (b77f, b77g), so the window shows its points and skills section too.
      const a = { author: 'test' };
      const c = ts.server.content;
      await c.saveDraft(statDefs, statDefs.schema.parse({ key: 'attack', kind: 'base' }), a);
      const skill = c.typeOf('guilds.skill')!.def;
      for (const [key, name] of [
        ['might', 'Might of the Many'],
        ['ward', 'Shared Ward'],
      ] as const) {
        await c.saveDraft(
          skill,
          skill.schema.parse({
            key,
            name,
            description: 'Every member gains a little attack for each level.',
            max_level: 5,
            points: 100,
            modifiers: [{ stat: 'attack', value: 2 }],
          }) as never,
          a,
        );
      }
      expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
      const pc = await join('gm@example.com', 'Gwendolyn', {
        viewport: { width: 1280, height: 720 },
      });
      const master = await idOf(pc);
      await gold.change(master, 100_000, 'test');
      // The founder founds and invites through her own window (the probe is gameplay, guilds social).
      await pc.keyboard.press('KeyG');
      await pc.locator('#guild-found-name').fill('Night Owls');
      await pc.locator('#guild-found').click();
      await pc.locator('#guild-roster').waitFor({ timeout: 15_000 });
      await pc.keyboard.press('KeyG');
      await pc.locator('#guild-window').waitFor({ state: 'detached' });
      const found: string[] = [];
      /** A guild invite waits on `page`, is swept, and is declined. */
      const invited = async (page: Page, name: string, label: string, w: number, h: number) => {
        await pc.keyboard.press('KeyG');
        await pc.locator('#guild-invite-name').fill(name);
        await pc.locator('#guild-invite-send').click();
        await pc.keyboard.press('KeyG');
        await pc.locator('#guild-window').waitFor({ state: 'detached' });
        await page.locator('#guild-invite').waitFor({ timeout: 10_000 });
        await page.waitForTimeout(300);
        found.push(...(await sweep(page, `${label} with the guild invite`, w, h)));
        await page.screenshot({ path: resolve(dir, 'guild-invite-sweep.png') });
        await page.locator('#guild-decline').click({ timeout: 10_000 });
        await page.locator('#guild-invite').waitFor({ state: 'detached' });
      };
      // Computers: the founder's window (the roster) opened with G, then an invite.
      const other = await join('gi@example.com', 'Gideon', {
        viewport: { width: 1280, height: 720 },
      });
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        for (const page of [pc, other]) await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const page of [pc, other]) await setSetting(page, 'uiSize', ui);
          const label = `${w}x${h} interface ${ui}`;
          await pc.keyboard.press('KeyG');
          await pc.locator('#guild-window').waitFor();
          await pc.locator('#guild-skills').waitFor();
          await pc.waitForTimeout(300);
          found.push(...(await sweep(pc, `${label} with the guild window`, w, h)));
          await pc.keyboard.press('KeyG');
          await pc.locator('#guild-window').waitFor({ state: 'detached' });
          await invited(other, 'Gideon', label, w, h);
        }
      }
      // Touch screens: the window from the Menu (the founding form), then an invite.
      const page = await join('gp@example.com', 'Galina', PHONE);
      await page.locator('#touch').waitFor();
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of [50, 100, 150]) {
          await setSetting(page, 'uiSize', ui);
          await setSetting(page, 'controlsSize', 100);
          await insets(page, inset);
          const label = `${name} interface ${ui} controls 100`;
          await page.locator('#menu-button').tap();
          await page.locator('#menu-guild').tap();
          await page.locator('#guild-window').waitFor();
          await page.waitForTimeout(300);
          found.push(...(await touchSweep(page, name, `${label} with the guild window`, w, h)));
          await page.locator('#menu-button').tap();
          await page.locator('#menu-guild').tap();
          await page.locator('#guild-window').waitFor({ state: 'detached' });
          await invited(page, 'Galina', label, w, h);
        }
      }
      // The iPad held upright too.
      await page.setViewportSize({ width: 768, height: 1024 });
      for (const ui of [50, 100, 150]) {
        await setSetting(page, 'uiSize', ui);
        const label = `ipad 768x1024 interface ${ui} controls 100`;
        await page.locator('#menu-button').tap();
        await page.locator('#menu-guild').tap();
        await page.locator('#guild-window').waitFor();
        await page.waitForTimeout(300);
        found.push(...(await sweep(page, `${label} with the guild window`, 768, 1024)));
        await page.locator('#menu-button').tap();
        await page.locator('#menu-guild').tap();
        await page.locator('#guild-window').waitFor({ state: 'detached' });
        await invited(page, 'Galina', label, 768, 1024);
      }
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'the trade window and the trade request fit every phone, tablet and computer (B7.6c)',
    { timeout: 1_800_000 },
    async () => {
      const found: string[] = [];
      const ask = async (from: Page, to: Page) => {
        const id = await idOf(to);
        await from.evaluate(
          (c) =>
            (
              globalThis as unknown as {
                mmorpgDebug: {
                  playerUi: { getState(): { openMenu(c: number, at: object): void } };
                };
              }
            ).mmorpgDebug.playerUi
              .getState()
              .openMenu(c, { x: 400, y: 300 }),
          id,
        );
        await from.locator('#player-menu [data-action="trade.request"]').click({ timeout: 15_000 });
        await to.locator('#trade-invite').waitFor({ timeout: 15_000 });
      };
      /** Opens a trade from `pc` to `page`, sweeps the request and both windows, and ends it. */
      const both = async (page: Page, label: string, w: number, h: number, touch?: string) => {
        await ask(pc, page);
        await page.waitForTimeout(300);
        found.push(
          ...(touch
            ? await touchSweep(page, touch, `${label} with the trade request`, w, h)
            : await sweep(page, `${label} with the trade request`, w, h)),
        );
        await page.locator('#trade-accept').click();
        await page.locator('#trade-window').waitFor({ timeout: 15_000 });
        await page.waitForTimeout(300);
        found.push(
          ...(touch
            ? await touchSweep(page, touch, `${label} with the trade window`, w, h)
            : await sweep(page, `${label} with the trade window`, w, h)),
        );
        await page.screenshot({ path: resolve(dir, 'trade-sweep.png') });
        await page.locator('#trade-cancel').click();
        await page.locator('#trade-window').waitFor({ state: 'detached', timeout: 15_000 });
        await pc.locator('#trade-window').waitFor({ state: 'detached', timeout: 15_000 });
      };
      const pc = await join('tr@example.com', 'Trina', { viewport: { width: 1280, height: 720 } });
      const other = await join('to@example.com', 'Toller', {
        viewport: { width: 1280, height: 720 },
      });
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await other.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(other, 'uiSize', ui);
          await both(other, `${w}x${h} interface ${ui}`, w, h);
        }
      }
      const phone = await join('tp@example.com', 'Tamsin', PHONE);
      await phone.locator('#touch').waitFor();
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await phone.setViewportSize({ width: w, height: h });
        for (const ui of [50, 100, 150]) {
          await setSetting(phone, 'uiSize', ui);
          await setSetting(phone, 'controlsSize', 100);
          await insets(phone, inset);
          await both(phone, `${name} interface ${ui} controls 100`, w, h, name);
        }
      }
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'the auction house fits every phone, tablet and computer, on each of its tabs (B7.10)',
    { timeout: 1_800_000 },
    async () => {
      const auction = auctionApi;
      const found: string[] = [];
      /** Opens it as an auctioneer would, sweeps Browse, Sell (an item picked) and My listings. */
      const tabs = async (page: Page, label: string, w: number, h: number, touch?: string) => {
        const id = await idOf(page);
        await auction.opened(id);
        await page.locator('#auction-window').waitFor({ timeout: 15_000 });
        const check = async (what: string) => {
          await page.waitForTimeout(300);
          const where = `${label} with the auction house ${what}`;
          found.push(
            ...(touch
              ? await touchSweep(page, touch, where, w, h)
              : await sweep(page, where, w, h)),
          );
        };
        await page.locator('[data-auction-row]').first().waitFor({ timeout: 15_000 });
        await check('browsing');
        await page.locator('#auction-filters-toggle').click();
        await page.locator('#auction-filters').waitFor();
        if (await page.locator('#auction-add-stat').isVisible()) {
          await page.locator('#auction-add-stat').click();
        }
        await check('with every filter open');
        await page.locator('#auction-filters-toggle').click();
        await page.locator('[data-auction-row]').first().click();
        await page.locator('#auction-chosen').waitFor();
        await check('on a listing');
        await page.locator('#auction-tab-sell').click();
        await page.locator('#auction-bag [data-auction-bag]').first().click();
        await check('selling');
        await page.locator('#auction-tab-mine').click();
        await check('on my listings');
        await page.screenshot({ path: resolve(dir, 'auction-sweep.png') });
        auction.closed(id);
        await page.locator('#auction-window').waitFor({ state: 'detached', timeout: 15_000 });
      };
      const pc = await join('au@example.com', 'Aurel', { viewport: { width: 1280, height: 720 } });
      // A listing to see: a sword put up by the computer player, a sword in each bag to sell.
      const pcId = await idOf(pc);
      await apis.inventory.add(pcId, [{ item: 2 }, { item: 2 }], { reason: 'test' });
      await auctionApi.opened(pcId);
      const sword = (await apis.inventory.contents(pcId)).find(
        (i) => i.place === 'bag' && i.itemId === 2,
      )!;
      await ts.server.settings.set('auction', { minFee: 0, feePercent: 0 });
      await auctionApi.list(pcId, sword.tab, sword.slot, 1, 1234);
      auctionApi.closed(pcId);
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await pc.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(pc, 'uiSize', ui);
          await tabs(pc, `${w}x${h} interface ${ui}`, w, h);
        }
      }
      const phone = await join('ap@example.com', 'Apollo', PHONE);
      await phone.locator('#touch').waitFor();
      await apis.inventory.add(await idOf(phone), [{ item: 2 }], { reason: 'test' });
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await phone.setViewportSize({ width: w, height: h });
        for (const ui of [50, 100, 150]) {
          await setSetting(phone, 'uiSize', ui);
          await setSetting(phone, 'controlsSize', 100);
          await insets(phone, inset);
          await tabs(phone, `${name} interface ${ui} controls 100`, w, h, name);
        }
      }
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'the cash shop, its locker and history, the dyer, the wanted board, the Guild Center, storage and the bank fit every phone, tablet and computer (B7.11, B8.2c)',
    // Seven windows at every size: over half an hour on a busy machine.
    { timeout: 3_600_000 },
    async () => {
      const found: string[] = [];
      const check = async (page: Page, label: string, w: number, h: number, touch?: string) => {
        await page.waitForTimeout(300);
        found.push(
          ...(touch ? await touchSweep(page, touch, label, w, h) : await sweep(page, label, w, h)),
        );
      };
      const toggle = async (page: Page, touch?: string) => {
        if (touch) {
          await page.locator('#menu-button').tap();
          await page.locator('#menu-cashshop').tap();
        } else await page.locator('#menu-cashshop').click();
      };
      const all = async (page: Page, label: string, w: number, h: number, touch?: string) => {
        await toggle(page, touch);
        await page
          .locator('#cash-shop')
          .waitFor({ timeout: 15_000 })
          .catch(async (err: unknown) => {
            await page.screenshot({ path: resolve(dir, 'cash-sweep-fail.png') });
            throw err;
          });
        await check(page, `${label} with the cash shop`, w, h, touch);
        await page.locator('#cash-tab-locker').click();
        await check(page, `${label} with the cash locker`, w, h, touch);
        await page.locator('#cash-tab-history').click();
        await check(page, `${label} with the cash history`, w, h, touch);
        await page.screenshot({ path: resolve(dir, 'cash-sweep.png') });
        await toggle(page, touch);
        await page.locator('#cash-shop').waitFor({ state: 'detached', timeout: 15_000 });
        const id = await idOf(page);
        cashApi.openDye(id);
        await page.locator('#dye-window').waitFor({ timeout: 15_000 });
        await check(page, `${label} with the dyer`, w, h, touch);
        cashApi.closeDye(id);
        await page.locator('#dye-window').waitFor({ state: 'detached', timeout: 15_000 });
        await wantedApi.opened(id);
        await page.locator('#wanted-window').waitFor({ timeout: 15_000 });
        await check(page, `${label} with the wanted board`, w, h, touch);
        wantedApi.closed(id);
        await page.locator('#wanted-window').waitFor({ state: 'detached', timeout: 15_000 });
        await guildsApi.openCenter(id);
        await page.locator('#guild-center').waitFor({ timeout: 15_000 });
        await check(page, `${label} with the Guild Center`, w, h, touch);
        guildsApi.closeCenter(id);
        await page.locator('#guild-center').waitFor({ state: 'detached', timeout: 15_000 });
        // Storage and the bank (owner, 18 November): one window, a tab for each. A sweep's taps
        // may close it, so it is opened afresh for each tab.
        for (const tab of ['storage', 'bank'] as const) {
          await apis.inventory.storage.open(id);
          await page.locator('#inventory-storage').waitFor({ timeout: 15_000 });
          await page.locator(`#storage-tab-${tab}`).click();
          await check(page, `${label} with the ${tab}`, w, h, touch);
          apis.inventory.storage.close(id);
          await page.locator('#inventory-storage').waitFor({ state: 'detached', timeout: 15_000 });
        }
      };
      // A hot time on through the whole sweep (owner, 18 November): its pill on the HUD too.
      const at = new Date();
      await ts.server.content.saveDraft(
        hotTimeSlots,
        {
          id: 1,
          day: at.getUTCDay(),
          start: at.getUTCHours() * 60 + at.getUTCMinutes(),
          minutes: 1440,
          exp: 100,
          drops: 100,
          craft: 100,
          gold: 100,
        } as ContentRow<typeof hotTimeSlots>,
        { author: 'test' },
      );
      await ts.server.content.publish({ author: 'test' });
      hotApi.tick();
      const pc = await join('cs@example.com', 'Cassia', { viewport: { width: 1280, height: 720 } });
      await pc.locator('#hot-time').waitFor({ timeout: 15_000 });
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await pc.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(pc, 'uiSize', ui);
          await all(pc, `${w}x${h} interface ${ui}`, w, h);
        }
      }
      const phone = await join('cp@example.com', 'Cyprian', PHONE);
      await phone.locator('#touch').waitFor();
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await phone.setViewportSize({ width: w, height: h });
        for (const ui of [50, 100, 150]) {
          await setSetting(phone, 'uiSize', ui);
          await setSetting(phone, 'controlsSize', 100);
          await insets(phone, inset);
          await all(phone, `${name} interface ${ui} controls 100`, w, h, name);
        }
      }
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'the guild symbol editor beside the guild window fits every phone, tablet and computer (b77i)',
    { timeout: 1_800_000 },
    async () => {
      const gold = ctx.modules.api<{
        gold: { change(c: number, n: number, why: string): Promise<unknown> };
      }>('characters')!.gold;
      await ts.server.settings.set('guilds', { atCenter: false, minLevel: 1, createFee: 0 });
      const found: string[] = [];
      /** Founds a guild through the window `open` opens and closes. */
      const founds = async (page: Page, name: string, open: () => Promise<void>) => {
        await open();
        await page.locator('#guild-found-name').fill(name);
        await page.locator('#guild-found').click();
        await page.locator('#guild-symbol-edit').waitFor({ timeout: 15_000 });
        await open();
        await page.locator('#guild-window').waitFor({ state: 'detached' });
      };
      /** Opens the guild window and the editor, sweeps, and closes both. */
      const both = async (
        page: Page,
        open: () => Promise<void>,
        check: () => Promise<string[]>,
      ) => {
        await open();
        await page.locator('#guild-symbol-edit').click();
        await page.locator('#guild-symbol-window').waitFor();
        await page.waitForTimeout(300);
        found.push(...(await check()));
        await page.locator('#guild-symbol-cancel').click();
        await page.locator('#guild-symbol-window').waitFor({ state: 'detached' });
        // On a phone the editor took the guild window's place; on a computer both were open.
        if ((await page.locator('#guild-window').count()) > 0) {
          await open();
          await page.locator('#guild-window').waitFor({ state: 'detached' });
        }
      };
      const pc = await join('gs@example.com', 'Sigrid', { viewport: { width: 1280, height: 720 } });
      await gold.change(await idOf(pc), 10, 'test');
      const g = () => pc.keyboard.press('KeyG');
      await founds(pc, 'Sigils', g);
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await pc.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(pc, 'uiSize', ui);
          await both(pc, g, () =>
            sweep(pc, `${w}x${h} interface ${ui} with the symbol editor`, w, h),
          );
        }
      }
      const page = await join('gt@example.com', 'Tamsin', PHONE);
      await page.locator('#touch').waitFor();
      const menu = async () => {
        await page.locator('#menu-button').tap();
        await page.locator('#menu-guild').tap();
      };
      await founds(page, 'Tiles', menu);
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of [50, 100, 150]) {
          await setSetting(page, 'uiSize', ui);
          await setSetting(page, 'controlsSize', 100);
          await insets(page, inset);
          const label = `${name} interface ${ui} controls 100 with the symbol editor`;
          await both(page, menu, () => touchSweep(page, name, label, w, h));
        }
      }
      await page.setViewportSize({ width: 768, height: 1024 });
      for (const ui of [50, 100, 150]) {
        await setSetting(page, 'uiSize', ui);
        const label = `ipad 768x1024 interface ${ui} with the symbol editor`;
        await both(page, menu, () => sweep(page, label, 768, 1024));
      }
      await page.screenshot({ path: resolve(dir, 'guild-symbol-sweep.png') });
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'no two elements overlap and none leave the screen on a computer, at every interface size',
    { timeout: 600_000 },
    async () => {
      const page = await join('pc@example.com', 'Piper', {
        viewport: { width: 1280, height: 720 },
      });
      const id = await idOf(page);
      // With the frame-rate overlay on (owner, 15 November).
      await setSetting(page, 'overlay', true);
      await page.locator('#frame-overlay').waitFor();
      const me = bodies.get(id)!;
      const here = apis.world.position(me)!;
      const slime = mobs().spawn(apis.world.spaceOf(me)!.id, SLIME, { x: here.x + 24, y: here.y })!;
      await apis.quests.start(id, Q_SLIMES);
      await page.locator('#quest-tracker').waitFor({ timeout: 20_000 });
      await page.keyboard.press('KeyZ');
      await page
        .locator('#chat-input')
        .fill('hello')
        .catch(() => {});
      // The settings window, then the quests window (B2.19c): side by side where there is
      // room, else opening the second closes the first.
      const found: string[] = [];
      /** Opens the windows not open yet: settings first (its button), then quests (its key). */
      const openBoth = async () => {
        if (!(await windowsOpen(page)).settings) {
          await page.locator('#settings-button').click();
          await page.locator(SETTINGS).waitFor();
        }
        if (!(await windowsOpen(page)).quests) {
          await page.evaluate('document.activeElement && document.activeElement.blur()');
          await page.keyboard.press('KeyL');
          await page.locator(QUESTS).waitFor();
        }
        await page.waitForTimeout(300);
      };
      await openBoth();
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(page, 'uiSize', ui);
          await page.waitForTimeout(300);
          const label = `${w}x${h} interface ${ui}`;
          // After the size changed under them: the one in front (quests) stays.
          expect((await windowsOpen(page)).quests, label).toBe(true);
          found.push(...(await sweep(page, `${label} after the size changed`, w, h)));
          // Both opened at this size: side by side when the screen has room for the two
          // (400 and 560 interface pixels and their margins), else the second one alone.
          await openBoth();
          const room = w / (ui / 100) >= 12 + 400 + 8 + 560 + 12;
          expect(await windowsOpen(page), label).toEqual({ settings: room, quests: true });
          found.push(...(await sweep(page, `${label} with both opened`, w, h)));
        }
      }
      mobs().despawn(slime);
      expect(found.slice(0, 40)).toEqual([]);
    },
  );
  it(
    'the PvP window (C1) meets nothing and stays on the screen, on a computer, a phone and a tablet',
    { timeout: 900_000 },
    async () => {
      const found: string[] = [];
      const pc = await join('pvp@example.com', 'Perrin', {
        viewport: { width: 1280, height: 720 },
      });
      await pc.keyboard.press('KeyH');
      await pc.locator('#pvp-window').waitFor({ timeout: 15_000 });
      await pc.locator('#pvp-honor').waitFor();
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await pc.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(pc, 'uiSize', ui);
          await pc.waitForTimeout(300);
          expect(await pc.locator('#pvp-window').count()).toBe(1);
          found.push(...(await sweep(pc, `${w}x${h} interface ${ui} with the PvP window`, w, h)));
        }
      }
      await pc.close();
      const page = await join('pvpphone@example.com', 'Pella', PHONE);
      await page.locator('#touch').waitFor();
      await page.locator('#menu-button').tap();
      await page.locator('#menu-pvp').tap();
      await page.locator('#pvp-window').waitFor({ timeout: 15_000 });
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const controls of CONTROLS) {
            await setSetting(page, 'uiSize', ui);
            await setSetting(page, 'controlsSize', controls);
            await insets(page, inset);
            await page.waitForTimeout(80);
            const label = `${name} interface ${ui} controls ${controls} with the PvP window`;
            expect(await page.locator('#pvp-window').count(), label).toBe(1);
            found.push(...(await touchSweep(page, name, label, w, h)));
          }
        }
      }
      await page.close();
      expect(found.slice(0, 40)).toEqual([]);
    },
  );
  it(
    'the Character window with its title row and the Rankings window (C5) meet nothing, on a computer, a phone and a tablet',
    { timeout: 900_000 },
    async () => {
      const found: string[] = [];
      const pc = await join('ranks@example.com', 'Rankin', {
        viewport: { width: 1280, height: 720 },
      });
      await pc.keyboard.press('KeyC');
      await pc.locator('#stats-rankings').click();
      await pc.locator('#rankings-window').waitFor({ timeout: 15_000 });
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await pc.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(pc, 'uiSize', ui);
          await pc.waitForTimeout(300);
          expect(await pc.locator('#rankings-window').count()).toBe(1);
          found.push(
            ...(await sweep(pc, `${w}x${h} interface ${ui} with the Rankings window`, w, h)),
          );
        }
      }
      await pc.close();
      const page = await join('ranksphone@example.com', 'Rana', PHONE);
      await page.locator('#touch').waitFor();
      await page.locator('#menu-button').tap();
      await page.locator('#menu-stats').tap();
      await page.locator('#stats-rankings').tap();
      await page.locator('#rankings-window').waitFor({ timeout: 15_000 });
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const controls of CONTROLS) {
            await setSetting(page, 'uiSize', ui);
            await setSetting(page, 'controlsSize', controls);
            await insets(page, inset);
            await page.waitForTimeout(80);
            const label = `${name} interface ${ui} controls ${controls} with the Rankings window`;
            expect(await page.locator('#rankings-window').count(), label).toBe(1);
            found.push(...(await touchSweep(page, name, label, w, h)));
          }
        }
      }
      await page.close();
      expect(found.slice(0, 40)).toEqual([]);
    },
  );
  it(
    'the pet window (B7.9) meets nothing, on a computer, a phone and a tablet',
    { timeout: 900_000 },
    async () => {
      const found: string[] = [];
      // A pet with every skill, hatched three times, one out: the window at its biggest.
      const petRows: [ContentTypeDef, unknown][] = [
        [itemDefs, { id: 9202, kind: 'consumable', max_stack: 10, value: 1 }],
        [
          summonDefs,
          { id: 9201, kind: 'follower', lifespan_ms: 0, invulnerable: true, basic_weight: 0 },
        ],
        [
          species,
          {
            id: 9201,
            name: 'Sweep Cat',
            summon: 9201,
            stats: [
              { stat: 'attack', value: 3 },
              { stat: 'max_hp', value: 30 },
            ],
            skills: [1, 2, 3].map((n) => ({
              name: `Skill ${n}`,
              status: 'pet_cheer',
              always: true,
            })),
          },
        ],
        [eggs, { item: 9202, hatches: [{ species: 9201, rarity: 'legendary', weight: 1 }] }],
      ];
      for (const [d, row] of petRows) {
        await ts.server.content.saveDraft(d, d.schema.parse(row) as ContentRow<typeof d>, {
          author: 'test',
        });
      }
      await ts.server.content.publish({ author: 'test' });
      const hatch = async (page: Page) => {
        const id = await idOf(page);
        const pets = [];
        for (let i = 0; i < 3; i++) pets.push(await petsApi.hatch(id, 9202));
        await petsApi.summon(id, pets[0]!.id);
      };
      const pc = await join('petsweep@example.com', 'Petra', {
        viewport: { width: 1280, height: 720 },
      });
      await hatch(pc);
      await pc.keyboard.press('KeyC');
      await pc.locator('#stats-pets').click();
      await pc.locator('#pets-window').waitFor({ timeout: 15_000 });
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await pc.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(pc, 'uiSize', ui);
          await pc.waitForTimeout(300);
          expect(await pc.locator('#pets-window').count()).toBe(1);
          found.push(...(await sweep(pc, `${w}x${h} interface ${ui} with the pet window`, w, h)));
        }
      }
      await pc.close();
      const page = await join('petphone@example.com', 'Pippa', PHONE);
      await page.locator('#touch').waitFor();
      await hatch(page);
      await page.locator('#menu-button').tap();
      await page.locator('#menu-stats').tap();
      await page.locator('#stats-pets').tap();
      await page.locator('#pets-window').waitFor({ timeout: 15_000 });
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const controls of CONTROLS) {
            await setSetting(page, 'uiSize', ui);
            await setSetting(page, 'controlsSize', controls);
            await insets(page, inset);
            await page.waitForTimeout(80);
            const label = `${name} interface ${ui} controls ${controls} with the pet window`;
            expect(await page.locator('#pets-window').count(), label).toBe(1);
            found.push(...(await touchSweep(page, name, label, w, h)));
          }
        }
      }
      await page.close();
      expect(found.slice(0, 40)).toEqual([]);
    },
  );

  it(
    'the seasonal pass window meets nothing, on a computer, a phone and a tablet',
    { timeout: 900_000 },
    async () => {
      const found: string[] = [];
      // A running season with a full reward list, so the window is at its biggest.
      const start = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const passRows: [ContentTypeDef, unknown][] = [
        [itemDefs, { id: 9101, kind: 'consumable', max_stack: 100, value: 10 }],
        [seasons, { id: 1, name: 'Lanterns Rekindled', starts: start }],
        ...[1, 2, 3, 4, 5, 6, 7].map((n): [ContentTypeDef, unknown] => [
          rewards,
          { id: n, season: 1, item: 9101, quantity: 10, cost: n, times: n % 2 },
        ]),
      ];
      for (const [d, row] of passRows) {
        await ts.server.content.saveDraft(d, d.schema.parse(row) as ContentRow<typeof d>, {
          author: 'test',
        });
      }
      await ts.server.content.publish({ author: 'test' });
      const pc = await join('passsweep@example.com', 'Pascal', {
        viewport: { width: 1280, height: 720 },
      });
      await pc.keyboard.press('KeyL');
      await pc.locator('#season-pass-open').click();
      await pc.locator('#season-pass-window').waitFor({ timeout: 15_000 });
      for (const [w, h] of [
        [1280, 720],
        [1920, 1080],
      ] as const) {
        await pc.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          await setSetting(pc, 'uiSize', ui);
          await pc.waitForTimeout(300);
          expect(await pc.locator('#season-pass-window').count()).toBe(1);
          found.push(...(await sweep(pc, `${w}x${h} interface ${ui} with the pass window`, w, h)));
        }
      }
      await pc.close();
      const page = await join('passphone@example.com', 'Paso', PHONE);
      await page.locator('#touch').waitFor();
      await page.locator('#menu-button').tap();
      await page.locator('#menu-quests').tap();
      await page.locator('#season-pass-open').tap();
      await page.locator('#season-pass-window').waitFor({ timeout: 15_000 });
      for (const [name, w, h, inset] of TOUCH_SCREENS) {
        await page.setViewportSize({ width: w, height: h });
        for (const ui of INTERFACE) {
          for (const controls of CONTROLS) {
            await setSetting(page, 'uiSize', ui);
            await setSetting(page, 'controlsSize', controls);
            await insets(page, inset);
            await page.waitForTimeout(80);
            const label = `${name} interface ${ui} controls ${controls} with the pass window`;
            expect(await page.locator('#season-pass-window').count(), label).toBe(1);
            found.push(...(await touchSweep(page, name, label, w, h)));
          }
        }
      }
      await page.close();
      expect(found.slice(0, 40)).toEqual([]);
    },
  );
  // Last: it raises the game's HP and MP for every new character.
  it(
    'the stats row never meets the gold with five-digit HP and MP and a shield up (b59j2)',
    { timeout: 600_000 },
    async () => {
      const a = { author: 'test' };
      const c = ts.server.content;
      for (const key of ['max_hp', 'max_mp']) {
        await c.saveDraft(
          statDefs,
          statDefs.schema.parse({ key, kind: 'base', default_value: 99999 }),
          a,
        );
      }
      expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
      const page = await join('big@example.com', 'Bigsby', PHONE);
      const id = await idOf(page);
      await page.locator('#touch').waitFor();
      await expect
        .poll(
          () => page.locator('#hud-bar .hud-resource[data-key="hp"]').getAttribute('data-max'),
          {
            timeout: 20_000,
          },
        )
        .toBe('99999');
      // A shield on top: its " +N" makes the HP numbers longer still.
      apis.combat.shield(bodies.get(id)!, 9999);
      await expect
        .poll(() => page.locator('#hud-bar').textContent(), { timeout: 10_000 })
        .toContain('+9999');
      const found: string[] = [];
      const screens = [
        PHONES.find(([n]) => n === '740x360')!,
        TABLETS.find(([n]) => n === 'tablet 1024x768')!,
        TABLETS.find(([n]) => n === 'tablet 1180x820')!,
      ];
      for (const [name, w, h, inset] of screens) {
        await page.setViewportSize({ width: w, height: h });
        for (const [ui, controls] of [
          [100, 100],
          [150, 100],
          [150, 150],
          [150, 200],
        ] as const) {
          await setSetting(page, 'uiSize', ui);
          await setSetting(page, 'controlsSize', controls);
          await insets(page, inset);
          await page.waitForTimeout(200);
          const label = `${name} interface ${ui} controls ${controls} with 99999 HP and MP and a shield`;
          found.push(...(await touchSweep(page, name, label, w, h)));
        }
      }
      expect(found.slice(0, 40)).toEqual([]);
    },
  );
  // The row's numbers can grow with no redraw (a web font arriving, a theme's font): the HUD
  // follows the row's own boxes, not only its redraws.
  it(
    'the stats row follows its numbers when they grow without a redraw (b59j2)',
    { timeout: 300_000 },
    async () => {
      const page = await join('wide@example.com', 'Widebert', PHONE);
      await page.locator('#touch').waitFor();
      await page.locator('#hud-bar .hud-resource[data-key="mp"]').waitFor();
      const found: string[] = [];
      for (const [name, w, h, inset] of [
        PHONES.find(([n]) => n === '740x360')!,
        TABLETS.find(([n]) => n === 'tablet 1024x768')!,
      ]) {
        await page.setViewportSize({ width: w, height: h });
        await setSetting(page, 'uiSize', 150);
        await setSetting(page, 'controlsSize', 200);
        await insets(page, inset);
        await page.waitForTimeout(200);
        // Wider numbers by CSS alone: nothing in React changes, so nothing is redrawn.
        // The style goes on after the screen and settings are set, and comes off at the end of
        // the loop, so on every screen the growth is the only change since the last redraw.
        const style = await page.addStyleTag({
          content: '#hud-bar .hud-num { letter-spacing: 8px !important; }',
        });
        const label = `${name} interface 150 controls 200 with numbers grown by CSS`;
        await expect
          .poll(
            () =>
              page.evaluate(`(() => {
                const bar = document.getElementById('hud-bar');
                const last = [...bar.children].filter((c) => c.tagName !== 'STYLE').at(-1);
                return bar.offsetWidth - (last.offsetLeft + last.offsetWidth);
              })()`) as Promise<number>,
            { timeout: 5_000, message: label },
          )
          .toBeGreaterThanOrEqual(0);
        found.push(...(await touchSweep(page, name, label, w, h)));
        await style.evaluate((el) => el.remove());
      }
      expect(found.slice(0, 40)).toEqual([]);
    },
  );
});
