import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { QuestsApi } from '@mmorpg/module-quests';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Windows and sizes (B5.9e), part 1, on a computer (1280x720) and on a phone with touch
 * (844x390): the quest tracker closes with its X, stays closed after a reload and comes back
 * from the setting, from the quests window and from pinning a quest; Interface size changes
 * the windows and the HUD and leaves the touch controls' boxes as they are; Controls size
 * changes only the controls, larger at 200 and smaller at 50, and keeps them on the screen.
 */

const root = resolve(import.meta.dirname, '../..');
const shots = resolve(root, 'docs/art');
const SOON = { timeout: 10_000 };
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let apis: { world: WorldApi; quests: QuestsApi };

const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
const PC: BrowserContextOptions = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 };
const SLIME = 1;
const Q_SLIMES = 1;

const probe = defineModule({
  manifest: {
    id: 'window-sizes-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0', quests: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    apis = {
      world: c.modules.api<WorldApi>('core-world')!,
      quests: c.modules.api<QuestsApi>('quests')!,
    };
  },
});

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
  await mkdir(shots, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

const touchPages = new WeakSet<Page>();
const isTouch = (page: Page) => touchPages.has(page);
const press = (page: Page, l: Locator) => (isTouch(page) ? l.tap() : l.click());

async function enter(page: Page, name: string): Promise<void> {
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await press(page, row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
}

async function join(email: string, name: string, options: BrowserContextOptions): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  if (options.hasTouch) touchPages.add(page);
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await press(page, page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page, page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page, page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page, page.getByRole('button', { name: 'Create', exact: true }));
  await enter(page, name);
  return page;
}

/** Reloads the page and plays the same character again (the saved settings stay). */
async function reload(page: Page, email: string, name: string): Promise<void> {
  await page.reload();
  // The page signs in again by itself and goes back to the character; if it asks, it is told.
  const back = page.locator(
    `#world[data-character="${name}"], #game[data-screen="login"], #game[data-screen="characters"]`,
  );
  await back.waitFor({ state: 'attached', timeout: 60_000 });
  if ((await page.locator(`#world[data-character="${name}"]`).count()) > 0) return;
  if ((await page.locator('#game[data-screen="login"]').count()) > 0) {
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await press(page, page.getByRole('button', { name: 'Log in', exact: true }));
    await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  }
  await enter(page, name);
}

type Debug = { mmorpgDebug: { game: { getState(): { world: { characterId: number } | null } } } };
const idOf = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as Debug).mmorpgDebug.game.getState().world!.characterId,
  );
const setSetting = (page: Page, key: string, value: unknown) =>
  page.evaluate(
    ([k, v]) =>
      (
        globalThis as unknown as {
          mmorpgDebug: { ui: { getState(): { setSetting(k: string, v: unknown): void } } };
        }
      ).mmorpgDebug.ui
        .getState()
        .setSetting(k as string, v),
    [key, value] as const,
  );

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const boxOf = async (page: Page, selector: string): Promise<Box> => {
  const b = (await page.locator(selector).first().boundingBox())!;
  return { x: b.x, y: b.y, w: b.width, h: b.height };
};
/** The touch controls and the Menu button, by id. */
const CONTROLS = [
  '#touch-dpad',
  '#touch-attack',
  '#touch-pickup',
  '#touch-page',
  '#menu-button',
] as const;
const controlBoxes = async (page: Page) =>
  Object.fromEntries(await Promise.all(CONTROLS.map(async (c) => [c, await boxOf(page, c)])));
const inside = (b: Box, w: number, h: number) =>
  b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= w + 0.5 && b.y + b.h <= h + 0.5;

async function startQuest(page: Page): Promise<void> {
  const id = await idOf(page);
  await apis.quests.start(id, Q_SLIMES);
  await page.locator('#quest-tracker').waitFor({ timeout: 20_000 });
}

/**
 * Does `act`, after which the tracker comes back. On a phone the quests window covers it, so
 * it is on the page but hidden (`data-covered`) from the moment it is added; on a computer it
 * is in sight beside the window.
 */
