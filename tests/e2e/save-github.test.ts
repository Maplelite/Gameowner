import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { maps } from '@mmorpg/module-core-world';
import { launchBrowser, startApp } from '../support/browser.js';
import { ensureDatabase, resetDatabase, TEST_DATABASE_URL } from '../support/db.js';
import { FakeGitHub } from '../support/fake-github.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
const OWNER = 'owner@example.com';
const REPO = 'owner/my-game';
const TOKEN = 'github_pat_E2E_0123456789abcdefghij';
const a = { author: 'test' };

let browser: Browser;
let ts: TestServer;
let app: { url: string; close(): Promise<void> };
let github: FakeGitHub;
let code: () => string;

beforeAll(async () => {
  await ensureDatabase(TEST_DATABASE_URL);
  await resetDatabase();
  github = await new FakeGitHub().start();
  github.addRepo(REPO);
  github.addToken(TOKEN, { [REPO]: 'write' });
  const sources = await discoverModules([resolve(root, 'modules')]);
  const modules = await loadEnabledModules(
    sources,
    await readModulesFile(resolve(root, 'modules.json')),
  );
  ts = testServer(modules, {
    serverRole: 'test',
    secretsKey: randomBytes(32).toString('base64'),
    // The real limit is tested with the server (save-github.test.ts); here the buttons are.
    routeRateLimits: {
      'POST /api/editor/github/save': { perSecond: 1000, burst: 1000 },
      'POST /api/editor/github/zip': { perSecond: 1000, burst: 1000 },
    },
  });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish(a)).ok).toBe(true);
  ({ code } = await signUpWithTwoStep(ts, OWNER));
  await ts.server.executeCommand('accounts.role', { email: OWNER, role: 'admin' });
  [app, browser] = await Promise.all([startApp('editor', ts.server.url()), launchBrowser()]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
  await github?.stop();
});

async function logIn(page: Page) {
  await page.goto(app.url);
  await page.getByLabel('Email').fill(OWNER);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByLabel('Authenticator code').fill(code());
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('button', { name: 'Log out' }).waitFor();
}

describe('Save to GitHub from the editor (H4b)', () => {
  it(
    'saves after a publish, says when nothing changed, and keeps the token out of the page',
    {
      timeout: 120_000,
    },
    async () => {
      const errors: string[] = [];
      const page = await browser.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page);

      // The repository and branch are filled in the Settings screen (editor group), and the
      // Save token goes in its secret box: it is never shown again, and not in the page.
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const groups = page.getByRole('navigation', { name: 'Settings groups' });
      await groups.getByRole('button', { name: 'editor', exact: true }).click();
      const form = page.getByRole('region', { name: 'editor settings' });
      await form.locator('[id="field-github.repo"]').fill(REPO);
      await form.locator('[id="field-github.branch"]').fill('content/game-edits');
      await form.locator('[id="field-github.api"]').fill(github.url);
      await form.getByRole('button', { name: 'Save editor' }).click();
      await form.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
      const box = form.locator('[data-secret="github.token"]');
      await box.getByLabel('New value of github.token').fill(TOKEN);
      await box.getByRole('button', { name: 'Save secret' }).click();
      await box.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
      expect(await box.getAttribute('data-set')).toBe('true');
      expect(await page.content()).not.toContain(TOKEN);
      await page.getByRole('button', { name: 'Publish', exact: true }).first().click();

      // A change, published from the Publish panel.
      await ts.server.content.saveDraft(
        maps,
        maps.schema.parse({ id: 7, name: 'game.map.glade', width: 12, height: 10 }),
        a,
      );
      await page.getByRole('button', { name: 'Publish', exact: true }).first().click();
      await page.getByLabel('Publish note').fill('the glade');
      await page.locator('.publish-form').getByRole('button', { name: 'Publish' }).click();
      await page.getByText(/Published version \d+/).waitFor();

      // The Save to GitHub panel is there, naming where the files go.
      const panel = page.locator('[data-save-github]');
      await panel.waitFor();
      expect(await panel.locator('[data-save-target]').textContent()).toContain(
        `${REPO}, branch content/game-edits`,
      );
      await panel.getByLabel('Save message').fill('Glade map');
      await panel.getByRole('button', { name: 'Save to GitHub' }).click();
      const saved = panel.locator('[data-save-result="saved"]');
      await saved.waitFor({ timeout: 30_000 });
      expect(await saved.textContent()).toMatch(/Saved to content\/game-edits: \d+ new/);
      const link = await saved.getByRole('link', { name: 'See the commit' }).getAttribute('href');
      const log = github.log(REPO, 'content/game-edits');
      expect(log.map((c) => c.message)).toEqual(['Glade map', 'first commit']);
      expect(link).toBe(`https://github.com/${REPO}/commit/${log[0]!.sha}`);
      const map = github
        .files(REPO, 'content/game-edits')
        .get('game/opening/core-world.map/7.json');
      expect(map?.toString()).toContain('game.map.glade');
      await expect
        .poll(() => panel.locator('[data-save-last]').textContent())
        .toContain('Glade map');

      // The Transfer tab has it too, shows the last save, and says when nothing changed.
      await page.getByRole('button', { name: 'Transfer', exact: true }).click();
      const again = page.locator('[data-save-github]');
      await expect
        .poll(() => again.locator('[data-save-last]').textContent())
        .toContain('Glade map');
      await again.getByRole('button', { name: 'Save to GitHub' }).click();
      await again.locator('[data-save-result="unchanged"]').waitFor({ timeout: 30_000 });
      expect(github.log(REPO, 'content/game-edits')).toHaveLength(2);

      // The same files as a zip, downloaded by the button.
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30_000 }),
        again.getByRole('button', { name: 'Download as a zip' }).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/^game-opening-\d{4}-\d\d-\d\d\.zip$/);

      // A refusal reads as a sentence in the panel.
      await ts.server.settings.set('editor', {
        github: { repo: REPO, branch: 'main', api: github.url },
      });
      await again.getByRole('button', { name: 'Save to GitHub' }).click();
      await again.locator('[data-save-error]').waitFor({ timeout: 30_000 });
      expect(await again.locator('[data-save-error]').textContent()).toMatch(
        /branch must start with content\//,
      );

      // The token is nowhere in the page.
      expect(await page.content()).not.toContain(TOKEN);
      expect(errors).toEqual([]);
    },
  );
});
