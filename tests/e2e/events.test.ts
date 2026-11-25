import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule } from '@mmorpg/sdk';
import type { ObjectAtlas } from '@mmorpg/shared';
import type { EventsApi } from '@mmorpg/module-events';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B6.8's done-when in the browser: events made with the editor's routes stand on the start
 * map with their pages, drawn with LPC objects (a chest and a door from the repository's
 * packs). A chest opened by one player (the context key) gives its item and is drawn open for
 * them, and stays shut for another, who opens their own with a tap. A door that needs a key
 * blocks a player without it (they stop against it, and their own screen agrees); for a
 * player who carries the key it is drawn open and walking into it takes them through.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let events: EventsApi;
let inventory: InventoryApi;
/** Where new characters start. */
let start: { map: number; x: number; y: number };
/** The editor's routes, as the designer. */
let call: Awaited<ReturnType<typeof editor>>;

const CHEST = 1;
const DOOR = 2;
const GEM = 900;
const KEY = 901;
const SET = 'events';

const probe = defineModule({
  manifest: {
    id: 'events-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { events: '^0.1.0', inventory: '^0.1.0' },
  },
  start(c) {
    events = c.modules.api<EventsApi>('events')!;
    inventory = c.modules.api<InventoryApi>('inventory')!;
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

const chestAt = () => ({ x: start.x, y: start.y + 44 });
const doorAt = () => ({ x: start.x + 120, y: start.y });
const inside = () => ({ x: start.x + 400, y: start.y + 64 });

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.seed();
  call = await editor();
  const save = (type: string, key: string | number, row: Record<string, unknown>) =>
    call('PUT', `/content/${type}/${encodeURIComponent(String(key))}`, { row, revision: 0 });
  const kit = (await call('GET', '/content/characters.starting-kit/default')) as {
    row: { map_id: number; x: number; y: number };
  };
  start = { map: kit.row.map_id, x: kit.row.x, y: kit.row.y };
  // The chest and the door are LPC objects from the repository's packs, in the client's atlas.
  const atlasDir = resolve(root, 'packages/client-web/public/assets/lpc-objects');
  const png = readFileSync(resolve(atlasDir, 'demo-objects.png')).toString('base64');
  const { asset } = (await call('POST', '/assets', { name: 'Objects', data: png })) as {
    asset: { hash: string };
  };
  const atlas = JSON.parse(
    readFileSync(resolve(atlasDir, 'demo-objects.json'), 'utf8'),
  ) as ObjectAtlas;
  await save('core-world.object-set', SET, {
    key: SET,
    name: 'Chests and doors',
    image: asset.hash,
    width: atlas.width,
    height: atlas.height,
    objects: ['chest', 'chest-open', 'door', 'door-open'].map((id) => {
      const o = atlas.objects[id]!;
      return { id, label: o.label, kind: o.kind, sprite: o.sprite, foot: o.foot };
    }),
  });
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('event.chest', 'Chest');
  await save('items.item', GEM, { id: GEM, kind: 'material', max_stack: 100 });
  await save('items.item', KEY, {
    id: KEY,
    kind: 'quest',
    bound_on_pickup: true,
    tradable: false,
    auctionable: false,
  });
  await call('POST', '/leases', { resource: `map:${start.map}` });
  // The chest: page 1 shut (gives a gem, then turns its self switch A on, each player's own),
  // page 2 open once A is on.
  await save('events.event', CHEST, {
    id: CHEST,
    name: 'event.chest',
    map: start.map,
    ...chestAt(),
  });
  await save('events.page', 11, {
    id: 11,
    event: CHEST,
    page: 1,
    look: `object:${SET}/chest`,
    solid: true,
    trigger: 'action',
    commands: [
      { command: 'inventory.give', params: { item: GEM } },
      { command: 'events.self-switch', params: { letter: 'A' } },
    ],
  });
  await save('events.page', 12, {
    id: 12,
    event: CHEST,
    page: 2,
    conditions: { self_switch: 'A' },
    look: `object:${SET}/chest-open`,
    solid: true,
  });
  // The door: shut and solid; open, passable and walked through by whoever carries the key.
  await save('events.event', DOOR, { id: DOOR, map: start.map, ...doorAt() });
  await save('events.page', 21, {
    id: 21,
    event: DOOR,
    page: 1,
    look: `object:${SET}/door`,
    solid: true,
  });
  await save('events.page', 22, {
    id: 22,
    event: DOOR,
    page: 2,
    conditions: { item: KEY },
    look: `object:${SET}/door-open`,
    trigger: 'touch',
    commands: [{ command: 'events.transfer', params: { map: start.map, ...inside() } }],
  });
  expect(await call('POST', '/publish', { note: 'events' })).toMatchObject({ ok: true });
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

type Shown = {
  entity: number;
  event: number;
  page: number;
  look: string;
  solid: boolean;
  drawn: string;
};
type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      events: { shown(): Shown[]; counts: { acts: number } };
      net?: {
        self(): { x: number; y: number; z: number } | undefined;
        remote(id: number): { x: number; y: number; z: number } | undefined;
      };
    };
  };
};

/** How the page shows an event. */
const shown = async (page: Page, event: number) =>
  (
    await page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.events.shown())
  ).find((s) => s.event === event);

const self = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.net!.self()!);

const characterId = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

/** Where on the page an entity's feet are drawn. */
const screenOf = (page: Page, entity: number) =>
  page.evaluate((id) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const at = world.net!.remote(id)!;
    const ndc = stage.view.project(at, at.z + 4);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  }, entity);