async function trackerBack(page: Page, act: () => Promise<void>): Promise<void> {
  expect(await page.locator('#quest-tracker').count()).toBe(0);
  // A probe in the page: what the tracker is at each change of the page, from its first
  // frame (made after the client's own observer, so it sees the client's answer).
  await page.evaluate(`(() => {
    window.__trackerSeen = [];
    window.__trackerProbe = new MutationObserver(() => {
      const el = document.getElementById('quest-tracker');
      if (el) window.__trackerSeen.push(el.hasAttribute('data-covered') ? 'covered' : 'drawn');
    });
    window.__trackerProbe.observe(document.getElementById('ui'), { childList: true, subtree: true });
  })()`);
  await act();
  const tracker = page.locator('#quest-tracker');
  if (isTouch(page)) {
    await page.locator('#quest-tracker[data-covered]').waitFor({ state: 'attached' });
  } else {
    await tracker.waitFor();
  }
  const seen = (await page.evaluate(`(() => {
    window.__trackerProbe.disconnect();
    return window.__trackerSeen;
  })()`)) as string[];
  const said = `the probe saw ${JSON.stringify(seen)}`;
  expect(seen.length, said).toBeGreaterThan(0);
  if (isTouch(page)) {
    expect(
      seen.every((s) => s === 'covered'),
      said,
    ).toBe(true);
    expect(await tracker.isVisible(), said).toBe(false);
  } else {
    expect(
      seen.every((s) => s === 'drawn'),
      said,
    ).toBe(true);
    expect(await tracker.getAttribute('data-covered'), said).toBe(null);
  }
}

/** Opens a tab of the settings window (a computer's button, or a phone's Menu). */
async function openSettings(page: Page): Promise<void> {
  if (isTouch(page)) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-settings').tap();
  } else {
    await page.locator('#settings-button').click();
  }
  await page.locator('#settings').waitFor();
  await press(page, page.locator('#settings-tab-interface'));
}
async function closeSettings(page: Page): Promise<void> {
  await press(page, page.locator('#settings').getByRole('button', { name: 'Close' }));
  await page.locator('#settings').waitFor({ state: 'detached' });
}
async function openQuests(page: Page): Promise<void> {
  if (isTouch(page)) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-quests').tap();
  } else {
    await page.keyboard.press('KeyL');
  }
  await page.locator('#quest-log').waitFor();
}

describe('the quest tracker closes and comes back, on a computer and on a phone', () => {
  for (const [label, options, email, name] of [
    ['computer', PC, 'tracker-pc@example.com', 'Tracka'],
    ['phone', PHONE, 'tracker-phone@example.com', 'Trackb'],
  ] as const) {
    it(
      `${label}: the X closes it, a reload keeps it closed, and the setting, the quests window and pinning bring it back`,
      { timeout: 240_000 },
      async () => {
        const page = await join(email, name, options);
        await startQuest(page);
        const x = page.locator('#quest-tracker-close');
        await x.waitFor();
        // Finger-sized on a phone.
        const size = await boxOf(page, '#quest-tracker-close');
        if (options.hasTouch) {
          expect(size.w).toBeGreaterThanOrEqual(34);
          expect(size.h).toBeGreaterThanOrEqual(34);
        }
        await press(page, x);
        await page.locator('#quest-tracker').waitFor({ state: 'detached' });
        // It stays closed after a reload (and the setting is on the device).
        await reload(page, email, name);
        await page.locator('#hud-bar').waitFor();
        await page.waitForTimeout(1500);
        expect(await page.locator('#quest-tracker').count()).toBe(0);
        // Settings no longer has the switch (B2.19c): it is at the top of the quests window.
        await openSettings(page);
        for (const tab of ['graphics', 'sound', 'controls', 'interface', 'gameplay', 'account']) {
          await press(page, page.locator(`#settings-tab-${tab}`));
          expect(await page.locator('#settings').getByText('Show quest tracker').count()).toBe(0);
        }
        await closeSettings(page);
        // Back from the quests window.
        await openQuests(page);
        const box = page.locator('#quest-show-tracker');
        expect(await box.isChecked()).toBe(false);
        // The switch is the first thing in the window, above the tabs.
        const switchBox = await boxOf(page, '#quest-show-tracker');
        const tabsBox = await boxOf(page, '#quest-log [role="tab"]');
        expect(switchBox.y + switchBox.h).toBeLessThanOrEqual(tabsBox.y + 1);
        // A phone waits for the tracker hidden under the quests window (`data-covered`), never
        // for it in sight: the window covers it there, and a covered part is not drawn.
        await trackerBack(page, () => press(page, box));
        expect(await box.isChecked()).toBe(true);
        await press(page, box);
        await page.locator('#quest-tracker').waitFor({ state: 'detached' });
        await trackerBack(page, () => press(page, box));
        // Closed again (the log is shut first: on a phone it covers the tracker); pinning a
        // quest brings it back.
        await press(page, page.locator('#quest-log-close'));
        await page.locator('#quest-log').waitFor({ state: 'detached' });
        await press(page, page.locator('#quest-tracker-close'));
        await page.locator('#quest-tracker').waitFor({ state: 'detached' });
        await openQuests(page);
        // Stop tracking, then track again (the button names the next click).
        const track = page.locator('#quest-track');
        await press(page, track);
        await expect.poll(() => track.textContent(), SOON).toBe('Track');
        await trackerBack(page, () => press(page, track));
        // Once nothing covers it, it is in sight: pinning brought it back.
        await press(page, page.locator('#quest-log-close'));
        await page.locator('#quest-log').waitFor({ state: 'detached' });
        await page.locator('#quest-tracker:not([data-covered])').waitFor();
        await page.context().close();
      },
    );
  }
});

