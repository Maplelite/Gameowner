import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { openSection } from '../support/editor.js';
import { signUp, signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';

/**
 * Resizable panels (E11): drag a handle, keys on a focused handle, double-click to reset, fold
 * and unfold, and sizes that survive a reload, on the map list, two Database tabs and Assets.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'pia@example.com';
/** Admins with two-step sign-in, one for each screen size (a code is used once). */
const ADMINS = [1280, 1920].map((w) => `owner${w}@example.com`);
const adminCodes = new Map<string, () => string>();
const LONG = 'The old lighthouse keeper’s cottage by the sea';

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
  for (const email of ADMINS) {
    adminCodes.set(email, (await signUpWithTwoStep(ts, email)).code);
    await ts.server.executeCommand('accounts.role', { email, role: 'admin' });
  }
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function signIn(page: Page): Promise<void> {
  await page.goto(app.url);
  const email = page.getByLabel('Email');
  const sections = page.getByRole('navigation', { name: 'Sections' });
  // The session cookie survives a reload, so the form only shows the first time.
  await email.or(sections).waitFor();
  if (await email.isVisible()) {
    await email.fill(EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
  }
  await sections.waitFor();
}

const handle = (page: Page, panel: string) =>
  page.getByRole('separator', { name: `Resize the ${panel}` });
const width = async (h: Locator) => Number(await h.getAttribute('aria-valuenow'));

/** The grid columns the box a handle sits in was given. */
const tracks = (h: Locator) => h.evaluate((el) => el.parentElement!.style.gridTemplateColumns);

/** Drags a handle by `dx` pixels with the mouse. */
async function drag(page: Page, h: Locator, dx: number): Promise<void> {
  const box = (await h.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2 + 60;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 5 });
  await page.mouse.move(x + dx, y, { steps: 5 });
  await page.mouse.up();
}

/**
 * No two fold buttons on screen overlap and every one is inside the window (a Show button of a
 * folded panel once sat on its neighbour's button, or 4px off the screen).
 */
async function foldButtonsClear(page: Page): Promise<void> {
  const vp = page.viewportSize()!;
  const boxes = await page.locator('.split-fold').evaluateAll((els) =>
    els
      .map((el) => ({
        name: el.getAttribute('aria-label') ?? '',
        r: el.getBoundingClientRect().toJSON() as {
          x: number;
          y: number;
          width: number;
          height: number;
        },
      }))
      .filter((b) => b.r.width > 0 && b.r.height > 0),
  );
  for (const b of boxes) {
    expect(b.r.x, `${b.name} is inside the screen`).toBeGreaterThanOrEqual(0);
    expect(b.r.y, `${b.name} is inside the screen`).toBeGreaterThanOrEqual(0);
    expect(b.r.x + b.r.width, `${b.name} is inside the screen`).toBeLessThanOrEqual(vp.width);
    expect(b.r.y + b.r.height, `${b.name} is inside the screen`).toBeLessThanOrEqual(vp.height);
  }
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const apart =
        a.r.x + a.r.width <= b.r.x ||
        b.r.x + b.r.width <= a.r.x ||
        a.r.y + a.r.height <= b.r.y ||
        b.r.y + b.r.height <= a.r.y;
      expect(apart, `"${a.name}" and "${b.name}" overlap`).toBe(true);
    }
  }
}

/** A section of a panel starts its second child close under its first, not spread down. */
async function compact(page: Page, selector: string, optional = false): Promise<void> {
  const gaps = () =>
    page.locator(selector).evaluateAll((els) =>
      els
        .filter((el) => el.children.length > 1 && el.getBoundingClientRect().width > 0)
        .map((el) => {
          const [a, b] = [el.children[0]!, el.children[1]!];
          return b.getBoundingClientRect().top - a.getBoundingClientRect().bottom;
        }),
    );
  // A section with fewer than two children (the missing-translations summary when nothing is
  // missing) has nothing that could be stretched apart.
  if (optional && (await page.locator(selector).count()) > 0 && (await gaps()).length === 0) return;
  await expect.poll(async () => (await gaps()).length, { message: selector }).toBeGreaterThan(0);
  for (const g of await gaps()) expect(g, `${selector} is not stretched`).toBeLessThan(40);
}

