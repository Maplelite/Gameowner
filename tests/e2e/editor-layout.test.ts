import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { itemDefs } from '@mmorpg/module-items';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The editor's menu bar at every screen size (E21a; docs/admin/issues.md 38: 555 px of buttons
 * on a 390 px phone). Every button and link of the bar is wholly on the screen and none
 * overlaps another; on a phone the rest of the bar is in one More menu, and nothing the wide
 * bar does is lost. The toolbar under it (E21b) holds what fits each band of widths, the rest
 * in More sections, on one row with no label wrapped, and only one menu is open at a time.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'menubar-maker@example.com';
/** An admin with no two-step: the toolbar has every section, Open the game and Publish. */
const ADMIN = 'toolbar-admin@example.com';

const SIZES = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled));
  await ts.server.start();
  await ts.server.seed();
  await signUp(ts, EMAIL);
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: EMAIL, role });
  }
  // An item, published, so a publish test has a live row to change.
  await ts.server.content.saveDraft(
    itemDefs,
    itemDefs.schema.parse({ id: 9001, kind: 'consumable', value: 10 }),
    { author: 'test' },
  );
  const published = await ts.server.content.publish({ author: 'test' });
  expect(published.issues.filter((i) => i.severity === 'error')).toEqual([]);
  await signUp(ts, ADMIN);
  await ts.server.executeCommand('accounts.role', { email: ADMIN, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
  // The editor's dev server builds its pages on the first request: load it once here, with
  // room to do so, so no test's first page load waits on that build (the p34 review saw the
  // first test's 10 s load time out on a busy machine).
  const warm = await browser.newPage();
  await warm.goto(app.url, { timeout: 120_000 });
  await warm.getByLabel('Email').waitFor({ timeout: 120_000 });
  await warm.close();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function openEditor(size: { width: number; height: number }, email = EMAIL): Promise<Page> {
  const page = await browser.newPage({ viewport: size });
  page.setDefaultTimeout(10_000);
  await page.goto(app.url);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
  return page;
}

const bar = (page: Page) => page.locator('header.menubar');

/** The bar's visible buttons and links (not the items of a menu that is open). */
async function controls(page: Page): Promise<{ name: string; box: Box }[]> {
  const out: { name: string; box: Box }[] = [];
  const all = bar(page).locator('button, a');
  for (let i = 0; i < (await all.count()); i++) {
    const el = all.nth(i);
    if (await el.evaluate((e) => e.closest('[role="menu"]') !== null)) continue;
    if (!(await el.isVisible())) continue;
    const box = (await el.boundingBox())!;
    const name = (await el.getAttribute('aria-label')) ?? (await el.innerText()).trim();
    out.push({ name, box });
  }
  return out;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const inside = (b: Box, w: number, h: number) =>
  b.x >= 0 && b.y >= 0 && b.x + b.width <= w + 0.5 && b.y + b.height <= h + 0.5;
const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;

/** Every action the bar offers: its own buttons and links, and the items of each of its menus. */
async function actions(page: Page): Promise<Set<string>> {
  const names = new Set<string>();
  for (const c of await controls(page)) names.add(c.name);
  const titles = bar(page).locator('button[aria-haspopup="menu"]');
  for (let i = 0; i < (await titles.count()); i++) {
    const t = titles.nth(i);
    if (!(await t.isVisible())) continue;
    names.delete(((await t.getAttribute('aria-label')) ?? (await t.innerText())).trim());
    await t.click();
    const items = page.getByRole('menuitem');
    for (let j = 0; j < (await items.count()); j++) {
      const item = items.nth(j);
      names.add(
        (
          (await item.getAttribute('aria-label')) ??
          (await item.locator('span').first().innerText())
        ).trim(),
      );
    }
    await page.keyboard.press('Escape');
    await expect.poll(() => page.getByRole('menu').count()).toBe(0);
  }
  return names;
}

describe('the editor menu bar', () => {
  for (const size of SIZES) {
    it(`keeps every control on the screen with no overlap at ${size.width}x${size.height}`, async () => {
      const page = await openEditor(size);
      try {
        const list = await controls(page);
        expect(list.length).toBeGreaterThan(0);
        const off = list.filter((c) => !inside(c.box, size.width, size.height)).map((c) => c.name);
        expect(off, 'off the screen').toEqual([]);
        const hits: string[] = [];
        for (let i = 0; i < list.length; i++) {
          for (let j = i + 1; j < list.length; j++) {
            if (overlap(list[i]!.box, list[j]!.box))
              hits.push(`${list[i]!.name} / ${list[j]!.name}`);
          }
        }
        expect(hits, 'overlapping').toEqual([]);
      } finally {
        await page.close();
      }
    }, 60_000);
  }

  it('on a phone puts the rest in a More menu that opens, stays on the screen, closes and works', async () => {
    const page = await openEditor({ width: 390, height: 844 });
    try {
      const more = bar(page).getByRole('button', { name: 'More' });
      await more.click();
      const menu = page.getByRole('menu', { name: 'More' });
      await menu.waitFor();
      const items = menu.getByRole('menuitem');
      expect(await items.count()).toBeGreaterThan(3);
      const menuBox = (await menu.boundingBox())!;
      expect(inside(menuBox, 390, 844), JSON.stringify(menuBox)).toBe(true);
      for (let i = 0; i < (await items.count()); i++) {
        const b = (await items.nth(i).boundingBox())!;
        expect(inside(b, 390, 844), `item ${i}`).toBe(true);
        expect(b.height).toBeGreaterThanOrEqual(44);
        // A full-width row of the menu.
        expect(b.width).toBeGreaterThanOrEqual(menuBox.width - 12);
      }
      // Escape closes it and gives the focus back to More.
      await page.keyboard.press('Escape');
      await expect.poll(() => menu.count()).toBe(0);
      await expect.poll(() => more.evaluate((e) => e === e.ownerDocument.activeElement)).toBe(true);
      // By keyboard: Enter opens it, the arrow keys move between the items.
      await page.keyboard.press('Enter');
      await menu.waitFor();
      await page.keyboard.press('ArrowDown');
      await expect.poll(() => page.locator(':focus').getAttribute('role')).toBe('menuitem');
      // A tap outside closes it.
      await page.mouse.click(200, 600);
      await expect.poll(() => menu.count()).toBe(0);
      // An item does its action: Warnings opens the Warnings view.
      await more.click();
      await menu.getByRole('menuitem', { name: 'Warnings' }).click();
      await expect.poll(() => menu.count()).toBe(0);
      await page.getByRole('region', { name: 'Warnings' }).waitFor();
    } finally {
      await page.close();
    }
  }, 60_000);

  it('loses nothing on a phone: every action of the wide bar is in the phone bar or its menus', async () => {
    const wide = await openEditor({ width: 1440, height: 900 });
    const phone = await openEditor({ width: 390, height: 844 });
    try {
      const wideActions = await actions(wide);
      const phoneActions = await actions(phone);
      const lost = [...wideActions].filter((a) => !phoneActions.has(a));
      expect(lost).toEqual([]);
    } finally {
      await wide.close();
      await phone.close();
    }
  }, 90_000);
});

// ---------------------------------------------------------------- the toolbar (E21b)

const sections = (page: Page) => page.getByRole('navigation', { name: 'Sections' });

/** The toolbar's visible buttons and links, outside any open menu and the publish result. */
async function tools(page: Page): Promise<{ name: string; box: Box }[]> {
  const out: { name: string; box: Box }[] = [];
  const all = sections(page).locator('button, a');
  for (let i = 0; i < (await all.count()); i++) {
    const el = all.nth(i);
    const skip = await el.evaluate(
      (e) => e.closest('[role="menu"], [role="status"], [role="alert"], [role="dialog"]') !== null,
    );
    if (skip || !(await el.isVisible())) continue;
    const box = (await el.boundingBox())!;
    const name = (await el.getAttribute('aria-label')) ?? (await el.innerText()).trim();
    out.push({ name: name.replace(/\s+/g, ' '), box });
  }
  return out;
}

/** The whole bar of a wide screen, in order. */
const WIDE = [
  'Maps',
  'Events',
  'Database',
  'Assets',
  'Object creator',
  'Sprites',
  'Warnings',
  'Publish',
  'Transfer',
  'Settings',
  'Two-step sign-in',
  'Open the game',
  'Publish to live game',
];
/** What the bar holds at each band, and More sections' items in their groups. */
const BANDS: { from: number; bar: string[]; more: [string, string[]][] }[] = [
  {
    from: 0,
    bar: ['Maps', 'Database', 'Publish to live game', 'More sections'],
    more: [
      ['World', ['Events']],
      ['Art', ['Assets', 'Object creator', 'Sprites']],
      ['Release', ['Warnings', 'Publish']],
      ['Server and account', ['Transfer', 'Settings', 'Two-step sign-in']],
      ['Play', ['Open the game']],
    ],
  },
  {
    from: 760,
    bar: [
      'Maps',
      'Events',
      'Database',
      'Assets',
      'Object creator',
      'Sprites',
      'Publish to live game',
      'More sections',
    ],
    more: [
      ['Release', ['Warnings', 'Publish']],
      ['Server and account', ['Transfer', 'Settings', 'Two-step sign-in']],
      ['Play', ['Open the game']],
    ],
  },
  {
    from: 1000,
    bar: [
      'Maps',
      'Events',
      'Database',
      'Assets',
      'Object creator',
      'Sprites',
      'Warnings',
      'Publish',
      'Publish to live game',
      'More sections',
    ],
    more: [
      ['Server and account', ['Transfer', 'Settings', 'Two-step sign-in']],
      ['Play', ['Open the game']],
    ],
  },
  { from: 1200, bar: WIDE, more: [] },
];
const bandFor = (width: number) => [...BANDS].reverse().find((b) => width >= b.from)!;

const TOOLBAR_SIZES = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 760, height: 900 },
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1000, height: 800 },
  { width: 1024, height: 768 },
  { width: 1200, height: 800 },
  { width: 1440, height: 900 },
];

