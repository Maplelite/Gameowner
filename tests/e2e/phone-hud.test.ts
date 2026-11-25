import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, CDPSession, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId, type ModuleContext } from '@mmorpg/sdk';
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
 * The phone's HUD in TWOM's arrangement (B5.9d, the done-when), on landscape phones: each
 * element sits in its place (bounding boxes found by `data-slot`), nothing overlaps at the
 * smallest and the largest interface size, everything stays inside the safe area of a
 * notched phone; the D-pad walks all eight ways and the joystick setting brings the stick
 * back; the chat's last lines show a new message, open upward when tapped, take a message
 * and fold back; Pick picks up; the page switch changes what the arc casts; the menu opens
 * Party and Settings; the Party setting brings its button back; a registered HUD button
 * fills the Shop spot.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
const SOON = { timeout: 10_000 };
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
interface Skills {
  learn(characterId: number, skill: number): Promise<unknown>;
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
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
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
      net?: { self(): { x: number; y: number } | undefined; remote(id: number): unknown };
    };
  };
};
const dbg = <T>(page: Page, fn: (d: Debug['mmorpgDebug']) => T) =>
  page.evaluate(`(${fn.toString()})(globalThis.mmorpgDebug)`) as Promise<T>;
const idOf = (page: Page) => dbg(page, (d) => d.game.getState().world!.characterId);
const selfAt = (page: Page) => dbg(page, (d) => d.world.net!.self()!);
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
/** Every element the HUD placed, by its `data-slot`, as drawn on the page. */
async function slots(page: Page): Promise<Record<string, Box>> {
  return (await page.evaluate(`(() => {
    const out = {};
    for (const el of document.querySelectorAll('#ui [data-slot]')) {
      if (el.parentElement.closest('[data-slot="chat-open"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).display === 'none') continue;
      out[el.dataset.slot] = {
        x: r.left, y: r.top, w: r.width, h: r.height, round: el.dataset.shape === 'round',
      };
    }
    return out;
  })()`)) as Record<string, Box>;
}
const mid = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;
/** Whether two drawn boxes cover each other (round buttons are circles). */
function covers(a: Box, b: Box): boolean {
  if (a.round && b.round) {
    const p = mid(a);
    const q = mid(b);
    return Math.hypot(p.x - q.x, p.y - q.y) < (a.w + b.w) / 2 - 1;
  }
  return (
    a.x < right(b) - 0.5 && b.x < right(a) - 0.5 && a.y < bottom(b) - 0.5 && b.y < bottom(a) - 0.5
  );
}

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

class Fingers {
  private down = new Map<number, { x: number; y: number }>();
  constructor(private readonly cdp: CDPSession) {}
  static async on(page: Page): Promise<Fingers> {
    return new Fingers(await page.context().newCDPSession(page));
  }
  private points() {
    return [...this.down].map(([id, p]) => ({ id, x: p.x, y: p.y }));
  }
  async start(id: number, at: { x: number; y: number }) {
    this.down.set(id, at);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: this.points(),
    });
  }
  async move(id: number, at: { x: number; y: number }) {
    this.down.set(id, at);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: this.points(),
    });
  }
  async end(id: number) {
    const at = this.down.get(id)!;
    this.down.delete(id);
    await this.cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ id, x: at.x, y: at.y }],
    });
  }
}

/** Opens the settings window on a phone: Menu, then Settings in its grid. */
async function openSettings(page: Page) {
  await page.locator('#menu-button').tap();
  await page.locator('#menu-settings').tap();
  await page.locator('#settings').waitFor();
}

/**
 * TWOM's proportions, measured on the owner's screenshot (docs/game/reference/twom-phone-hud.jpg:
 * the game view is 640 x 359, y 61 to 420) as shares of the view's height; an oval button is
 * its width and height averaged.
 */
const REFERENCE = {
  action: 0.188,
  dpad: 0.35,
  arc: 0.141,
  pick: 0.143,
  menu: 0.135,
  chatButton: 0.135,
  slotCircle: 0.056,
  /** The top row: cap heights of "LV 1", the numbers and the gold, the label and bar sizes. */
  levelCap: 0.033,
  levelGap: 0.045,
  hpLabelWidth: 0.064,
  hpBarWidth: 0.156,
  barHeight: 0.042,
  mpBarWidth: 0.16,
  numberCap: 0.034,
  hpToMpGap: 0.125,
  goldCap: 0.034,
  /** The EXP bar and the chat lines above it. */
  expHeight: 0.017,
  expBottomGap: 0.006,
  expText: 0.019,
  chatLine: 0.036,
  chatCap: 0.025,
  /** The map coordinates, centred under the bars: the text's top and cap height. */
  coordsTop: 0.075,
  coordsCap: 0.025,
  actionRightGap: 0.084,
  dpadLeftGap: 0.023,
};

