import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * B7.3's done-when in the browser: two players on a computer talk in map chat (Enter to
 * type, Enter to send) and the line shows in the other's chat box with a bubble over the
 * speaker's head; typing movement keys in the box does not move the character; clicking
 * the speaker's name starts a whisper, which reaches only that player. A third player on a
 * phone opens the chat window with the Chat button, sees the recent lines, and talks back
 * with a bubble over their own head on the others' screens.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer(await loadEnabledModules(sources, enabled), { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  expect((await ts.server.content.publish({ author: 'test' })).ok).toBe(true);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

/** A phone held sideways (owner, phone-orientation). */
const PHONE: BrowserContextOptions = {
  viewport: { width: 844, height: 390 },
  isMobile: true,
  hasTouch: true,
};

/** Signs up, makes a character and plays; on a touch screen every button is tapped. */
async function join(
  email: string,
  name: string,
  options: BrowserContextOptions = { viewport: { width: 1280, height: 720 } },
): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  const press = (l: Locator) => (options.hasTouch ? l.tap() : l.click());
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await press(page.getByRole('button', { name: 'New here? Create an account' }));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await press(page.getByLabel('I accept the terms of service and the privacy policy'));
  await press(page.getByRole('button', { name: 'Create account', exact: true }));
  await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
  await page.locator('.slot-empty').first().click();
  await page.getByLabel('New character name').fill(name);
  await press(page.getByRole('button', { name: 'Create', exact: true }));
  const row = page.locator(`.character[data-name="${name}"]`);
  await row.waitFor();
  await press(row.getByRole('button', { name: 'Play' }));
  await page.locator(`#world[data-character="${name}"]`).waitFor({ timeout: 30_000 });
  return page;
}

type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      chat: { bubbles: { texts(): Record<number, string> } };
      net?: {
        you: number | undefined;
        self(): { x: number; y: number; z: number } | undefined;
        remote(id: number): { x: number; y: number; z: number } | undefined;
      };
    };
  };
};

/** The player's own entity and where it stands, as its page has it. */
const self = (page: Page) =>
  page.evaluate(() => {
    const net = (globalThis as unknown as Debug).mmorpgDebug.world.net!;
    const at = net.self()!;
    return { entity: net.you!, x: at.x, y: at.y };
  });

/** The bubbles a page shows: each speaker's entity and text. */
const bubbles = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.chat.bubbles.texts());

/** Where on the page an entity's head is drawn. */
const headOf = (page: Page, entity: number) =>
  page.evaluate((id) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const at = world.net!.remote(id) ?? world.net!.self()!;
    // The bubble's bottom sits 64 map pixels over the feet (BUBBLE_HEIGHT).
    const ndc = stage.view.project(at, at.z + 64);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  }, entity);

/** The id of what has the page's focus ('' for none). */
const focused = (page: Page) => page.evaluate<string>("document.activeElement?.id ?? ''");

/** The chat box's lines on a page, as shown. */
const lines = (page: Page) => page.locator('#chat-lines .chat-line').allTextContents();

