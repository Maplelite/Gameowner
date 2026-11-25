import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * The editor's screens at the owner's two devices (owner, 19 November: "You didnt make it
 * responsive"): on a Galaxy S25 Ultra on its side the map list has the whole screen, the menu bar
 * and toolbar stay slim, the publish question fits the screen and Assets' parts do not overlap;
 * and every section and menu is photographed at both sizes into /tmp/shots for a look.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const ADMIN = 'touch-maker@example.com';

const DEVICES = [
  { name: 'Galaxy S25 Ultra, landscape', width: 891, height: 412 },
  { name: 'Galaxy S25 Ultra, portrait', width: 412, height: 891 },
  { name: 'iPad Pro 13, landscape', width: 1376, height: 1032 },
  { name: 'iPad Pro 13, portrait', width: 1032, height: 1376 },
];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  ts = testServer(
    await loadEnabledModules(sources, await readModulesFile(resolve(root, 'modules.json'))),
  );
  await ts.server.start();
  await ts.server.seed();
  const cookie = await signUp(ts, ADMIN);
  await ts.server.executeCommand('accounts.role', { email: ADMIN, role: 'admin' });
  // An object set from the repository's packs, for the object picker and Scatter.
  const call = async (method: string, path: string, body: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.status, `${method} ${path}: ${await res.clone().text()}`).toBe(200);
    return (await res.json()) as Record<string, unknown>;
  };
  const dir = resolve(root, 'packages/client-web/public/assets/lpc-objects');
  const atlas = JSON.parse(readFileSync(resolve(dir, 'demo-objects.json'), 'utf8')) as {
    width: number;
    height: number;
    objects: Record<string, { label: string; kind: string; sprite: unknown; foot: unknown }>;
  };
  const { asset } = (await call('POST', '/assets', {
    name: 'Objects',
    data: readFileSync(resolve(dir, 'demo-objects.png')).toString('base64'),
  })) as { asset: { hash: string } };
  await call('PUT', '/content/core-world.object-set/props', {
    row: {
      key: 'props',
      name: 'Props',
      image: asset.hash,
      width: atlas.width,
      height: atlas.height,
      objects: ['chest', 'chest-open'].map((id) => {
        const o = atlas.objects[id]!;
        return { id, label: o.label, kind: o.kind, sprite: o.sprite, foot: o.foot };
      }),
    },
    revision: 0,
  });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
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

const SHOTS = '/tmp/shots';

async function signedIn(size: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(app.url);
  await page.getByLabel('Email').fill(ADMIN);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('navigation', { name: 'Sections' }).waitFor();
  return page;
}

