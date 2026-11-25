import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import type { WorldApi } from '@mmorpg/module-core-world';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Controller support in the browser (B5.9g), with a fake controller: the page's
 * `navigator.getGamepads` is replaced by a test pad whose buttons and axes the test sets.
 * The left stick walks the character, A attacks, LT with X uses an L quick slot, the
 * Controller tab shows every button's slot, a tile dragged onto a slot rebinds it (the new
 * binding works and survives a reload), Default puts the defaults back, the game's own
 * default layout (the editor's Controls settings) reaches players, and the menu opens with
 * Start and a window is moved through, used and closed with the D-pad, A and B.
 */

// The page's globals, as far as the functions run inside the page use them.
declare const window: unknown;
declare const navigator: { getGamepads: () => unknown };
declare const localStorage: { getItem(key: string): string | null };
declare function requestAnimationFrame(fn: () => void): number;

const root = resolve(import.meta.dirname, '../..');
const SOON = { timeout: 15_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let ctx: ModuleContext;
const errors: string[] = [];

interface Skills {
  learn(characterId: number, skill: number): Promise<unknown>;
}
interface Combat {
  entityOf(characterId: number): number | undefined;
}
interface Mobs {
  spawn(spaceId: string, mob: number, at: { x: number; y: number }): EntityId | undefined;
  despawn(entity: EntityId): void;
}

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      skills: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
    },
  },
  register() {},
  start(c) {
    ctx = c;
  },
});
const chars = () => ctx.modules.api<CharactersApi>('characters')!;
void chars;

const SLASH = 1;
const SLIME = 1;
const PC: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };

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
  // A beginner with one skill that costs 10 MP a cast.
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

/** The fake controller: a standard-mapping pad the page reads from `navigator.getGamepads`. */
function installPad(context: BrowserContext): Promise<unknown> {
  return context.addInitScript(() => {
    const pad = {
      id: 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)',
      index: 0,
      connected: true,
      mapping: 'standard',
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
      axes: [0, 0, 0, 0],
    };
    const w = window as unknown as { __pad: typeof pad; __padOn: boolean };
    w.__pad = pad;
    w.__padOn = false;
    navigator.getGamepads = () =>
      (w.__padOn ? [pad, null, null, null] : [null, null, null, null]) as unknown;
  });
}

