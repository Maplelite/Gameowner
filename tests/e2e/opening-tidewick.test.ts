import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { ShopsApi } from '@mmorpg/module-shops';
import {
  ITEMS,
  MAPS,
  NPCS,
  SHORE_SPAWN,
  TIDEWICK_PLAN,
  TIDEWICK_SPAWN,
} from '@mmorpg/module-opening';
import { route } from '../support/route.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The opening's second block (G3) in a browser: a new player starts in Tidewick with the
 * kit, walks across the square, talks to Saro, goes in at the General Store's door, talks to
 * Marta and buys a tonic, walks out and along the street into the Inn, and opens storage
 * with the harbourmaster.
 */

const root = resolve(import.meta.dirname, '../..');
const TILE = 32;
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const bodies = new Map<number, EntityId>();
let apis: { chars: CharactersApi; inventory: InventoryApi; world: WorldApi; shops: ShopsApi };

const probe = defineModule({
  manifest: {
    id: 'tidewick-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      inventory: '^0.1.0',
      'core-world': '^0.1.0',
      shops: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      world: c.modules.api<WorldApi>('core-world')!,
      shops: c.modules.api<ShopsApi>('shops')!,
    };
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

type Shown = { entity: number; npc: number };
type Debug = {
  mmorpgDebug: {
    stage: {
      canvas: {
        getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      };
      view: { project(p: { x: number; y: number }, z: number): { x: number; y: number } };
    };
    world: {
      npcs: { shown(): Shown[] };
      net?: { remote(id: number): { x: number; y: number; z: number } | undefined };
    };
  };
};

/** Where on the page an NPC's body is drawn, once the page knows it. */
async function npcAt(page: Page, npc: number): Promise<{ x: number; y: number }> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (n) =>
            (globalThis as unknown as Debug).mmorpgDebug.world.npcs
              .shown()
              .some((s) => s.npc === n),
          npc,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
  return page.evaluate((n) => {
    const { stage, world } = (globalThis as unknown as Debug).mmorpgDebug;
    const entity = world.npcs.shown().find((s) => s.npc === n)!.entity;
    const at = world.net!.remote(entity)!;
    const ndc = stage.view.project(at, at.z + 24);
    const rect = stage.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((ndc.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - ndc.y) / 2) * rect.height,
    };
  }, npc);
}