/** Holds a key until the player stops moving; gives where they stand then. */
async function walkUntilStopped(page: Page, key: string): Promise<{ x: number; y: number }> {
  await page.keyboard.down(key);
  let last = await self(page);
  let still = 0;
  for (let i = 0; i < 80 && still < 4; i++) {
    await page.waitForTimeout(150);
    const now = await self(page);
    still = Math.hypot(now.x - last.x, now.y - last.y) < 0.5 ? still + 1 : 0;
    last = now;
  }
  await page.keyboard.up(key);
  return last;
}

describe('map events in the browser (B6.8)', () => {
  it(
    'a chest opened by one player stays shut for another, and a door opens only with the key',
    { timeout: 240_000 },
    async () => {
      // Events are content the editor's generated forms edit: their fields as the form sees them.
      const form = (await call('GET', '/types/events.page/schema')) as {
        schema: { fields: Record<string, { kind: string; values?: string[]; ref?: string }> };
      };
      expect(form.schema.fields.event).toMatchObject({ kind: 'number', ref: 'events.event' });
      expect(form.schema.fields.trigger).toMatchObject({
        kind: 'enum',
        values: ['none', 'action', 'touch', 'autorun', 'parallel'],
      });
      expect(form.schema.fields.conditions).toMatchObject({ kind: 'object' });
      expect(form.schema.fields.commands).toMatchObject({ kind: 'array' });

      const ana = await join('ana@example.com', 'Ana');
      const bowen = await join('bowen@example.com', 'Bowen', PHONE);
      const anaId = await characterId('Ana');
      const bowenId = await characterId('Bowen');
      // Both see the chest and the door shut, drawn from the object set.
      for (const page of [ana, bowen]) {
        await expect
          .poll(async () => (await shown(page, CHEST))?.drawn, { timeout: 30_000 })
          .toBe(`${SET}/chest`);
        await expect
          .poll(async () => (await shown(page, DOOR))?.drawn, { timeout: 30_000 })
          .toBe(`${SET}/door`);
      }
      // Events are not players nearby.
      expect(await ana.locator('#world').getAttribute('data-others')).toBe('1');
      await ana.waitForTimeout(300);
      await writeFile(resolve(dir, 'events-shut.png'), await ana.screenshot());

      // Ana stands by the chest: the context button offers it, and E opens it.
      await ana.locator('#event-act').waitFor({ timeout: 10_000 });
      expect(await ana.locator('#event-act').textContent()).toBe('Check Chest (E)');
      await ana.keyboard.press('KeyE');
      await expect.poll(() => inventory.countLoaded(anaId, GEM), { timeout: 10_000 }).toBe(1);
      await expect
        .poll(async () => (await shown(ana, CHEST))?.drawn, { timeout: 10_000 })
        .toBe(`${SET}/chest-open`);
      expect(await shown(ana, CHEST)).toMatchObject({ page: 2 });
      // Bowen's chest is still shut, his gem not given.
      await bowen.waitForTimeout(1000);
      expect(await shown(bowen, CHEST)).toMatchObject({ page: 1, drawn: `${SET}/chest` });
      expect(inventory.countLoaded(bowenId, GEM)).toBe(0);
      // He taps it open on his phone.
      const chest = (await shown(bowen, CHEST))!.entity;
      const at = await screenOf(bowen, chest);
      await bowen.touchscreen.tap(at.x, at.y);
      await expect.poll(() => inventory.countLoaded(bowenId, GEM), { timeout: 10_000 }).toBe(1);
      await expect
        .poll(async () => (await shown(bowen, CHEST))?.drawn, { timeout: 10_000 })
        .toBe(`${SET}/chest-open`);
      // Ana's stays open and she got one gem only.
      expect(inventory.countLoaded(anaId, GEM)).toBe(1);

      // Ana has no key: walking east she stops against the door, on her screen too.
      const door = doorAt();
      const stopped = await walkUntilStopped(ana, 'KeyD');
      expect(stopped.x).toBeLessThan(door.x - 16);
      expect(stopped.x).toBeGreaterThan(door.x - 16 - 8 - 4);
      await expect
        .poll(async () => (await self(ana)).x, { timeout: 5_000 })
        .toBeLessThan(door.x - 16);
      expect(events.pageOf(anaId, (await shown(ana, DOOR))!.entity)?.page).toBe(1);

      // Bowen gets the key: the door is drawn open for him alone.
      expect(
        await ts.server.executeCommand('inventory.give', { character: bowenId, item: KEY }),
      ).toMatchObject({ ok: true });
      await expect
        .poll(async () => (await shown(bowen, DOOR))?.drawn, { timeout: 10_000 })
        .toBe(`${SET}/door-open`);
      expect(await shown(bowen, DOOR)).toMatchObject({ page: 2, solid: false });
      expect(await shown(ana, DOOR)).toMatchObject({ page: 1, solid: true, drawn: `${SET}/door` });
      await bowen.waitForTimeout(300);
      await writeFile(resolve(dir, 'events-door-open.png'), await bowen.screenshot());
      // He walks into it and is taken through.
      await bowen.keyboard.down('KeyD');
      const target = inside();
      await expect
        .poll(
          async () => {
            const p = await self(bowen);
            return Math.hypot(p.x - target.x, p.y - target.y) < 40;
          },
          { timeout: 20_000 },
        )
        .toBe(true);
      await bowen.keyboard.up('KeyD');
      // Ana still cannot pass.
      const again = await walkUntilStopped(ana, 'KeyD');
      expect(again.x).toBeLessThan(door.x - 16);
      expect(errors).toEqual([]);
    },
  );
});