describe('Interface size and Controls size are apart', () => {
  it(
    'a computer: Interface size 50 and 150 change the windows and the HUD',
    { timeout: 240_000 },
    async () => {
      const page = await join('sizes-pc@example.com', 'Sizea', PC);
      await openSettings(page);
      const sizes: Record<number, { settings: Box; hud: Box }> = {};
      for (const size of [50, 100, 150]) {
        await setSetting(page, 'uiSize', size);
        await page.waitForTimeout(150);
        sizes[size] = {
          settings: await boxOf(page, '#settings'),
          hud: await boxOf(page, '#hud-bar'),
        };
      }
      // Each is its size over the 100% one.
      // (The window is as wide as its size says; the bar is as tall. A window never gets
      // taller than the screen, so its width is the measure.)
      for (const [part, side] of [
        ['settings', 'w'],
        ['hud', 'h'],
      ] as const) {
        const base = sizes[100]![part];
        expect(sizes[50]![part][side] / base[side], `${part} at 50`).toBeCloseTo(0.5, 1);
        expect(sizes[150]![part][side] / base[side], `${part} at 150`).toBeCloseTo(1.5, 1);
      }
      // The screenshot for the owner: Interface size 50 on a computer.
      await setSetting(page, 'uiSize', 50);
      await page.waitForTimeout(300);
      await page.screenshot({ path: resolve(shots, 'interface-size-50.png') });
      await setSetting(page, 'uiSize', 100);
      await page.context().close();
    },
  );

  it(
    'a phone: Interface size 50 and 150 leave the controls as they are; Controls size 200 and 50 change only them and keep them on the screen',
    { timeout: 240_000 },
    async () => {
      const page = await join('sizes-phone@example.com', 'Sizeb', PHONE);
      await page.locator('#touch').waitFor();
      await startQuest(page);
      const W = 844;
      const H = 390;
      await page.waitForTimeout(300);
      const base = await controlBoxes(page);
      const baseWindow = async () => {
        await openSettings(page);
        const b = await boxOf(page, '#settings');
        await closeSettings(page);
        return b;
      };
      const window100 = await baseWindow();
      const tracker100 = await boxOf(page, '#quest-tracker');
      // Interface size 50 and 150: the windows, the HUD and the tracker change; the controls do not.
      for (const size of [50, 150]) {
        await setSetting(page, 'uiSize', size);
        await page.waitForTimeout(250);
        const boxes = await controlBoxes(page);
        for (const c of CONTROLS) {
          expect(boxes[c]!.w, `${c} width at interface ${size}`).toBeCloseTo(base[c]!.w, 0);
          expect(boxes[c]!.h, `${c} height at interface ${size}`).toBeCloseTo(base[c]!.h, 0);
        }
        // The pad and the Action button keep their places too (the corners did not move).
        expect(boxes['#touch-dpad']!.x).toBeCloseTo(base['#touch-dpad']!.x, 0);
        expect(boxes['#touch-attack']!.x + boxes['#touch-attack']!.w).toBeCloseTo(
          base['#touch-attack']!.x + base['#touch-attack']!.w,
          0,
        );
        const tracker = await boxOf(page, '#quest-tracker');
        // (The phone layout shrinks a little when the screen in interface pixels is small.)
        // (At 150 it stops short of the boss bar in the top middle, so it does not grow with the size.)
        if (size < 100) {
          expect(tracker.w / tracker100.w, `tracker at ${size}`).toBeCloseTo(size / 100, 0);
        }
        // (It stops short of the boss bar in the top middle, so it may grow less than the size.)
        expect(size < 100 ? tracker.w < tracker100.w * 0.7 : tracker.w >= tracker100.w * 0.9).toBe(
          true,
        );
        const win = await baseWindow();
        expect(win.w / window100.w, `settings window at ${size}`).toBeCloseTo(size / 100, 0);
        expect(size < 100 ? win.w < window100.w * 0.7 : win.w > window100.w * 1.2).toBe(true);
        // Nothing of the HUD sits over the Menu button or the pad at either size.
        const stats = await boxOf(page, '[data-slot="stats"]');
        expect(stats.x).toBeGreaterThanOrEqual(
          boxes['#menu-button']!.x + boxes['#menu-button']!.w - 2,
        );
      }
      await setSetting(page, 'uiSize', 100);

      // Controls size 200: all inside the screen and never smaller (the controls at 100% already
      // fill the height under the Chat button, as TWOM's do, so there is little room to grow);
      // the interface did not change.
      await setSetting(page, 'controlsSize', 200);
      await page.waitForTimeout(250);
      const big = await controlBoxes(page);
      for (const c of CONTROLS) {
        expect(big[c]!.w, `${c} not smaller at 200`).toBeGreaterThanOrEqual(base[c]!.w - 1);
        expect(
          inside(big[c]!, W, H),
          `${c} inside the screen at 200: ${JSON.stringify(big[c])}`,
        ).toBe(true);
      }
      const arcAtMax =
        (await page.evaluate(`[...document.querySelectorAll('#touch [data-slot]')].map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.slot, x: r.left, y: r.top, w: r.width, h: r.height };
      })`)) as (Box & { id: string })[];
      for (const b of arcAtMax) {
        expect(inside(b, W, H), `${b.id} inside the screen at 200`).toBe(true);
      }
      expect((await boxOf(page, '#quest-tracker')).w).toBeCloseTo(tracker100.w, 0);
      expect((await baseWindow()).w).toBeCloseTo(window100.w, 0);
      await page.screenshot({ path: resolve(shots, 'controls-size-200.png') });

      // Controls size 50: smaller, still on the screen and still tappable.
      await setSetting(page, 'controlsSize', 50);
      await page.waitForTimeout(250);
      const small = await controlBoxes(page);
      for (const c of CONTROLS) {
        expect(small[c]!.w, `${c} smaller at 50`).toBeLessThan(base[c]!.w * 0.85);
        expect(inside(small[c]!, W, H)).toBe(true);
        expect(small[c]!.w).toBeGreaterThanOrEqual(20);
      }
      // A tap on the smallest Menu button still opens its grid.
      await page.locator('#menu-button').tap();
      await page.locator('#menu-grid').waitFor();
      await page.locator('#menu-button').tap();
      // The setting is on the device and reads back after a reload.
      await reload(page, 'sizes-phone@example.com', 'Sizeb');
      await page.locator('#touch').waitFor();
      const again = await controlBoxes(page);
      expect(again['#touch-attack']!.w).toBeCloseTo(small['#touch-attack']!.w, 0);
      await setSetting(page, 'controlsSize', 100);
      await page.context().close();
    },
  );
});
