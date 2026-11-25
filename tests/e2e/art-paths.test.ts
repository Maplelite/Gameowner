import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { objectSets } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * E15 in the editor: art a seed part puts (Tidewick's object sheet) is in the Assets library,
 * the Object creator's sources and the icon picker; the icon picker offers every sheet of
 * `icon-sheets.json` (a second one is added to the index here); and the NPCs tab picks a
 * `sheet:` look from pictures.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'art-admin@example.com';
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let code: () => string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  code = (await signUpWithTwoStep(ts, EMAIL)).code;
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function logIn(page: Page) {
  await page.goto(app.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Authenticator code').fill(code());
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Log out' }).waitFor();
}

const rowOf = async (page: Page, type: string, id: number) =>
  (
    (await (
      await page.request.get(new URL(`/api/editor/content/${type}/${id}`, app.url).href)
    ).json()) as { row: Record<string, unknown> }
  ).row;

describe('the editor shows the art the content creator brings in (E15)', () => {
  it(
    'lists a seeded sheet in Assets, the Object creator and the icon picker, and picks a second icon sheet',
    { timeout: 240_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      // A second shipped icon sheet: the index gains an entry (an existing credited image).
      await page.route('**/assets/icon-sheets.json', async (route) => {
        const shipped = (await (await route.fetch()).json()) as { sheets: unknown[] };
        await route.fulfill({
          json: {
            sheets: [
              ...shipped.sheets,
              { file: 'assets/lpc-tiles/demo.png', name: 'Second icon sheet', cell: 32 },
            ],
          },
        });
      });
      await logIn(page);

      // Assets: Tidewick's object sheet, put by the seed, is listed, and is not the library's to edit.
      await openSection(page, 'Assets');
      const card = page.locator('[data-asset="Tidewick objects"]');
      await card.waitFor();
      expect(await card.textContent()).toContain('seed');
      expect(await card.getByLabel('Tags of Tidewick objects').inputValue()).toContain('atlas');
      expect(await card.getByLabel('Tags of Tidewick objects').isDisabled()).toBe(true);
      expect(await card.getByRole('button', { name: 'Remove' }).count()).toBe(0);
      expect(await card.locator('img').getAttribute('src')).toMatch(
        /^\/assets\/[0-9a-f]{64}\.png$/,
      );

      const seeded = (await card.locator('img').getAttribute('src'))!.match(/([0-9a-f]{64})/)![1]!;

      // The Object creator offers it as a source image, and a block of it is made into an object.
      await openSection(page, 'Object creator');
      await page.getByLabel('Name', { exact: true }).fill('Seeded block');
      await page.locator('[data-source-name="Tidewick objects"] button').click();
      await page.getByTestId('source-image').click({ position: { x: 16, y: 16 } });
      await page.getByTestId('object-grid').locator('[data-cell="0,0"]').click();
      await page.getByRole('button', { name: 'Save object' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved Seeded block' }).waitFor();
      const sets = (await ts.server.content.drafts(objectSets)).map((r) => r.row);
      const madeSet = sets.find((r) => r.key === 'made-seeded-block');
      expect(madeSet?.composition?.cells.map((c) => c.source)).toEqual([seeded]);

      // The icon picker: the seeded sheet is among "Your images".
      await openSection(page, 'Items');
      const list = page.getByRole('region', { name: 'Items' });
      await list.getByRole('button', { name: 'New item' }).click();
      const creator = page.getByRole('region', { name: 'Item creator' });
      await creator.getByRole('button', { name: 'Your images' }).click();
      await creator
        .getByRole('listbox', { name: 'Your images' })
        .getByRole('option', { name: 'Tidewick objects' })
        .click();
      await creator.getByLabel('Item name', { exact: true }).fill('Seeded Trinket');
      await creator
        .getByLabel('Tidewick objects', { exact: true })
        .last()
        .click({ position: { x: 6, y: 6 } });
      await creator.getByRole('button', { name: 'Create item' }).click();
      const trinket = list.locator('tbody tr', { hasText: 'Seeded Trinket' });
      await trinket.waitFor();
      const trinketId = Number(await trinket.getAttribute('data-item'));
      await expect
        .poll(async () => (await rowOf(page, 'items.item', trinketId)).icon)
        .toBe(`${seeded}#0,0,32`);

      // Game sheets: both are offered; the second one is picked from.
      await list.getByRole('button', { name: 'New item' }).click();
      const creator2 = page.getByRole('region', { name: 'Item creator' });
      await creator2.getByRole('button', { name: 'Game items' }).click();
      const sheets = creator2.getByLabel('Icon sheet');
      expect(await sheets.locator('option').allTextContents()).toEqual([
        'Game item sheet',
        'Second icon sheet',
      ]);
      await sheets.selectOption({ label: 'Second icon sheet' });
      await creator2.getByLabel('Item name', { exact: true }).fill('Stone Charm');
      await creator2
        .getByLabel('Second icon sheet', { exact: true })
        .last()
        .click({ position: { x: 1 * 32 + 6, y: 2 * 32 + 6 } });
      await creator2.getByRole('button', { name: 'Create item' }).click();
      const newRow = list.locator('tbody tr', { hasText: 'Stone Charm' });
      await newRow.waitFor();
      const id = Number(await newRow.getAttribute('data-item'));
      await expect
        .poll(async () => (await rowOf(page, 'items.item', id)).icon)
        .toBe('assets/lpc-tiles/demo.png#32,64,32');
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it('picks an NPC’s sheet look from pictures in the NPCs tab', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await logIn(page);
    await openSection(page, 'NPCs');
    const list = page.getByRole('region', { name: 'NPCs' });
    await list.getByRole('button', { name: 'New NPC' }).click();
    const creator = page.getByRole('region', { name: 'NPC creator' });
    await creator.getByLabel('NPC name', { exact: true }).fill('Goat');
    const sheets = creator.getByRole('listbox', { name: 'NPC sheets' });
    await sheets.getByRole('option', { name: 'snail' }).click();
    expect(await sheets.getByRole('option', { name: 'snail' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(await creator.getByLabel('NPC look').inputValue()).toBe('sheet:snail');
    // The picture is drawn from the sheet.
    expect(
      await sheets.getByRole('option', { name: 'snail' }).locator('.item-icon span').count(),
    ).toBe(1);
    // An animal does not talk: the plain checkbox in Name and greeting turns it off.
    const talks = creator.getByLabel('It talks (turn off for an animal)', { exact: true });
    expect(await talks.isChecked()).toBe(true);
    await talks.uncheck();
    await creator.getByRole('button', { name: 'Create NPC' }).click();
    await page
      .getByRole('region', { name: /^NPC \d+$/ })
      .getByRole('status')
      .filter({ hasText: 'Saved' })
      .waitFor();
    const row = list.locator('tbody tr', { hasText: 'Goat' });
    await row.waitFor();
    const saved = await rowOf(page, 'npcs.npc', Number(await row.getAttribute('data-npc')));
    expect(saved).toMatchObject({ sprite: 'sheet:snail', talk: false });
    expect(errors).toEqual([]);
    await page.close();
  });
});