/** The toolbar's controls: on the screen, apart, on one row, none wrapped, in the band's order. */
async function checkBar(page: Page, size: { width: number; height: number }) {
  const list = await tools(page);
  const off = list.filter((c) => !inside(c.box, size.width, size.height)).map((c) => c.name);
  expect(off, 'off the screen').toEqual([]);
  const hits: string[] = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (overlap(list[i]!.box, list[j]!.box)) hits.push(`${list[i]!.name} / ${list[j]!.name}`);
    }
  }
  expect(hits, 'overlapping').toEqual([]);
  const middles = list.map((c) => c.box.y + c.box.height / 2);
  expect(Math.max(...middles) - Math.min(...middles), 'one row').toBeLessThanOrEqual(1);
  const tall = list.filter((c) => c.box.height > 52).map((c) => `${c.name} ${c.box.height}`);
  expect(tall, 'a wrapped label').toEqual([]);
  expect(list.map((c) => c.name)).toEqual(bandFor(size.width).bar);
  // No group is drawn empty (its line would stand alone).
  expect(await sections(page).locator('.tool-group:not(:has(button, a))').count()).toBe(0);
}

const moreButton = (page: Page) => sections(page).getByRole('button', { name: 'More sections' });
const moreMenu = (page: Page) => page.getByRole('menu', { name: 'More sections' });
const itemLabel = async (item: Locator) => (await item.locator('span').first().innerText()).trim();

