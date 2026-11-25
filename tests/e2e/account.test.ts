import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { statDefs } from '@mmorpg/module-characters';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { base32Decode, totp } from '@mmorpg/module-accounts';
import { SIGN_UP, TEST_PASSWORD } from '../support/accounts.js';
import { FakeProvider } from '../support/oidc.js';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), {
    autoTick: true,
    // Sign-in providers keep their client secrets encrypted with it (B3.1c).
    secretsKey: randomBytes(32).toString('base64'),
  });
  await ts.server.start();
  await ts.server.seed();
  // Classic MapleStory dice: STR, DEX, INT and LUK from 4 to 13, adding up to 25.
  for (const [i, key] of ['str', 'dex', 'int', 'luk'].entries()) {
    await ts.server.content.saveDraft(
      statDefs,
      statDefs.schema.parse({
        key,
        kind: 'base',
        default_value: 4,
        ap_cost: 1,
        roll_min: 4,
        roll_max: 13,
        tooltip_order: i,
      }),
      { author: 'test' },
    );
  }
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  await ts.server.settings.set('characters', { rollTotal: 25 });
  // These tests walk through confirming the email; mail is in log mode, where the default
  // asks for no confirmation (B3.1f).
  await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function open(): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 800, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(client.url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  return page;
}

async function signUpForm(page: Page, email: string, birthDate: string): Promise<void> {
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill(birthDate);
  await page.getByLabel('Country').selectOption('DE');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
}