describe('chat in the browser (B7.3)', () => {
  it(
    'two players talk in map chat with a bubble, whisper by a clicked name, and a phone player chats from the Chat button',
    { timeout: 240_000 },
    async () => {
      const ana = await join('ana@example.com', 'Ana');
      const bob = await join('bob@example.com', 'Bob');
      await ana.locator('#chat').waitFor();
      await bob.locator('#chat').waitFor();
      // Beside the world bar on a wide window, above it on a narrow one: never over its
      // buttons (the portal, Leave).
      const apart = async () => {
        const [c, w] = await Promise.all([
          ana.locator('#chat').boundingBox(),
          ana.locator('#world').boundingBox(),
        ]);
        return c!.y + c!.height <= w!.y || c!.x + c!.width <= w!.x;
      };
      expect(await apart()).toBe(true);
      await ana.setViewportSize({ width: 640, height: 360 });
      await expect.poll(apart).toBe(true);
      await ana.setViewportSize({ width: 1280, height: 720 });
      await expect.poll(apart).toBe(true);
      const before = await self(ana);

      // Enter starts typing; movement keys typed there are text, not walking.
      await ana.keyboard.press('Enter');
      await expect.poll(() => focused(ana)).toBe('chat-input');
      await ana.keyboard.type('wasd hello Bob');
      await ana.waitForTimeout(400);
      const after = await self(ana);
      expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.5);
      await ana.keyboard.press('Enter');
      // Sent, and the keys are the game's again.
      await expect.poll(() => focused(ana)).not.toBe('chat-input');
      await expect.poll(() => lines(bob), { timeout: 10_000 }).toContain('Ana: wasd hello Bob');
      expect(await lines(ana)).toContain('Ana: wasd hello Bob');

      // The bubble over Ana's head on Bob's screen, in the game's font, near her head.
      await expect
        .poll(async () => (await bubbles(bob))[before.entity], { timeout: 10_000 })
        .toBe('wasd hello Bob');
      const bubble = bob.locator(`#chat-bubbles .bubble[data-entity="${before.entity}"]`);
      await bubble.waitFor({ state: 'visible' });
      const box = (await bubble.boundingBox())!;
      const head = await headOf(bob, before.entity);
      expect(Math.abs(box.x + box.width / 2 - head.x)).toBeLessThan(4);
      expect(Math.abs(box.y + box.height - head.y)).toBeLessThan(4);
      await bob.waitForTimeout(300);
      await writeFile(resolve(dir, 'chat-bubble.png'), await bob.screenshot());

      // Walking keys work again once the line went.
      await ana.keyboard.down('KeyD');
      await expect
        .poll(async () => (await self(ana)).x - before.x, { timeout: 10_000 })
        .toBeGreaterThan(8);
      await ana.keyboard.up('KeyD');

      // Bob clicks Ana's name: a whisper to her, which only she gets.
      const cat = await join('cat@example.com', 'Cat', PHONE);
      await bob.locator('#chat-lines .chat-name[data-name="Ana"]').first().click();
      await expect.poll(() => bob.locator('#chat-input').inputValue()).toBe('/w Ana ');
      await expect.poll(() => focused(bob)).toBe('chat-input');
      await bob.keyboard.type('psst, only you');
      await bob.keyboard.press('Enter');
      await expect
        .poll(() => lines(ana), { timeout: 10_000 })
        .toContain('From Bob: psst, only you');
      await expect.poll(() => lines(bob), { timeout: 10_000 }).toContain('To Ana: psst, only you');

      // The phone: the Chat button opens the chat window, with the recent map lines.
      const chatButton = cat.locator('#touch-chat');
      await chatButton.waitFor();
      await chatButton.tap();
      const window = cat.locator('#chat-window');
      await window.waitFor();
      await expect.poll(() => lines(cat), { timeout: 10_000 }).toContain('Ana: wasd hello Bob');
      expect((await lines(cat)).join(' ')).not.toContain('psst');
      // The window fits the phone's screen.
      const shown = (await window.boundingBox())!;
      expect(shown.x).toBeGreaterThanOrEqual(0);
      expect(shown.x + shown.width).toBeLessThanOrEqual(844);
      expect(shown.y + shown.height).toBeLessThanOrEqual(390);
      await cat.locator('#chat-input').tap();
      await cat.locator('#chat-input').fill('hi from my phone');
      await cat.locator('#chat-send').tap();
      await expect.poll(() => lines(ana), { timeout: 10_000 }).toContain('Cat: hi from my phone');
      const catEntity = (await self(cat)).entity;
      await expect
        .poll(async () => (await bubbles(ana))[catEntity], { timeout: 10_000 })
        .toBe('hi from my phone');
      await cat.waitForTimeout(300);
      await writeFile(resolve(dir, 'chat-phone.png'), await cat.screenshot());
      // Closed, it counts what comes meanwhile.
      await cat.locator('#chat-close').tap();
      await bob.locator('#chat-input').focus();
      await bob.keyboard.type('welcome, Cat');
      await bob.keyboard.press('Enter');
      await expect
        .poll(() => chatButton.getAttribute('data-unread'), { timeout: 10_000 })
        .toBe('1');
      expect(errors).toEqual([]);
    },
  );
});
