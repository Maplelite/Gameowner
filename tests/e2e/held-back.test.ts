import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { base32Decode, totp } from '@mmorpg/module-accounts';
import { launchBrowser, startApp } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { SIGN_UP, TEST_PASSWORD } from '../support/accounts.js';

// Email confirmation only when mail is set up, in the editor (B3.1f): a staff role that waits
// says what for and has the button that fixes it, instead of "no editor role".

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let app: { url: string; close(): Promise<void> };

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled));
  await ts.server.start();
  [browser, app] = await Promise.all([launchBrowser(), startApp('editor', ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  await ts?.server.stop();
});

/** An admin who signed up and never opened the confirmation link, as the owner does first. */
async function newAdmin(email: string): Promise<void> {
  const res = await fetch(ts.server.url('/api/accounts/register'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: TEST_PASSWORD, ...SIGN_UP }),
  });
  expect(res.status).toBe(201);
  await ts.server.executeCommand('accounts.role', { email, role: 'admin' });
}

async function logIn(page: Page, email: string, code?: string) {
  await page.goto(app.url);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  if (code) {
    await page.getByLabel('Authenticator code').fill(code);
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await page.getByRole('button', { name: 'Log out' }).first().waitFor();
}

const who = (page: Page) => page.locator('.who');

describe('a staff role that waits (B3.1f)', () => {
  it('opens the editor with no confirmation link while mail is not set up', async () => {
    await newAdmin('ana@example.com');
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await logIn(page, 'ana@example.com');
    expect(await who(page).textContent()).toContain('admin');
    expect(await who(page).textContent()).not.toContain('waiting');
    await page.getByRole('navigation', { name: 'Sections' }).waitFor();
    expect(await page.getByTestId('held-back').count()).toBe(0);
    await page.close();
  });

  it('names the email when it is asked for, offers the link again, and opens once confirmed', async () => {
    await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
    await newAdmin('bo@example.com');
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await logIn(page, 'bo@example.com');
    const held = page.getByTestId('held-back');
    await held.waitFor();
    expect(await who(page).textContent()).not.toContain('no editor role');
    expect(await held.textContent()).toContain('Admin is waiting for: your email confirmation');
    // Mail is in log mode: it says where the mail is.
    expect(await held.textContent()).toContain("server app's live log");
    ts.logs.length = 0;
    await held.getByRole('button', { name: 'Send the confirmation again' }).click();
    await held.getByText('A new link was sent.').waitFor();
    const token = /token=([\w-]+)/.exec(
      String(ts.logs.filter((l) => l.msg === 'mail').at(-1)?.data?.text ?? ''),
    )?.[1];
    expect(token).toBeTruthy();
    await fetch(ts.server.url('/api/accounts/verify'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    await held.getByRole('button', { name: 'Check again' }).click();
    await held.waitFor({ state: 'detached' });
    expect(await who(page).textContent()).toContain('admin');
    await page.close();
  });

  it('names the authenticator code, sets it up from the editor, and opens after it', async () => {
    // A public address: two-step is required, and the email is not (log mode, auto).
    await ts.server.settings.set('accounts', { emailConfirmation: 'auto', totpRequired: true });
    await newAdmin('cy@example.com');
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await logIn(page, 'cy@example.com');
    const held = page.getByTestId('held-back');
    await held.waitFor();
    expect(await held.textContent()).toContain(
      'Admin is waiting for: an authenticator code at sign-in',
    );
    expect(await held.textContent()).not.toContain('email confirmation');
    await held.getByRole('button', { name: 'Set up two-step sign-in' }).click();
    const key = (await held.getByLabel('Authenticator key').textContent())!;
    const code = () => totp(base32Decode(key), Date.now());
    await held.getByLabel('Code from the app').fill(code());
    await held.getByRole('button', { name: 'Turn on' }).click();
    await held.getByText('Two-step sign-in is on for your account').waitFor();
    await held.getByRole('button', { name: 'Log out' }).first().click();
    await logIn(page, 'cy@example.com', code());
    await page.getByRole('navigation', { name: 'Sections' }).waitFor();
    expect(await who(page).textContent()).toContain('admin');
    await page.close();
  });

  it('names both, when both wait', async () => {
    await ts.server.settings.set('accounts', { emailConfirmation: 'always', totpRequired: true });
    await newAdmin('di@example.com');
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await logIn(page, 'di@example.com');
    const held = page.getByTestId('held-back');
    await held.waitFor();
    expect(await held.textContent()).toContain(
      'Admin is waiting for: your email confirmation / an authenticator code at sign-in',
    );
    // The authenticator waits for the confirmed email, so no setup button yet.
    expect(await held.textContent()).toContain(
      'After you confirm your email you can set up the authenticator here.',
    );
    expect(await held.getByRole('button', { name: 'Set up two-step sign-in' }).count()).toBe(0);
    await page.close();
  });

  it('says the link was mailed when mail is set up, not that it is in the log', async () => {
    await ts.server.settings.set('accounts', { emailConfirmation: 'auto', totpRequired: false });
    const saved = await ts.server.configAdmin.save(
      'server',
      { mail: { mode: 'smtp', host: 'smtp.example.invalid', from: 'game@example.com' } },
      { by: 'account:1', revision: 0 },
    );
    expect(saved.ok).toBe(true);
    await newAdmin('ed@example.com');
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await logIn(page, 'ed@example.com');
    const held = page.getByTestId('held-back');
    await held.waitFor();
    expect(await held.textContent()).toContain('We mailed a link to your address');
    expect(await held.textContent()).not.toContain('live log');
    await page.close();
  });
});
