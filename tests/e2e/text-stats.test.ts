import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { statDefs } from '@mmorpg/module-characters';
import { jobs } from '@mmorpg/module-classes';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
const EMAIL = 'tess@example.com';

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled));
  await ts.server.start();
  await ts.server.seed();
  const author = { author: 'test' };
  // A base class whose name and description are string keys with no text yet.
  await ts.server.content.saveDraft(
    jobs,
    jobs.schema.parse({
      id: 0,
      tier: 0,
      name: 'game.job.novice',
      description: 'game.job.novice.about',
    }),
    author,
  );
  // Two base stats and one derived from them.
  const stat = (o: Record<string, unknown>) => statDefs.schema.parse(o);
  await ts.server.content.saveDraft(
    statDefs,
    stat({ key: 'str', kind: 'base', default_value: 4 }),
    author,
  );
  await ts.server.content.saveDraft(
    statDefs,
    stat({ key: 'vit', kind: 'base', default_value: 5 }),
    author,
  );
  await ts.server.content.saveDraft(
    statDefs,
    stat({ key: 'max_hp', kind: 'derived', formula: 'stat(vit) * 10 + stat(str) + level * 5' }),
    author,
  );
  // The game is also translated into French.
  await ts.server.settings.set('editor', { locales: ['fr'] });
  await signUp(ts, EMAIL);
  await ts.server.executeCommand('accounts.role', { email: EMAIL, role: 'designer' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

/** The keys a locale's missing list shows. */
const missingKeys = (page: Page, locale: string) =>
  page
    .getByRole('region', { name: 'Missing translations' })
    .locator(`li[data-locale="${locale}"] .missing-keys li`)
    .allTextContents();

describe('text and stat panels (B4.7)', () => {
  it('lists missing translations per locale and previews stats', { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(app.url);
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();

    // Text: English lacks the class's two keys; French lacks those and every module string.
    await openSection(page, 'Text');
    const summary = page.getByRole('region', { name: 'Missing translations' });
    await summary.locator('li[data-locale="en"]').waitFor();
    expect(await missingKeys(page, 'en')).toEqual(['game.job.novice', 'game.job.novice.about']);
    const fr = summary.locator('li[data-locale="fr"]');
    expect(Number(await fr.getAttribute('data-missing'))).toBeGreaterThan(20);
    expect(await missingKeys(page, 'fr')).toEqual(
      expect.arrayContaining([
        'game.job.novice',
        'paperdoll.creation.female',
        'core.disconnect.auth_failed',
      ]),
    );

    // Give the class its English name: it leaves the English list, not the French one.
    await page.getByLabel('Missing only').check();
    const name = page.getByLabel('Text of game.job.novice', { exact: true });
    await name.fill('Novice');
    await name.press('Enter');
    await page.getByRole('status').filter({ hasText: 'Saved game.job.novice (en)' }).waitFor();
    await expect.poll(() => missingKeys(page, 'en')).toEqual(['game.job.novice.about']);
    expect(await missingKeys(page, 'fr')).toContain('game.job.novice');

    // In French the English text shows as the fallback; translating it removes it there.
    await page.getByLabel('Locale', { exact: true }).selectOption('fr');
    const row = page.locator('tr[data-key="game.job.novice"]');
    await expect.poll(() => row.locator('td').nth(2).textContent()).toBe('Novice');
    const frName = page.getByLabel('Text of game.job.novice', { exact: true });
    await frName.fill('Novice (fr)');
    await frName.press('Enter');
    await expect.poll(() => missingKeys(page, 'fr')).not.toContain('game.job.novice');
    await writeFile(resolve(dir, 'text-panel.png'), await page.screenshot());

    // Stats: the test character follows the level and base values.
    await openSection(page, 'Stats');
    const hp = page.getByRole('table', { name: 'Preview' }).locator('tr[data-stat="max_hp"]');
    // 5 * 10 + 4 + 1 * 5
    await expect.poll(() => hp.getAttribute('data-value')).toBe('59');
    await page.getByLabel('Level', { exact: true }).fill('10');
    await expect.poll(() => hp.getAttribute('data-value')).toBe('104');
    await page.getByLabel('Base vit', { exact: true }).fill('8');
    await expect.poll(() => hp.getAttribute('data-value')).toBe('134');
    await page.getByRole('button', { name: 'Edit max_hp' }).click();
    await page.locator('form').getByText('formula').first().waitFor();
    await writeFile(resolve(dir, 'stats-panel.png'), await page.screenshot());
    expect(errors).toEqual([]);
  });
});
