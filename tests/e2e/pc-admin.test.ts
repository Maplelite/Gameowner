import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { base32Decode, totp } from '@mmorpg/module-accounts';
import { launchBrowser } from '../support/browser.js';
import { resetDatabase, TEST_DATABASE_URL } from '../support/db.js';
import { TEST_PASSWORD } from '../support/accounts.js';
import { freePort, readDockerfile, sh, startLikeImage, type Started } from '../support/image.js';

/**
 * The owner's own PC (docs/host-on-pc.md, "Become the admin"): the game as
 * docker-compose.pc.yml starts it, STAFF_EMAIL in .env, the owner signs up in the game with
 * that email, never needs a confirmation link (mail is in log mode), sets up two-step sign-in in the editor
 * and logs in again with the code: the editor shows the admin role, with no console command.
 * Then an update: the game starts again on the same database and nothing is lost.
 */

const SECRETS_KEY = randomBytes(32).toString('base64');
let browser: Browser;
const running: Started[] = [];

beforeAll(async () => {
  // pnpm test:release has built both already (TEST_RELEASE_BUILT); the image's builds are the same.
  if (!process.env.TEST_RELEASE_BUILT) for (const step of readDockerfile().builds) await sh(step);
  browser = await launchBrowser();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  for (const s of running) await s.stop();
});

/** What docker-compose.pc.yml gives the game container (the file is checked below). */
const start = async (staffEmail: string): Promise<Started> => {
  const port = await freePort();
  const s = await startLikeImage({
    DATABASE_URL: TEST_DATABASE_URL,
    SECRETS_KEY,
    PORT: String(port),
    GAME_WORLD: 'opening',
    DEMO_WORLD: '0',
    STAFF_EMAIL: staffEmail,
    PUBLIC_URL: 'http://localhost:8080',
  });
  running.push(s);
  return s;
};

async function signUp(url: string, email: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 800, height: 480 } });
  const page = await context.newPage();
  await page.goto(url);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  return page;
}

describe('the owner becomes the admin on their own PC', () => {
  it('the compose file passes STAFF_EMAIL to the game', () => {
    const compose = readFileSync(
      resolve(import.meta.dirname, '../../docker-compose.pc.yml'),
      'utf8',
    );
    expect(compose).toMatch(/^\s+STAFF_EMAIL: \$\{STAFF_EMAIL:-\}$/m);
  });

  it(
    'signs up with STAFF_EMAIL, with no link to open, sets up two-step sign-in, and the editor says admin',
    { timeout: 240_000 },
    async () => {
      await resetDatabase();
      // Typed in another case than the .env file has it, and with the space a text editor leaves.
      const typed = 'Owner@Example.com';
      const s = await start(' owner@EXAMPLE.com \r');
      const game = await signUp(s.url, typed);
      await expect
        .poll(() => s.records().filter((r) => r.msg === 'STAFF_EMAIL has the admin role').length, {
          timeout: 20_000,
        })
        .toBe(1);

      // Mail is in log mode: there is no confirmation link to open (B3.1f).
      expect(await game.getByText('to confirm it.').count()).toBe(0);
      await game.context().close();

      // The owner changes PUBLIC_URL in .env and starts only the game again (step 5): the
      // role and the account are still there.
      await s.stop();
      running.splice(running.indexOf(s), 1);
      const again = await start('owner@example.com');

      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await context.newPage();
      const logIn = async (code?: () => string) => {
        await page.getByLabel('Email').fill(typed);
        await page.getByLabel('Password').fill(TEST_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        if (code) {
          await page.getByLabel('Authenticator code').fill(code());
          await page.getByRole('button', { name: 'Log in' }).click();
        }
        await page.getByRole('button', { name: 'Log out' }).first().waitFor();
      };
      await page.goto(`${again.url}editor`);
      await logIn();
      // The held-back screen offers the setup itself (B3.1f).
      const twoStep = page.getByRole('region', { name: 'Two-step sign-in' });
      await twoStep.getByRole('button', { name: 'Set up two-step sign-in' }).click();
      const key = (await twoStep.getByLabel('Authenticator key').textContent())!;
      const code = () => totp(base32Decode(key), Date.now());
      await twoStep.getByLabel('Code from the app').fill(code());
      await twoStep.getByRole('button', { name: 'Turn on' }).click();
      await twoStep.getByText('Two-step sign-in is on for your account').waitFor();
      await twoStep.getByRole('button', { name: 'Log out' }).click();
      await logIn(code);
      // Who is signed in, at the foot of the sidebar: the email, then the roles.
      // Who is signed in, in the menu bar: the email, then the roles.
      await page
        .locator('.menubar .who', { hasText: `owner@example.com · admin` })
        .waitFor({ timeout: 15_000 });
      await context.close();
      expect(await again.stop()).toBe(0);
      running.splice(running.indexOf(again), 1);
    },
  );
});
