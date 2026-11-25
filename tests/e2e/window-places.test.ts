import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * Windows (B5.9e), part 2: dragging, places kept, Reset and fitting the screen. (Sizes: window-sizes.test.ts.)
 * Part 1's boilerplate, on a computer (1280x720) and on a phone with touch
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

const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
const PC: BrowserContextOptions = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 };
const SLIME = 1;

const probe = defineModule({
  manifest: {
    id: 'window-places-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0', characters: '^0.1.0' },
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

const FRAMES = {
  stats: { key: 'KeyC', id: '#stats-window', menu: '#menu-stats' },
  skills: { key: 'KeyK', id: '#skills-window', menu: '#menu-skills' },
  quests: { key: 'KeyL', id: '#quest-log', menu: '#menu-quests' },
} as const;

async function openFrame(page: Page, which: keyof typeof FRAMES): Promise<void> {
  const f = FRAMES[which];
  if (isTouch(page)) {
    await page.locator('#menu-button').tap();
    await page.locator(f.menu).tap();
  } else {
    await page.keyboard.press(f.key);
  }
  await page.locator(f.id).waitFor();
}
async function closeFrame(page: Page, which: keyof typeof FRAMES): Promise<void> {
  const f = FRAMES[which];
  await press(page, page.locator(`${f.id} button[aria-label="Close"]`));
  await page.locator(f.id).waitFor({ state: 'detached' });
}
const titleOf = (id: string) => `${id} > div:first-child`;

/** Drags a window's title bar from its middle by (dx, dy), with the mouse. */
async function mouseDrag(page: Page, id: string, dx: number, dy: number): Promise<void> {
  const t = await boxOf(page, titleOf(id));
  const from = { x: t.x + t.w / 3, y: t.y + t.h / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
}

/** Drags with one finger (touch events through the browser's own protocol). */
async function fingerDrag(page: Page, id: string, dx: number, dy: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const t = await boxOf(page, titleOf(id));
  const from = { x: t.x + t.w / 3, y: t.y + t.h / 2 };
  const at = (x: number, y: number) => [{ id: 1, x, y }];
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: at(from.x, from.y),
  });
  for (let i = 1; i <= 6; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: at(from.x + (dx * i) / 6, from.y + (dy * i) / 6),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

const whole = (b: Box, w: number, h: number) =>
  b.x >= -1 && b.y >= -1 && b.x + b.w <= w + 1 && b.y + b.h <= h + 1;

describe('windows drag, stay on the screen and keep their place (B5.9e)', () => {
  it(
    'a computer: each window drags by its title bar, cannot leave the screen, keeps its place after closing, reopening and a reload; Reset puts them back',
    { timeout: 300_000 },
    async () => {
      const email = 'places-pc@example.com';
      const page = await join(email, 'Placea', PC);
      const W = 1280;
      const H = 720;
      const homes: Record<string, Box> = {};
      const moved: Record<string, Box> = {};
      for (const which of Object.keys(FRAMES) as (keyof typeof FRAMES)[]) {
        const id = FRAMES[which].id;
        await openFrame(page, which);
        homes[which] = await boxOf(page, id);
        await mouseDrag(page, id, -150, 90);
        const after = await boxOf(page, id);
        // It followed the mouse (or stopped at an edge it cannot pass).
        expect(Math.abs(after.y - homes[which]!.y - 90), `${which} moved down`).toBeLessThan(3);
        expect(after.x, `${which} moved left`).toBeCloseTo(Math.max(0, homes[which]!.x - 150), 0);
        expect(whole(after, W, H), `${which} is on the screen`).toBe(true);
        moved[which] = after;
        // Pulled far off every edge, it stays whole on the screen, under the menu bar.
        await mouseDrag(page, id, -5000, -5000);
        const corner = await boxOf(page, id);
        expect(whole(corner, W, H), `${which} top left`).toBe(true);
        expect(corner.x).toBeLessThan(2);
        expect(corner.y).toBeGreaterThan(30);
        await mouseDrag(page, id, 5000, 5000);
        const far = await boxOf(page, id);
        expect(whole(far, W, H), `${which} bottom right: ${JSON.stringify(far)}`).toBe(true);
        expect(far.x + far.w).toBeGreaterThan(W - 3);
        expect(far.y + far.h).toBeGreaterThan(H - 20);
        // Back to a place of its own, then closed and opened again: the place is kept.
        await mouseDrag(page, id, -400, -300);
        moved[which] = await boxOf(page, id);
        await closeFrame(page, which);
        await openFrame(page, which);
        const again = await boxOf(page, id);
        expect(again.x).toBeCloseTo(moved[which]!.x, 0);
        expect(again.y).toBeCloseTo(moved[which]!.y, 0);
        await closeFrame(page, which);
      }
      // The settings window drags the same way.
      await page.locator('#settings-button').click();
      await page.locator('#settings').waitFor();
      const settingsHome = await boxOf(page, '#settings');
      await mouseDrag(page, '#settings', -300, 120);
      const settingsMoved = await boxOf(page, '#settings');
      expect(settingsMoved.x).toBeLessThan(settingsHome.x - 250);
      expect(whole(settingsMoved, W, H)).toBe(true);
      await page.locator('#settings').getByRole('button', { name: 'Close' }).click();

      // A reload keeps every place.
      await reload(page, email, 'Placea');
      for (const which of Object.keys(FRAMES) as (keyof typeof FRAMES)[]) {
        await openFrame(page, which);
        const b = await boxOf(page, FRAMES[which].id);
        expect(b.x, `${which} after a reload`).toBeCloseTo(moved[which]!.x, 0);
        expect(b.y, `${which} after a reload`).toBeCloseTo(moved[which]!.y, 0);
        await closeFrame(page, which);
      }
      // Reset window positions (in the Interface tab) brings them back to where they open.
      await page.locator('#settings-button').click();
      await page.locator('#settings-tab-interface').click();
      await page.locator('#reset-windows').click();
      await page.locator('#settings').getByRole('button', { name: 'Close' }).click();
      for (const which of Object.keys(FRAMES) as (keyof typeof FRAMES)[]) {
        await openFrame(page, which);
        const b = await boxOf(page, FRAMES[which].id);
        expect(b.x, `${which} reset`).toBeCloseTo(homes[which]!.x, 0);
        expect(b.y, `${which} reset`).toBeCloseTo(homes[which]!.y, 0);
        await closeFrame(page, which);
      }
      await page.locator('#settings-button').click();
      const settingsReset = await boxOf(page, '#settings');
      expect(settingsReset.x).toBeCloseTo(settingsHome.x, 0);
      expect(settingsReset.y).toBeCloseTo(settingsHome.y, 0);
      await page.context().close();
    },
  );

  it(
    'a window taller than a short screen fits it and its inside scrolls with the wheel',
    { timeout: 300_000 },
    async () => {
      const page = await join('places-short@example.com', 'Placeb', {
        viewport: { width: 1100, height: 200 },
      });
      await openFrame(page, 'stats');
      const b = await boxOf(page, '#stats-window');
      expect(whole(b, 1100, 200), `fits: ${JSON.stringify(b)}`).toBe(true);
      const scrollTop = async () =>
        page.evaluate(
          `(() => { const f = document.querySelector('#stats-window'); const body = [...f.children].find((c) => c.scrollHeight > c.clientHeight + 2); return body ? [body.scrollTop, body.scrollHeight - body.clientHeight] : null; })()`,
        ) as Promise<[number, number] | null>;
      const before = await scrollTop();
      expect(before, 'the inside has more than shows').not.toBeNull();
      await page.mouse.move(b.x + b.w / 2, b.y + b.h - 8);
      await page.mouse.wheel(0, 200);
      await expect.poll(async () => (await scrollTop())![0], SOON).toBeGreaterThan(0);
      // Dragged down, it still fits (it shrinks to what is left and scrolls there).
      await mouseDrag(page, '#stats-window', 0, 5000);
      expect(whole(await boxOf(page, '#stats-window'), 1100, 200)).toBe(true);
      await page.context().close();
    },
  );

  it(
    'a phone: a finger drags a window by its title bar, it stays on the screen and keeps its place after a reload',
    { timeout: 300_000 },
    async () => {
      const email = 'places-phone@example.com';
      const page = await join(email, 'Placec', PHONE);
      await openFrame(page, 'skills');
      const id = FRAMES.skills.id;
      const home = await boxOf(page, id);
      expect(whole(home, 844, 390), `fits at first: ${JSON.stringify(home)}`).toBe(true);
      await fingerDrag(page, id, -200, 40);
      const moved = await boxOf(page, id);
      expect(whole(moved, 844, 390), `still on the screen: ${JSON.stringify(moved)}`).toBe(true);
      expect(Math.abs(moved.x - home.x) + Math.abs(moved.y - home.y), 'it moved').toBeGreaterThan(
        5,
      );
      // Off every edge it stays whole.
      await fingerDrag(page, id, 3000, 3000);
      expect(whole(await boxOf(page, id), 844, 390)).toBe(true);
      await fingerDrag(page, id, -3000, -3000);
      const corner = await boxOf(page, id);
      expect(whole(corner, 844, 390)).toBe(true);
      await closeFrame(page, 'skills');
      await openFrame(page, 'skills');
      const again = await boxOf(page, id);
      expect(again.x).toBeCloseTo(corner.x, 0);
      expect(again.y).toBeCloseTo(corner.y, 0);
      await reload(page, email, 'Placec');
      await openFrame(page, 'skills');
      const after = await boxOf(page, id);
      expect(after.x).toBeCloseTo(corner.x, 0);
      expect(after.y).toBeCloseTo(corner.y, 0);
      // A long window on the short screen stays inside and scrolls with a finger.
      await closeFrame(page, 'skills');
      // A short phone screen (a small phone with its browser bars): the windows are taller.
      await page.setViewportSize({ width: 844, height: 240 });
      let scrolled = 0;
      for (const which of ['stats', 'quests', 'skills'] as const) {
        await openFrame(page, which);
        const id = FRAMES[which].id;
        const b = await boxOf(page, id);
        expect(whole(b, 844, 240), `${which} fits the phone: ${JSON.stringify(b)}`).toBe(true);
        const body = (await page.evaluate(
          `(() => { const f = document.querySelector('${id}'); const body = [...f.children].find((c) => c.scrollHeight > c.clientHeight + 2); if (!body) return null; const r = body.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`,
        )) as Box | null;
        if (body) {
          // A finger swipes the inside: it starts scrolled down a little, and a swipe down must
          // bring it back up (touch events, not the wheel).
          await page.evaluate(
            `[...document.querySelector('${id}').children].forEach((c) => { c.scrollTop = 40; })`,
          );
          const cdp = await page.context().newCDPSession(page);
          const x = body.x + body.w / 2;
          const y = body.y + 20;
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ id: 1, x, y }],
          });
          for (let i = 1; i <= 12; i++) {
            await page.waitForTimeout(16);
            await cdp.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [{ id: 1, x, y: y + i * 6 }],
            });
          }
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await cdp.detach();
          await expect
            .poll(
              () =>
                page.evaluate(
                  `[...document.querySelector('${id}').children].every((c) => c.scrollTop < 40)`,
                ),
              SOON,
            )
            .toBe(true);
          scrolled++;
        }
        await page.locator(`${id} button[aria-label="Close"]`).dispatchEvent('click');
        await page.locator(id).waitFor({ state: 'detached' });
      }
      expect(scrolled, 'a long window scrolled with a finger').toBeGreaterThan(0);
      await page.context().close();
    },
  );
});
