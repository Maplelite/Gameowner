import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { base32Decode, totp } from '@mmorpg/module-accounts';
import { playerSettingsSchema } from '@mmorpg/module-players';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';
import { openSection } from '../support/editor.js';

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };
let ownerCode: () => string;
const OWNER = 'owner@example.com';
const ADMIN = 'new-admin@example.com';
const DESIGNER = 'designer@example.com';
const MAIL_PASSWORD = 'smtp-pass-5e8d02b1';

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), {
    secretsKey: randomBytes(32).toString('base64'),
  });
  await ts.server.start();
  ownerCode = (await signUpWithTwoStep(ts, OWNER)).code;
  await signUp(ts, ADMIN);
  await signUp(ts, DESIGNER);
  await ts.server.executeCommand('accounts.role', { email: OWNER, role: 'admin' });
  await ts.server.executeCommand('accounts.role', { email: ADMIN, role: 'admin' });
  await ts.server.executeCommand('accounts.role', { email: DESIGNER, role: 'designer' });
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

async function logIn(page: Page, email: string, code?: () => string) {
  await page.goto(app.url);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  if (code) {
    await page.getByLabel('Authenticator code').fill(code());
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await page.getByRole('button', { name: 'Log out' }).waitFor();
}

describe('the settings screen (B4.2c)', () => {
  it(
    'edits a module setting and a secret, and shows the secret only as set',
    { timeout: 120_000 },
    async () => {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await logIn(page, OWNER, ownerCode);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const groups = page.getByRole('navigation', { name: 'Settings groups' });
      await groups.getByRole('button', { name: 'Server' }).waitFor();
      for (const id of ['accounts', 'characters', 'combat', 'sessions', 'editor']) {
        await groups.getByRole('button', { name: id, exact: true }).waitFor();
      }

      // The game's name on the legal pages, changed in the accounts form: live at once.
      await groups.getByRole('button', { name: 'accounts', exact: true }).click();
      const form = page.getByRole('region', { name: 'accounts settings' });
      const gameName = form.getByLabel('gameName', { exact: true });
      expect(await gameName.inputValue()).toBe('Sample Realm');
      await gameName.fill('Moonfall');
      await form.getByLabel('operatorName', { exact: true }).fill('Ana Games Ltd');
      await form.getByRole('button', { name: 'Save accounts' }).click();
      await form.getByRole('status').filter({ hasText: 'Saved. In effect now.' }).waitFor();
      const privacy = await (await fetch(ts.server.url('/api/accounts/legal/privacy'))).text();
      expect(privacy).toContain('Moonfall');
      expect(privacy).toContain('Ana Games Ltd');

      // Sign-in with Google (B3.1c): the redirect address to copy, the client id, and the
      // client secret, which is a secret box. Saved, the game offers the button at once.
      const google = form.locator('[data-note="signIn.google"]');
      expect(await google.locator('code').textContent()).toBe(
        'http://localhost:5173/api/accounts/oauth/google/callback',
      );
      await form.locator('[id="field-signIn.google.clientId"]').fill('1234-web.apps.example');
      await form.locator('[id="field-signIn.google.enabled"]').check();
      await form.getByRole('button', { name: 'Save accounts' }).click();
      await form.getByRole('status').filter({ hasText: 'Saved. In effect now.' }).waitFor();
      const googleSecret = form.locator('[data-secret="signIn.google.clientSecret"]');
      const secretInput = googleSecret.getByLabel('New value of signIn.google.clientSecret');
      await secretInput.fill('g-secret-77');
      await googleSecret.getByRole('button', { name: 'Save secret' }).click();
      await googleSecret.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
      const buttons = await (await fetch(ts.server.url('/api/accounts/oauth/providers'))).json();
      expect(buttons).toEqual({ providers: [{ id: 'google', label: 'Google' }] });
      // Gone from the box once saved (a typed value is not in the page's HTML, so the box
      // itself is asked), and from every input and the page.
      expect(await googleSecret.getAttribute('data-set')).toBe('true');
      expect(await secretInput.inputValue()).toBe('');
      const values = await page
        .locator('input, textarea')
        .evaluateAll((all) => all.map((e) => (e as unknown as { value: string }).value));
      expect(values).not.toContain('g-secret-77');
      expect(await page.content()).not.toContain('g-secret-77');

      // A restart field is marked; the mail password is a secret box, empty after saving.
      await groups.getByRole('button', { name: 'Server' }).click();
      const server = page.getByRole('region', { name: 'Server settings' });
      await server
        .locator('[data-setting="trustProxy"]')
        .getByText('applies after a restart')
        .waitFor();
      // A field edited but not saved yet stays while a secret is saved.
      const build = server.getByLabel('minClientBuild', { exact: true });
      await build.fill('4');
      const box = server.locator('[data-secret="mail.password"]');
      expect(await box.getAttribute('data-set')).toBe('false');
      const input = box.getByLabel('New value of mail.password');
      await input.fill(MAIL_PASSWORD);
      await box.getByRole('button', { name: 'Save secret' }).click();
      await box.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
      expect(await box.getAttribute('data-set')).toBe('true');
      expect(await input.inputValue()).toBe('');
      await box.getByRole('button', { name: 'Replace' }).waitFor();
      expect(await build.inputValue()).toBe('4');
      await writeFile(resolve(dir, 'settings-screen.png'), await page.screenshot());
      // The oldest client build that may connect is live at once.
      await server.getByRole('button', { name: 'Save Server' }).click();
      await server.getByRole('status').filter({ hasText: 'Saved. In effect now.' }).waitFor();
      const options = (ts.server.transport as unknown as { options: { minClientBuild: number } })
        .options;
      expect(options.minClientBuild).toBe(4);

      // Stored encrypted; after a reload the page knows only that it is set.
      const [row] = await ts.server.db.query<{ ciphertext: Buffer }>(
        "SELECT ciphertext FROM core_secrets WHERE module_id = 'core' AND path = 'mail.password'",
      );
      expect(row!.ciphertext.includes(Buffer.from(MAIL_PASSWORD))).toBe(false);
      await page.reload();
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const again = page.locator('[data-secret="mail.password"]');
      expect(await again.getAttribute('data-set')).toBe('true');
      expect(await page.content()).not.toContain(MAIL_PASSWORD);

      // The name tag look (B7.6b) is in the players group: colours, size, box, what shows, the
      // staff roles' own colours and the badges, all through the settings registry.
      const groups2 = page.getByRole('navigation', { name: 'Settings groups' });
      await groups2.getByRole('button', { name: 'players', exact: true }).click();
      const tags = page.getByRole('region', { name: 'players settings' });
      for (const id of [
        'nameTags.selfColor',
        'nameTags.otherColor',
        'nameTags.partyColor',
        'nameTags.friendColor',
        'nameTags.guildColor',
        'nameTags.textSize',
        'nameTags.boxColor',
        'nameTags.boxOpacity',
        'nameTags.showLevel',
        'nameTags.showGuild',
        'nameTags.showMine',
        'nameTags.showOthers',
        'nameTags.showMonsters',
        'staff',
        'badgesOn',
        'badges',
        'shareGear',
      ]) {
        await tags.locator(`[id="field-${id}"]`).waitFor();
      }
      // The built-in staff roles each have colours of their own (admin, gm, ...).
      expect(await tags.locator('[id="field-staff.0.role"]').inputValue()).toBe('admin');
      expect(await tags.locator('[id="field-staff.1.role"]').inputValue()).toBe('gm');
      await tags.locator('[id="field-nameTags.textSize"]').fill('14');
      await tags.locator('[id="field-nameTags.showLevel"]').check();
      await tags.locator('[id="field-nameTags.partyColor"]').fill('#112233');
      await tags.locator('[id="field-badgesOn"]').uncheck();
      await tags.getByRole('button', { name: 'Save players' }).click();
      await tags.getByRole('status').filter({ hasText: 'Saved. In effect now.' }).waitFor();
      expect(await ts.server.settings.get('players', playerSettingsSchema)).toMatchObject({
        nameTags: { textSize: 14, showLevel: true, partyColor: '#112233' },
        badgesOn: false,
      });
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it(
    'shows no settings to a designer, and asks an admin to set up two-step sign-in first',
    { timeout: 120_000 },
    async () => {
      const designer = await browser.newPage();
      // The tab shows only once the server said who may open it: wait for that answer.
      const access = designer.waitForResponse((r) => r.url().endsWith('/api/editor/access'));
      await logIn(designer, DESIGNER);
      expect(await (await access).json()).toMatchObject({ settings: false });
      await openSection(designer, 'Content');
      await designer.getByRole('button', { name: 'Publish', exact: true }).click();
      expect(await designer.getByRole('button', { name: 'Settings', exact: true }).count()).toBe(0);
      // Anyone without two-step sign-in can set it up from the header (in production staff
      // roles count only after it, so the Settings tab would not show yet).
      await designer.getByRole('button', { name: 'Two-step sign-in' }).click();
      await designer
        .getByRole('region', { name: 'Two-step sign-in' })
        .getByRole('button', { name: 'Set up two-step sign-in' })
        .waitFor();
      await designer.close();

      const page = await browser.newPage();
      await logIn(page, ADMIN);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      const twoStep = page.getByRole('region', { name: 'Two-step sign-in' });
      await twoStep.getByRole('button', { name: 'Set up two-step sign-in' }).click();
      const key = (await twoStep.getByLabel('Authenticator key').textContent())!;
      await twoStep.getByLabel('Code from the app').fill(totp(base32Decode(key), Date.now()));
      await twoStep.getByRole('button', { name: 'Turn on' }).click();
      await twoStep.getByText('Two-step sign-in is on for your account').waitFor();
      // The app knows it is on: the header offers it no more.
      await page.getByRole('button', { name: 'Two-step sign-in' }).waitFor({ state: 'detached' });
      // Back to the tab later, it is not set up again (that would turn it off), and this
      // session did not use a code, so the settings stay closed until a new login.
      await openSection(page, 'Maps');
      const again = page.waitForResponse((r) => r.url().endsWith('/api/editor/settings'));
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      expect((await again).status()).toBe(403);
      await twoStep.getByText('Two-step sign-in is on for your account').waitFor();
      expect(await twoStep.getByRole('button', { name: 'Set up two-step sign-in' }).count()).toBe(
        0,
      );
      expect(await page.getByRole('region', { name: 'Server settings' }).count()).toBe(0);
      await twoStep.getByRole('button', { name: 'Log out' }).click();
      await logIn(page, ADMIN, () => totp(base32Decode(key), Date.now()));
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('region', { name: 'Server settings' }).waitFor();
      await page.close();
    },
  );
});
