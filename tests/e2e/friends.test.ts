import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startApp, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUpWithTwoStep, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B7.4's done-when in the browser: two players become friends with the window (B, the name
 * field, the other's accept button), see each other online with level and map, give a friend
 * a group and a note, whisper and invite to a party from the friend's row, and a block ends
 * the friendship. A third player who is no friend learns nothing of either. One player
 * plays on a phone and opens the window from the menu. The requests are refused and taken
 * back with their buttons, a block is undone, and the studio's Settings section changes the
 * friend list's size and a block kind, which the game's window shows at once.
 */

/** A phone held sideways. */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
let studio: { url: string; close(): Promise<void> };
let ownerCode: () => string;
const errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).ok).toBe(true);
  ownerCode = (await signUpWithTwoStep(ts, 'owner@example.com')).code;
  await ts.server.executeCommand('accounts.role', { email: 'owner@example.com', role: 'admin' });
  [browser, client, studio] = await Promise.all([
    launchBrowser(),
    startClientWeb(ts.server.url()),
    startApp('editor', ts.server.url()),
  ]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await studio?.close();
  await ts?.server.stop();
});

/** Signs up, makes a character and plays. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(client.url);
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

/** The friends the window lists: name, level text, online and the group they sit under. */
const friends = (page: Page) =>
  page.locator('#friends-window .friend-row').evaluateAll((els) =>
    els.map((el) => ({
      name: el.getAttribute('data-name'),
      level: el.querySelector('.friend-level')?.textContent,
      online: el.getAttribute('data-online'),
      group: el.closest('.friend-group')?.getAttribute('data-group'),
      note: el.querySelector('.friend-note')?.textContent ?? '',
    })),
  );

