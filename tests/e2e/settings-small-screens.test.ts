import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp } from '../support/accounts.js';

/**
 * The Settings window on the smallest screens the client supports (B2.19d, worker block b219d;
 * docs/admin/issues.md 14): a phone held sideways (740x360, 844x390, a notched 932x430) and a
 * 1280x720 computer, at the Interface and Controls sizes. On every tab the window is on the
 * screen, its title bar, Close, tab strip and tabs are inside it and apart, and the settings
 * panel has at least half of it; at the tightest every control can be reached and used.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let cookie: string;

const TABS = ['graphics', 'sound', 'controls', 'interface', 'gameplay', 'account'] as const;
type Inset = { top: number; right: number; bottom: number; left: number };
const NONE: Inset = { top: 0, right: 0, bottom: 0, left: 0 };
const PHONES: [string, number, number, Inset][] = [
  ['740x360', 740, 360, NONE],
  ['844x390', 844, 390, NONE],
  ['notched 932x430', 932, 430, { top: 0, right: 47, bottom: 21, left: 47 }],
];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  cookie = await signUp(ts, 'small@example.com');
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** Signed in, a character made, and playing (as settings-tabs.test.ts does). */
async function join(options: BrowserContextOptions): Promise<Page> {
  const context = await browser.newContext(options);
  const [cookieName, value] = cookie.split('=') as [string, string];
  await context.addCookies([{ name: cookieName, value, url: client.url }]);
  const page = await context.newPage();
  await page.goto(client.url);
  await page
    .locator('#game[data-screen="characters"]')
    .waitFor({ state: 'attached', timeout: 60_000 });
  if ((await page.locator('.character').count()) === 0) {
    await page.locator('.slot-empty').first().click();
    await page.getByLabel('New character name').fill('Smalls');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.locator('.character[data-name="Smalls"]').waitFor();
  }
  await page.locator('.character').first().getByRole('button', { name: 'Play' }).click();
  await page.locator('#world[data-character="Smalls"]').waitFor({ timeout: 30_000 });
  return page;
}

type Debug = {
  mmorpgDebug: { ui: { getState(): { setSetting(key: string, value: unknown): void } } };
};
const setSetting = (page: Page, key: string, value: unknown) =>
  page.evaluate(
    ([k, v]) =>
      (globalThis as unknown as Debug).mmorpgDebug.ui.getState().setSetting(k as string, v),
    [key, value] as const,
  );

