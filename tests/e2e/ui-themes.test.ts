import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { PREMADE } from '@mmorpg/module-themes/client';
import { launchBrowser, startApp, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

/**
 * The UI theme editor and the game it styles (B4.10): pick a premade theme in the editor,
 * publish, and the game's windows show its colours in light and dark; a custom theme with a
 * changed button colour and font shows in the game after publish; players switch light and
 * dark (and, when the game allows it, theme) in the settings window and it sticks.
 */

const root = resolve(import.meta.dirname, '../..');
const EMAIL = 'themes-admin@example.com';
let ts: TestServer;
let browser: Browser;
let editor: { url: string; close(): Promise<void> };
let game: { url: string; close(): Promise<void> };
let code: () => string;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  code = (await signUpWithTwoStep(ts, EMAIL)).code;
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'admin' });
  const ready = await Promise.all([
    launchBrowser(),
    startApp('editor', ts.server.url()),
    startClientWeb(ts.server.url()),
  ]);
  [browser, editor, game] = ready;
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await editor?.close();
  await game?.close();
  await ts?.server.stop();
});

const SOON = { timeout: 15_000 };

async function logIn(page: Page) {
  await page.goto(editor.url);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByLabel('Authenticator code').fill(code());
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Log out' }).waitFor();
}

/** `#rrggbb` as the browser reports a colour. */
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

const premade = (id: string) => PREMADE.find((p) => p.id === id)!;

const publish = async () => {
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.ok, JSON.stringify(result)).toBe(true);
};

const rowOf = async (page: Page, type: string, key: string) =>
  (
    (await (
      await page.request.get(new URL(`/api/editor/content/${type}/${key}`, editor.url).href)
    ).json()) as {
      row: Record<string, unknown> & {
        dark: Record<string, string>;
        light: Record<string, string>;
      };
    }
  ).row;

/** The game at its first screen, with the settings window open on its Interface tab. */
async function openGame(page: Page) {
  await page.goto(game.url);
  await page.locator('#hud[data-status="ready"]').waitFor({ state: 'attached', timeout: 45_000 });
  await page.locator('#settings-button').click();
  await page.locator('#settings-tab-interface').click();
}

/** What the browser worked out for an element (scripts as text: the tests have no DOM types). */
type Styles = { getComputedStyle(e: unknown): Record<string, string> };
const BACKGROUND = (e: unknown) =>
  (globalThis as unknown as Styles).getComputedStyle(e).backgroundColor;
const FAMILY = (e: unknown) => (globalThis as unknown as Styles).getComputedStyle(e).fontFamily;

const css = (page: Page, selector: string, prop: string): Promise<string> =>
  page.evaluate(
    `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).getPropertyValue(${JSON.stringify(prop)})`,
  );