async function logIn(page: Page, email: string): Promise<void> {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

/** Log out, from the settings window's Account tab (B2.19c: its one place). */
async function logOut(page: Page): Promise<void> {
  await page.locator('#settings-button').click();
  await page.locator('#settings-tab-account').click();
  await page.locator('#settings-log-out').click();
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
}

/** The account's settings: the character list's Account button opens the Account tab. */
async function openAccount(page: Page): Promise<void> {
  await page.locator('#open-account').click();
  await page.locator('#settings-panel[data-tab="account"]').waitFor();
}

/** Closes the settings window, back on the character list. */
async function closeSettings(page: Page): Promise<void> {
  await page.locator('#settings-title button').click();
  await page.locator('#settings').waitFor({ state: 'detached' });
}

/** The newest link of `kind` mailed to `email`, on the client. */
const mailed = (email: string, kind: string) => {
  const pattern = new RegExp(`/account/${kind}\\?token=[\\w-]+`);
  const mails = ts.logs.filter((l) => l.msg === 'mail' && l.data?.to === email).reverse();
  for (const mail of mails) {
    const link = pattern.exec(String(mail.data?.text));
    if (link) return new URL(link[0], client.url).href;
  }
  throw new Error(`no ${kind} mail for ${email}`);
};

/** A request to the accounts API as the server sees it, outside the browser. */
const accountsApi = async (path: string, body: unknown, cookie?: string) => {
  const res = await fetch(ts.server.url(`/api/accounts${path}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

/** The dice the creation form shows, by stat. */
const shownRoll = async (page: Page) =>
  Object.fromEntries(
    await page
      .locator('#rolled [data-stat]')
      .evaluateAll((els) =>
        els.map((e) => [e.getAttribute('data-stat'), Number(e.querySelector('b')!.textContent)]),
      ),
  ) as Record<string, number>;

describe('legal and store rules, and character services in the game (B3.2b, B3.3b)', () => {
  it(
    'signs up past the age check, rolls stats, restores a character, and deletes the account',
    { timeout: 180_000 },
    async () => {
      // A neutral birth-date question turns away a 15-year-old in Germany, and that browser
      // stays turned away whatever date it tries next.
      const young = await open();
      // The page is named after the game, from the settings.
      expect(await young.title()).toBe('Sample Realm');
      // 14 or 15 today, whatever the date: under Germany's 16.
      await signUpForm(young, 'kid@example.com', `${new Date().getUTCFullYear() - 15}-06-15`);
      await young
        .locator('#message', { hasText: 'Sorry, you cannot create an account.' })
        .waitFor();
      await young.getByLabel('Date of birth').fill('1990-04-12');
      await young.getByRole('button', { name: 'Create account', exact: true }).click();
      await young
        .locator('#message', { hasText: 'Sorry, you cannot create an account.' })
        .waitFor();
      await young.context().close();

      // The policies are one link away and name the game from its settings.
      const page = await open();
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      const privacy = await page.getByRole('link', { name: 'Privacy policy' }).getAttribute('href');
      expect(await (await fetch(ts.server.url(privacy!))).text()).toContain(
        'Sample Realm privacy policy',
      );
      await page.getByRole('button', { name: 'I have an account' }).click();
      // Play first (B3.1c): straight to the characters, told what waits for the email.
      await signUpForm(page, 'ana@example.com', '1990-04-12');
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('#message[data-kind="info"]', { hasText: 'We sent a link' }).waitFor();
      await page.locator('#unconfirmed', { hasText: 'Confirm your email to trade' }).waitFor();
      await page.goto(mailed('ana@example.com', 'verify'));
      await page.locator('#message', { hasText: 'Your email is confirmed' }).waitFor();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      expect(await page.locator('#unconfirmed').count()).toBe(0);
      await page
        .locator('#slots', { hasText: '0 of 3 slots used · 3 more can be bought' })
        .waitFor();

      // The dice roll on the server; re-roll freely; the character starts with the last roll.
      await page.locator('.slot-empty').first().click();
      await page.locator('#rolled [data-stat]').first().waitFor();
      await page.getByRole('button', { name: 'Roll again' }).click();
      await page.getByRole('button', { name: 'Roll again' }).click();
      await expect.poll(async () => Object.keys(await shownRoll(page)).length).toBe(4);
      // Both re-rolls answer from the server: read the dice once they stop changing.
      let seen = '';
      await expect
        .poll(
          async () => {
            const now = JSON.stringify(await shownRoll(page));
            const settled = now === seen;
            seen = now;
            return settled;
          },
          { interval: 400 },
        )
        .toBe(true);
      const roll = await shownRoll(page);
      expect(Object.values(roll).reduce((a, b) => a + b, 0)).toBe(25);
      await page.getByLabel('New character name').fill('Anika');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      await page.locator('.character[data-name="Anika"]').waitFor();
      const stats = await ts.server.db.query<{ stat_key: string; base_value: number }>(
        "SELECT stat_key, base_value FROM character_stats WHERE stat_key IN ('str', 'dex', 'int', 'luk')",
      );
      expect(Object.fromEntries(stats.map((r) => [r.stat_key, r.base_value]))).toEqual(roll);

      // Deleting a character, then restoring it from the list, without a GM.
      await page.getByRole('button', { name: 'Delete Anika' }).click();
      await page.getByLabel('Character name').fill('Anika');
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
      await page.locator('.restorable[data-name="Anika"]').waitFor();
      await page.getByRole('button', { name: 'Restore Anika' }).click();
      await page.locator('.character[data-name="Anika"]').waitFor();
      await page.locator('#message', { hasText: 'Anika is back.' }).waitFor();

      // Deleting the account in the game: logged out, and kept by logging in again.
      await page.getByRole('button', { name: 'Delete account' }).click();
      await page.locator('#delete-account').getByLabel('Password').fill(TEST_PASSWORD);
      await page.locator('#delete-account').getByRole('button', { name: 'Delete account' }).click();
      await page.locator('#message', { hasText: 'Your account will be deleted on' }).waitFor();
      await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
      await logIn(page, 'ana@example.com');
      await page.locator('#deleting').waitFor();
      await page.getByRole('button', { name: 'Keep my account' }).click();
      await page.locator('.character[data-name="Anika"]').waitFor();

      // With a second password, a new session types it before deleting the account. It is
      // set from the Account tab, and asked on the character list.
      await openAccount(page);
      await page.locator('#settings-second-password-add').click();
      await page
        .locator('#second-password')
        .getByLabel('Second password', { exact: true })
        .fill('135790');
      await page.getByLabel('Repeat second password').fill('135790');
      await page.getByRole('button', { name: 'Save' }).click();
      await page.locator('#second-password').waitFor({ state: 'detached' });
      await logOut(page);
      await logIn(page, 'ana@example.com');
      await page.locator('.character[data-name="Anika"]').waitFor();
      await page.getByRole('button', { name: 'Delete account' }).click();
      await page
        .locator('#second-password', {
          hasText: 'Type your second password to delete your account.',
        })
        .waitFor();
      await page.locator('#second-password').getByLabel('Second password').fill('135790');
      await page.getByRole('button', { name: 'Continue' }).click();

      // Deleted again, it is purged once the recovery window has passed.
      await page.locator('#delete-account').getByLabel('Password').fill(TEST_PASSWORD);
      await page.locator('#delete-account').getByRole('button', { name: 'Delete account' }).click();
      await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
      await ts.server.db.query(
        "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days'",
      );
      // The hourly job, as on a live server.
      await ts.server.jobs.run('accounts.purge-deleted');
      expect(await ts.server.db.query('SELECT id FROM accounts_accounts')).toEqual([]);
      await expect
        .poll(async () => (await ts.server.db.query('SELECT id FROM characters')).length)
        .toBe(0);
      await logIn(page, 'ana@example.com');
      await page.locator('#message', { hasText: 'The email or password is not right.' }).waitFor();
      await page.context().close();
      expect(errors).toEqual([]);
    },
  );

  it(
    'deletes an account from the web page, through a link mailed to it',
    { timeout: 120_000 },
    async () => {
      const page = await open();
      await signUpForm(page, 'bo@example.com', '1990-04-12');
      await page.locator('#message[data-kind="info"]', { hasText: 'We sent a link' }).waitFor();
      await page.goto(new URL('/account/delete', client.url).href);
      await page.locator('#delete-request').getByLabel('Email').fill('bo@example.com');
      await page.getByRole('button', { name: 'Send the link' }).click();
      await page.locator('#message', { hasText: 'If that email has an account' }).waitFor();
      await page.goto(mailed('bo@example.com', 'delete'));
      await page.getByRole('button', { name: 'Delete my account' }).click();
      await page.locator('#message', { hasText: 'Your account will be deleted on' }).waitFor();
      const [row] = await ts.server.db.query<{ deletion_requested_at: Date | null }>(
        "SELECT deletion_requested_at FROM accounts_accounts WHERE email = 'bo@example.com'",
      );
      expect(row!.deletion_requested_at).toBeInstanceOf(Date);
      await page.context().close();
      expect(errors).toEqual([]);
    },
  );

  it(
    'signs in with a provider: a new player answers the sign-up questions, plays, and comes back',
    { timeout: 120_000 },
    async () => {
      // The owner turned on a provider in the settings screen (here, a fake one on this
      // machine) and entered its secret; the redirect address is the client's.
      const fake = await FakeProvider.start();
      try {
        await ts.server.settings.set('accounts', {
          emailConfirmation: 'always',
          publicUrl: client.url.replace(/\/$/, ''),
          signIn: { other: fake.settings() },
        });
        await ts.server.configAdmin.setSecret(
          'accounts',
          'signIn.other.clientSecret',
          fake.clientSecret,
          'test',
        );
        fake.user = { sub: 'cy-1', email: 'cy@example.com', email_verified: true };
        const page = await open();
        // A plain text button, no logo.
        await page.getByRole('button', { name: 'Continue with Test' }).click();
        await page.locator('#finish-sign-in[data-step="sign-up"]').waitFor();
        // Back on the client with nothing secret in the address.
        expect(new URL(page.url()).pathname).toBe('/');
        await page.getByLabel('Date of birth').fill('1990-04-12');
        await page.getByLabel('Country').selectOption('FR');
        await page.getByLabel('I accept the terms of service and the privacy policy').check();
        await page.getByRole('button', { name: 'Create account', exact: true }).click();
        await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
        // The provider vouched for the email: nothing waits for a confirmation.
        expect(await page.locator('#unconfirmed').count()).toBe(0);
        await openAccount(page);
        await page.locator('#sign-ins [data-provider="other"][data-linked="true"]').waitFor();
        await closeSettings(page);

        // Signing in again with it reaches the same account, with no questions.
        await logOut(page);
        await page.getByRole('button', { name: 'Continue with Test' }).click();
        await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
        const rows = await ts.server.db.query<{ email: string }>(
          "SELECT email FROM accounts_accounts WHERE email = 'cy@example.com'",
        );
        expect(rows).toHaveLength(1);
        await page.context().close();
        expect(errors).toEqual([]);
      } finally {
        await fake.close();
      }
    },
  );
  it(
    'walks a player through every provider screen: an error, a typed email, linking, the code, a takeover, deleting, a new password',
    { timeout: 180_000 },
    async () => {
      const fake = await FakeProvider.start();
      try {
        await ts.server.settings.set('accounts', {
          emailConfirmation: 'always',
          publicUrl: client.url.replace(/\/$/, ''),
          signIn: {
            other: fake.settings(),
            discord: fake.settings('oauth2', { label: 'Discord' }),
          },
        });
        for (const slot of ['other', 'discord']) {
          await ts.server.configAdmin.setSecret(
            'accounts',
            `signIn.${slot}.clientSecret`,
            fake.clientSecret,
            'test',
          );
        }
        const page = await open();
        // On a screen, or in the Account tab while it is open (B2.19c).
        const message = (kind: 'info' | 'error', text: string) =>
          page
            .locator(`:is(#message, #settings-message)[data-kind="${kind}"]`, { hasText: text })
            .waitFor();

        // Turned down at the provider: back at the login, told so.
        fake.deny = true;
        await page.getByRole('button', { name: 'Continue with Test' }).click();
        await message('error', 'You did not finish signing in with Test.');
        await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
        fake.deny = false;

        // No email from the provider: the player types one, to confirm by its link later.
        fake.user = { sub: 'eli-1' };
        await page.getByRole('button', { name: 'Continue with Test' }).click();
        const finish = page.locator('#finish-sign-in[data-step="sign-up"]');
        await finish.getByLabel('Email').fill('eli@example.com');
        await finish.getByLabel('Date of birth').fill('1990-04-12');
        await finish.getByLabel('Country').selectOption('FR');
        await finish.getByLabel('I accept the terms of service and the privacy policy').check();
        await finish.getByRole('button', { name: 'Create account', exact: true }).click();
        await page.locator('#unconfirmed').waitFor();
        await message('info', 'We sent a link to eli@example.com to confirm it.');
        await openAccount(page);
        const account = page.locator('#settings-panel');
        await account.locator('[data-verified="false"]').waitFor();
        await account.getByRole('button', { name: 'Send the link again' }).click();
        await message('info', 'We sent the link again.');

        // Linking Discord comes back to the account, which can then drop the first sign-in,
        // but never the last way in.
        fake.user = { sub: 'eli-at-discord', email: 'eli.d@example.com', email_verified: false };
        await account.getByRole('button', { name: 'Link Discord' }).click();
        // Back from the provider, the Account tab is open again.
        await page
          .locator('#settings-panel [data-provider="discord"][data-linked="true"]')
          .waitFor();
        await message('info', 'Discord is linked to your account.');
        await page.getByRole('button', { name: 'Remove Test' }).click();
        await message('info', 'Test is no longer linked.');
        await page
          .locator('#settings-panel [data-provider="other"][data-linked="false"]')
          .waitFor();
        expect(await page.getByRole('button', { name: 'Remove Discord' }).isDisabled()).toBe(true);
        await closeSettings(page);

        // Confirmed, the account turns on an authenticator app (here through the API), and
        // the next provider sign-in asks for its code.
        await page.goto(mailed('eli@example.com', 'verify'));
        await message('info', 'Your email is confirmed.');
        const session = (await page.context().cookies()).find((c) => c.name === 'mmorpg_session')!;
        const cookie = `mmorpg_session=${session.value}`;
        const setup = await accountsApi('/totp/setup', {}, cookie);
        const code = () => totp(base32Decode(String(setup.body.secret)), Date.now());
        expect((await accountsApi('/totp/enable', { code: code() }, cookie)).status).toBe(200);
        await logOut(page);
        await page.getByRole('button', { name: 'Continue with Discord' }).click();
        const twoStep = page.locator('#finish-sign-in[data-step="two-step"]');
        await twoStep.getByLabel('Code').fill(code());
        await twoStep.getByRole('button', { name: 'Continue' }).click();
        await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });

        // No password: the deletion is confirmed by signing in with Discord again, after
        // the code.
        await page.getByRole('button', { name: 'Delete account' }).click();
        const deleting = page.locator('#delete-account');
        await deleting.getByLabel('Authenticator code').fill(code());
        await deleting.getByRole('button', { name: 'Delete with Discord' }).click();
        await message('info', 'Your account will be deleted on');
        await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached' });
        const [eli] = await ts.server.db.query<{ at: Date | null }>(
          "SELECT deletion_requested_at AS at FROM accounts_accounts WHERE email = 'eli@example.com'",
        );
        expect(eli!.at).toBeInstanceOf(Date);

        // An account that never confirmed the address the provider vouches for: the form
        // says plainly that going on takes it over.
        const squat = { email: 'fay@example.com', password: TEST_PASSWORD, ...SIGN_UP };
        expect((await accountsApi('/register', squat)).status).toBe(201);
        fake.user = { sub: 'fay-1', email: 'fay@example.com', email_verified: true };
        await page.getByRole('button', { name: 'Continue with Test' }).click();
        const claim = page.locator('#finish-sign-in[data-step="sign-up"]');
        await claim.getByText('An account with this email exists').waitFor();
        await claim.getByText('Email: fay@example.com').waitFor();
        expect(await claim.getByLabel('Email').count()).toBe(0);
        await claim.getByRole('button', { name: 'Back' }).click();

        // A forgotten password: the link's page sets a new one, and it logs in.
        const gil = { email: 'gil@example.com', password: TEST_PASSWORD, ...SIGN_UP };
        expect((await accountsApi('/register', gil)).status).toBe(201);
        const verify = new URL(mailed('gil@example.com', 'verify')).searchParams.get('token');
        expect((await accountsApi('/verify', { token: verify })).status).toBe(200);
        await page.getByLabel('Email').fill('gil@example.com');
        await page.getByRole('button', { name: 'Forgot your password?' }).click();
        await message('info', 'If that email has a confirmed account');
        await page.goto(mailed('gil@example.com', 'reset'));
        const reset = page.locator('#password-reset');
        await reset.getByLabel('New password', { exact: true }).fill('a brand new password');
        await reset.getByLabel('Repeat new password').fill('a brand new password');
        await reset.getByRole('button', { name: 'Save' }).click();
        await message('info', 'Your password is set. Log in to play.');
        await page.getByLabel('Email').fill('gil@example.com');
        await page.getByLabel('Password').fill('a brand new password');
        await page.getByRole('button', { name: 'Log in', exact: true }).click();
        await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
        await page.context().close();
        expect(errors).toEqual([]);
      } finally {
        await fake.close();
      }
    },
  );

  it(
    'asks for no confirmation in the game while mail is in log mode, and does with mail set up (B3.1f)',
    { timeout: 120_000 },
    async () => {
      await ts.server.settings.set('accounts', { emailConfirmation: 'auto' });
      try {
        const page = await open();
        await signUpForm(page, 'kay@example.com', '1990-04-12');
        await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
        expect(await page.locator('#unconfirmed').count()).toBe(0);
        expect(await page.locator('#message', { hasText: 'to confirm it' }).count()).toBe(0);
        await page.context().close();

        // Mail set up: the same sign-up is told about its link.
        const saved = await ts.server.configAdmin.save(
          'server',
          { mail: { mode: 'smtp', host: 'smtp.example.invalid', from: 'game@example.com' } },
          { by: 'account:1', revision: 0 },
        );
        expect(saved.ok).toBe(true);
        const next = await open();
        await signUpForm(next, 'lou@example.com', '1990-04-12');
        await next.locator('#message', { hasText: 'to confirm it' }).waitFor();
        await next.context().close();
      } finally {
        await ts.server.settings.set('accounts', { emailConfirmation: 'always' });
      }
    },
  );

  it(
    'trusts a browser with the code, logs in without it, lists the device and removes it (B3.1e)',
    { timeout: 120_000 },
    async () => {
      const email = 'trusty@example.com';
      expect(
        (await accountsApi('/register', { email, password: TEST_PASSWORD, ...SIGN_UP })).status,
      ).toBe(201);
      // Mail may be set up by an earlier test (no logged link): confirm from the console.
      await ts.server.executeCommand('accounts.verify', { email });
      const made = await fetch(ts.server.url('/api/accounts/login'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: TEST_PASSWORD }),
      });
      const cookie = made.headers.get('set-cookie')!.split(';')[0]!;
      const setup = await accountsApi('/totp/setup', {}, cookie);
      const code = () => totp(base32Decode(String(setup.body.secret)), Date.now());
      expect((await accountsApi('/totp/enable', { code: code() }, cookie)).status).toBe(200);

      const page = await open();
      await logIn(page, email);
      // The code is asked for, with "Trust this device".
      await page.locator('#login-code').fill(code());
      await page.getByLabel('Trust this device for 30 days').check();
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await logOut(page);

      // Back in on that browser: no code.
      await logIn(page, email);
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      expect(await page.locator('#login-code').count()).toBe(0);

      // The account settings list the device; Remove sends it back to asking.
      await openAccount(page);
      const list = page.locator('#settings-panel #trusted-devices');
      await list.getByText('(this browser)').waitFor();
      await list.getByRole('button', { name: /^Remove Chrome/ }).click();
      await list.waitFor({ state: 'detached' });
      await closeSettings(page);
      await logOut(page);
      await logIn(page, email);
      await page.locator('#login-code').waitFor();

      // Another browser is asked from the start.
      const other = await open();
      await logIn(other, email);
      await other.locator('#login-code').waitFor();
      await other.context().close();
      await page.context().close();
    },
  );
});
