import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  // The game as `pnpm dev` runs it: every module in modules.json, ticking on its own.
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  // A new game: the seeds give it the starter field and a starting kit (pnpm db:seed).
  expect(await ts.server.seed()).toEqual(expect.arrayContaining(['core-world', 'characters']));
  expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** One player in their own browser context: sign up, create, play (B3.1c: play first). */
async function join(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 800, height: 480 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });

  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  // B3.2b: the neutral age question and the consent step.
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  // Straight to the characters. Mail is not set up (log mode), so no confirmation is asked
  // and no notice says a link was sent (B3.1f).
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().waitFor();
  expect(await page.locator('#message', { hasText: 'We sent a link' }).count()).toBe(0);
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await row.getByRole('button', { name: 'Play' }).click();
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

/** Positions from the page's movement client (the dev build's debug handle). */
const view = (page: Page) =>
  page.evaluate(() => {
    const net = (
      globalThis as unknown as {
        mmorpgDebug: {
          world: {
            net?: {
              you?: number;
              entities(): number[];
              self(): { x: number; y: number } | undefined;
              remote(id: number): { x: number; y: number } | undefined;
            };
          };
        };
      }
    ).mmorpgDebug.world.net!;
    const others = net.entities().filter((e) => e !== net.you);
    return {
      you: net.you!,
      self: net.self()!,
      others: Object.fromEntries(others.map((e) => [e, net.remote(e)!])),
    };
  });

describe('M3 acceptance (B3.12)', () => {
  it(
    'two browsers log in, create characters and see each other walk',
    { timeout: 180_000 },
    async () => {
      const a = await join('ana@example.com', 'Anika');
      const b = await join('bo@example.com', 'Bowen');
      await a.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });
      await b.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });

      const before = await view(a);
      const seenBefore = (await view(b)).others[before.you]!;
      expect(seenBefore.x).toBeCloseTo(before.self.x, 0);

      // Anika walks east two tiles; Bowen's screen shows her moving. Input is per frame, so
      // the walk waits on the distance, not on a time (slow frames under load cover less).
      await a.keyboard.down('KeyD');
      await expect
        .poll(async () => (await view(a)).self.x - before.self.x, { timeout: 15_000 })
        .toBeGreaterThan(64);
      await a.keyboard.up('KeyD');

      // Once she stops, both screens agree where she is.
      let after = await view(a);
      await expect
        .poll(
          async () => {
            after = await view(a);
            return Math.abs((await view(b)).others[before.you]!.x - after.self.x);
          },
          { timeout: 10_000 },
        )
        .toBeLessThan(1);
      expect(Math.abs(after.self.y - before.self.y)).toBeLessThan(2);
      const seenAfter = (await view(b)).others[before.you]!;
      expect(seenAfter.x - seenBefore.x).toBeGreaterThan(60);

      const dir = resolve(root, 'tests/.tmp');
      await mkdir(dir, { recursive: true });
      await writeFile(resolve(dir, 'm3-anika.png'), await a.screenshot());
      await writeFile(resolve(dir, 'm3-bowen.png'), await b.screenshot());
      expect(errors).toEqual([]);

      // Leaving returns to the character list; the other player sees them go.
      // Exit is in the settings window.
      await a.locator('#settings-button').click();
      await a.locator('#settings-tab-account').click();
      await a.locator('#settings-switch-character').click();
      await a.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await b.locator('#world[data-others="0"]').waitFor({ timeout: 20_000 });
    },
  );
});
