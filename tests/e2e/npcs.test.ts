import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { MovementApi } from '@mmorpg/module-movement';
import type { NpcsApi } from '@mmorpg/module-npcs';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.6's done-when in the browser: NPCs made with the editor's routes stand on the start map,
 * one idle-walks inside its area; each is drawn (a paper doll like a player, a whole LPC
 * sheet like a monster) with a yellow name tag and its marker over the head; the context key
 * speaks to the NPC when it is nearer than the portal the player stands in, and a click (a
 * tap on a phone) speaks too; the NPC turns to the player; the greeting shows in the
 * dialogue box with the NPC's own sprite drawn larger beside it, page by page, and the
 * storage keeper's Storage button opens storage. On a phone the box fits the screen.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let npcs: NpcsApi;
let movement: MovementApi;
/** Where new characters start. */
let start: { map: number; x: number; y: number };

const KEEPER = 1;
const WANDERER = 2;
const KEEPER_LOOK = [
  'body=lpc.male.body@body.olive',
  'head=lpc.male.heads_human_male@body.olive',
  'hair_front=lpc.male.hair_plain@hair.blonde',
  'torso=lpc.male.torso_clothes_longsleeve@cloth.purple',
  'legs=lpc.male.legs_pants@cloth.brown',
  'feet=lpc.male.feet_shoes_basic@cloth.leather',
].join(' ');

const probe = defineModule({
  manifest: {
    id: 'npcs-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { npcs: '^0.1.0', movement: '^0.1.0' },
  },
  start(c) {
    npcs = c.modules.api<NpcsApi>('npcs')!;
    movement = c.modules.api<MovementApi>('movement')!;
  },
});

/** A designer and publisher calling the editor's routes, as the editor's forms do. */
async function editor() {
  const cookie = await signUp(ts, 'dee@example.com');
  for (const role of ['designer', 'publisher']) {
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role });
  }
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(ts.server.url(`/api/editor${path}`), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBe(200);
    return JSON.parse(text) as Record<string, unknown>;
  };
}

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  const call = await editor();
  const save = (type: string, key: string | number, row: Record<string, unknown>) =>
    call('PUT', `/content/${type}/${encodeURIComponent(String(key))}`, { row, revision: 0 });
  const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
    row: { map_id: number; x: number; y: number };
  };
  start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('npc.keeper.name', 'Mira');
  await text('npc.keeper.greeting', 'Welcome, traveller.\n\nI keep things safe for a small fee.');
  await text('npc.slime.name', 'Blob');
  await text('npc.slime.greeting', 'Blub.');
  // The storage keeper, dressed like a player, and a slime that wanders.
  await save('npcs.npc', KEEPER, {
    id: KEEPER,
    name: 'npc.keeper.name',
    sprite: KEEPER_LOOK,
    greeting: 'npc.keeper.greeting',
    roles: [{ role: 'storage', params: {} }],
    marker: 'talk',
  });
  await save('npcs.npc', WANDERER, {
    id: WANDERER,
    name: 'npc.slime.name',
    sprite: 'sheet:slime',
    greeting: 'npc.slime.greeting',
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  // The keeper stands right of the start facing down; the slime wanders south-west of it.
  await save('npcs.placement', 1, {
    id: 1,
    npc: KEEPER,
    map: start.map,
    x: start.x + 40,
    y: start.y,
    facing: 'down',
  });
  await save('npcs.placement', 2, {
    id: 2,
    npc: WANDERER,
    map: start.map,
    x: start.x - 120,
    y: start.y + 90,
    wander_radius: 40,
    movement: 'wander',
  });
  // A portal the player starts in: its middle is farther than the keeper.
  await save('core-world.portal', 900, {
    id: 900,
    map: start.map,
    x: start.x - 60,
    y: start.y,
    radius: 80,
    target_map: start.map,
    target_x: start.x,
    target_y: start.y + 200,
  });
  expect(await call('POST', '/publish', { note: 'npcs' })).toMatchObject({ ok: true });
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

type Shown = { entity: number; npc: number; name: string; marker: string; tag: string };
type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      npcs: { shown(): Shown[]; counts: { talks: number; dialogues: number } };
      drawnBodies(): Record<number, { kind: string }>;
      net?: {
        self(): { x: number; y: number; z: number } | undefined;
        remote(id: number): { x: number; y: number; z: number } | undefined;
      };
    };
  };
};