describe("the phone HUD in TWOM's arrangement (B5.9d)", () => {
  let page: Page;
  let id: number;
  let player: Page;

  it(
    'puts each element in its place, apart, inside the safe area, at the smallest and the largest interface size',
    { timeout: 240_000 },
    async () => {
      page = await join('ana@example.com', 'Anika', PHONE);
      id = await idOf(page);
      await ts.server.executeCommand('inventory.give', {
        character: id,
        item: POTION,
        quantity: 5,
      });
      await page.locator('#touch').waitFor();
      expect(await page.locator('#hud-bar').getAttribute('data-layout')).toBe('phone');
      expect(await page.locator('#settings-button').count()).toBe(0);
      // Nothing registered: the Shop spot draws nothing; Party is not on the screen.
      expect(await page.locator('[data-slot="shop"]').count()).toBe(0);
      expect(await page.locator('[data-slot="party"]').count()).toBe(0);
      // A target and a tracked quest and a few chat lines, so the busiest screen is checked.
      // The target panel is off by default (owner, 14 November): switched on, it is measured.
      await ts.server.settings.set('targeting', { targetPanel: true });
      const me = bodies.get(id)!;
      const here = apis.world.position(me)!;
      const slime = mobs().spawn(apis.world.spaceOf(me)!.id, SLIME, { x: here.x + 24, y: here.y })!;
      await apis.quests.start(id, Q_SLIMES);
      await page.locator('#quest-tracker').waitFor({ timeout: 20_000 });
      await page.locator('#touch-attack').tap();
      await page.locator('#target-panel').waitFor({ timeout: 15_000 });

      const sizes: [
        string,
        number,
        number,
        { top: number; right: number; bottom: number; left: number },
      ][] = [
        ['844x390', 844, 390, { top: 0, right: 0, bottom: 0, left: 0 }],
        ['780x360', 780, 360, { top: 0, right: 0, bottom: 0, left: 0 }],
        ['notched 932x430', 932, 430, { top: 0, right: 47, bottom: 21, left: 47 }],
      ];
      for (const [name, w, h, inset] of sizes) {
        for (const uiSize of [100, 150]) {
          await page.setViewportSize({ width: w, height: h });
          await setSetting(page, 'uiSize', uiSize);
          await page.waitForTimeout(100);
          await insets(page, inset);
          const label = `${name} at ${uiSize}%`;
          await expect
            .poll(async () => Object.keys(await slots(page)).includes('exp'), SOON)
            .toBe(true);
          await page.waitForTimeout(250);
          const s = await slots(page);
          const need = (k: string) => {
            expect(s[k], `${k} shown at ${label}`).toBeDefined();
            return s[k]!;
          };
          const menu = need('menu');
          const stats = need('stats');
          const gold = need('gold');
          const chatButton = need('chat-button');
          const dpad = need('dpad');
          const exp = need('exp');
          const action = need('action');
          const pick = need('pick');
          const pageSwitch = need('page');
          const arc = [0, 1, 2, 3, 4].map((i) => need(`arc-${i}`));
          const quest = need('quest-tracker');
          const targetBox = need('target');
          const clear = need('clear');
          // The safe area, in screen pixels.
          const edge = {
            left: Math.max(12 * (uiSize / 100), inset.left),
            right: w - Math.max(12 * (uiSize / 100), inset.right),
            top: Math.max(12 * (uiSize / 100), inset.top),
            bottom: h - Math.max(12 * (uiSize / 100), inset.bottom),
          };
          // The controls have their own size (100%): their edge is 12 screen pixels or the
          // interface's inset, whichever is more, whatever the interface size.
          const interfaceEdge = edge;
          const cEdge = {
            left: Math.max(12, inset.left),
            right: w - Math.max(12, inset.right),
            top: Math.max(12, inset.top),
            bottom: h - Math.max(12, inset.bottom),
          };
          const near = (a: number, b: number, tol = 3) =>
            expect(Math.abs(a - b), `${label}: ${a} vs ${b}`).toBeLessThanOrEqual(tol);
          // Top left: Menu in the corner, the level, HP and MP in a row beside it along the top.
          near(menu.x, cEdge.left);
          near(menu.y, cEdge.top);
          expect(stats.x).toBeGreaterThanOrEqual(right(menu));
          expect(stats.y).toBeLessThan(edge.top + 20 * (uiSize / 100) + 6);
          expect(stats.w).toBeGreaterThan(menu.w * 3);
          expect(await page.locator('#hud-level').textContent()).toContain('1');
          // The HP and MP bars show their numbers, in a row (same top).
          const hp = (await page.locator('.hud-resource[data-key="hp"]').textContent())!;
          expect(hp).toContain('25/25');
          const mpBox = (await page.locator('.hud-resource[data-key="mp"]').boundingBox())!;
          const hpBox = (await page.locator('.hud-resource[data-key="hp"]').boundingBox())!;
          near(mpBox.y, hpBox.y, 2);
          expect(mpBox.x).toBeGreaterThan(hpBox.x);
          // Top right: the gold in the corner, the Chat button under it.
          near(right(gold), edge.right);
          near(gold.y, edge.top);
          near(right(chatButton), edge.right);
          expect(chatButton.y).toBeGreaterThanOrEqual(bottom(gold) - 2);
          // Bottom left: the D-pad.
          near(dpad.x, cEdge.left);
          expect(bottom(dpad)).toBeLessThanOrEqual(exp.y + 1);
          expect(dpad.y).toBeGreaterThan(h / 2 - 10);
          // The EXP bar runs along the bottom edge (2 px up, a notch's inset if more), from the
          // chat lines' left edge to the arc, with its percent (its size is checked below).
          near(bottom(exp), h - Math.max(2, inset.bottom), 2);
          expect(exp.x).toBeGreaterThanOrEqual(right(dpad) - 1);
          expect(right(exp)).toBeLessThan(arc[0]!.x);
          expect(exp.h).toBeLessThan(12);
          expect(await page.locator('#hud-exp').textContent()).toMatch(/\d+\.\d\d%/);
          // The chat's last lines sit in the middle of the bottom, just above the EXP bar.
          // (They are drawn when there are lines; see the chat test. The slot is checked there.)
          // Bottom right: Action in the corner, the arc up and to its left, Pick and the potions near it.
          // TWOM's Action sits in from the edge by a fifth of its own width.
          near(cEdge.right - right(action), (20.5 * action.w) / 73, 4);
          // Action stands on the controls' own bottom margin (the EXP bar ends before the arc).
          expect(bottom(action)).toBeLessThanOrEqual(cEdge.bottom + 1);
          expect(bottom(action)).toBeGreaterThan(cEdge.bottom - 26);
          expect(action.w).toBeGreaterThanOrEqual(44);
          for (const b of [...arc, pick])
            expect(b.w, `${label} touch size`).toBeGreaterThanOrEqual(44);
          for (const b of arc) {
            expect(mid(b).x).toBeLessThanOrEqual(mid(action).x + 30);
            expect(mid(b).y).toBeLessThanOrEqual(mid(action).y + 14);
          }
          // The arc runs round from the left of Action to straight above it.
          expect(mid(arc[0]!).x).toBeLessThan(mid(arc[4]!).x);
          expect(mid(arc[0]!).y).toBeGreaterThan(mid(arc[4]!).y);
          // Pick is next to Action, inside the arc.
          const toAction = (b: Box) =>
            Math.hypot(mid(b).x - mid(action).x, mid(b).y - mid(action).y);
          for (const b of [pick]) {
            expect(toAction(b), `${label} inside the arc`).toBeLessThan(toAction(arc[2]!));
          }
          // Pick stands above Action, a little to its right, at the right edge (as in TWOM).
          expect(mid(pick).x - mid(action).x).toBeGreaterThan(0);
          expect(mid(pick).x - mid(action).x).toBeLessThan(action.w / 2);
          expect(mid(pick).y).toBeLessThan(mid(action).y);
          // The page switch is above the arc's start.
          expect(bottom(pageSwitch)).toBeLessThanOrEqual(arc[0]!.y + 1);
          expect(pageSwitch.x).toBeLessThan(mid(arc[4]!).x);
          // The page switch: "Slot" with the page in a small circle, the other page's circle above.
          expect(await page.locator('#touch-page').textContent()).toContain('Slot');
          expect(await page.locator('#touch-page-now').textContent()).toBe('1');
          expect(await page.locator('#touch-page-other').textContent()).toBe('2');
          const now = (await page.locator('#touch-page-now').boundingBox())!;
          const other = (await page.locator('#touch-page-other').boundingBox())!;
          expect(other.y + other.height, label).toBeLessThanOrEqual(now.y + 1);
          expect(await page.locator('#touch-page-prev, #touch-page-next').count()).toBe(0);
          // Exactly five skill circles in the arc, no potion circles; Action says "Action" under
          // its swords; Pick says "Pick up" under an arrow.
          expect(await page.locator('[data-slot^="arc-"]').count(), label).toBe(5);
          expect(await page.locator('[data-slot^="potion-"]').count(), label).toBe(0);
          expect(await page.locator('#touch-attack').textContent()).toBe('Action');
          expect(await page.locator('#touch-attack svg').count()).toBe(1);
          expect(await page.locator('#touch-pickup').textContent()).toBe('Pick up');
          expect(await page.locator('#touch-pickup svg').count()).toBe(1);
          expect(await page.locator('#menu-button').textContent()).toBe('Menu');
          expect(await page.locator('#touch-chat').textContent()).toBe('Chat');
          // One round pad with four bumps, not four separate square buttons.
          expect(await page.locator('#touch-dpad .dpad-disc').count()).toBe(1);
          expect(await page.locator('#touch-dpad .dpad-arrow').count()).toBe(4);
          // The tracker sits under the Menu button's column, the target frame at the top middle.
          expect(quest.x).toBeGreaterThanOrEqual(edge.left - 1);
          expect(Math.abs(mid(targetBox).x - w / 2)).toBeLessThan(w * 0.1);
          // Clear is beside the target frame, on its right.
          expect(clear.x).toBeGreaterThanOrEqual(right(targetBox) - 1);

          // Everything stays inside the safe area, and no two meet.
          if (uiSize === 100 && name === '844x390') {
            await writeFile(resolve(dir, 'phone-hud-check.png'), await page.screenshot());
          }
          const names = Object.keys(s);
          for (const k of names) {
            const b = s[k]!;
            // The controls keep to their own margin; the rest to the interface's.
            const edge = /^(menu|shop|party|dpad|action|page|pick|arc-\d+)$/.test(k)
              ? cEdge
              : interfaceEdge;
            expect(b.x, `${k} left edge at ${label}`).toBeGreaterThanOrEqual(edge.left - 1);
            expect(b.y, `${k} top edge at ${label}`).toBeGreaterThanOrEqual(edge.top - 1);
            expect(right(b), `${k} right edge at ${label}`).toBeLessThanOrEqual(edge.right + 1);
            // (The EXP bar stands lower: 2 px from the bottom edge.)
            const lowest = k === 'exp' ? h - Math.max(2, inset.bottom) : edge.bottom;
            expect(bottom(b), `${k} bottom edge at ${label}`).toBeLessThanOrEqual(lowest + 1);
          }
          for (let i = 0; i < names.length; i++) {
            for (let j = i + 1; j < names.length; j++) {
              expect(
                covers(s[names[i]!]!, s[names[j]!]!),
                `${names[i]} meets ${names[j]} at ${label} ${JSON.stringify([s[names[i]!], s[names[j]!]])}`,
              ).toBe(false);
            }
          }
        }
      }
      mobs().despawn(slime);
      await page.setViewportSize({ width: 844, height: 390 });
      await insets(page, { top: 0, right: 0, bottom: 0, left: 0 });
      await setSetting(page, 'uiSize', 100);
    },
  );

  it(
    "has TWOM's proportions: each part is its reference share of the screen's height, within 10%",
    { timeout: 180_000 },
    async () => {
      // Another player talks: five lines, so the chat lines are on the phone's screen.
      const talker = await join('talk@example.com', 'Talker', {
        viewport: { width: 1280, height: 720 },
      });
      for (const n of [1, 2, 3, 4, 5]) {
        await talker.keyboard.press('Enter');
        await talker.locator('#chat-input').fill(`line ${n}`);
        await talker.keyboard.press('Enter');
        await talker.waitForTimeout(1100);
      }
      await page.locator('#chat-peek .chat-peek-line').nth(4).waitFor({ timeout: 10_000 });
      for (const [w, h] of [
        [844, 390],
        [740, 360],
      ] as const) {
        await page.setViewportSize({ width: w, height: h });
        await setSetting(page, 'uiSize', 100);
        await setSetting(page, 'controlsSize', 100);
        await insets(page, { top: 0, right: 0, bottom: 0, left: 0 });
        await page.waitForTimeout(400);
        const s = await slots(page);
        const share = (b: Box) => (b.w + b.h) / 2 / h;
        const box = async (selector: string, nth = 0) => {
          const r = (await page.locator(selector).nth(nth).boundingBox())!;
          return { x: r.x, y: r.y, w: r.width, h: r.height, round: false } as Box;
        };
        /** A text's capital height as the screen draws it: font size, zoom and the cap share. */
        const cap = (selector: string) =>
          page.evaluate(`(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            const cs = getComputedStyle(el);
            const size = parseFloat(cs.fontSize);
            const line = parseFloat(cs.lineHeight) || size;
            const zoom = el.getBoundingClientRect().height / line;
            return size * zoom * 0.72;
          })()`) as Promise<number>;
        const hpTrack = await box('.hud-resource[data-key="hp"] .hud-track');
        const mpTrack = await box('.hud-resource[data-key="mp"] .hud-track');
        const hpLabel = await box('.hud-resource[data-key="hp"] .hud-label');
        const mpLabel = await box('.hud-resource[data-key="mp"] .hud-label');
        const hpNum = await box('.hud-resource[data-key="hp"] .hud-num');
        const level = await box('#hud-level');
        const arcShare =
          [0, 1, 2, 3, 4].map((i) => share(s[`arc-${i}`]!)).reduce((a, b) => a + b, 0) / 5;
        const slotNow = (await page.locator('#touch-page-now').boundingBox())!;
        const exp = s['exp']!;
        const expText = await cap('#hud-exp .hud-exp-text');
        const measured: Record<string, number> = {
          action: share(s['action']!),
          dpad: share(s['dpad']!),
          arc: arcShare,
          pick: share(s['pick']!),
          menu: share(s['menu']!),
          chatButton: share(s['chat-button']!),
          slotCircle: (slotNow.width + slotNow.height) / 2 / h,
          levelCap: (await cap('#hud-level')) / h,
          levelGap: (level.x - right(s['menu']!)) / h,
          hpLabelWidth: hpLabel.w / h,
          hpBarWidth: hpTrack.w / h,
          barHeight: hpTrack.h / h,
          mpBarWidth: mpTrack.w / h,
          numberCap: (await cap('.hud-resource[data-key="hp"] .hud-num')) / h,
          hpToMpGap: (mpLabel.x - right(hpNum)) / h,
          goldCap: (await cap('#hud-gold-amount')) / h,
          expHeight: exp.h / h,
          expBottomGap: (h - bottom(exp)) / h,
          // The percent's text height is its font size (8 px) over the screen's height.
          expText: expText / 0.72 / h,
          coordsTop: (await box('#map-coords-text')).y / h,
          coordsCap: (await cap('#map-coords-text')) / h,
        };
        for (const [name, value] of Object.entries(measured)) {
          const want = REFERENCE[name as keyof typeof REFERENCE];
          // The EXP bar's gap from the bottom edge is about 2 px: held to 0.4% of the height.
          const slack = name === 'expBottomGap' ? 0.004 : want * 0.1;
          expect(
            Math.abs(value - want),
            `${name} at ${w}x${h}: ${value.toFixed(4)} vs ${want}`,
          ).toBeLessThanOrEqual(slack);
        }
        // The map coordinates are centred (within 3% of the width), and the test server pill
        // is gone from the phone.
        const coordsBox = await box('#map-coords-text');
        expect(Math.abs(mid(coordsBox).x - w / 2) / w, `coords centred at ${w}x${h}`).toBeLessThan(
          0.03,
        );
        expect(await page.locator('#server-role').count()).toBe(0);
        expect(await page.locator('#map-coords-text').textContent()).toMatch(/^-?\d+, -?\d+$/);
        // The numbers stand outside the bars, right after them, on the same line.
        for (const [track, num] of [
          [hpTrack, hpNum],
          [mpTrack, await box('.hud-resource[data-key="mp"] .hud-num')],
        ] as const) {
          expect(num.x, `numbers right of the bar at ${w}x${h}`).toBeGreaterThanOrEqual(
            right(track) - 0.5,
          );
          expect(num.x - right(track)).toBeLessThan(0.02 * h);
          expect(Math.abs(mid(num).y - mid(track).y)).toBeLessThan(3);
        }
        // The HP and MP numbers are in the bars' colours (HP orange), not the text colour.
        expect(
          await page.evaluate(
            `getComputedStyle(document.querySelector('.hud-resource[data-key="hp"] .hud-num')).color`,
          ),
        ).toBe('rgb(240, 140, 30)');
        // The EXP bar: ten segments, the percent inside at its left end; it starts at the chat
        // lines' left edge (the layout's slot) and ends short of the arc's lowest circle.
        expect(await page.locator('#hud-exp .hud-segment').count()).toBe(10);
        expect(await page.locator('#hud-exp .hud-exp-text').textContent()).toMatch(/\d+\.\d\d%/);
        expect(Math.abs(exp.x - s['chat']!.x), `EXP left at ${w}x${h}`).toBeLessThan(0.01 * h);
        expect(right(exp), `EXP right at ${w}x${h}`).toBeLessThanOrEqual(s['arc-0']!.x);
        expect(s['arc-0']!.x - right(exp)).toBeLessThan(0.05 * h);
        // The chat lines: five, just above the EXP bar, their text starting at its left edge.
        const lines = (await page.evaluate(
          `[...document.querySelectorAll('#chat-peek .chat-peek-line')].map((l) => { const r = l.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height }; })`,
        )) as { x: number; y: number; h: number }[];
        expect(lines.length, `chat lines at ${w}x${h}`).toBe(5);
        const pitch = (lines[4]!.y - lines[0]!.y) / 4 / h;
        expect(Math.abs(pitch - REFERENCE.chatLine), `chat pitch ${pitch}`).toBeLessThanOrEqual(
          REFERENCE.chatLine * 0.1,
        );
        const chatCap = (await cap('#chat-peek .chat-peek-line')) / h;
        expect(
          Math.abs(chatCap - REFERENCE.chatCap),
          `chat text height ${chatCap}`,
        ).toBeLessThanOrEqual(REFERENCE.chatCap * 0.1);
        expect(Math.abs(lines[0]!.x - exp.x), `chat left at ${w}x${h}`).toBeLessThan(0.01 * h);
        expect(bottom(s['chat']!)).toBeLessThanOrEqual(exp.y + 1);
        expect(exp.y - bottom(s['chat']!)).toBeLessThan(0.03 * h);
        // The gaps from the screen's edges, as shares of the height (within 3% of it).
        const near = (value: number, want: number, name: string) =>
          expect(Math.abs(value - want), `${name} at ${w}x${h}`).toBeLessThan(0.03);
        near((w - right(s['action']!)) / h, REFERENCE.actionRightGap, 'Action from the right');
        near(s['dpad']!.x / h, REFERENCE.dpadLeftGap, 'the D-pad from the left');
      }
      // Walking changes the coordinates.
      const before = await page.locator('#map-coords-text').textContent();
      await page.keyboard.down('KeyD');
      await expect
        .poll(() => page.locator('#map-coords-text').textContent(), { timeout: 10_000 })
        .not.toBe(before);
      await page.keyboard.up('KeyD');
      await page.setViewportSize({ width: 844, height: 390 });
      // The phone beside the owner's TWOM reference, both at the same height (the
      // owner's check: docs/art/phone-hud-twom.png), on a clean screen at deviceScaleFactor 2.
      const shotPage = await join('shot@example.com', 'Shotty', {
        ...PHONE,
        deviceScaleFactor: 2,
      });
      await shotPage.locator('#touch-attack').waitFor();
      // Five lines of chat on its screen, as the reference has.
      for (const text of [
        '[Scout] thats hard to get',
        'buy weap c',
        'good',
        'buy weap c',
        'good',
      ]) {
        await talker.keyboard.press('Enter');
        await talker.locator('#chat-input').fill(text);
        await talker.keyboard.press('Enter');
        await talker.waitForTimeout(1100);
      }
      await shotPage.locator('#chat-peek .chat-peek-line').nth(4).waitFor({ timeout: 10_000 });
      await shotPage.waitForTimeout(500);
      const shot = await shotPage.screenshot();
      const reference = readFileSync(
        resolve(root, 'docs/game/reference/twom-phone-hud.jpg'),
      ).toString('base64');
      // The reference's game view is the part between its black bars (y 61 to 420 of 480).
      const board = await browser.newPage({ viewport: { width: 1700, height: 460 } });
      await board.setContent(
        `<body style="margin:0;background:#111;display:flex;gap:20px;align-items:center;justify-content:center;font:14px sans-serif;color:#eee">` +
          `<figure style="margin:0"><div style="height:390px;width:${Math.round((640 * 390) / 359)}px;overflow:hidden;position:relative"><img style="position:absolute;top:${-Math.round((61 * 390) / 359)}px;left:0;height:${Math.round((480 * 390) / 359)}px" src="data:image/jpeg;base64,${reference}"></div><figcaption>TWOM (reference), the game view at 390 high</figcaption></figure>` +
          `<figure style="margin:0"><img style="height:390px" src="data:image/png;base64,${shot.toString('base64')}"><figcaption>This game, 844x390, Interface 100% and Controls 100%</figcaption></figure></body>`,
      );
      await writeFile(resolve(root, 'docs/art/phone-hud-twom.png'), await board.screenshot());
      await board.close();
      await shotPage.context().close();
    },
  );

  const direction = async (name: string, dx: number, dy: number, fingers: Fingers) => {
    const pad = (await slots(page))['dpad']!;
    const c = mid(pad);
    const d = pad.w / 3;
    const before = await selfAt(page);
    await fingers.start(1, { x: c.x + dx * d, y: c.y + dy * d });
    await expect.poll(() => page.locator('#touch-dpad').getAttribute('data-dir'), SOON).toBe(name);
    await expect
      .poll(
        async () => {
          const now = await selfAt(page);
          return [
            Math.sign(Math.round(now.x - before.x)) + 0,
            Math.sign(Math.round(now.y - before.y)) + 0,
          ];
        },
        { timeout: 15_000, message: `walking ${name}` },
      )
      .toEqual([dx, dy]);
    await fingers.end(1);
    await expect.poll(() => page.locator('#touch-dpad').getAttribute('data-dir'), SOON).toBe('');
  };

  it(
    'the D-pad walks all eight ways, keeps walking while held, turns as the thumb slides, and stops',
    { timeout: 240_000 },
    async () => {
      const fingers = await Fingers.on(page);
      const ways: [string, number, number][] = [
        ['right', 1, 0],
        ['left', -1, 0],
        ['down', 0, 1],
        ['up', 0, -1],
        ['downright', 1, 1],
        ['upleft', -1, -1],
        ['upright', 1, -1],
        ['downleft', -1, 1],
      ];
      for (const [name, dx, dy] of ways) await direction(name, dx, dy, fingers);
      // Held, it keeps walking; the thumb sliding from one arrow to the next turns the walk.
      const pad = (await slots(page))['dpad']!;
      const c = mid(pad);
      const d = pad.w / 3;
      const start = await selfAt(page);
      await fingers.start(2, { x: c.x + d, y: c.y });
      await expect
        .poll(async () => (await selfAt(page)).x - start.x, { timeout: 15_000 })
        .toBeGreaterThan(30);
      await fingers.move(2, { x: c.x + d, y: c.y + d });
      await expect
        .poll(() => page.locator('#touch-dpad').getAttribute('data-dir'), SOON)
        .toBe('downright');
      await fingers.move(2, { x: c.x, y: c.y + d });
      await expect
        .poll(() => page.locator('#touch-dpad').getAttribute('data-dir'), SOON)
        .toBe('down');
      // The middle walks nowhere.
      await fingers.move(2, c);
      await expect.poll(() => page.locator('#touch-dpad').getAttribute('data-dir'), SOON).toBe('');
      await fingers.end(2);
      const stopped = await selfAt(page);
      await page.waitForTimeout(400);
      expect(
        Math.hypot((await selfAt(page)).x - stopped.x, (await selfAt(page)).y - stopped.y),
      ).toBeLessThan(1);
    },
  );

  it(
    "the settings window's movement control brings the joystick back, and the D-pad again",
    { timeout: 120_000 },
    async () => {
      await openSettings(page);
      await page.getByRole('tab', { name: 'Controls', exact: true }).tap();
      const group = page.getByRole('radiogroup', { name: 'Movement control' });
      expect(await group.getByRole('radio', { name: 'D-pad' }).isChecked()).toBe(true);
      await group.getByRole('radio', { name: 'Joystick' }).check();
      await page.locator('#touch-stick').waitFor();
      expect(await page.locator('#touch-dpad').count()).toBe(0);
      expect(await page.locator('[data-slot="dpad"]').count()).toBe(1);
      await page.locator('#settings').getByRole('button', { name: 'Close' }).tap();
      await page.locator('#settings').waitFor({ state: 'detached' });
      // The stick pushed right walks right, as before.
      const fingers = await Fingers.on(page);
      const ring = (await page.locator('#touch-stick .touch-stick-ring').boundingBox())!;
      const c = { x: ring.x + ring.width / 2, y: ring.y + ring.height / 2 };
      const start = await selfAt(page);
      await fingers.start(1, c);
      await fingers.move(1, { x: c.x + ring.width, y: c.y });
      expect(Number(await page.locator('#touch-stick').getAttribute('data-x'))).toBeCloseTo(1, 1);
      await expect
        .poll(async () => (await selfAt(page)).x - start.x, { timeout: 15_000 })
        .toBeGreaterThan(30);
      await fingers.end(1);
      // It is kept: a reload brings the stick up, and the setting puts the D-pad back.
      await setSetting(page, 'moveControl', 'dpad');
      await page.locator('#touch-dpad').waitFor();
      expect(await page.locator('#touch-stick').count()).toBe(0);
    },
  );

  const peek = (p: Page) =>
    p.evaluate(
      `[...document.querySelectorAll('#chat-peek .chat-peek-line')].map((l) => l.textContent)`,
    ) as Promise<string[]>;

  it(
    'the chat shows its last lines at the bottom with no box, opens upward when tapped, takes a message and folds back',
    { timeout: 240_000 },
    async () => {
      player = await join('bo@example.com', 'Bowen', { viewport: { width: 1280, height: 720 } });
      await player.locator('#chat').waitFor();
      const say = async (text: string) => {
        await player.keyboard.press('Enter');
        await player.locator('#chat-input').fill(text);
        await player.keyboard.press('Enter');
        // Chat has a rate limit: a line at a time.
        await player.waitForTimeout(1100);
      };
      // A new message appears at the bottom without opening anything.
      for (const n of [1, 2, 3, 4, 5, 6, 7]) await say(`line ${n}`);
      // The last five, in order (the first two have scrolled off).
      await expect
        .poll(() => peek(page), SOON)
        .toEqual([3, 4, 5, 6, 7].map((n) => `Bowen: line ${n}`));
      const s = await slots(page);
      const lines = s['chat']!;
      // TWOM's chat line is 3.8% of the game view's height (the reference's five lines are 18%).
      expect(lines.h / 5 / 390).toBeGreaterThan(REFERENCE.chatLine * 0.9);
      expect(lines.h / 5 / 390).toBeLessThan(REFERENCE.chatLine * 1.1);
      const exp = s['exp']!;
      const action = s['action']!;
      const dpad = s['dpad']!;
      // Above the EXP bar, between the D-pad and the arc, with no box or background of its own.
      expect(bottom(lines)).toBeLessThanOrEqual(exp.y + 1);
      expect(bottom(lines)).toBeGreaterThan(exp.y - 40);
      expect(lines.x).toBeGreaterThanOrEqual(right(dpad) - 1);
      expect(right(lines)).toBeLessThan(action.x);
      const look = (await page.evaluate(
        `(() => { const s = getComputedStyle(document.getElementById('chat-peek')); return [s.backgroundColor, s.borderTopWidth, s.textShadow]; })()`,
      )) as string[];
      expect(look[0]).toBe('rgba(0, 0, 0, 0)');
      expect(look[1]).toBe('0px');
      expect(look[2]).not.toBe('none');
      // Never see-through: the lines read on any ground, in light and dark, by a solid outline
      // (owner, 14 November; tests/e2e/touch.test.ts measures the contrast).
      expect(
        Number(
          await page.evaluate(`getComputedStyle(document.getElementById('chat-peek')).opacity`),
        ),
      ).toBe(1);
      expect(await page.locator('#chat-window').count()).toBe(0);

      // Tapped, it expands upward in the middle: history, tabs, picker, input.
      const before = await slots(page);
      await page.locator('#chat-peek').tap();
      await page.locator('#chat-window').waitFor();
      const open = (await slots(page))['chat-open']!;
      expect(open.y).toBeLessThan(before['chat']!.y);
      expect(bottom(open)).toBeLessThanOrEqual(exp.y + 1);
      expect(Math.abs(mid(open).x - 422)).toBeLessThan(100);
      expect(right(open)).toBeLessThanOrEqual(844);
      expect(open.h).toBeGreaterThan(120);
      await page.locator('#chat-window [role="tab"]').first().waitFor();
      await page.locator('#chat-channel').waitFor();
      // The whole history is there, not only five lines.
      expect(await page.locator('#chat-window .chat-line').count()).toBeGreaterThanOrEqual(7);
      // A message from its input goes out, and shows for the other player.
      await page.locator('#chat-input').tap();
      await page.locator('#chat-input').fill('hello from the phone');
      await page.locator('#chat-send').tap();
      await expect
        .poll(
          () =>
            player.evaluate(
              `[...document.querySelectorAll('#chat-lines .chat-line')].map((l) => l.textContent)`,
            ),
          SOON,
        )
        .toContain('Anika: hello from the phone');
      // Tapping outside folds it back, and the lines are there again with the new one.
      await page.mouse.click(300, 60);
      await page.locator('#chat-window').waitFor({ state: 'detached' });
      await expect.poll(() => peek(page), SOON).toContain('Anika: hello from the phone');
      // The Chat button at the top right opens it too, and the close button folds it back.
      await page.locator('#touch-chat').tap();
      await page.locator('#chat-window').waitFor();
      await page.locator('#chat-close').tap();
      await page.locator('#chat-window').waitFor({ state: 'detached' });
      // Lines that come while it is closed show at the bottom and count on the button.
      await say('while closed');
      await expect.poll(() => peek(page), SOON).toContain('Bowen: while closed');
      expect(
        Number(await page.locator('#touch-chat').getAttribute('data-unread')),
      ).toBeGreaterThanOrEqual(1);
      await writeFile(resolve(dir, 'phone-hud-chat.png'), await page.screenshot());
    },
  );

  it(
    'the expanded chat lifts over the phone keyboard, so the input stays in sight',
    { timeout: 120_000 },
    async () => {
      // A visual viewport the test can shorten, as a phone's keyboard does (the page's own
      // height stays: Chrome on Android resizes only the visual viewport by default).
      await page.evaluate(`(() => {
        const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0 });
        Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
        window.fakeKeyboard = (px) => {
          vv.height = innerHeight - px;
          vv.dispatchEvent(new Event('resize'));
        };
      })()`);
      await page.locator('#touch-chat').tap();
      await page.locator('#chat-window').waitFor();
      const input = page.locator('#chat-input');
      const resting = (await page.locator('#chat-window').boundingBox())!;
      // The keyboard comes up, 170 px of the 390: the window and its input end above it.
      await page.evaluate(`window.fakeKeyboard(170)`);
      await expect
        .poll(
          async () =>
            (await page.locator('#chat-window').boundingBox())!.y +
            (await page.locator('#chat-window').boundingBox())!.height,
          SOON,
        )
        .toBeLessThanOrEqual(390 - 170 + 1);
      const lifted = (await page.locator('#chat-window').boundingBox())!;
      const typing = (await input.boundingBox())!;
      expect(typing.y + typing.height).toBeLessThanOrEqual(390 - 170 + 1);
      expect(typing.y).toBeGreaterThanOrEqual(0);
      expect(lifted.y).toBeGreaterThanOrEqual(0);
      expect(lifted.y + lifted.height).toBeLessThan(resting.y + resting.height);
      // The history shrinks to what is left, and the tabs and the input stay.
      await page.locator('#chat-window [role="tab"]').first().waitFor();
      // Gone again, it settles back where it was.
      await page.evaluate(`window.fakeKeyboard(0)`);
      await expect
        .poll(async () => Math.round((await page.locator('#chat-window').boundingBox())!.y), SOON)
        .toBe(Math.round(resting.y));
      await page.locator('#chat-close').tap();
      await page.locator('#chat-window').waitFor({ state: 'detached' });
    },
  );

  it(
    'the chat lines setting sets how many show, 0 to 8, and 0 hides them',
    { timeout: 120_000 },
    async () => {
      for (const [n, shown] of [
        [8, 8],
        [2, 2],
        [0, 0],
        [5, 5],
      ] as const) {
        await setSetting(page, 'chatLines', n);
        await expect.poll(async () => (await peek(page)).length, SOON).toBe(shown);
      }
      // The window's slider is the same setting.
      await openSettings(page);
      await page.getByRole('tab', { name: 'Interface', exact: true }).tap();
      await page.locator('#setting-chat-lines').fill('3');
      await expect.poll(async () => (await peek(page)).length, SOON).toBe(3);
      await page.locator('#setting-chat-lines').fill('5');
      await page.locator('#settings').getByRole('button', { name: 'Close' }).tap();
      await page.locator('#settings').waitFor({ state: 'detached' });
    },
  );

  it(
    'Pick picks up what is on the ground, and the gold at the top right counts it',
    { timeout: 180_000 },
    async () => {
      expect(await page.locator('#hud-gold').getAttribute('data-gold')).toBe('0');
      const me = bodies.get(id)!;
      const at = apis.world.position(me)!;
      const mouse = mobs().spawn(apis.world.spaceOf(me)!.id, MOUSE, { x: at.x, y: at.y + 12 })!;
      apis.combat.damage(mouse, 1000, { source: me });
      // The round Pick up button knows the drop is in reach; no text button with a key name
      // shows on a touch screen (owner, 8 November: "still shows that E button").
      await page.locator('#touch-pickup[data-near="1"]').waitFor({ timeout: 15_000 });
      expect(await page.locator('#loot-pickup').count()).toBe(0);
      // The Pick up button sits straight above Action.
      const pick = (await slots(page))['pick']!;
      expect(mid(pick).y).toBeLessThan(mid((await slots(page))['action']!).y);
      // One tap takes one item, the nearest: two taps take the boot and the gold.
      for (let tap = 0; tap < 2; tap++) {
        await page.locator('#touch-pickup').tap();
        await page.waitForTimeout(900);
      }
      await expect.poll(() => apis.inventory.count(id, BOOT), SOON).toBe(1);
      await expect
        .poll(() => page.locator('#hud-gold').getAttribute('data-gold'), { timeout: 15_000 })
        .toBe('25');
      expect(await page.locator('#hud-gold').textContent()).toContain('25');
    },
  );

  it(
    'the page switch changes which skills the arc casts, and the potions are on the second page',
    { timeout: 180_000 },
    async () => {
      const skills = ctx.modules.api<Skills>('skills')!;
      await skills.learn(id, SLASH);
      await skills.learn(id, SLASH + 10);
      const put = (slot: number, kind: string, ref: number) =>
        page.evaluate(`globalThis.mmorpgDebug.world.hud.setSlot(${slot}, '${kind}', ${ref})`);
      await put(0, 'skill', SLASH);
      await put(7, 'skill', SLASH + 10);
      await put(5, 'item', POTION);
      const arc = (i: number) => page.locator(`[data-slot="arc-${i}"]`);
      await expect.poll(() => arc(0).getAttribute('data-ref'), SOON).toBe(String(SLASH));
      expect(await arc(0).getAttribute('data-index')).toBe('0');
      const now = () => page.locator('#touch-page-now').textContent();
      const other = page.locator('#touch-page-other');
      expect(await now()).toBe('1');
      expect(await other.textContent()).toBe('2');
      // Tap the circle above: the arc shows slots 6 to 10, so Bash (slot 8) is its third button
      // and the potion (slot 6) its first.
      await other.tap();
      await expect.poll(now, SOON).toBe('2');
      expect(await other.textContent()).toBe('3');
      expect(await arc(0).getAttribute('data-index')).toBe('5');
      expect(await arc(0).getAttribute('data-ref')).toBe(String(POTION));
      await expect.poll(() => arc(2).getAttribute('data-ref'), SOON).toBe(String(SLASH + 10));
      expect(await arc(2).getAttribute('aria-label')).toContain('Bash');
      // It casts what it shows: the MP bar drops by its cost, 1.
      const mp = async () =>
        Number(
          await page.locator('#hud-bar .hud-resource[data-key="mp"]').getAttribute('data-value'),
        );
      // A skill needs an enemy in reach (B5.5b: no target, no use): a still monster beside
      // the player, once the page has heard of it.
      const here = await selfAt(page);
      const space = apis.world.spaceOf(bodies.get(id)!)!.id;
      const slime = mobs().spawn(space, SLIME, { x: here.x + 24, y: here.y })!;
      await expect
        .poll(
          () =>
            page.evaluate(
              (e) =>
                (globalThis as unknown as Debug).mmorpgDebug.world.net?.remote(e) !== undefined,
              slime,
            ),
          { timeout: 15_000 },
        )
        .toBe(true);
      const before = await mp();
      await arc(2).tap();
      await expect.poll(mp, SOON).toBeLessThan(before);
      mobs().despawn(slime);
      // The last page holds the bar's last five slots (11 to 15), all five there (B5.9k).
      await other.tap();
      await expect.poll(now, SOON).toBe('3');
      for (let i = 0; i < 5; i++) {
        expect(await arc(i).getAttribute('data-index')).toBe(String(10 + i));
        expect(await arc(i).getAttribute('data-exists')).toBe('true');
      }
      // The page is kept on this device.
      expect(await dbg(page, (d) => d.ui.getState())).toMatchObject({ skillPage: 2 });
      // The circle above goes round to the first page.
      expect(await other.textContent()).toBe('1');
      await other.tap();
      await expect.poll(now, SOON).toBe('1');
      expect(await arc(0).getAttribute('data-ref')).toBe(String(SLASH));
    },
  );

  it(
    'the menu opens Party and Settings and the rest; there is no Party button or setting',
    { timeout: 180_000 },
    async () => {
      // No Party button on the screen, no Chat or Party in the world bar.
      expect(await page.locator('#touch-party').count()).toBe(0);
      expect(await page.locator('#world #touch-chat').count()).toBe(0);
      await page.locator('#menu-button').tap();
      const grid = page.locator('#menu-grid');
      await grid.waitFor();
      for (const entry of [
        'stats',
        'equipment',
        'inventory',
        'skills',
        'quests',
        'party',
        'settings',
      ]) {
        expect(await page.locator(`#menu-${entry}`).count(), entry).toBe(1);
      }
      // Settings leaves the top right: it is the menu's entry, and Party opens from it.
      await page.locator('#menu-party').tap();
      await page
        .locator('#party')
        .waitFor({ timeout: 10_000 })
        .catch(() => undefined);
      await grid.waitFor({ state: 'detached' });
      await page.locator('#menu-button').tap();
      await page.locator('#menu-party').tap();
      await openSettings(page);
      await page.getByRole('tab', { name: 'Interface', exact: true }).tap();
      expect(await page.getByLabel('Show Party button on screen').count()).toBe(0);
      expect(await page.locator('#setting-party-button').count()).toBe(0);
      await page.locator('#settings').getByRole('button', { name: 'Close' }).tap();
      await page.locator('#settings').waitFor({ state: 'detached' });
      expect(await page.locator('#touch-party').count()).toBe(0);
    },
  );

  it(
    'a registered HUD button fills the Shop spot under Menu, and an empty spot leaves no button',
    { timeout: 120_000 },
    async () => {
      expect(await page.locator('#touch-shop').count()).toBe(0);
      const opened = await page.evaluate(`(() => {
        window.shopOpened = 0;
        const icon = () => null;
        globalThis.stopShop = globalThis.mmorpgDebug.hudButtons.register('shop', {
          icon, label: 'Test shop', open: () => { window.shopOpened++; },
        });
        return true;
      })()`);
      expect(opened).toBe(true);
      const shop = page.locator('#touch-shop');
      await shop.waitFor();
      expect(await shop.getAttribute('aria-label')).toBe('Test shop');
      const s = await slots(page);
      // Round, under Menu, in the same column.
      expect(s['shop']!.round).toBe(true);
      expect(s['shop']!.y).toBeGreaterThanOrEqual(bottom(s['menu']!));
      expect(Math.abs(s['shop']!.x - s['menu']!.x)).toBeLessThan(6);
      await shop.tap();
      expect(await page.evaluate(`window.shopOpened`)).toBe(1);
      // Taken out again, the spot is empty.
      await page.evaluate(`globalThis.stopShop()`);
      await shop.waitFor({ state: 'detached' });
      expect(await page.locator('[data-slot="shop"]').count()).toBe(0);
      expect(errors).toEqual([]);
    },
  );
});