/** Opens the map named LONG, making it the first time. */
async function ensureMap(page: Page): Promise<void> {
  await openSection(page, 'Maps');
  const list = page.getByRole('complementary', { name: 'Map list' });
  // The list loads after the window opens; only then is a missing map really missing.
  await expect.poll(() => list.locator('.map-tree-name').count()).toBeGreaterThan(0);
  const known = await list
    .locator('.map-tree-name', { hasText: LONG })
    .first()
    .waitFor({ timeout: 4000 })
    .then(() => true)
    .catch(() => false);
  if (!known) {
    await list.getByRole('button', { name: 'New map' }).click();
    await page.getByLabel('Id', { exact: true }).fill('71');
    await page.getByLabel('Name').fill(LONG);
    await page.getByLabel('Width (tiles)').fill('12');
    await page.getByLabel('Height (tiles)').fill('12');
    await page.getByRole('button', { name: 'Create and open' }).click();
    await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
  }
}

/** The whole routine a panel has to pass: drag, keys, reload, reset, fold. */
async function exercise(
  page: Page,
  panel: string,
  reopen: () => Promise<void>,
  /** 1 when dragging right widens the panel (it is on the left), -1 when it is on the right. */
  way = 1,
): Promise<void> {
  const [wider, narrower] = way === 1 ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
  const h = handle(page, panel);
  await h.waitFor();
  // A handle with no height cannot be grabbed (the Sprites tab once had a 0px one).
  expect((await h.boundingBox())!.height).toBeGreaterThan(100);
  await h.dblclick({ position: { x: 5, y: 200 } });
  const first = await width(h);
  await drag(page, h, 120 * way);
  const dragged = await width(h);
  expect(dragged).toBeGreaterThan(first + 80);

  // Keys: right widens a panel on the left, Home goes to the smallest, End to the largest.
  await h.focus();
  await page.keyboard.press(wider);
  expect(await width(h)).toBeGreaterThan(dragged);
  await page.keyboard.press('Home');
  const min = await width(h);
  expect(min).toBeLessThan(first);
  await page.keyboard.press(narrower);
  expect(await width(h)).toBe(min);
  await page.keyboard.press(`Shift+${wider}`);
  expect(await width(h)).toBeGreaterThan(min + 50);

  // The size survives a reload.
  await drag(page, h, 90 * way);
  const kept = await width(h);
  await page.reload();
  await signIn(page);
  await reopen();
  await expect.poll(() => width(handle(page, panel))).toBe(kept);

  // Double-click puts it back.
  await handle(page, panel).dblclick({ position: { x: 5, y: 200 } });
  expect(await width(handle(page, panel))).toBe(first);

  // Fold with the mouse and show again.
  const fold = page.getByRole('button', { name: `Fold the ${panel} away` });
  await fold.click();
  expect(await width(handle(page, panel))).toBe(0);
  expect(await tracks(handle(page, panel))).toMatch(/(^|\s)0px(\s|$)/);
  await foldButtonsClear(page);
  await page.getByRole('button', { name: `Show the ${panel}` }).click();
  expect(await width(handle(page, panel))).toBe(first);

  // Enter on the focused fold button folds (it must not reset), and a fold survives a reload.
  await fold.focus();
  await page.keyboard.press('Enter');
  expect(await width(handle(page, panel))).toBe(0);
  expect(await tracks(handle(page, panel))).toMatch(/(^|\s)0px(\s|$)/);
  await page.reload();
  await signIn(page);
  await reopen();
  await expect.poll(() => width(handle(page, panel))).toBe(0);
  await page.getByRole('button', { name: `Show the ${panel}` }).click();
  expect(await width(handle(page, panel))).toBe(first);
}