const shown = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.npcs.shown());

/** The entity of an NPC id as the page knows it. */
async function entityOf(page: Page, npc: number): Promise<number> {
  await expect
    .poll(async () => (await shown(page)).some((s) => s.npc === npc), { timeout: 20_000 })
    .toBe(true);
  return (await shown(page)).find((s) => s.npc === npc)!.entity;
}

/** Where on the page an entity's body is drawn (its chest), and its feet on the map. */
const screenOf = (page: Page, entity: number) =>
  page.evaluate((id) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const at = world.net!.remote(id)!;
    const ndc = stage.view.project(at, at.z + 24);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      feet: { x: at.x, y: at.y },
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  }, entity);

/** The portrait's own pixels: how many are not see-through, its size and its size shown. */
const portraitPixels = (page: Page) =>
  page.evaluate<{ n: number; width: number; shownWidth: number }>(`(() => {
    const c = document.querySelector('#dialogue-portrait');
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
    return { n, width: c.width, shownWidth: c.getBoundingClientRect().width };
  })()`);

describe('NPCs in the browser (B6.6)', () => {
  it(
    'stand, wander, wear yellow tags and markers, and talk by the context key and a click, with the portrait and the Storage button',
    { timeout: 240_000 },
    async () => {
      const page = await join('ana@example.com', 'Ana');
      const keeper = await entityOf(page, KEEPER);
      const slime = await entityOf(page, WANDERER);
      // Drawn: the keeper as a paper doll, the slime from its whole LPC sheet.
      await expect
        .poll(
          async () => {
            const bodies = await page.evaluate(() =>
              (globalThis as unknown as Debug).mmorpgDebug.world.drawnBodies(),
            );
            return [bodies[keeper]?.kind, bodies[slime]?.kind];
          },
          { timeout: 20_000 },
        )
        .toEqual(['doll', 'sheet']);
      // NPCs are not players nearby.
      expect(await page.locator('#world').getAttribute('data-others')).toBe('0');
      // Name tags in the NPCs' yellow, and the keeper's speech marker over its head.
      await expect
        .poll(async () => (await shown(page)).map((s) => [s.tag, s.marker]))
        .toEqual(
          expect.arrayContaining([
            ['Mira', 'talk'],
            ['Blob', ''],
          ]),
        );
      const color = await page.evaluate<string>(
        `getComputedStyle([...document.querySelectorAll('#npc-tags .overhead span')].find((e) => e.textContent === 'Mira')).color`,
      );
      expect(color).toBe('rgb(255, 228, 92)');
      await page.locator('#npc-tags .marker[data-marker="talk"]').waitFor();

      // The slime idle-walks, never out of its area (40 pixels around its spot).
      const home = { x: start.x - 120, y: start.y + 90 };
      const places = new Set<string>();
      let farthest = 0;
      for (let i = 0; i < 40; i++) {
        const p = await screenOf(page, slime);
        places.add(`${Math.round(p.feet.x)},${Math.round(p.feet.y)}`);
        farthest = Math.max(farthest, Math.hypot(p.feet.x - home.x, p.feet.y - home.y));
        await page.waitForTimeout(250);
      }
      expect(places.size).toBeGreaterThan(2);
      expect(farthest).toBeLessThanOrEqual(40 + 1);

      // The player stands in the portal, but the keeper is nearer: the context key talks.
      await page.locator('#npc-talk').waitFor();
      expect(await page.locator('#npc-talk').textContent()).toBe('Talk to Mira (E)');
      await page.keyboard.press('KeyE');
      const box = page.locator('#dialogue');
      await box.waitFor({ timeout: 10_000 });
      expect(await page.locator('#world').getAttribute('data-map')).toBe(String(start.map));
      expect(await page.locator('#dialogue-name').textContent()).toBe('Mira');
      expect(await page.locator('#dialogue-text').textContent()).toBe('Welcome, traveller.');
      // It turned to the player, who stands to its left.
      expect(movement.mover(keeper)!.facing).toBe(1);
      const ana = (
        await ts.server.db.query<{ id: number }>("SELECT id FROM characters WHERE name = 'Ana'")
      )[0]!.id;
      expect(npcs.talkingTo(ana)?.entity).toBe(keeper);
      // Its own sprite, drawn larger beside the text.
      await page.locator('#dialogue-portrait[data-drawn="1"]').waitFor({ timeout: 10_000 });
      const portrait = await portraitPixels(page);
      expect(portrait.n).toBeGreaterThan(200);
      expect(portrait.shownWidth).toBeGreaterThanOrEqual(portrait.width * 2);
      await page.waitForTimeout(300);
      await writeFile(resolve(dir, 'npc-dialogue.png'), await page.screenshot());
      // The key reads on: the second page, with the Storage button.
      await page.keyboard.press('KeyE');
      await expect
        .poll(() => page.locator('#dialogue-text').textContent())
        .toBe('I keep things safe for a small fee.');
      const storageButton = page.locator('.dialogue-choice[data-choice="role:storage"]');
      expect(await storageButton.textContent()).toBe('Storage');
      // Escape closes it; nothing opened.
      await page.keyboard.press('Escape');
      await box.waitFor({ state: 'detached' });
      expect(await page.locator('#inventory-storage').count()).toBe(0);

      // A click on the keeper speaks too; Next, then Storage opens storage (no event needed).
      const at = await screenOf(page, keeper);
      await page.mouse.click(at.x, at.y);
      await box.waitFor({ timeout: 10_000 });
      await page.getByRole('button', { name: 'Next' }).click();
      await storageButton.click();
      await page.locator('#inventory-storage').waitFor({ timeout: 10_000 });
      await box.waitFor({ state: 'detached' });
      // Two tabs (owner, 18 November): the character's storage first, then the account's bank.
      expect(await page.locator('#storage-tab-storage').getAttribute('aria-selected')).toBe('true');
      expect(await page.locator('#storage-note').textContent()).toBe(
        'Only this character can take these out.',
      );
      await page.locator('#storage-tab-bank').click();
      expect(await page.locator('#storage-note').textContent()).toBe(
        'Shared by every character on your account.',
      );
      await page.locator('#storage-tab-storage').click();
      expect(errors).toEqual([]);
    },
  );

  it(
    'on a phone a tap talks, and the box with its buttons fits the screen',
    { timeout: 180_000 },
    async () => {
      const page = await join('bo@example.com', 'Bowen', PHONE);
      const keeper = await entityOf(page, KEEPER);
      await expect
        .poll(
          async () =>
            (
              await page.evaluate(() =>
                (globalThis as unknown as Debug).mmorpgDebug.world.drawnBodies(),
              )
            )[keeper]?.kind,
          { timeout: 20_000 },
        )
        .toBe('doll');
      const at = await screenOf(page, keeper);
      await page.touchscreen.tap(at.x, at.y);
      const box = page.locator('#dialogue');
      await box.waitFor({ timeout: 10_000 });
      await page.locator('#dialogue-portrait[data-drawn="1"]').waitFor({ timeout: 10_000 });
      const rect = (await box.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(844);
      expect(rect.y + rect.height).toBeLessThanOrEqual(390);
      // Below the player and the NPC, who stay in sight.
      expect(rect.y).toBeGreaterThan(at.y + 24);
      await page.getByRole('button', { name: 'Next' }).tap();
      const storage = page.locator('.dialogue-choice[data-choice="role:storage"]');
      for (const b of [storage, page.locator('#dialogue-close')]) {
        const r = (await b.boundingBox())!;
        expect(r.height).toBeGreaterThanOrEqual(30);
        expect(r.y + r.height).toBeLessThanOrEqual(390);
      }
      await page.waitForTimeout(300);
      await writeFile(resolve(dir, 'npc-dialogue-phone.png'), await page.screenshot());
      await storage.tap();
      await page.locator('#inventory-storage').waitFor({ timeout: 10_000 });
      expect(errors).toEqual([]);
    },
  );
});