describe('the editor toolbar (E21b)', () => {
  for (const size of TOOLBAR_SIZES) {
    it(`holds its band's sections, the rest in More sections, at ${size.width}x${size.height}`, async () => {
      const page = await openEditor(size, ADMIN);
      try {
        await checkBar(page, size);
        const band = bandFor(size.width);
        if (band.more.length === 0) {
          expect(await moreButton(page).count()).toBe(0);
          return;
        }
        await moreButton(page).click();
        const menu = moreMenu(page);
        await menu.waitFor();
        const menuBox = (await menu.boundingBox())!;
        expect(inside(menuBox, size.width, size.height), JSON.stringify(menuBox)).toBe(true);
        const groups = menu.getByRole('group');
        const got: [string, string[]][] = [];
        for (let g = 0; g < (await groups.count()); g++) {
          const group = groups.nth(g);
          const items = group.getByRole('menuitem');
          const names: string[] = [];
          for (let i = 0; i < (await items.count()); i++) {
            const item = items.nth(i);
            await item.scrollIntoViewIfNeeded();
            const b = (await item.boundingBox())!;
            const name = await itemLabel(item);
            expect(inside(b, size.width, size.height), name).toBe(true);
            expect(b.height, name).toBeGreaterThanOrEqual(44);
            expect(b.width, name).toBeGreaterThanOrEqual(menuBox.width - 12);
            names.push(name);
          }
          got.push([(await group.getAttribute('aria-label'))!, names]);
        }
        expect(got).toEqual(band.more);
        // The bar and More together are the wide bar, each once.
        const all = [...band.bar.filter((n) => n !== 'More sections'), ...got.flatMap((g) => g[1])];
        expect([...all].sort()).toEqual([...WIDE].sort());
        await page.keyboard.press('Escape');
        await expect.poll(() => menu.count()).toBe(0);
      } finally {
        await page.close();
      }
    }, 90_000);
  }

  it('on a phone, More sections opens, closes, works by keys, is the only menu open, and marks the section', async () => {
    const page = await openEditor({ width: 390, height: 844 }, ADMIN);
    try {
      const more = moreButton(page);
      const menu = moreMenu(page);
      await more.click();
      await menu.waitFor();
      const b = (await more.boundingBox())!;
      expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(b.y + b.height);
      // Escape closes it and gives the focus back; Enter opens it, ArrowDown reaches an item.
      await page.keyboard.press('Escape');
      await expect.poll(() => menu.count()).toBe(0);
      await expect.poll(() => more.evaluate((e) => e === e.ownerDocument.activeElement)).toBe(true);
      await page.keyboard.press('Enter');
      await menu.waitFor();
      await page.keyboard.press('ArrowDown');
      await expect.poll(() => page.locator(':focus').getAttribute('role')).toBe('menuitem');
      // A tap outside closes it.
      await page.mouse.click(200, 700);
      await expect.poll(() => menu.count()).toBe(0);
      // One menu at a time: the menu bar's More, then More sections, then the menu bar's More.
      const barMore = bar(page).getByRole('button', { name: 'More', exact: true });
      await barMore.click();
      await page.getByRole('menu', { name: 'More', exact: true }).waitFor();
      // The menu bar's list covers More sections on a phone, so it is reached by its key.
      await more.focus();
      await page.keyboard.press('Enter');
      await menu.waitFor();
      expect(await page.getByRole('menu').count()).toBe(1);
      await barMore.click();
      await page.getByRole('menu', { name: 'More', exact: true }).waitFor();
      expect(await page.getByRole('menu').count()).toBe(1);
      expect(await menu.count()).toBe(0);
      await page.keyboard.press('Escape');
      // Assets from More sections: it opens, and More sections and its item are current.
      await more.click();
      await menu.getByRole('menuitem', { name: 'Assets' }).click();
      await expect.poll(() => page.locator('.page-title h1').textContent()).toBe('Assets');
      expect(await more.getAttribute('aria-current')).toBe('true');
      await more.click();
      expect(
        await menu.getByRole('menuitem', { name: 'Assets' }).getAttribute('aria-current'),
      ).toBe('true');
      await page.keyboard.press('Escape');
      // Maps in the bar clears it.
      await sections(page).getByRole('button', { name: 'Maps' }).click();
      await expect.poll(() => more.getAttribute('aria-current')).toBe('false');
    } finally {
      await page.close();
    }
  }, 90_000);

  it('at 1440, File then Game in the menu bar leaves one menu open, Game', async () => {
    const page = await openEditor({ width: 1440, height: 900 }, ADMIN);
    try {
      await bar(page).getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menu', { name: 'File', exact: true }).waitFor();
      await bar(page).getByRole('button', { name: 'Game', exact: true }).click();
      await page.getByRole('menu', { name: 'Game', exact: true }).waitFor();
      expect(await page.getByRole('menu').count()).toBe(1);
    } finally {
      await page.close();
    }
  }, 60_000);

  it('at 320, every section opens from the bar or More sections', async () => {
    const page = await openEditor({ width: 320, height: 568 }, ADMIN);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      const heading = () => page.locator('.page-title h1').textContent();
      /** Opens a section from the bar when it is there, else from More sections. */
      const open = async (name: string) => {
        const inBar = sections(page).getByRole('button', { name, exact: true });
        if (await inBar.count()) return inBar.click();
        await moreButton(page).click();
        await moreMenu(page).getByRole('menuitem', { name, exact: true }).click();
      };
      for (const name of [
        'Maps',
        'Events',
        'Database',
        'Assets',
        'Object creator',
        'Sprites',
        'Warnings',
        'Publish',
        'Transfer',
        'Settings',
        'Two-step sign-in',
      ]) {
        await open(name);
        if (name === 'Maps') {
          await expect
            .poll(() =>
              sections(page).getByRole('button', { name: 'Maps' }).getAttribute('aria-current'),
            )
            .toBe('true');
        } else if (name === 'Database') {
          await page.getByRole('dialog', { name: 'Database' }).waitFor();
          // With the Database open, Assets from More sections closes it and opens Assets.
          await open('Assets');
          await page.getByRole('dialog', { name: 'Database' }).waitFor({ state: 'detached' });
          await expect.poll(heading).toBe('Assets');
        } else {
          await expect.poll(heading, { message: name }).toBe(name);
        }
      }
      // Open the game: a new tab.
      await moreButton(page).click();
      const [tab] = await Promise.all([
        page.context().waitForEvent('page'),
        moreMenu(page).getByRole('menuitem', { name: 'Open the game' }).click(),
      ]);
      await tab.close();
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 120_000);

  for (const size of [
    { width: 1440, height: 900 },
    { width: 320, height: 568 },
  ]) {
    it(`after a publish at ${size.width}x${size.height}, its result line sits under the buttons`, async () => {
      const page = await openEditor(size, ADMIN);
      try {
        const live = (await ts.server.content.drafts(itemDefs)).find((r) => r.row.id === 9001);
        await ts.server.content.saveDraft(
          itemDefs,
          { ...live!.row, value: live!.row.value + 1 },
          { author: 'test' },
        );
        const publish = sections(page).getByRole('button', { name: 'Publish to live game' });
        await expect.poll(() => publish.isEnabled(), { timeout: 20_000 }).toBe(true);
        await publish.click();
        await page.getByRole('button', { name: 'Confirm publish' }).click();
        const status = sections(page).getByRole('status');
        await expect
          .poll(() => status.textContent(), { timeout: 20_000 })
          .toContain('Published: players see it now');
        const undo = status.getByRole('button', { name: 'Undo this publish' });
        const s = (await status.boundingBox())!;
        const u = (await undo.boundingBox())!;
        expect(inside(s, size.width, size.height)).toBe(true);
        expect(inside(u, size.width, size.height)).toBe(true);
        const list = await tools(page);
        const lowest = Math.max(...list.map((c) => c.box.y + c.box.height));
        expect(s.y).toBeGreaterThanOrEqual(lowest - 0.5);
        expect(list.filter((c) => overlap(c.box, s)).map((c) => c.name)).toEqual([]);
        await checkBar(page, size);
      } finally {
        await page.close();
      }
    }, 90_000);
  }
});