describe('Tidewick in a browser (G3)', () => {
  it(
    'starts in the town, talks, goes in, buys and opens storage',
    { timeout: 300_000 },
    async () => {
      const errors: string[] = [];
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 720 } })
      ).newPage();
      page.on('pageerror', (e) => errors.push(e.message));

      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('walker@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Walker');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Walker"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator('#world[data-character="Walker"]').waitFor({ timeout: 60_000 });
      await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 30_000 });
      // The login view shows Tidewick.
      const screens = (await (await fetch(ts.server.url('/api/core-world/screens'))).json()) as {
        title: { map: number } | null;
      };
      expect(screens.title?.map).toBe(MAPS.tidewick);
      const [me] = await ts.server.db.query<{ id: number }>(
        "SELECT id FROM characters WHERE name = 'Walker'",
      );
      const id = me!.id;
      const at = () => apis.world.position(bodies.get(id)!)!;

      // The kit: club and sailcloth worn, tonics in the bag and on keys 2 and 3, 50 gold.
      await expect
        .poll(async () => (await apis.inventory.worn(id)).weapon?.itemId)
        .toBe(ITEMS.driftwoodClub);
      const worn = await apis.inventory.worn(id);
      expect(worn.top?.itemId).toBe(ITEMS.sailclothShirt);
      expect(worn.bottom?.itemId).toBe(ITEMS.sailclothTrousers);
      expect(worn.boots?.itemId).toBe(ITEMS.ropeSandals);
      expect(await apis.inventory.count(id, ITEMS.petalTonic)).toBe(10);
      expect(await apis.inventory.count(id, ITEMS.dewdropTonic)).toBe(5);
      expect(await apis.chars.gold.balance(id)).toBe(50);
      for (const slot of [1, 2]) {
        await page
          .locator(`#skill-bar .hud-slot[data-slot="${slot}"][data-kind="item"]`)
          .waitFor({ timeout: 15_000 });
      }
      // Newcomers wake on the shore (owner, 20 November); the test goes on in the village.
      expect(Math.abs(at().x - SHORE_SPAWN.x)).toBeLessThan(40);
      apis.world.moveTo(bodies.get(id)!, apis.world.field(MAPS.tidewick).id, TIDEWICK_SPAWN);
      await page.locator(`#world[data-map="${MAPS.tidewick}"]`).waitFor({ timeout: 30_000 });
      await expect.poll(() => Math.abs(at().x - TIDEWICK_SPAWN.x) < 40).toBe(true);

      /** Holds a key until the player's body satisfies the test, then lets go. */
      const walk = async (key: string, done: (p: { x: number; y: number }) => boolean) => {
        await page.keyboard.down(key);
        try {
          await expect.poll(() => done(at()), { timeout: 20_000, interval: 50 }).toBe(true);
        } finally {
          await page.keyboard.up(key);
        }
      };
      /**
       * Walks to a point with the keys, round what is in the way, as a player finds the way
       * (the route over the map's collision cells, tests/support/route.ts).
       */
      const goNear = async (to: { x: number; y: number }, near = 14) => {
        const held = new Set<string>();
        const hold = async (keys: string[]) => {
          for (const k of [...held]) {
            if (keys.includes(k)) continue;
            await page.keyboard.up(k);
            held.delete(k);
          }
          for (const k of keys) {
            if (held.has(k)) continue;
            await page.keyboard.down(k);
            held.add(k);
          }
        };
        const deadline = Date.now() + 30_000;
        let cells: { x: number; y: number }[] = [];
        let planned = 0;
        try {
          for (;;) {
            const me = at();
            if (Math.hypot(me.x - to.x, me.y - to.y) <= near) break;
            if (Date.now() > deadline) throw new Error(`could not walk to ${to.x},${to.y}`);
            if (Date.now() - planned > 400) {
              const space = apis.world.spaceOf(bodies.get(id)!)!.id;
              cells = route(apis.world.instance(space)!.grid, me, to) ?? [to];
              planned = Date.now();
            }
            let best = 0;
            for (let i = 1; i < cells.length; i++) {
              const d = (p: { x: number; y: number }) => Math.hypot(p.x - me.x, p.y - me.y);
              if (d(cells[i]!) < d(cells[best]!)) best = i;
            }
            const w = cells[Math.min(cells.length - 1, best + 2)] ?? to;
            const keys: string[] = [];
            if (w.x - me.x > 6) keys.push('KeyD');
            else if (me.x - w.x > 6) keys.push('KeyA');
            if (w.y - me.y > 6) keys.push('KeyS');
            else if (me.y - w.y > 6) keys.push('KeyW');
            await hold(keys);
            await page.waitForTimeout(40);
          }
        } finally {
          await hold([]);
        }
      };
      const tiles = (p: readonly [number, number]) => ({ x: p[0] * TILE, y: p[1] * TILE });
      /** In front of a house's door, on the portal. */
      const door = (h: { at: readonly number[]; door: number | null }) =>
        tiles([h.door! + 0.5, h.at[3]! + 1.5]);
      /** Speaks to an NPC by clicking it; the box shows its name and first page. */
      const speak = async (npc: number, name: string) => {
        const box = page.locator('#dialogue');
        for (let i = 0; i < 3 && !(await box.isVisible()); i++) {
          const spot = await npcAt(page, npc);
          await page.mouse.click(spot.x, spot.y);
          await box.waitFor({ timeout: 6000 }).catch(() => {});
        }
        await box.waitFor({ timeout: 10_000 });
        expect(await page.locator('#dialogue-name').textContent()).toBe(name);
      };
      const usePortal = async (map: number) => {
        const use = page.getByRole('button', { name: 'Use portal' });
        await use.waitFor({ timeout: 10_000 });
        await use.click();
        await expect
          .poll(() => page.locator('#world').getAttribute('data-map'), { timeout: 15_000 })
          .toBe(String(map));
      };

      // The waking scene (E1) reads out at the spawn: its pages go on with Next, and the box
      // closes after the last one, before the walk (the story's first quest starts with it).
      const narration = page.locator('#dialogue');
      await narration.waitFor({ timeout: 20_000 }).catch(() => {});
      for (let i = 0; i < 12 && (await narration.isVisible()); i++) {
        await narration
          .getByRole('button', { name: 'Next', exact: true })
          .click({ timeout: 3000 })
          .catch(() => {});
      }
      await expect.poll(() => narration.isVisible(), { timeout: 10_000 }).toBe(false);

      // Across the square to Saro the town crier, who reads out the news.
      const saro = TIDEWICK_PLAN.people.saro.at;
      await goNear(tiles([saro[0], saro[1] + 1.2]), 12);
      await speak(NPCS.saro, 'Saro Bell');
      expect(await page.locator('#dialogue-text').textContent()).toBe(
        'Hear ye, hear ye! New faces in Tidewick!',
      );
      await page.keyboard.press('KeyE');
      await expect
        .poll(() => page.locator('#dialogue-text').textContent())
        .toBe('Is it all true? Who cares, it is news!');
      await page.keyboard.press('Escape');
      await page.locator('#dialogue').waitFor({ state: 'detached' });

      // To the General Store's door, and in.
      await goNear(door(TIDEWICK_PLAN.houses.store), 10);
      await usePortal(MAPS.store);
      expect(at().y).toBeGreaterThan(8 * TILE);

      // Marta sells a Petal Tonic for 8 gold.
      await walk('KeyW', (p) => p.y <= 5.4 * TILE);
      await speak(NPCS.marta, 'Marta Gill');
      const shopButton = page.locator('.dialogue-choice[data-choice="role:shop"]');
      for (let i = 0; i < 3 && !(await shopButton.isVisible()); i++) {
        await page.getByRole('button', { name: 'Next' }).click();
      }
      await shopButton.click();
      await page.locator('#shop').waitFor({ timeout: 10_000 });
      expect(await page.locator('#shop-title').textContent()).toBe('General Store');
      await page.locator('[data-entry="101"]').click();
      await page.locator('#shop-buy').click();
      await expect.poll(() => apis.chars.gold.balance(id)).toBe(42);
      await expect.poll(() => apis.inventory.count(id, ITEMS.petalTonic)).toBe(11);

      // Arrows are for everyone (owner, 8 November): a pack of 100 for 30 gold at level 1.
      // Throwing stars are for the class pick: refused below level 10.
      expect(await apis.inventory.count(id, ITEMS.woodenArrow)).toBe(0);
      await apis.shops.buy(id, 'arrows-early', 106, 1);
      expect(await apis.inventory.count(id, ITEMS.woodenArrow)).toBe(100);
      expect(await apis.chars.gold.balance(id)).toBe(12);
      await expect(apis.shops.buy(id, 'stars-early', 108, 1)).rejects.toMatchObject({
        code: 'locked',
      });
      expect(await apis.inventory.count(id, ITEMS.ironStar)).toBe(0);
      // The level gifts: 15 and 15 tonics at 5; herb, moon water and a patch at 10.
      /** Earns the EXP of each level in turn, so the gifts of every level come. */
      const levelTo = async (level: number) => {
        for (;;) {
          const now = await apis.chars.progress.progress(id);
          if (now.level >= level) return;
          await apis.chars.progress.give(id, now.expToNext);
        }
      };
      await levelTo(5);
      await expect.poll(() => apis.inventory.count(id, ITEMS.petalTonic)).toBe(26);
      expect(await apis.inventory.count(id, ITEMS.dewdropTonic)).toBe(20);
      await levelTo(10);
      await expect.poll(() => apis.inventory.count(id, ITEMS.herbDraught)).toBe(30);
      expect(await apis.inventory.count(id, ITEMS.moonwater)).toBe(30);
      expect(await apis.inventory.count(id, ITEMS.satchelPatchUse)).toBe(1);
      await apis.chars.gold.change(id, 188, 'test');
      await apis.shops.buy(id, 'stars-late', 108, 1);
      expect(await apis.inventory.count(id, ITEMS.ironStar)).toBe(100);
      expect(await apis.chars.gold.balance(id)).toBe(0);
      // A Tonic of Might gives +5 Might (and is used up); a Strong one needs level 25.
      const might = () => apis.chars.stats.value(id, 'might');
      const before = might();
      await apis.inventory.add(id, [{ item: ITEMS.tonicMight }], { reason: 'test' });
      await apis.inventory.use(id, { item: ITEMS.tonicMight });
      await expect.poll(might).toBe(before + 5);
      expect(await apis.inventory.count(id, ITEMS.tonicMight)).toBe(0);
      await apis.inventory.add(id, [{ item: ITEMS.strongTonicMight }], { reason: 'test' });
      await expect(apis.inventory.use(id, { item: ITEMS.strongTonicMight })).rejects.toBeDefined();
      expect(await apis.inventory.count(id, ITEMS.strongTonicMight)).toBe(1);
      await page.keyboard.press('Escape');

      // Out of the door, along the street, and into the Inn.
      await walk('KeyS', (p) => p.y >= 10 * TILE);
      await usePortal(MAPS.tidewick);
      await goNear(door(TIDEWICK_PLAN.houses.inn), 10);
      await usePortal(MAPS.inn);

      // The harbourmaster keeps the storage.
      await walk('KeyW', (p) => p.y <= 5.4 * TILE);
      await speak(NPCS.teague, 'Harbourmaster Teague Rook');
      const storage = page.locator('.dialogue-choice[data-choice="role:storage"]');
      for (let i = 0; i < 3 && !(await storage.isVisible()); i++) {
        await page.getByRole('button', { name: 'Next' }).click();
      }
      await storage.click();
      await page.locator('#inventory-storage').waitFor({ timeout: 10_000 });
      expect(errors).toEqual([]);
    },
  );
});
