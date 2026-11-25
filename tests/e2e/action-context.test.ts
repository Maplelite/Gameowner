import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { MovementApi } from '@mmorpg/module-movement';
import type { ObjectAtlas } from '@mmorpg/shared';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';

/**
 * B5.9h on an 844x390 phone with touch (as TWOM does): by an NPC, a portal and a map event (a
 * chest) the Action button talks, enters and opens, as the interact key does, with no
 * separate button; with nothing in reach it attacks. On a PC the text buttons are as they were.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
let inventory: InventoryApi;
let movement: MovementApi;
const bodies = new Map<number, EntityId>();
/** Where new characters start. */
let start: { map: number; x: number; y: number };
/** The editor's routes, as the designer. */
let call: Awaited<ReturnType<typeof editor>>;

const CHEST = 1;
const KEEPER = 1;
const GEM = 900;
const SET = 'events';

const probe = defineModule({
  manifest: {
    id: 'events-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { events: '^0.1.0', inventory: '^0.1.0', movement: '^0.1.0', 'core-world': '^0.1.0' },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    inventory = c.modules.api<InventoryApi>('inventory')!;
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

const chestAt = () => ({ x: start.x, y: start.y + 160 });
const npcAt = () => ({ x: start.x + 160, y: start.y });
const portalAt = () => ({ x: start.x - 160, y: start.y });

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
  // The chest is an LPC object from the repository's packs, in the client's atlas.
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
    objects: ['chest', 'chest-open'].map((id) => {
      const o = atlas.objects[id]!;
      return { id, label: o.label, kind: o.kind, sprite: o.sprite, foot: o.foot };
    }),
  });
  const text = (key: string, value: string) =>
    call('PUT', `/strings/en/${encodeURIComponent(key)}`, { text: value });
  await text('event.chest', 'Chest');
  await save('items.item', GEM, { id: GEM, kind: 'material', max_stack: 100 });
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
  // A storage keeper and a portal, apart from the chest and from each other.
  await text('npc.keeper.name', 'Mira');
  await text('npc.keeper.greeting', 'Welcome, traveller.');
  await save('npcs.npc', KEEPER, {
    id: KEEPER,
    name: 'npc.keeper.name',
    sprite: 'sheet:slime',
    greeting: 'npc.keeper.greeting',
  });
  await save('npcs.placement', 1, {
    id: 1,
    npc: KEEPER,
    map: start.map,
    ...npcAt(),
    facing: 'down',
  });
  await text('portal.gate', 'To the gate');
  await save('core-world.portal', 900, {
    id: 900,
    map: start.map,
    ...portalAt(),
    radius: 24,
    label: 'portal.gate',
    target_map: start.map,
    target_x: start.x - 200,
    target_y: start.y,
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
  deviceScaleFactor: 2,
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

const characterId = async (name: string) =>
  (
    await ts.server.db.query<{ id: number }>('SELECT id FROM characters WHERE name = $1', [name])
  )[0]!.id;

type Debug = {
  mmorpgDebug: {
    world: { net?: { self(): { x: number; y: number } | undefined } };
  };
};
const selfAt = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as Debug).mmorpgDebug.world.net!.self()!);

describe('the Action button on a phone (B5.9h)', () => {
  it(
    'talks, enters and opens what is in reach as the interact key does, and attacks otherwise',
    { timeout: 300_000 },
    async () => {
      const pc = await join('pc@example.com', 'Pia');
      const page = await join('bo@example.com', 'Bowen', PHONE);
      const bowen = await characterId('Bowen');
      const body = () => bodies.get(bowen)!;
      const at = (p: { x: number; y: number }, dy = 0) => movement.teleport(body(), p.x, p.y + dy);
      const action = page.locator('#touch-attack');
      const reach = (v: '0' | '1') => page.locator(`#touch-attack[data-context="${v}"]`);

      // Nothing in reach: it attacks, and no other button or text button offers anything.
      await action.waitFor({ timeout: 20_000 });
      await reach('0').waitFor({ timeout: 10_000 });
      for (const sel of ['#touch-context', '#npc-talk', '#event-act', '#node-gather']) {
        expect(await page.locator(sel).count(), sel).toBe(0);
      }
      expect(await page.getByRole('button', { name: 'Use portal' }).count()).toBe(0);

      // By the keeper, a tap on Action talks.
      at(npcAt(), 20);
      await reach('1').waitFor({ timeout: 10_000 });
      await action.tap();
      await page.locator('#dialogue').waitFor({ timeout: 10_000 });
      await page.locator('#dialogue-close').tap();
      await page.locator('#dialogue').waitFor({ state: 'detached', timeout: 10_000 });

      // By the portal, it enters; away from everything it attacks again.
      at(portalAt());
      await reach('1').waitFor({ timeout: 10_000 });
      await action.tap();
      await expect
        .poll(async () => (await selfAt(page)).x, { timeout: 10_000 })
        .toBeLessThan(portalAt().x - 20);
      await reach('0').waitFor({ timeout: 10_000 });

      // By the chest, it opens it.
      at(chestAt(), -34);
      await reach('1').waitFor({ timeout: 10_000 });
      expect(inventory.countLoaded(bowen, GEM)).toBe(0);
      await action.tap();
      await expect.poll(() => inventory.countLoaded(bowen, GEM), { timeout: 10_000 }).toBe(1);
      at(start, -80);
      await reach('0').waitFor({ timeout: 10_000 });

      // On a computer nothing changed: the text buttons, with the key's name.
      const pia = await characterId('Pia');
      movement.teleport(bodies.get(pia)!, npcAt().x, npcAt().y + 20);
      await pc.locator('#npc-talk').waitFor({ timeout: 10_000 });
      expect(await pc.locator('#npc-talk').textContent()).toBe('Talk to Mira (E)');
      movement.teleport(bodies.get(pia)!, chestAt().x, chestAt().y - 34);
      await pc.locator('#event-act').waitFor({ timeout: 10_000 });
      expect(await pc.locator('#event-act').textContent()).toBe('Check Chest (E)');
      movement.teleport(bodies.get(pia)!, portalAt().x, portalAt().y);
      await pc.getByRole('button', { name: 'Use portal' }).waitFor({ timeout: 10_000 });
      expect(errors).toEqual([]);
    },
  );
});