describe('the editor on a phone on its side', () => {
  const phone = DEVICES.find((d) => d.name === 'Galaxy S25 Ultra, landscape')!;
  it('gives the map list the screen, keeps the bars slim, the publish panel on screen and Assets apart', async () => {
    const page = await signedIn(phone);
    const bar = (await page.locator('header.menubar').boundingBox())!;
    const tools = (await page.locator('nav.toolbar').boundingBox())!;
    // The two bars together take under a quarter of the height.
    expect(bar.height + tools.height).toBeLessThanOrEqual(phone.height * 0.24);
    // With no map open the map list runs to the bottom of the screen.
    const list = (await page.locator('.map-tree').boundingBox())!;
    expect(list.y + list.height).toBeGreaterThanOrEqual(phone.height - 2);
    expect(list.width).toBeGreaterThanOrEqual(phone.width - 2);
    // The publish question fits the screen, its last control included.
    await page.getByRole('button', { name: 'Publish to live game', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Publish to live game' });
    await dialog.waitFor();
    const d = (await dialog.boundingBox())!;
    expect(d.y + d.height).toBeLessThanOrEqual(phone.height + 0.5);
    await page.keyboard.press('Escape');
    await page.reload();
    await page.getByRole('navigation', { name: 'Sections' }).waitFor();
    // Assets: the object sets and the upload do not run over each other.
    await page
      .getByRole('navigation', { name: 'Sections' })
      .getByRole('button', { name: 'Assets' })
      .click();
    const sets = (await page.getByRole('heading', { name: 'Object sets' }).boundingBox())!;
    const upload = (await page.getByRole('heading', { name: 'Upload' }).boundingBox())!;
    expect(Math.abs(upload.y - sets.y)).toBeGreaterThan(sets.height);
    await page.context().close();
  });
});

describe('the map editor follows what you work on', () => {
  it('shows only the chosen layer’s tools and list, and the show switches behind one eye', async () => {
    const phone = DEVICES.find((d) => d.name === 'Galaxy S25 Ultra, landscape')!;
    const page = await signedIn(phone);
    await page.locator('.map-tree .map-open').first().click();
    await page.getByTestId('map-canvas').waitFor();
    const rail = page.getByRole('navigation', { name: 'Tool groups' });
    const pick = async (name: string) => {
      await rail.getByRole('button', { name: /^Working on:/ }).click();
      await page
        .getByRole('radiogroup', { name: 'Work on' })
        .getByRole('radio', { name, exact: true })
        .click();
    };
    // Ground: the paint tools only, and no list of placed things.
    await pick('Ground');
    const groups = async () =>
      (await rail.locator('.rail-group > .rail-button .rail-label').allInnerTexts()).slice(1);
    expect(await groups()).toEqual(['Paint']);
    await page.getByRole('button', { name: 'On this map' }).first().click();
    await expect
      .poll(() => page.getByRole('region', { name: 'Placed things' }).isVisible())
      .toBe(false);
    await page.getByRole('button', { name: 'On this map' }).first().click();
    // Objects: the place and select tools, and the list shows objects.
    await pick('Objects');
    expect(await groups()).toEqual(['Place', 'Select']);
    await page.getByRole('button', { name: 'On this map' }).first().click();
    expect(await page.getByLabel('Filter by kind').inputValue()).toBe('Object');
    await page.getByRole('button', { name: 'On this map' }).first().click();
    // The six show switches are behind one eye button.
    const layers = page.getByRole('toolbar', { name: 'Show on the map' });
    expect(await layers.locator(':scope > button').count()).toBe(1);
    await layers.getByRole('button', { name: 'Show or hide' }).click();
    expect(await layers.getByRole('checkbox').count()).toBe(6);
    await page.screenshot({ path: `${SHOTS}/work-eye.png` });
    await layers.getByRole('button', { name: 'Show or hide' }).click();
    await rail.getByRole('button', { name: /^Working on:/ }).click();
    await page.screenshot({ path: `${SHOTS}/work-layers.png` });
    await page.context().close();
  });
});

describe('the map drawers, photographed', () => {
  it(
    'pictures the tiles drawer and the side drawer on each layer',
    { timeout: 300_000 },
    async () => {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(SHOTS, { recursive: true });
      const phone = DEVICES.find((d) => d.name === 'Galaxy S25 Ultra, landscape')!;
      const page = await signedIn(phone);
      await page.locator('.map-tree .map-open').first().click();
      await page.getByTestId('map-canvas').waitFor();
      await page.getByRole('button', { name: 'Tiles and brush' }).click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${SHOTS}/drawer-tiles.png` });
      await page.locator('.map-tools').screenshot({ path: `${SHOTS}/drawer-tiles-full.png` });
      await page.getByRole('button', { name: 'Tiles and brush' }).click();
      await page.getByRole('button', { name: 'On this map' }).first().click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${SHOTS}/drawer-side.png` });
      await page.context().close();
    },
  );
});

describe('every screen, photographed', () => {
  it('takes a picture of each section and menu at each size', { timeout: 600_000 }, async () => {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(SHOTS, { recursive: true });
    for (const d of DEVICES.filter((x) => x.name.includes('landscape'))) {
      const tag = d.width < 1000 ? 'phone' : 'ipad';
      const page = await signedIn(d);
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${SHOTS}/${tag}-00-start.png` });
      const nav = page.getByRole('navigation', { name: 'Sections' });
      const names = (await nav.locator('button').allInnerTexts())
        .map((t) => t.trim())
        .filter(Boolean);
      let i = 1;
      for (const n of names) {
        await nav
          .getByRole('button', { name: n, exact: true })
          .first()
          .click()
          .catch(() => undefined);
        await page.waitForTimeout(800);
        await page.screenshot({
          path: `${SHOTS}/${tag}-${String(i++).padStart(2, '0')}-${n.replace(/\W+/g, '_')}.png`,
        });
        await page.keyboard.press('Escape').catch(() => undefined);
        await page.waitForTimeout(300);
      }
      for (const m of ['File', 'Game', 'Tools', 'Help']) {
        const b = page.locator('header').getByRole('button', { name: m, exact: true }).first();
        if (!(await b.isVisible().catch(() => false))) continue;
        await b.click().catch(() => undefined);
        await page.waitForTimeout(500);
        await page.screenshot({
          path: `${SHOTS}/${tag}-${String(i++).padStart(2, '0')}-menu-${m}.png`,
        });
        await page.keyboard.press('Escape').catch(() => undefined);
      }
      await page.context().close();
    }
  });
});