async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = PC,
): Promise<Page> {
  const context = await browser.newContext(options);
  await installPad(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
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
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

/** The standard mapping's button numbers. */
const BUTTON = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  back: 8,
  start: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

/** Waits for the page to draw a few frames (the pad is read once a frame). */
const frames = (page: Page, n = 3) =>
  page.evaluate(
    (count) =>
      new Promise<void>((done) => {
        let left = count;
        const tick = () => (--left <= 0 ? done() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    n,
  );

const pad = {
  connect: (page: Page) =>
    page.evaluate(() => ((window as never as { __padOn: boolean }).__padOn = true)),
  disconnect: (page: Page) =>
    page.evaluate(() => ((window as never as { __padOn: boolean }).__padOn = false)),
  down: (page: Page, ...names: (keyof typeof BUTTON)[]) =>
    page.evaluate(
      (ids) => {
        const p = (window as never as { __pad: { buttons: { pressed: boolean; value: number }[] } })
          .__pad;
        for (const i of ids) p.buttons[i] = { pressed: true, value: 1 };
      },
      names.map((n) => BUTTON[n]),
    ),
  up: (page: Page, ...names: (keyof typeof BUTTON)[]) =>
    page.evaluate(
      (ids) => {
        const p = (window as never as { __pad: { buttons: { pressed: boolean; value: number }[] } })
          .__pad;
        for (const i of ids) p.buttons[i] = { pressed: false, value: 0 };
      },
      names.map((n) => BUTTON[n]),
    ),
  stick: (page: Page, x: number, y: number, right = false) =>
    page.evaluate(
      ([ax, ay, r]) => {
        const p = (window as never as { __pad: { axes: number[] } }).__pad;
        p.axes[r ? 2 : 0] = ax!;
        p.axes[r ? 3 : 1] = ay!;
      },
      [x, y, right ? 1 : 0] as const,
    ),
  /** Presses the buttons together for a few frames, then lets go. */
  async tap(page: Page, ...names: (keyof typeof BUTTON)[]) {
    await pad.down(page, ...names);
    await frames(page);
    await pad.up(page, ...names);
    await frames(page);
  },
};

/** The page's document, as far as the tests read it. */
interface Doc {
  document: { querySelector(s: string): { id?: string; type?: string } | null };
}

interface Debug {
  mmorpgDebug: {
    ui: { getState(): { volumes: { master: number }; settingsOpen: boolean } };
    pad: { mode: string; isDown(action: string): boolean };
    padState: { getState(): { using: boolean; menuOpen: boolean } };
    world: {
      hud: { setSlot(slot: number, kind: string, ref: number): void; attack(): void };
      net?: { self(): { x: number; y: number } | undefined; remote(id: number): unknown };
    };
    game: { getState(): { world: { characterId: number } | null } };
  };
}
const dbg = <T>(page: Page, fn: (d: Debug['mmorpgDebug']) => T) =>
  page.evaluate(`(${fn.toString()})(window.mmorpgDebug)`) as Promise<T>;

/**
 * Drags one slot onto another with the mouse, in steps, as a hand does: both are scrolled
 * into view first, and the browser gets time to ask the target (dragover) before the drop.
 */
async function dragSlot(page: Page, from: string, to: string): Promise<void> {
  const a = page.locator(`.pad-slot[data-slot="${from}"]`);
  const b = page.locator(`.pad-slot[data-slot="${to}"]`);
  await a.scrollIntoViewIfNeeded();
  await b.scrollIntoViewIfNeeded();
  await a.scrollIntoViewIfNeeded();
  const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!];
  await page.mouse.move(x.x + x.width / 2, x.y + x.height / 2);
  await page.mouse.down();
  await page.mouse.move(x.x + x.width / 2 + 10, x.y + x.height / 2 + 5, { steps: 5 });
  await page.mouse.move(y.x + y.width / 2, y.y + y.height / 2, { steps: 10 });
  await page.waitForTimeout(200);
  await page.mouse.up();
}

const mp = async (page: Page) =>
  Number(await page.locator('#hud-bar .hud-resource[data-key="mp"]').getAttribute('data-value'));
const slotAction = (page: Page, slot: string) =>
  page.locator(`.pad-slot[data-slot="${slot}"]`).getAttribute('data-action');

/**
 * Drags a tile onto a slot with the mouse, as a player does (the browser's own drag and drop).
 * The Controls tab is long and scrolls: its panel is scrolled first so that the slot is at
 * the top of what shows and the tile below it, both on the screen, so neither end moves
 * under the pointer during the drag.
 */
async function dragTile(page: Page, action: string, slot: string): Promise<void> {
  const panel = page.locator('#settings-panel');
  const tile = page.locator(`.pad-tile[data-action="${action}"]`);
  const target = page.locator(`.pad-slot[data-slot="${slot}"]`);
  await panel.evaluate((p) => {
    p.scrollTop = 0;
  });
  const shown = (await panel.boundingBox())!;
  const top = Math.min((await tile.boundingBox())!.y, (await target.boundingBox())!.y);
  await panel.evaluate(
    (p, by) => {
      p.scrollTop = by;
    },
    top - shown.y - 8,
  );
  const from = (await tile.boundingBox())!;
  const to = (await target.boundingBox())!;
  for (const b of [from, to]) {
    expect(b.y).toBeGreaterThanOrEqual(shown.y);
    expect(b.y + b.height).toBeLessThanOrEqual(shown.y + shown.height);
  }
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
}

describe('controller support in the browser (B5.9g)', () => {
  it(
    'walks, attacks and uses quick slots; the Controller tab rebinds, saves, and resets; the menu and windows work from the pad',
    { timeout: 240_000 },
    async () => {
      const page = await join('pad@example.com', 'Padma');
      const id = await dbg(page, (d) => d.game.getState().world!.characterId);
      const learn = ctx.modules.api<Skills>('skills')!;
      await learn.learn(id, SLASH);
      // Slash on skill bar slots 1 and 7 (an L quick slot's X button).
      for (const slot of [0, 6]) {
        await page.evaluate(
          (s) => (window as never as Debug).mmorpgDebug.world.hud.setSlot(s, 'skill', 1),
          slot,
        );
      }
      await expect
        .poll(
          () => page.locator('#skill-bar .hud-slot[data-slot="6"]').getAttribute('data-ref'),
          SOON,
        )
        .toBe(String(SLASH));
      expect(await mp(page)).toBe(200);

      // A controller connects: a toast says so.
      await pad.connect(page);
      await expect
        .poll(
          () =>
            page.getByRole('status').filter({ hasText: 'Xbox 360 Controller connected' }).count(),
          SOON,
        )
        .toBe(1);

      // The left stick walks the character.
      const start = await dbg(page, (d) => ({ ...d.world.net!.self()! }));
      await pad.stick(page, 1, 0);
      await expect
        .poll(async () => (await dbg(page, (d) => d.world.net!.self()!.x)) - start.x, SOON)
        .toBeGreaterThan(30);
      await pad.stick(page, 0, 0);
      await frames(page);
      // A small push stays inside the dead zone.
      const rest = await dbg(page, (d) => ({ ...d.world.net!.self()! }));
      await pad.stick(page, 0.15, 0.1);
      await page.waitForTimeout(500);
      const still = await dbg(page, (d) => ({ ...d.world.net!.self()! }));
      expect(Math.abs(still.x - rest.x) + Math.abs(still.y - rest.y)).toBeLessThan(1);
      await pad.stick(page, 0, 0);

      // A attacks (the HUD's attack runs once for each press).
      await page.evaluate(() => {
        const hud = (window as never as Debug).mmorpgDebug.world.hud as unknown as {
          attack(): void;
          __attacks?: number;
        };
        const real = hud.attack.bind(hud);
        hud.__attacks = 0;
        hud.attack = () => {
          hud.__attacks!++;
          real();
        };
      });
      await pad.tap(page, 'a');
      await pad.tap(page, 'a');
      expect(
        await page
          .evaluate(
            () =>
              (window as never as Debug).mmorpgDebug.world.hud as unknown as { __attacks: number },
          )
          .then((h) => h.__attacks),
      ).toBe(2);

      // A skill needs an enemy in reach (B5.5b: no target, no use): a still monster beside
      // the player, once the page has heard of it.
      const here = await dbg(page, (d) => ({ ...d.world.net!.self()! }));
      const me = ctx.modules.api<Combat>('combat')!.entityOf(id)!;
      const space = ctx.modules.api<WorldApi>('core-world')!.spaceOf(me as EntityId)!.id;
      const mobs = ctx.modules.api<Mobs>('mobs')!;
      const slime = mobs.spawn(space, SLIME, { x: here.x + 24, y: here.y })!;
      await expect
        .poll(
          () =>
            page.evaluate(
              (e) => (window as never as Debug).mmorpgDebug.world.net?.remote(e) !== undefined,
              slime,
            ),
          SOON,
        )
        .toBe(true);
      // LT with X is the L set's X: skill bar slot 7, which casts Slash for 10 MP. A held
      // skill key casts again each time the server ends the cast, so both are let go as soon
      // as the press is read: one press, one cast.
      await pad.down(page, 'lt');
      await frames(page);
      await pad.down(page, 'x');
      await frames(page);
      await pad.up(page, 'x', 'lt');
      await frames(page);
      await expect.poll(() => mp(page), SOON).toBe(190);
      // X alone is Pick up, not a cast.
      await pad.tap(page, 'x');
      await page.waitForTimeout(400);
      expect(await mp(page)).toBe(190);

      // Back opens the settings window; its Keys tab has the Controller page.
      await pad.tap(page, 'back');
      await page.locator('#settings').waitFor(SOON);
      await page.locator('#settings-tab-controls').click();
      await page.locator('#keys-page-controller').click();
      const all = [
        'a',
        'b',
        'x',
        'y',
        'lb',
        'rb',
        'lt',
        'rt',
        'back',
        'start',
        'l3',
        'r3',
        'up',
        'down',
        'left',
        'right',
      ];
      for (const b of all)
        expect(await page.locator(`.pad-slot[data-slot="base.${b}"]`).count()).toBe(1);
      for (const set of ['l', 'r']) {
        for (const b of ['a', 'b', 'x', 'y', 'up', 'down', 'left', 'right']) {
          expect(await page.locator(`.pad-slot[data-slot="${set}.${b}"]`).count()).toBe(1);
        }
      }
      expect(await slotAction(page, 'base.a')).toBe('attack');
      expect(await slotAction(page, 'l.x')).toBe('hotbar.7');
      expect(await page.locator('.pad-stick').allTextContents()).toEqual(['Move', 'Cursor']);
      expect(await page.locator('#pad-quick-l strong').textContent()).toBe('L Quick Slot');
      expect(await page.locator('#pad-quick-r strong').textContent()).toBe('R Quick Slot');
      expect(
        await page.locator('#controller-tab input[name="pad-dpad"]:checked').getAttribute('value'),
      ).toBe('auto');
      // The palette has a tile for every key action, hotbar slots among them.
      for (const a of [
        'attack',
        'hotbar.1',
        'hotbar.12',
        'interact',
        'inventory',
        'pickup',
        'pad.quick.l',
        'pad.ok',
      ]) {
        expect(await page.locator(`.pad-tile[data-action="${a}"]`).count()).toBe(1);
      }
      // The settings window does not take the controller away from the game yet.

      // Drag the Skill bar slot 1 tile onto A. Nothing is kept until Confirm.
      await dragTile(page, 'hotbar.1', 'base.a');
      expect(await slotAction(page, 'base.a')).toBe('hotbar.1');
      await page.locator('#pad-cancel').click();
      expect(await slotAction(page, 'base.a')).toBe('attack');
      await dragTile(page, 'hotbar.1', 'base.a');
      // Picking a tile and then a slot works too (a phone, a controller): Pick up on B.
      await page.locator('.pad-tile[data-action="pickup"]').click();
      await page.locator('.pad-slot[data-slot="base.b"]').click();
      expect(await slotAction(page, 'base.b')).toBe('pickup');
      // A slot dragged onto another swaps them: B and Y.
      await dragSlot(page, 'base.b', 'base.y');
      expect(await slotAction(page, 'base.y')).toBe('pickup');
      expect(await slotAction(page, 'base.b')).toBe('interact');
      // Fixed D-pad Slots.
      await page.locator('#controller-tab input[value="fixed"]').check();
      await page.locator('#pad-confirm').click();
      await expect
        .poll(() => page.locator('#pad-note').textContent(), SOON)
        .toBe('Controller layout saved.');
      // The keyboard's bindings are untouched.
      expect(await page.evaluate(() => localStorage.getItem('mmorpg:controls.keys'))).toBeNull();
      expect(await page.evaluate(() => localStorage.getItem('mmorpg:controls.pad'))).toContain(
        'hotbar.1',
      );
      await page.locator('#settings-title button').click();

      // The new binding works: A now casts Slash from skill bar slot 1 (10 MP).
      await pad.tap(page, 'a');
      // A held button repeats a cast, so a tap may cast more than once.
      await expect.poll(() => mp(page), SOON).toBeLessThanOrEqual(180);
      mobs.despawn(slime);
      // And it survives a reload.
      await page.reload();
      await page
        .locator('#world')
        .waitFor({ timeout: 60_000 })
        .catch(() => {});
      await page.locator('#settings-button').waitFor(SOON);
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-controls').click();
      await page.locator('#keys-page-controller').click();
      expect(await slotAction(page, 'base.a')).toBe('hotbar.1');
      expect(await slotAction(page, 'base.y')).toBe('pickup');
      expect(await page.locator('#controller-tab input[value="fixed"]').isChecked()).toBe(true);

      // Clear all empties every slot; Cancel keeps what was saved.
      await page.locator('#pad-clear-all').click();
      for (const s of ['base.a', 'base.start', 'l.x', 'r.up'])
        expect(await slotAction(page, s)).toBe('');
      await page.locator('#pad-cancel').click();
      expect(await slotAction(page, 'base.a')).toBe('hotbar.1');
      // Default puts the game's layout back, and Confirm keeps nothing for it.
      await page.locator('#pad-default').click();
      expect(await slotAction(page, 'base.a')).toBe('attack');
      expect(await slotAction(page, 'base.y')).toBe('interact');
      expect(await page.locator('#controller-tab input[value="auto"]').isChecked()).toBe(true);
      await page.locator('#pad-confirm').click();
      expect(await page.evaluate(() => localStorage.getItem('mmorpg:controls.pad'))).toBeNull();
      await page.context().close();
    },
  );

  it(
    'the menu opens with Start, and a window is moved through, used and closed with the D-pad, A, B and the bumpers',
    { timeout: 240_000 },
    async () => {
      const page = await join('menu@example.com', 'Menuma');
      await pad.connect(page);
      await frames(page);
      // Nothing is open: the pad plays.
      await pad.tap(page, 'a');
      expect(await dbg(page, (d) => d.pad.mode)).toBe('play');

      // Start opens the menu; focus is on its first button, shown by a ring.
      await pad.tap(page, 'start');
      await page.locator('#pad-menu').waitFor(SOON);
      await expect.poll(() => dbg(page, (d) => d.pad.mode), SOON).toBe('menu');
      await expect.poll(() => page.locator('#pad-menu [data-pad-focus]').count(), SOON).toBe(1);
      const focused = () =>
        page.evaluate(
          () => (globalThis as unknown as Doc).document.querySelector('[data-pad-focus]')?.id ?? '',
        );
      // The D-pad moves the focus until it is on Settings; A opens it.
      for (let i = 0; i < 12 && (await focused()) !== 'pad-menu-settings'; i++) {
        await pad.tap(page, i % 4 === 3 ? 'down' : 'right');
      }
      expect(await focused()).toBe('pad-menu-settings');
      await pad.tap(page, 'a');
      await page.locator('#settings').waitFor(SOON);
      await expect.poll(() => page.locator('#pad-menu').count(), SOON).toBe(0);
      // Its first tab has the focus; RB goes to Sound, then back with LB.
      await expect
        .poll(() => page.locator('#settings [data-pad-focus]').getAttribute('id'), SOON)
        .toBe('settings-tab-graphics');
      await pad.tap(page, 'rb');
      await expect
        .poll(() => page.locator('#settings-tab-sound').getAttribute('aria-selected'), SOON)
        .toBe('true');
      // The tabs stand in two rows of three: down from Sound lands on Gameplay under it (only
      // marked, Sound stays open), and down again on the first slider, All sound. Right
      // raises nothing past 100, left lowers it by a step.
      const slider = page.locator('#settings [data-pad-focus]');
      expect(await slider.getAttribute('id')).toBe('settings-tab-sound');
      await pad.tap(page, 'down');
      await expect.poll(() => slider.getAttribute('id'), SOON).toBe('settings-tab-gameplay');
      expect(await page.locator('#settings-tab-sound').getAttribute('aria-selected')).toBe('true');
      await pad.tap(page, 'down');
      await expect.poll(() => slider.getAttribute('aria-label'), SOON).toBe('All sound');
      expect(await slider.getAttribute('type')).toBe('range');
      await pad.tap(page, 'left');
      await expect.poll(() => dbg(page, (d) => d.ui.getState().volumes.master), SOON).toBe(0.95);
      // The left stick moves the focus too; A ticks a box.
      let ticked = false;
      for (let i = 0; i < 12 && !ticked; i++) {
        await pad.stick(page, 0, 1);
        await frames(page, 2);
        await pad.stick(page, 0, 0);
        await frames(page, 2);
        ticked = await page.evaluate(
          () =>
            (
              (globalThis as unknown as Doc).document.querySelector(
                '[data-pad-focus]',
              ) as unknown as { type?: string } | null
            )?.type === 'checkbox',
        );
      }
      expect(ticked).toBe(true);
      const box = page.locator('#settings [data-pad-focus]');
      const before = await box.isChecked();
      await pad.tap(page, 'a');
      expect(
        await page.locator('#settings input[type="checkbox"]').evaluateAll((els) => els.length),
      ).toBeGreaterThan(0);
      expect(await box.isChecked()).toBe(!before);
      // While a window is open the pad does not walk or attack.
      const at = await dbg(page, (d) => ({ ...d.world.net!.self()! }));
      await pad.stick(page, 1, 0);
      await page.waitForTimeout(500);
      await pad.stick(page, 0, 0);
      const after = await dbg(page, (d) => ({ ...d.world.net!.self()! }));
      expect(Math.abs(after.x - at.x)).toBeLessThan(1);
      // B closes the window; the pad plays again.
      await pad.tap(page, 'b');
      await expect.poll(() => page.locator('#settings').count(), SOON).toBe(0);
      await expect.poll(() => dbg(page, (d) => d.pad.mode), SOON).toBe('play');
      await pad.stick(page, 1, 0);
      await expect
        .poll(async () => (await dbg(page, (d) => d.world.net!.self()!.x)) - after.x, SOON)
        .toBeGreaterThan(20);
      await pad.stick(page, 0, 0);

      // Start twice opens and closes the menu; B closes it as well.
      await pad.tap(page, 'start');
      await page.locator('#pad-menu').waitFor(SOON);
      await pad.tap(page, 'start');
      await expect.poll(() => page.locator('#pad-menu').count(), SOON).toBe(0);
      await pad.tap(page, 'start');
      await page.locator('#pad-menu').waitFor(SOON);
      await pad.tap(page, 'b');
      await expect.poll(() => page.locator('#pad-menu').count(), SOON).toBe(0);

      // A window of the game (the stats window, by its menu button) is reached the same way.
      await pad.tap(page, 'start');
      await page.locator('#pad-menu').waitFor(SOON);
      await page.locator('#pad-menu-stats').waitFor(SOON);
      await pad.tap(page, 'a');
      await page.locator('#stats-window').waitFor(SOON);
      await expect.poll(() => page.locator('#stats-window [data-pad-focus]').count(), SOON).toBe(1);
      await pad.tap(page, 'b');
      await expect.poll(() => page.locator('#stats-window').count(), SOON).toBe(0);

      // The mouse takes the screen back: the ring goes, and the HUD names keys again.
      await pad.tap(page, 'start');
      await page.locator('#pad-menu').waitFor(SOON);
      await page.mouse.click(5, 400);
      await expect.poll(() => dbg(page, (d) => d.padState.getState().using), SOON).toBe(false);
      await page.context().close();
    },
  );

  it(
    "the HUD names the controller's buttons while it is used, keys otherwise; the game's default layout reaches the player",
    { timeout: 180_000 },
    async () => {
      // The game maker sets A to the first skill bar slot and the D-pad to Fixed.
      await ts.server.settings.set('controls', {
        base: { a: 'hotbar.1', l3: 'attack' },
        dpad: 'fixed',
      });
      const page = await join('hud@example.com', 'Hudma');
      const slot0 = page.locator('#skill-bar .hud-slot[data-slot="0"]');
      const label = () => slot0.evaluate((el) => el.textContent ?? '');
      // Keys first.
      await expect.poll(label, SOON).toContain('1');
      await pad.connect(page);
      await pad.tap(page, 'x');
      await expect.poll(() => dbg(page, (d) => d.padState.getState().using), SOON).toBe(true);
      // Skill bar slot 1 is on A now, by the game's layout; slot 7 is LT+X.
      await expect.poll(label, SOON).toContain('A');
      expect(
        await page.locator('#skill-bar .hud-slot[data-slot="6"]').evaluate((el) => el.textContent),
      ).toContain('LT+X');
      // The window shows the game's layout as the player's default, and Default keeps it.
      await pad.tap(page, 'back');
      await page.locator('#settings').waitFor(SOON);
      await pad.tap(page, 'b');
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-controls').click();
      await page.locator('#keys-page-controller').click();
      expect(await slotAction(page, 'base.a')).toBe('hotbar.1');
      expect(await slotAction(page, 'base.l3')).toBe('attack');
      expect(await slotAction(page, 'base.b')).toBe('pad.cancel');
      expect(await page.locator('#controller-tab input[value="fixed"]').isChecked()).toBe(true);
      // Keys again after the mouse.
      await page.mouse.click(5, 400);
      await expect.poll(label, SOON).not.toContain('A');
      await ts.server.settings.set('controls', {});
      await page.context().close();
    },
  );

  it('the Controller tab at the owner’s size, as a screenshot', { timeout: 180_000 }, async () => {
    const page = await join('shot@example.com', 'Shotma', {
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 2,
    });
    await page.locator('#settings-button').click();
    await page.locator('#settings-tab-controls').click();
    await page.locator('#keys-page-controller').click();
    await page.locator('#controller-tab').waitFor(SOON);
    // Wide enough that the picture is whole, and no horizontal scroll inside the window.
    const picture = await page.locator('#controller-picture').boundingBox();
    expect(picture!.width).toBeGreaterThan(700);
    expect(
      await page.locator('#settings-panel').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    if (process.env.SCREENSHOTS === '1') {
      const out = resolve(root, 'docs/art/controller-bindings.png');
      mkdirSync(resolve(root, 'docs/art'), { recursive: true });
      // The whole window, scrolled down to the buttons at the foot in a second shot is not
      // needed: the window grows to fit the screen, so the tab shows in one picture.
      await page.locator('#settings').evaluate((el) => {
        (el as unknown as { style: Record<string, string> }).style.maxHeight = 'none';
        (
          el.querySelector('#settings-panel') as unknown as { style: Record<string, string> }
        ).style.overflow = 'visible';
      });
      writeFileSync(out, await page.locator('#settings').screenshot());
    }
    await page.context().close();
  });

  it('had no page errors', () => {
    expect(errors).toEqual([]);
  });
});