for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  describe(`resizable panels at ${size.width}x${size.height}`, () => {
    it(
      'resizes the map list, two Database tabs and the Assets tab',
      { timeout: 240_000 },
      async () => {
        const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await signIn(page);

        // The map list: a long name is cut off, then dragging wider shows all of it.
        await ensureMap(page);
        const list = page.getByRole('complementary', { name: 'Map list' });
        const name = list.locator('.map-tree-name', { hasText: LONG });
        const cut = () => name.evaluate((el) => el.scrollWidth > el.clientWidth);
        expect(await cut()).toBe(true);
        expect(await name.locator('xpath=ancestor::button[1]').getAttribute('title')).toContain(
          LONG,
        );
        await drag(page, handle(page, 'map list'), 260);
        expect(await cut()).toBe(false);
        if (size.width === 1280) {
          await page.screenshot({ path: resolve(root, 'docs/art/editor-resizable-panels.png') });
        }
        await drag(page, handle(page, 'map list'), -260);
        await exercise(page, 'map list', () => openSection(page, 'Maps'));

        // Two Database tabs.
        await openSection(page, 'Items');
        await exercise(page, 'item editor', () => openSection(page, 'Items'), -1);
        await openSection(page, 'Monsters');
        await exercise(page, 'monster editor', () => openSection(page, 'Monsters'), -1);

        // The Database's own tab list.
        // (Folded, the tab list hides the tabs, so reopening only opens the window.)
        await exercise(page, 'tab list', async () => {
          const db = page.getByRole('dialog', { name: 'Database' });
          if (!(await db.isVisible())) {
            await page
              .getByRole('navigation', { name: 'Sections' })
              .getByRole('button', { name: 'Database', exact: true })
              .click();
            await db.waitFor();
          }
        });

        // More Database tabs: the Content browser (two handles) and a list-and-form tab.
        await openSection(page, 'Quests');
        await exercise(page, 'quest editor', () => openSection(page, 'Quests'), -1);
        await openSection(page, 'Content');
        await exercise(page, 'type list', () => openSection(page, 'Content'));
        await exercise(page, 'row editor', () => openSection(page, 'Content'), -1);

        // Assets.
        await page
          .getByRole('dialog', { name: 'Database' })
          .getByRole('button', { name: 'Close' })
          .click();
        await openSection(page, 'Assets');
        await exercise(page, 'tileset list', () => openSection(page, 'Assets'));

        // Sprites: the preview handle must have height to be grabbed.
        await openSection(page, 'Sprites');
        await exercise(page, 'preview', () => openSection(page, 'Sprites'), -1);

        // The map editor: its palette and side panel have handles too.
        await openSection(page, 'Maps');
        await page.getByRole('complementary', { name: 'Map list' }).getByText(LONG).first().click();
        await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
        const reopenMap = async () => {
          await openSection(page, 'Maps');
          await page
            .getByRole('complementary', { name: 'Map list' })
            .getByText(LONG)
            .first()
            .click();
          await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
        };
        await exercise(page, 'tools palette', reopenMap);
        await exercise(page, 'side panel', reopenMap, -1);
        expect(errors).toEqual([]);
        await page.close();
      },
    );

    it(
      'resizes the Classes list, the Text list, the other listed tabs and the 3D view',
      { timeout: 300_000 },
      async () => {
        const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await signIn(page);

        await openSection(page, 'Classes');
        await compact(page, '.job-tree');
        await compact(page, '.job-preview');
        await exercise(page, 'job list', () => openSection(page, 'Classes'));
        await exercise(page, 'level preview', () => openSection(page, 'Classes'), -1);
        await openSection(page, 'Text');
        await compact(page, '.missing-summary', true);
        await exercise(page, 'missing translations list', () => openSection(page, 'Text'));

        // The rest only need a working handle and fold button.
        for (const [tab, panel, way] of [
          ['Audio', 'sound library', 1],
          ['Stats', 'test character', -1],
          ['UI theme', 'theme list', 1],
          ['Sheets', 'sheet type list', 1],
        ] as const) {
          await openSection(page, tab);
          if (tab === 'Audio') await compact(page, '.sound-library');
          if (tab === 'Stats') await compact(page, '.stat-defs');
          const h = handle(page, panel);
          await h.waitFor();
          const first = await width(h);
          await drag(page, h, 80 * way);
          expect(await width(h)).toBeGreaterThan(first + 40);
          await page.getByRole('button', { name: `Fold the ${panel} away` }).click();
          expect(await width(h)).toBe(0);
          await foldButtonsClear(page);
          await page.getByRole('button', { name: `Show the ${panel}` }).click();
        }
        await page
          .getByRole('dialog', { name: 'Database' })
          .getByRole('button', { name: 'Close' })
          .click();

        // The map editor's 3D view (beside the map by default).
        await ensureMap(page);
        await page.getByRole('complementary', { name: 'Map list' }).getByText(LONG).first().click();
        await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
        const reopen3d = async () => {
          await openSection(page, 'Maps');
          await page
            .getByRole('complementary', { name: 'Map list' })
            .getByText(LONG)
            .first()
            .click();
          await page.getByTestId('map-canvas').waitFor({ timeout: 30_000 });
        };
        // The 3D view sits right of the map and may already fill the room at this size, so
        // the drag goes narrower (right); the fold is checked on the view's own width.
        const view = page.locator('.map-3d');
        const h3 = handle(page, '3D view');
        await h3.waitFor();
        await h3.dblclick({ position: { x: 5, y: 200 } });
        const first = await width(h3);
        // By default the 3D view has the larger share of the centre, as before it had a handle.
        const centreW = async () => (await page.locator('.map-centre').boundingBox())!.width;
        const shown = async () => (await view.boundingBox())!.width;
        const room = (await centreW()) - 240;
        expect(first).toBe(Math.round((await centreW()) * 0.58));
        expect(await shown()).toBeCloseTo(Math.min(first, room), 0);
        if (size.width >= 1900) {
          expect(await shown()).toBeGreaterThan(
            (await page.getByTestId('map-canvas').boundingBox())!.width,
          );
          // Wider: the 3D view grows by what the 2D canvas gives up.
          const canvas = page.getByTestId('map-canvas');
          const [c0, v0] = [(await canvas.boundingBox())!.width, await shown()];
          await drag(page, h3, -100);
          // (The pointer is at the handle's middle, so the view may differ by half the handle.)
          expect(Math.abs((await shown()) - (v0 + 100))).toBeLessThanOrEqual(6);
          expect(Math.abs((await canvas.boundingBox())!.width - (c0 - 100))).toBeLessThanOrEqual(6);
          await h3.dblclick({ position: { x: 5, y: 200 } });
        }
        await drag(page, h3, 60);
        const narrow = await width(h3);
        expect(narrow).toBeLessThan(first - 30);
        // The saved number is what the view really has (up to the room the map keeps).
        expect(await shown()).toBeCloseTo(Math.min(narrow, room), 0);
        await h3.focus();
        await page.keyboard.press('ArrowRight');
        expect(await width(h3)).toBeLessThan(narrow);
        await page.keyboard.press('Home');
        const min = await width(h3);
        expect(min).toBeLessThan(narrow);
        await drag(page, h3, -40);
        const kept = await width(h3);
        await page.reload();
        await signIn(page);
        await reopen3d();
        await expect.poll(() => width(handle(page, '3D view'))).toBe(kept);
        await handle(page, '3D view').dblclick({ position: { x: 5, y: 200 } });
        expect(await width(handle(page, '3D view'))).toBe(first);
        await page.getByRole('button', { name: 'Fold the 3D view away' }).click();
        expect(await width(handle(page, '3D view'))).toBe(0);
        expect((await view.boundingBox())!.width).toBe(0);
        await foldButtonsClear(page);
        // Folded, the 3D view draws no frames.
        const frames = () =>
          page.evaluate(
            () =>
              (globalThis as unknown as { mapEditorDebug: { frames?: number } }).mapEditorDebug
                .frames ?? 0,
          );
        await page.waitForTimeout(300);
        const idle = await frames();
        await page.waitForTimeout(500);
        expect(await frames()).toBe(idle);
        await page.reload();
        await signIn(page);
        await reopen3d();
        await expect.poll(() => width(handle(page, '3D view'))).toBe(0);
        await page.getByRole('button', { name: 'Show the 3D view' }).click();
        expect(await width(handle(page, '3D view'))).toBe(first);
        expect((await view.boundingBox())!.width).toBeGreaterThan(100);
        await expect.poll(frames).toBeGreaterThan(idle);
        expect(errors).toEqual([]);
        await page.close();
      },
    );

    it('resizes the Settings group list', { timeout: 120_000 }, async () => {
      // An admin has two-step sign-in; the session survives the reloads.
      const email = ADMINS[size.width === 1280 ? 0 : 1]!;
      const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(app.url);
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByLabel('Authenticator code').fill(adminCodes.get(email)!());
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: 'Log out' }).waitFor();
      // The editor comes back on the Settings window after a reload, with the list as it was
      // left (folded, its names are hidden), so the handle is what shows the window is open.
      const open = async () => {
        const sep = handle(page, 'settings group list');
        if (!(await sep.isVisible())) {
          await page.getByRole('button', { name: 'Settings', exact: true }).click();
        }
        await sep.waitFor();
      };
      await open();
      const group = page.getByRole('navigation', { name: 'Settings groups' }).getByRole('button');
      expect(await group.first().getAttribute('title')).toBeTruthy();
      await exercise(page, 'settings group list', open);
      expect(errors).toEqual([]);
      await page.close();
    });
  });
}

describe('stacked panels at 1024x768', () => {
  it('give each panel its content height, and the tab scrolls as a whole', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await signIn(page);
    for (const tab of ['Classes', 'Audio', 'Text']) {
      await openSection(page, tab);
      const cut = await page.locator('.split-panel').evaluateAll((els) =>
        els
          .filter((el) => el.getBoundingClientRect().width > 0)
          .filter((el) => el.scrollHeight > el.clientHeight + 1 && el.clientHeight < 300)
          .map((el) => `${el.className} ${el.clientHeight}/${el.scrollHeight}`),
      );
      expect(cut, `${tab}: panels cut to a small scroll box`).toEqual([]);
    }
    await page.close();
  });
});