/** Signs up, makes a character and plays it, on a device of its own (no storage shared). */
async function join(email: string, name: string): Promise<Page> {
  const page = await (
    await browser.newContext({ viewport: { width: 1000, height: 640 } })
  ).newPage();
  await page.goto(game.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').click();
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

/** The same account on another device: logs in and plays the character it already has. */
async function signInAndPlay(email: string, name: string): Promise<Page> {
  const page = await (
    await browser.newContext({ viewport: { width: 1000, height: 640 } })
  ).newPage();
  await page.goto(game.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

/** What the server keeps for the test player's character, read from the database. */
const rowOfPlayer = async () =>
  (
    await ts.server.db.query<{ theme: string; color_mode: string }>(
      `SELECT p.theme, p.color_mode FROM themes_player p
       JOIN characters c ON c.id = p.character_id WHERE c.name = 'Tess'`,
    )
  )[0];

const colours = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

describe('the UI theme tab and the game it styles', () => {
  it(
    'picks a premade theme, publishes, and the game shows it in light and dark',
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await openSection(page, 'UI theme');

      const list = page.getByRole('navigation', { name: 'Themes' });
      await list.locator('[data-theme-id]').first().waitFor();
      // Ten premade themes, with plain names.
      for (const p of PREMADE) await list.getByRole('button', { name: p.name }).waitFor();
      expect(await list.locator('.theme-item').count()).toBeGreaterThanOrEqual(10);

      // Ocean's windows in the preview, in dark and in light.
      await list.getByRole('button', { name: 'Ocean' }).click();
      const preview = page.locator('.theme-preview');
      await expect.poll(() => preview.getAttribute('data-theme'), SOON).toBe('ocean');
      const bag = preview.locator('[data-window="bag"]');
      expect(await preview.getAttribute('data-mode')).toBe('dark');
      expect(await bag.evaluate(BACKGROUND)).toBe(rgb(premade('ocean').dark.panel));
      await page.getByRole('radio', { name: 'Light' }).check();
      expect(await preview.getAttribute('data-mode')).toBe('light');
      expect(await bag.evaluate(BACKGROUND)).toBe(rgb(premade('ocean').light.panel));
      expect(await preview.locator('[data-bar="hp"] i').evaluate(BACKGROUND)).toBe(
        rgb(premade('ocean').light.bar_hp),
      );

      // The game uses it once saved and published.
      await page.getByRole('button', { name: 'Use in the game' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      expect((await rowOf(page, 'themes.choice', 'game')).theme).toBe('ocean');
      await publish();

      const play = await browser.newPage({ viewport: { width: 1000, height: 640 } });
      play.on('pageerror', (e) => errors.push(e.message));
      await openGame(play);
      expect(await play.locator('#ui').getAttribute('data-theme')).toBe('ocean');
      // Dark until the player chooses: the window is Ocean's dark panel.
      expect(await play.locator('#ui').getAttribute('data-mode')).toBe('dark');
      const windowBg = () => play.locator('#settings').evaluate(BACKGROUND);
      expect(await windowBg()).toBe(rgb(premade('ocean').dark.panel));
      await colours(play, 'Light').check();
      expect(await play.locator('#ui').getAttribute('data-mode')).toBe('light');
      expect(await windowBg()).toBe(rgb(premade('ocean').light.panel));
      expect(await css(play, '#ui', '--ui-bar-hp')).toBe(premade('ocean').light.bar_hp);
      expect(await css(play, '#ui', '--ui-menu')).toBe(premade('ocean').light.menu);
      expect(errors).toEqual([]);
      await play.close();
      await page.close();
    },
  );

  it(
    'makes a custom theme with its own button colour and font, and the game shows it after publish',
    { timeout: 180_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);
      await openSection(page, 'UI theme');
      const list = page.getByRole('navigation', { name: 'Themes' });
      await list.getByRole('button', { name: 'Classic' }).click();

      // A copy of Classic: rename it, change a button colour (dark) and the fonts.
      await page.getByRole('button', { name: 'Copy to make my own' }).click();
      const form = page.locator('.themes-form');
      await form.getByLabel('Theme name', { exact: true }).fill('Harbour');
      await form.getByLabel('Title font', { exact: true }).selectOption('silkscreen');
      await form.getByLabel('Reading font', { exact: true }).selectOption('lora');
      await form.getByLabel('Button (hex)', { exact: true }).fill('#ff3300');
      // The preview follows at once.
      const preview = page.locator('.theme-preview');
      const equip = preview.locator('[data-window="bag"] .tp-btn').first();
      await expect.poll(() => equip.evaluate(BACKGROUND), SOON).toBe('rgb(255, 51, 0)');
      await expect
        .poll(() => preview.locator('[data-window="bag"] .tp-title b').evaluate(FAMILY), SOON)
        .toContain('Silkscreen');
      // Not yet saved: it cannot be the game's theme.
      expect(await page.getByRole('button', { name: 'Use in the game' }).isDisabled()).toBe(true);
      await page.getByRole('button', { name: 'Save theme' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      const saved = await rowOf(page, 'themes.theme', 'mine-1');
      expect(saved).toMatchObject({
        based_on: 'classic',
        title_font: 'silkscreen',
        read_font: 'lora',
      });
      expect(saved.dark.button).toBe('#ff3300');
      expect(saved.light.button).toBe(premade('classic').light.button);
      await list.getByRole('button', { name: 'Harbour' }).waitFor();

      await page.getByRole('button', { name: 'Use in the game' }).click();
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      await publish();

      const play = await browser.newPage({ viewport: { width: 1000, height: 640 } });
      play.on('pageerror', (e) => errors.push(e.message));
      await play.goto(game.url);
      await play
        .locator('#hud[data-status="ready"]')
        .waitFor({ state: 'attached', timeout: 45_000 });
      await play.locator('#settings-button').click();
      await play.locator('#settings-tab-controls').click();
      const button = play.locator('.key-row button[data-slot="0"]').first();
      expect(await play.locator('#ui').getAttribute('data-theme')).toBe('mine-1');
      expect(await button.evaluate(BACKGROUND)).toBe('rgb(255, 51, 0)');
      const title = play.locator('#settings h2');
      expect(await title.evaluate(FAMILY)).toContain('Silkscreen');
      // The font file itself was fetched and is in use.
      await play.evaluate('document.fonts.ready');
      expect(await play.evaluate("document.fonts.check('600 18px Silkscreen')")).toBe(true);
      expect(await play.evaluate("document.fonts.check('14px Lora')")).toBe(true);
      expect(errors).toEqual([]);
      await play.close();
      await page.close();
    },
  );

  it(
    'offers players only the themes marked available, and keeps a character’s pick on the server for every device',
    { timeout: 240_000 },
    async () => {
      const errors: string[] = [];
      const watch = (page: Page) => page.on('pageerror', (e) => errors.push(e.message));

      // The editor marks Ocean and Forest available (the game's theme is always on offer).
      const editorPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      watch(editorPage);
      await logIn(editorPage);
      await openSection(editorPage, 'UI theme');
      const list = editorPage.getByRole('navigation', { name: 'Themes' });
      const available = editorPage.getByLabel('Available to players', { exact: true });
      await list.getByRole('button', { name: 'Ocean' }).click();
      expect(await available.isChecked()).toBe(false);
      await available.click();
      await editorPage.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      await list.getByRole('button', { name: 'Forest' }).click();
      await available.click();
      await expect
        .poll(() => editorPage.locator('.theme-tag', { hasText: 'Players can pick' }).count(), SOON)
        .toBe(2);
      // The game's own theme is on offer whatever the box says.
      await list.getByRole('button', { name: 'Harbour' }).click();
      expect(await available.isChecked()).toBe(true);
      expect(await available.isDisabled()).toBe(true);
      expect((await rowOf(editorPage, 'themes.choice', 'game')).available).toEqual([
        'ocean',
        'forest',
      ]);
      await publish();

      // A player on a computer: the list holds the game's theme and those two, no others.
      const a = await join('theme-player@example.com', 'Tess');
      const ui = a.locator('#ui');
      await a.locator('#settings-button').click();
      await a.locator('#settings-tab-interface').click();
      const pick = a.locator('#theme-pick');
      await pick.waitFor(SOON);
      expect(await pick.locator('option').allTextContents()).toEqual([
        'Ocean',
        'Forest',
        'Harbour',
      ]);
      expect(await ui.getAttribute('data-theme')).toBe('mine-1');
      await pick.selectOption('forest');
      await colours(a, 'Light').check();
      expect(await ui.getAttribute('data-theme')).toBe('forest');
      expect(await ui.getAttribute('data-mode')).toBe('light');

      // The same character on another device, with nothing remembered there: the server's pick.
      const b = await signInAndPlay('theme-player@example.com', 'Tess');
      const uiB = b.locator('#ui');
      await expect.poll(() => uiB.getAttribute('data-theme'), SOON).toBe('forest');
      expect(await uiB.getAttribute('data-mode')).toBe('light');

      // A change made on that device is kept on the server: a third device with nothing
      // remembered gets it (one character is on one device at a time, so the old one steps down).
      await b.locator('#settings-button').click();
      await b.locator('#settings-tab-interface').click();
      await colours(b, 'Dark').check();
      await expect.poll(() => rowOfPlayer(), SOON).toEqual({ theme: 'forest', color_mode: 'dark' });
      await a.context().close();
      const c = await signInAndPlay('theme-player@example.com', 'Tess');
      const uiC = c.locator('#ui');
      await expect.poll(() => uiC.getAttribute('data-theme'), SOON).toBe('forest');
      expect(await uiC.getAttribute('data-mode')).toBe('dark');
      await b.context().close();

      // Another character has its own pick: a new one starts on the game's theme.
      const other = await join('theme-other@example.com', 'Wren');
      expect(await other.locator('#ui').getAttribute('data-theme')).toBe('mine-1');

      // The theme stops being available: the character is back on the game's own, in its mode.
      await list.getByRole('button', { name: 'Forest' }).click();
      await available.click();
      await editorPage.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
      await publish();
      await c.reload();
      await c.locator('#world[data-character="Tess"]').waitFor({ timeout: 60_000 });
      await expect.poll(() => uiC.getAttribute('data-theme'), SOON).toBe('mine-1');
      expect(await uiC.getAttribute('data-mode')).toBe('dark');

      // Players never make a theme: the settings window has a list to pick from and nothing to make.
      await c.locator('#settings-button').click();
      await c.locator('#settings-tab-interface').click();
      expect(await c.locator('#theme-pick').count()).toBe(1);
      expect(
        await c.locator('#settings input[type="color"], #settings input[type="text"]').count(),
      ).toBe(0);
      expect(errors).toEqual([]);
      await Promise.all([c.context().close(), other.context().close()]);
      await editorPage.close();
    },
  );

  it(
    'shows a conflict when someone else saved a theme, and keeps the game’s theme from being deleted',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await logIn(page);
      await openSection(page, 'UI theme');
      const list = page.getByRole('navigation', { name: 'Themes' });
      await list.getByRole('button', { name: 'Harbour' }).click();
      const form = page.locator('.themes-form');
      await form.getByLabel('Title font', { exact: true }).selectOption('pixelify-sans');
      // Someone else saves the theme first.
      const row = await rowOf(page, 'themes.theme', 'mine-1');
      const current = (await (
        await page.request.get(new URL('/api/editor/content/themes.theme/mine-1', editor.url).href)
      ).json()) as { revision: number };
      const res = await page.request.put(
        new URL('/api/editor/content/themes.theme/mine-1', editor.url).href,
        {
          data: { row: { ...row, read_font: 'system' }, revision: current.revision },
          headers: { origin: editor.url },
        },
      );
      expect(res.ok()).toBe(true);
      await page.getByRole('button', { name: 'Save theme' }).click();
      await page
        .getByRole('alert')
        .filter({ hasText: 'Someone else saved this theme' })
        .waitFor(SOON);
      // The game uses it: it cannot be deleted.
      await page.getByRole('button', { name: 'Delete theme' }).click();
      await page.getByRole('alert').filter({ hasText: 'The game uses this theme' }).waitFor(SOON);
      expect((await rowOf(page, 'themes.theme', 'mine-1')).read_font).toBe('system');
      await page.close();
    },
  );
});
