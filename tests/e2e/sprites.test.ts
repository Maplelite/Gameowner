import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import accounts from '@mmorpg/module-accounts';
import characters from '@mmorpg/module-characters';
import editor from '@mmorpg/module-editor';
import paperdoll, { spriteDefs } from '@mmorpg/module-paperdoll';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'sam@example.com';

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, paperdoll, editor]);
  await ts.server.start();
  await ts.server.seed();
  await signUp(ts, EMAIL);
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'designer' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

/** The preview canvas as an image, to tell frames and outfits apart. */
const picture = (page: Page) =>
  page
    .getByLabel('Preview', { exact: true })
    .evaluate((c) => (c as unknown as { toDataURL(): string }).toDataURL());

/** What the preview last finished drawing: the worn layers and the frame, once sheets load. */
const drawn = (page: Page) =>
  page.getByLabel('Preview', { exact: true }).getAttribute('data-drawn');

describe('sprite and paper-doll editor (B4.6)', () => {
  it('equips any combination and scrubs frames', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(app.url);
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.getByRole('button', { name: 'Sprites', exact: true }).click();
    await page.getByLabel('Preview', { exact: true }).waitFor({ timeout: 30_000 });

    // A combination in LPC parts: a red hood, a cape, a longsword (with oversize swing art)
    // and no shield. The hat layer has more parts than its menu lists (MENU_LIMIT, B2.16b),
    // and the hood is past them: it is found in "Find a part" and worn from there, and the
    // hat menu then lists it as the worn part.
    const finder = page.getByRole('region', { name: 'Find a part' });
    await finder.getByLabel('Part kind', { exact: true }).selectOption('hat');
    await finder.getByLabel('Search parts', { exact: true }).fill('hood');
    await finder
      .getByRole('list', { name: 'Part results' })
      .getByRole('button')
      .filter({ has: page.locator('code', { hasText: /^lpc\.male\.hat_hood_cloth$/ }) })
      .click();
    await finder.getByRole('button', { name: 'Use this part' }).click();
    const hat = page.getByLabel('hat part', { exact: true });
    await expect.poll(() => hat.inputValue()).toBe('lpc.male.hat_hood_cloth');
    await page.getByLabel('hat palette', { exact: true }).selectOption('cloth.red');
    await page.getByLabel('cape_back part', { exact: true }).selectOption('lpc.male.cape_solid');
    await page
      .getByLabel('weapon_main part', { exact: true })
      .selectOption('lpc.male.weapon_sword_longsword.longsword');
    await page.getByLabel('shield part', { exact: true }).selectOption('');
    await page.getByLabel('Animation', { exact: true }).selectOption('slash');
    await page
      .getByRole('radiogroup', { name: 'Direction' })
      .getByRole('radio', { name: 'left' })
      .click();

    // Scrub: each frame draws differently.
    const frame = page.getByLabel('Frame', { exact: true });
    const shots: string[] = [];
    for (const f of ['0', '2', '4']) {
      await frame.fill(f);
      await expect
        .poll(() => drawn(page), { timeout: 20_000 })
        .toMatch(new RegExp(`hat.*\\|slash:left:${f}$`));
      shots.push(await picture(page));
    }
    expect(new Set(shots).size).toBe(3);
    await mkdir(resolve(root, 'tests/.tmp'), { recursive: true });
    await writeFile(
      resolve(root, 'tests/.tmp/sprites-slash.png'),
      Buffer.from(shots[1]!.split(',')[1]!, 'base64'),
    );

    // Hiding a layer changes the picture; the draw order shows what is worn.
    await page.getByLabel('Show hat', { exact: true }).uncheck();
    await expect.poll(() => drawn(page)).not.toContain('hat');
    expect(await picture(page)).not.toBe(shots[2]);
    const order = page.getByRole('list', { name: 'Draw order' });
    await expect.poll(() => order.locator('li.worn').allTextContents()).toContain('cape_back');
    expect(await order.locator('li.worn').allTextContents()).not.toContain('hat');

    // Edit a layer-order table and save it: facing up, the weapon moves in front of the shield.
    await page.getByRole('button', { name: 'Move weapon_main forward' }).first().click();
    await page.getByRole('button', { name: 'Save definition' }).click();
    await page.getByRole('status').filter({ hasText: 'Saved default' }).waitFor();
    const [def] = await ts.server.content.drafts(spriteDefs);
    expect(def!.row.layer_order[0]).toMatchObject({ direction: 'up' });
    expect(def!.row.layer_order[0]!.layers.slice(0, 2)).toEqual(['shield', 'weapon_main']);

    await writeFile(resolve(root, 'tests/.tmp/sprites.png'), await page.screenshot());
    expect(errors).toEqual([]);
  });
});
