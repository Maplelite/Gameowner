import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import { resourceDefs, statDefs } from '@mmorpg/module-characters';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The selection oval in the browser (B5.5): a click on another player opens the player menu
 * and picks no target (B7.6b); once the server selects the player, the oval
 * is drawn under it in the friend colour, the ring style switch applies at once, and the
 * clear key drops the target. The server decides; the page only asks and draws.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

const probe = defineModule({
  manifest: {
    id: 'targeting-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { targeting: '^0.1.0', 'core-world': '^0.1.0' },
  },
  start() {},
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  expect(await ts.server.seed()).toEqual(expect.arrayContaining(['core-world', 'characters']));
  // HP makes players combatants, which targets are (the seed has none yet).
  const a = { author: 'test' };
  await ts.server.content.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 100 }),
    a,
  );
  await ts.server.content.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }),
    a,
  );
  expect((await ts.server.content.publish(a)).issues).toEqual([]);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

async function join(email: string, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 800, height: 480 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${client.url}`);
  await page.locator('#game[data-screen="login"]').waitFor({ state: 'attached', timeout: 60_000 });
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEST_PASSWORD);
  await page.getByLabel('Date of birth').fill('1990-04-12');
  await page.getByLabel('Country').selectOption('US');
  await page.getByLabel('I accept the terms of service and the privacy policy').check();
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

type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      net?: {
        you?: number;
        entities(): number[];
        self(): { x: number; y: number; z: number } | undefined;
        remote(id: number): { x: number; y: number; z: number } | undefined;
      };
      target?: {
        target: number;
        relation: string;
        color: number;
        answers: number;
        tapped: number | undefined;
        ring: { visible: boolean; style: string; at: { x: number; y: number } };
      };
    };
  };
};

/** Where on the page another player's body is drawn, its entity, and its feet on the map. */
const other = (page: Page) =>
  page.evaluate(() => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const net = world.net!;
    const id = net.entities().find((e) => e !== net.you)!;
    const at = net.remote(id)!;
    // The chest of a standing sprite, about 24 pixels above its feet.
    const ndc = stage.view.project(at, at.z + 24);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      id,
      feet: { x: at.x, y: at.y },
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  });

/** Another player once it is drawn standing still (two looks 150 ms apart agree). */
async function settled(page: Page) {
  let last = await other(page);
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(150);
        const now = await other(page);
        const still = Math.hypot(now.feet.x - last.feet.x, now.feet.y - last.feet.y) < 0.01;
        last = now;
        return still;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  return last;
}

const target = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.target ?? null);

const own = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.net!.self()!);

describe('targeting in the browser (B5.5)', () => {
  it(
    'a click on a player selects them, a second click opens the menu; a selected player gets the oval in the friend colour, in the chosen ring style; no target panel unless switched on; a click on the ground or the clear key drops it',
    { timeout: 180_000 },
    async () => {
      const a = await join('ana@example.com', 'Anika');
      const b = await join('bo@example.com', 'Bowen');
      await a.locator('#world[data-others="1"]').waitFor({ timeout: 20_000 });
      // Bowen walks east, away from where they both started.
      const start = await own(b);
      await b.keyboard.down('KeyD');
      await expect
        .poll(async () => (await own(b)).x - start.x, { timeout: 15_000 })
        .toBeGreaterThan(96);
      await b.keyboard.up('KeyD');

      expect(await target(a)).toMatchObject({ target: 0, ring: { visible: false } });
      const bowen = await settled(a);
      // A click on a player selects them (B5.5b): the ring shows, no menu opens; a second
      // click on the selected player opens the player menu.
      await a.mouse.click(bowen.x, bowen.y);
      await expect.poll(async () => (await target(a))?.target, { timeout: 10_000 }).toBe(bowen.id);
      expect(await a.locator('#player-menu').count()).toBe(0);
      await a.mouse.click(bowen.x, bowen.y);
      await a.locator('#player-menu').waitFor({ timeout: 10_000 });
      await a.keyboard.press('Escape');
      await a.locator('#player-menu').waitFor({ state: 'detached' });
      // Players are friends until PvP (B8.2): green, the game's colour for friends.
      expect(await target(a)).toMatchObject({
        relation: 'friendly',
        color: 0x46a758,
        tapped: bowen.id,
        ring: { visible: true, style: 'standard' },
      });
      // No target panel on a computer either (owner, 14 November: the target's own name and
      // HP bar show). A game that switches it on gets it, edged in the friend colour (B5.9),
      // in its slot at the top, above the screen's middle.
      const panel = a.locator('#target-panel');
      expect(await panel.count()).toBe(0);
      await ts.server.settings.set('targeting', { targetPanel: true });
      await a.keyboard.press('Backquote');
      await expect.poll(async () => (await target(a))?.target, { timeout: 10_000 }).toBe(0);
      await a.mouse.click(bowen.x, bowen.y);
      await expect.poll(() => panel.getAttribute('data-target')).toBe(String(bowen.id));
      expect(await panel.getAttribute('data-relation')).toBe('friendly');
      const place = (await panel.boundingBox())!;
      expect(place.y + place.height).toBeLessThan(480 / 2);
      expect(await a.locator('#player-menu').count()).toBe(0);
      // The oval lies under Bowen's feet, where his body is drawn, not under Anika.
      await expect
        .poll(async () => {
          const ring = (await target(a))!.ring.at;
          return Math.hypot(ring.x - bowen.feet.x, ring.y - bowen.feet.y);
        })
        .toBeLessThan(1);
      const mine = await own(a);
      const ring = (await target(a))!.ring.at;
      expect(Math.hypot(ring.x - mine.x, ring.y - mine.y)).toBeGreaterThan(90);

      // The colour-blind style applies at once, from the settings window's Comfort group.
      await a.locator('#settings-button').click();
      await a.locator('#settings-tab-gameplay').click();
      await a.getByRole('radio', { name: 'Shapes', exact: true }).check();
      await expect
        .poll(async () => (await target(a))?.ring.style, { timeout: 5000 })
        .toBe('patterns');
      expect(await a.evaluate(() => localStorage.getItem('mmorpg:comfort.target_rings'))).toBe(
        'patterns',
      );
      await a.getByRole('radio', { name: 'Shapes, high contrast', exact: true }).check();
      await expect
        .poll(async () => (await target(a))?.ring.style, { timeout: 5000 })
        .toBe('high-contrast');
      await a.locator('#settings-button').click();

      // A click where there is no target (empty ground) asks for 0 and clears the target
      // (owner, 14 November). The clear key drops it too.
      const before = (await target(a))!.answers;
      await a.mouse.click(bowen.x, Math.max(10, bowen.y - 150));
      await expect
        .poll(async () => (await target(a))!.answers, { timeout: 10_000 })
        .toBe(before + 1);
      expect(await target(a)).toMatchObject({ target: 0, tapped: 0 });
      await expect
        .poll(async () => (await target(a))?.ring.visible, { timeout: 10_000 })
        .toBe(false);
      await panel.waitFor({ state: 'detached' });
      await a.mouse.click(bowen.x, bowen.y);
      await expect.poll(async () => (await target(a))?.target, { timeout: 10_000 }).toBe(bowen.id);
      await a.keyboard.press('Backquote');
      await expect
        .poll(async () => (await target(a))?.ring.visible, { timeout: 10_000 })
        .toBe(false);
      expect((await target(a))?.target).toBe(0);
      await ts.server.settings.set('targeting', {});
      expect(errors).toEqual([]);
    },
  );
});