/** A phone's notch and rounded corners: the safe-area insets, as the browser would set them. */
async function insets(page: Page, i: Inset) {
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

/** Two frames: the window is arranged in one (requestAnimationFrame) and drawn in the next. */
const settle = (page: Page) =>
  page.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const box = async (page: Page, selector: string): Promise<Box> =>
  (await page.locator(selector).first().boundingBox())!;
const within = (inner: Box, outer: Box, slack = 0.5) =>
  inner.x >= outer.x - slack &&
  inner.y >= outer.y - slack &&
  inner.x + inner.width <= outer.x + outer.width + slack &&
  inner.y + inner.height <= outer.y + outer.height + slack;
const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;

async function openSettings(page: Page, touch: boolean): Promise<void> {
  if (await page.locator('#settings').count()) {
    await page.locator('#settings-title button').click();
    await page.locator('#settings').waitFor({ state: 'detached' });
  }
  if (touch) {
    await page.locator('#menu-button').tap();
    await page.locator('#menu-settings').tap();
  } else {
    await page.locator('#settings-button').click();
  }
  await page.locator('#settings').waitFor();
  await settle(page);
}

async function showTab(page: Page, tab: (typeof TABS)[number], touch: boolean): Promise<void> {
  const button = page.locator(`#settings-tab-${tab}`);
  await (touch ? button.tap() : button.click());
  await page.locator(`#settings-panel[data-tab="${tab}"]`).waitFor();
  await settle(page);
}

/**
 * What is wrong with the window on the tab shown: off the screen, its parts outside it or
 * over each other, or a panel with less than half of it.
 */
async function problems(page: Page, label: string, w: number, h: number): Promise<string[]> {
  const out: string[] = [];
  const frame = await box(page, '#settings');
  if (!within(frame, { x: 0, y: 0, width: w, height: h })) out.push(`${label}: window off screen`);
  const parts: [string, Box][] = [
    ['title bar', await box(page, '#settings-title')],
    ['tab strip', await box(page, '#settings-tabs')],
  ];
  const close = await box(page, '#settings-title button');
  const tabs = page.locator('#settings-tabs [role="tab"]');
  const tabBoxes: [string, Box][] = [];
  for (let i = 0; i < (await tabs.count()); i++) {
    tabBoxes.push([
      `tab ${(await tabs.nth(i).innerText()).trim()}`,
      (await tabs.nth(i).boundingBox())!,
    ]);
  }
  for (const [name, b] of [...parts, ['Close', close] as [string, Box], ...tabBoxes]) {
    if (!within(b, frame)) out.push(`${label}: ${name} outside the window`);
  }
  // Apart: the title bar from the strip, Close from every tab, the tabs from each other.
  const [title, strip] = [parts[0]![1], parts[1]![1]];
  if (overlap(title, strip)) out.push(`${label}: title bar over the tab strip`);
  for (const [name, b] of tabBoxes) {
    if (overlap(close, b)) out.push(`${label}: Close over ${name}`);
    if (overlap(title, b)) out.push(`${label}: title bar over ${name}`);
  }
  for (let i = 0; i < tabBoxes.length; i++) {
    for (let j = i + 1; j < tabBoxes.length; j++) {
      if (overlap(tabBoxes[i]![1], tabBoxes[j]![1])) {
        out.push(`${label}: ${tabBoxes[i]![0]} over ${tabBoxes[j]![0]}`);
      }
    }
  }
  const panel = await box(page, '#settings-panel');
  if (!within(panel, frame)) out.push(`${label}: panel outside the window`);
  const share = panel.height / frame.height;
  if (share < 0.5) {
    out.push(
      `${label}: panel ${Math.round(panel.height)} of the window's ${Math.round(frame.height)} px (${Math.round(share * 100)}%)`,
    );
  }
  return out;
}

describe('the Settings window on the smallest screens', () => {
  it('on a phone, at every Interface and Controls size, every tab has its parts apart and half the window for the settings', async () => {
    const page = await join({
      viewport: { width: 740, height: 360 },
      isMobile: true,
      hasTouch: true,
    });
    const found: string[] = [];
    for (const [name, w, h, inset] of PHONES) {
      await page.setViewportSize({ width: w, height: h });
      for (const ui of [50, 100, 120, 150]) {
        for (const controls of [50, 200]) {
          await setSetting(page, 'uiSize', ui);
          await setSetting(page, 'controlsSize', controls);
          await insets(page, inset);
          await settle(page);
          await openSettings(page, true);
          for (const tab of TABS) {
            await showTab(page, tab, true);
            found.push(
              ...(await problems(
                page,
                `${name} interface ${ui} controls ${controls} ${tab}`,
                w,
                h,
              )),
            );
          }
        }
      }
    }
    expect(found.slice(0, 30)).toEqual([]);
    await page.context().close();
  }, 600_000);

  it('at the tightest (740x360, Interface 150, Controls 200) every control is reachable and works', async () => {
    const page = await join({
      viewport: { width: 740, height: 360 },
      isMobile: true,
      hasTouch: true,
    });
    await setSetting(page, 'uiSize', 150);
    await setSetting(page, 'controlsSize', 200);
    await settle(page);
    await openSettings(page, true);
    const panel = page.locator('#settings-panel');
    const out: string[] = [];
    for (const tab of TABS) {
      await showTab(page, tab, true);
      const controls = panel.locator('input, select, button');
      for (let i = 0; i < (await controls.count()); i++) {
        const c = controls.nth(i);
        if (!(await c.isVisible())) continue;
        await c.scrollIntoViewIfNeeded();
        const b = (await c.boundingBox())!;
        if (!within(b, (await panel.boundingBox())!, 1)) {
          out.push(
            `${tab}: ${(await c.getAttribute('id')) ?? (await c.getAttribute('aria-label')) ?? i} outside the panel`,
          );
        }
      }
      if (tab === 'graphics') {
        const native = panel.getByLabel('Full native resolution');
        await native.scrollIntoViewIfNeeded();
        await native.check();
        expect(await native.isChecked()).toBe(true);
        await native.uncheck();
        expect(await native.isChecked()).toBe(false);
      } else if (tab === 'sound') {
        const music = panel.getByRole('slider', { name: 'Music' });
        await music.scrollIntoViewIfNeeded();
        await music.fill('30');
        expect(await music.inputValue()).toBe('30');
      } else if (tab === 'controls') {
        const dpad = panel.getByRole('radio', { name: 'D-pad' });
        const stick = panel.getByRole('radio', { name: 'Joystick' });
        const other = (await dpad.isChecked()) ? stick : dpad;
        await other.scrollIntoViewIfNeeded();
        await other.check();
        expect(await other.isChecked()).toBe(true);
      } else if (tab === 'interface') {
        const lines = panel.locator('#setting-chat-lines');
        await lines.scrollIntoViewIfNeeded();
        await lines.fill('3');
        expect(await lines.inputValue()).toBe('3');
      } else if (tab === 'gameplay') {
        const mine = panel.locator('#settings-show-my-name');
        await mine.scrollIntoViewIfNeeded();
        const was = await mine.isChecked();
        await mine.setChecked(!was);
        expect(await mine.isChecked()).toBe(!was);
      } else {
        // The Account tab's buttons all act on the account: the one to switch characters is
        // in view and would take the tap.
        const sw = panel.locator('#settings-switch-character');
        await sw.scrollIntoViewIfNeeded();
        expect(within((await sw.boundingBox())!, (await panel.boundingBox())!, 1)).toBe(true);
        await sw.tap({ trial: true });
      }
    }
    expect(out).toEqual([]);
    await page.context().close();
  }, 180_000);

  it('on a 1280x720 computer, every tab has its parts apart and half the window; at Interface 100 the title bar is above the tabs', async () => {
    const page = await join({ viewport: { width: 1280, height: 720 } });
    const found: string[] = [];
    for (const ui of [50, 100, 150]) {
      await setSetting(page, 'uiSize', ui);
      await settle(page);
      await openSettings(page, false);
      for (const tab of TABS) {
        await showTab(page, tab, false);
        found.push(...(await problems(page, `1280x720 interface ${ui} ${tab}`, 1280, 720)));
      }
      if (ui === 100) {
        const title = await box(page, '#settings-title');
        const strip = await box(page, '#settings-tabs');
        expect(title.y + title.height).toBeLessThanOrEqual(strip.y + 0.5);
      }
    }
    expect(found).toEqual([]);
    await page.context().close();
  }, 180_000);
});