describe('friends in the browser (B7.4)', () => {
  it(
    'two players become friends, group and note each other, whisper and invite; a block ends it',
    { timeout: 300_000 },
    async () => {
      const ana = await join('ana@example.com', 'Ana');
      const bob = await join('bob@example.com', 'Bob');
      const cat = await join('cat@example.com', 'Cat', PHONE);

      // B opens the window; Ana has no friends yet and asks Bob by name.
      await ana.keyboard.press('KeyB');
      await ana.locator('#friends-window').waitFor();
      await ana.locator('#friends-none').waitFor();
      await ana.locator('#friends-name').fill('Bob');
      await ana.locator('#friends-add').click();

      // Bob opens his window with the key and finds the request.
      await bob.keyboard.press('KeyB');
      await bob.locator('#friends-window').waitFor();
      await bob.locator('.friend-asked[data-name="Ana"]').waitFor({ timeout: 15_000 });
      await ana.locator('.friend-sent[data-name="Bob"]').waitFor();
      await bob.locator('.friend-asked[data-name="Ana"] .friend-accept').click();
      for (const [page, other] of [
        [ana, 'Bob'],
        [bob, 'Ana'],
      ] as const) {
        await expect
          .poll(async () => (await friends(page)).map((f) => f.name), { timeout: 15_000 })
          .toEqual([other]);
        expect((await friends(page))[0]).toMatchObject({ level: 'Lv 1', online: 'true' });
        // Where the friend is, by the map's name.
        expect(
          (await page.locator('#friends-window .friend-map').first().textContent())?.length,
        ).toBeGreaterThan(0);
        expect(await page.locator('#friends-requests').count()).toBe(0);
      }
      expect(await ana.locator('#friends-count').textContent()).toBe('1 of 20');

      // A group and a note, kept on Ana's side only.
      await ana.locator('.friend-row[data-name="Bob"] .friend-edit').click();
      await ana.locator('.friend-group-input').fill('Hunting crew');
      await ana.locator('.friend-note-input').fill('Owes me a potion');
      await ana.locator('.friend-save').click();
      await expect
        .poll(async () => (await friends(ana))[0], { timeout: 15_000 })
        .toMatchObject({ group: 'Hunting crew', note: 'Owes me a potion' });
      expect((await friends(bob))[0]).toMatchObject({ group: '', note: '' });
      await ana.waitForTimeout(300);
      await writeFile(resolve(dir, 'friends.png'), await ana.screenshot());

      // The whisper button starts a whisper in the chat input.
      await ana.locator('.friend-row[data-name="Bob"] .friend-whisper').click();
      expect(await ana.locator('#chat-input').inputValue()).toBe('/w Bob ');
      await ana.locator('#chat-input').fill('/w Bob hello friend');
      await ana.locator('#chat-input').press('Enter');
      await bob.locator('#chat-lines').getByText('hello friend').waitFor({ timeout: 15_000 });

      // The invite button sends a party invite.
      await ana.locator('.friend-row[data-name="Bob"] .friend-invite').click();
      await bob.locator('#party-invite').waitFor({ timeout: 15_000 });
      await bob.locator('#party-decline').click();

      // Cat is no friend: she asks Ana, who sees a name and nothing else.
      // Cat plays on a phone and opens the window from the menu.
      await cat.locator('#menu-button').tap();
      await cat.locator('#menu-friends').tap();
      await cat.locator('#friends-window').waitFor();
      await cat.locator('#friends-name').fill('Ana');
      await cat.locator('#friends-add').click();
      await ana.locator('.friend-asked[data-name="Cat"]').waitFor({ timeout: 15_000 });
      expect(await ana.locator('.friend-asked[data-name="Cat"]').textContent()).not.toMatch(
        /Lv|Online/,
      );
      expect(await cat.locator('#friends-window .friend-row').count()).toBe(0);

      // Ana turns Cat's request down; Cat's window drops it. Ana asks Cat and takes it back.
      await ana.locator('.friend-asked[data-name="Cat"] .friend-refuse').click();
      await ana.locator('.friend-asked[data-name="Cat"]').waitFor({ state: 'detached' });
      await cat.locator('.friend-sent[data-name="Ana"]').waitFor({ state: 'detached' });
      await ana.locator('#friends-name').fill('Cat');
      await ana.locator('#friends-add').click();
      await ana.locator('.friend-sent[data-name="Cat"]').waitFor({ timeout: 15_000 });
      await cat.locator('.friend-asked[data-name="Ana"]').waitFor({ timeout: 15_000 });
      await ana.locator('.friend-sent[data-name="Cat"] .friend-cancel').click();
      await ana.locator('.friend-sent[data-name="Cat"]').waitFor({ state: 'detached' });
      await cat.locator('.friend-asked[data-name="Ana"]').waitFor({ state: 'detached' });

      // Bob leaves the world: Ana sees him away.
      await bob.close();
      await expect
        .poll(async () => (await friends(ana))[0]?.online, { timeout: 20_000 })
        .toBe('false');
      expect(await ana.locator('#friends-window .friend-map').count()).toBe(0);

      // The studio's Settings section changes the size of the list and a block kind; the
      // game's window shows it at once.
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      page.on('pageerror', (e) => errors.push(`studio: ${e.message}`));
      await page.goto(studio.url);
      await page.getByLabel('Email').fill('owner@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByLabel('Authenticator code').fill(ownerCode());
      await page.getByRole('button', { name: 'Log in' }).click();
      await page.getByRole('button', { name: 'Log out' }).waitFor();
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page
        .getByRole('navigation', { name: 'Settings groups' })
        .getByRole('button', { name: 'friends', exact: true })
        .click();
      const form = page.getByRole('region', { name: 'friends settings' });
      expect(await form.getByLabel('maxFriends', { exact: true }).inputValue()).toBe('20');
      await form.getByLabel('maxFriends', { exact: true }).fill('5');
      const kinds = form.locator('[id="field-blockKinds"] .list-item');
      expect(await kinds.count()).toBe(6);
      await kinds.last().getByRole('button', { name: 'Remove' }).click();
      await form.getByRole('button', { name: 'Save friends' }).click();
      await form.getByRole('status').filter({ hasText: 'Saved. In effect now.' }).waitFor();
      await expect
        .poll(async () => ana.locator('#friends-count').textContent(), { timeout: 15_000 })
        .toBe('1 of 5');
      const saved = await ts.server.configAdmin.group('friends');
      expect((saved!.value as { blockKinds: string[] }).blockKinds).toEqual([
        'whisper',
        'party.invite',
        'trade',
        'mail',
        'guild.invite',
      ]);
      await page.close();

      // Ana blocks Bob: the friendship ends and he is on her block list.
      await ana.locator('#friends-block-name').fill('Bob');
      await ana.locator('#friends-block').click();
      await ana.locator('.friend-blocked[data-name="Bob"]').waitFor({ timeout: 15_000 });
      await expect.poll(async () => (await friends(ana)).length, { timeout: 15_000 }).toBe(0);
      // She changes her mind: unblocking takes him off the list.
      await ana.locator('.friend-blocked[data-name="Bob"] .friend-unblock').click();
      await ana.locator('.friend-blocked[data-name="Bob"]').waitFor({ state: 'detached' });
      expect(errors).toEqual([]);
    },
  );
});
