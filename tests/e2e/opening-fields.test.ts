import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { LootApi } from '@mmorpg/module-loot';
import type { MobsApi } from '@mmorpg/module-mobs';
import { FIELD_LINKS, ITEMS, MAPS, MOBS, SPOTS, TIDEWICK_SPAWN } from '@mmorpg/module-opening';
import { route } from '../support/route.js';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The island fields in a browser (G4): a new player walks out of Tidewick's south gate to
 * Driftwood Beach and kills a Driftshell Snail with the club (J) for EXP, a drop and gold;
 * walks back, takes the north gate to Petal Meadow, goes in at the cave mouth to Mossy Cave,
 * back out and east to Saltreed Marsh, the Shrine Ruins and Old Orchard (a kill in each),
 * and comes home through Bramble Farm. It finds its way round trees and walls on the map's
 * collision cells. The bot uses the keyboard only and reads where things are from the server,
 * as a player reads the screen.
 */

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];
const bodies = new Map<number, EntityId>();
let apis: {
  combat: CombatApi;
  world: WorldApi;
  mobs: MobsApi;
  inventory: InventoryApi;
  chars: CharactersApi;
  loot: LootApi;
};

const probe = defineModule({
  manifest: {
    id: 'fields-e2e-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      mobs: '^0.1.0',
      'core-world': '^0.1.0',
      inventory: '^0.1.0',
      characters: '^0.1.0',
      loot: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.mapChanged, (e) => {
      if (e.entity !== undefined) bodies.set(e.characterId, e.entity);
    });
  },
  start(c) {
    apis = {
      combat: c.modules.api<CombatApi>('combat')!,
      world: c.modules.api<WorldApi>('core-world')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      chars: c.modules.api<CharactersApi>('characters')!,
      loot: c.modules.api<LootApi>('loot')!,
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
  // Every drop drops, so the run takes the same path each time.
  apis.loot.rollWith(() => 0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

type Point = { x: number; y: number };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** A point given in tiles. */
const tile = (x: number, y: number): Point => ({ x: x * 32, y: y * 32 });
const diary: string[] = [];

/** The portal on map `from` that leads to map `to` (the island's links, both ways). */
function gate(from: number, to: number): Point {
  const p = FIELD_LINKS.find((l) => l.map === from && l.target_map === to);
  if (!p) throw new Error(`no link from map ${from} to map ${to}`);
  return { x: p.x, y: p.y };
}

/** The middle of a hunting spot (spots.ts), in pixels. */
function spot(map: number, name?: string): Point {
  const all = SPOTS[map] ?? {};
  const r = name ? all[name] : Object.values(all)[0];
  if (!r) throw new Error(`no spot ${name ?? ''} on map ${map}`);
  return tile((r[0] + r[2]) / 2, (r[1] + r[3]) / 2);
}

class Bot {
  private readonly held = new Set<string>();
  characterId = 0;

  constructor(readonly page: Page) {}

  get entity(): EntityId {
    return bodies.get(this.characterId)!;
  }

  at(): Point {
    return apis.world.position(this.entity)!;
  }

  mapId(): number {
    return apis.world.instance(apis.world.spaceOf(this.entity)!.id)!.mapId;
  }

  async hold(keys: string[]): Promise<void> {
    for (const k of [...this.held]) {
      if (!keys.includes(k)) {
        await this.page.keyboard.up(k);
        this.held.delete(k);
      }
    }
    for (const k of keys) {
      if (!this.held.has(k)) {
        await this.page.keyboard.down(k);
        this.held.add(k);
      }
    }
  }

  private plan?: { to: Point; at: number; cells: Point[] };

  /** The next point on the way to `to`: a few cells along the route, found again now and then. */
  private waypoint(to: Point): Point {
    const me = this.at();
    if (!this.plan || dist(this.plan.to, to) > 24 || Date.now() - this.plan.at > 400) {
      const space = apis.world.spaceOf(this.entity)!.id;
      const cells = route(apis.world.instance(space)!.grid, me, to);
      this.plan = { to, at: Date.now(), cells: cells ?? [to] };
    }
    const cells = this.plan.cells;
    // The nearest cell of the route, then two cells on.
    let best = 0;
    for (let i = 1; i < cells.length; i++)
      if (dist(cells[i]!, me) < dist(cells[best]!, me)) best = i;
    return cells[Math.min(cells.length - 1, best + 2)] ?? to;
  }

  private towards(to: Point): string[] {
    const from = this.at();
    const keys: string[] = [];
    if (to.x - from.x > 6) keys.push('KeyD');
    else if (from.x - to.x > 6) keys.push('KeyA');
    if (to.y - from.y > 6) keys.push('KeyS');
    else if (from.y - to.y > 6) keys.push('KeyW');
    return keys;
  }

  /** Walks until within `near` pixels of a point, with a sidestep when it stops getting closer. */
  async walkTo(
    to: Point | (() => Point | undefined),
    near = 14,
    stop?: () => boolean,
    timeoutMs = 60_000,
  ) {
    const target = typeof to === 'function' ? to : () => to;
    const deadline = Date.now() + timeoutMs;
    let best = Infinity;
    let since = Date.now();
    let lastTonic = 0;
    for (;;) {
      const t = target();
      if (!t || stop?.()) break;
      const d = dist(this.at(), t);
      if (d <= near) break;
      const hp = apis.combat.health(this.entity);
      if (hp?.dead) throw new Error('the bot died on the way');
      // A player drinks a tonic (key 2) on the road too when the bar is low.
      if (hp && hp.hp < hp.max * 0.5 && Date.now() - lastTonic > 1500) {
        lastTonic = Date.now();
        await this.page.keyboard.press('Digit2');
      }
      if (Date.now() > deadline) {
        await this.hold([]);
        throw new Error(
          `could not walk to ${Math.round(t.x)},${Math.round(t.y)} from ${JSON.stringify(this.at())} in map ${this.mapId()}`,
        );
      }
      if (d < best - 4) [best, since] = [d, Date.now()];
      if (Date.now() - since > 1200) {
        const from = this.at();
        const side =
          Math.abs(t.y - from.y) > Math.abs(t.x - from.x) ? ['KeyA', 'KeyD'] : ['KeyW', 'KeyS'];
        await this.hold([side[Math.random() < 0.5 ? 0 : 1]!]);
        await this.page.waitForTimeout(350);
        [best, since] = [Infinity, Date.now()];
      }
      await this.hold(this.towards(d > 40 ? this.waypoint(t) : t));
      await this.page.waitForTimeout(40);
    }
    await this.hold([]);
  }

  /** Walks a road: each waypoint in turn. */
  async road(points: Point[], near = 14): Promise<void> {
    for (const p of points) {
      // A monster standing in the way can hold a walker; a second go from the new spot clears it.
      for (let go = 1; ; go++) {
        try {
          await this.walkTo(p, near, undefined, 30_000);
          break;
        } catch (e) {
          if (go >= 3 || /died/.test(String(e))) throw e;
        }
      }
    }
  }

  /** Stands by a portal and uses it (E); waits for the next map. */
  async usePortal(at: Point, to: number): Promise<void> {
    await this.walkTo(at, 12);
    // The waking scene (E1, G5) shows a message box once the world has loaded, which can be while
    // the bot walks to the first door; E would turn its page, not use the door. So any message is
    // closed first, and the door is tried again if a message came up between the close and E.
    const world = this.page.locator(`#world[data-map="${to}"]`);
    for (let attempt = 0; ; attempt++) {
      const close = this.page.locator('#dialogue').getByRole('button', { name: 'Close' });
      if (await close.isVisible()) await close.click();
      await this.page.keyboard.press('KeyE');
      const arrived = await world
        .waitFor({ timeout: attempt < 3 ? 10_000 : 30_000 })
        .then(() => true)
        .catch(() => false);
      if (arrived) break;
      if (attempt >= 3) throw new Error(`the door to map ${to} did not take the bot there`);
    }
    await expect.poll(() => this.mapId(), { timeout: 15_000 }).toBe(to);
  }

  /** Living monsters on the bot's map, nearest first (the leader kinds first when given). */
  monsters(): EntityId[] {
    const space = apis.world.spaceOf(this.entity)!.id;
    const me = this.at();
    return apis.mobs
      .mobsIn(space)
      .filter((e) => apis.combat.health(e) && !apis.combat.health(e)!.dead)
      .filter((e) => !apis.mobs.mobOf(e)?.def.mini_boss)
      .filter((e) => apis.world.position(e))
      .sort((a, b) => dist(me, apis.world.position(a)!) - dist(me, apis.world.position(b)!));
  }

  /**
   * Fights one monster with the basic attack (J), drinking a Petal Tonic (key 2) when the
   * health bar runs low. Answers whether it died; gives up after `limitMs` (a monster that
   * will not come, a fast one that runs), so the hunt can pick another.
   */
  // A level 1 Beginner does 1 to 2 a hit and a meadow monster has about 24 HP and backs off
  // as it is hit: a kill takes 15 to 25 seconds of play (measured 16 November), so a monster
  // is given 45 before the bot tries another.
  async fight(target: EntityId, limitMs = 45_000): Promise<boolean> {
    const alive = () => {
      const h = apis.combat.health(target);
      return h !== undefined && !h.dead;
    };
    const deadline = Date.now() + limitMs;
    while (alive()) {
      if (Date.now() > deadline) {
        await this.hold([]);
        return false;
      }
      if (apis.combat.health(this.entity)?.dead) {
        throw new Error(
          `the bot died (${diary.join('; ')}; its foe ${JSON.stringify(apis.combat.health(target))})`,
        );
      }
      const at = apis.world.position(target);
      if (!at) {
        await this.page.waitForTimeout(100);
        continue;
      }
      if (dist(this.at(), at) > 40) {
        // A monster that keeps running off is given up on at the deadline, not by an error.
        await this.walkTo(
          () => apis.world.position(target),
          30,
          () => !alive() || Date.now() > deadline,
          20_000,
        ).catch(() => undefined);
        continue;
      }
      const hp = apis.combat.health(this.entity)!;
      if (hp.hp < hp.max * 0.5) await this.page.keyboard.press('Digit2');
      await this.page.keyboard.press('KeyJ');
      await this.page.waitForTimeout(620);
    }
    await this.hold([]);
    return true;
  }

  /** Picks up what lies around (Z), walking to each item. */
  async pickUp(): Promise<void> {
    const space = apis.world.spaceOf(this.entity)!.id;
    const skipped = new Set<number>();
    for (;;) {
      const me = this.at();
      const next = apis.loot
        .groundIn(space)
        .filter((g) => !skipped.has(g.id))
        .sort((a, b) => dist(me, a) - dist(me, b))[0];
      if (!next) return;
      try {
        await this.walkTo(next, 14, undefined, 10_000);
      } catch {
        skipped.add(next.id);
        continue;
      }
      await this.page.keyboard.press('KeyZ');
      await this.page.waitForTimeout(250);
      if (apis.loot.groundIn(space).some((g) => g.id === next.id)) skipped.add(next.id);
    }
  }

  /** Kills the nearest monster of the map and picks up its drops. */
  async hunt(): Promise<{ exp: number; gold: number }> {
    await expect.poll(() => this.monsters().length, { timeout: 30_000 }).toBeGreaterThan(0);
    const before = await apis.chars.progress.progress(this.characterId);
    const goldBefore = await apis.chars.gold.balance(this.characterId);
    // The nearest monster; one that will not die in half a minute is left for the next.
    let killed = false;
    // A kind that got away (the fast, fleeing ones) is left for another kind.
    const left = new Set<unknown>();
    for (let tries = 0; !killed && tries < 5; tries++) {
      const near = this.monsters();
      const target = near.find((e) => !left.has(apis.mobs.mobOf(e)?.mob)) ?? near[0]!;
      left.add(apis.mobs.mobOf(target)?.mob);
      diary.push(`map ${this.mapId()}: ${apis.mobs.mobOf(target)?.mob}`);
      killed = await this.fight(target);
    }
    expect(killed, `a kill in map ${this.mapId()} (${diary.join('; ')})`).toBe(true);
    await expect
      .poll(async () => (await apis.chars.progress.progress(this.characterId)).exp, {
        timeout: 10_000,
      })
      .not.toBe(before.exp);
    await expect
      .poll(() => apis.loot.groundIn(apis.world.spaceOf(this.entity)!.id).length, {
        timeout: 10_000,
      })
      .toBeGreaterThan(0);
    await this.pickUp();
    const after = await apis.chars.progress.progress(this.characterId);
    return {
      exp: after.exp - before.exp + (after.level - before.level) * 1e9,
      gold: (await apis.chars.gold.balance(this.characterId)) - goldBefore,
    };
  }
}

/** Earns the EXP of each level in turn, as hours of play would (the gifts come too). */
async function levelTo(characterId: number, level: number): Promise<void> {
  for (;;) {
    const now = await apis.chars.progress.progress(characterId);
    if (now.level >= level) return;
    await apis.chars.progress.give(characterId, now.expToNext);
  }
}

describe('the island fields, played by a bot (G4)', () => {
  it(
    'walks from Tidewick to the beach, meadow, cave, marsh, ruins and orchard, killing in each, and home',
    { timeout: 900_000 },
    async () => {
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 720 } })
      ).newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      const bot = new Bot(page);

      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('islander@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Islander');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Islander"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator('#world[data-character="Islander"]').waitFor({ timeout: 60_000 });
      await page.locator(`#world[data-map="${MAPS.shore}"]`).waitFor({ timeout: 30_000 });
      const [me] = await ts.server.db.query<{ id: number }>(
        "SELECT id FROM characters WHERE name = 'Islander'",
      );
      bot.characterId = me!.id;
      // Newcomers wake on the shore (owner, 20 November); the walk starts in Tidewick.
      expect(bot.mapId()).toBe(MAPS.shore);
      apis.world.moveTo(bot.entity, apis.world.field(MAPS.tidewick).id, TIDEWICK_SPAWN);
      await page.locator(`#world[data-map="${MAPS.tidewick}"]`).waitFor({ timeout: 30_000 });
      expect(bot.mapId()).toBe(MAPS.tidewick);
      await expect
        .poll(async () => (await apis.inventory.worn(bot.characterId)).weapon?.itemId)
        .toBe(ITEMS.driftwoodClub);

      // The south gate, the beach, and a snail at level 1.
      await bot.usePortal(gate(MAPS.tidewick, MAPS.beach), MAPS.beach);
      expect(bot.at().y).toBeLessThan(8 * 32);
      await bot.road([spot(MAPS.beach)]);
      // Drops are chances (gold 70%, a part 50%), so the bot hunts on until it has seen both.
      const drops = () =>
        Promise.all([
          apis.inventory.count(bot.characterId, ITEMS.snailShell),
          apis.inventory.count(bot.characterId, ITEMS.shinyPebble),
        ]).then(([a, b]) => a + b);
      let gold = 0;
      for (let kills = 0; kills < 10; kills++) {
        const got = await bot.hunt();
        expect(got.exp).toBeGreaterThan(0);
        gold += got.gold;
        if (gold > 0 && (await drops()) > 0) break;
      }
      expect(gold).toBeGreaterThan(0);
      expect(await drops()).toBeGreaterThan(0);
      // Back to Tidewick.
      await bot.usePortal(gate(MAPS.beach, MAPS.tidewick), MAPS.tidewick);

      // The meadow is for level 3 to 6: the bot plays on to level 5 first.
      await levelTo(bot.characterId, 5);
      // The north gate and the meadow.
      await bot.usePortal(gate(MAPS.tidewick, MAPS.meadow), MAPS.meadow);
      await bot.road([spot(MAPS.meadow)]);
      expect((await bot.hunt()).exp).toBeGreaterThan(0);

      // The cave, marsh, ruins and orchard are for level 5 to 10.
      await levelTo(bot.characterId, 8);
      // The cave mouth in the north cliff, and a kill inside.
      await bot.usePortal(gate(MAPS.meadow, MAPS.cave), MAPS.cave);
      await bot.road([spot(MAPS.cave)]);
      expect((await bot.hunt()).exp).toBeGreaterThan(0);
      await bot.usePortal(gate(MAPS.cave, MAPS.meadow), MAPS.meadow);

      // East along the meadow road to the marsh, and on to the Shrine Ruins.
      await bot.usePortal(gate(MAPS.meadow, MAPS.marsh), MAPS.marsh);
      await bot.road([spot(MAPS.marsh)]);
      expect((await bot.hunt()).exp).toBeGreaterThan(0);
      await bot.usePortal(gate(MAPS.marsh, MAPS.ruins), MAPS.ruins);

      // The ruins and orchard are for level 8 to 10: the bot plays on to level 9 first.
      await levelTo(bot.characterId, 9);
      await bot.road([spot(MAPS.ruins)]);
      expect((await bot.hunt()).exp).toBeGreaterThan(0);
      // South to the orchard, a kill there, then west through Bramble Farm and home.
      await bot.usePortal(gate(MAPS.ruins, MAPS.orchard), MAPS.orchard);
      await bot.road([spot(MAPS.orchard)]);
      expect((await bot.hunt()).exp).toBeGreaterThan(0);
      await bot.usePortal(gate(MAPS.orchard, MAPS.farm), MAPS.farm);
      await bot.usePortal(gate(MAPS.farm, MAPS.tidewick), MAPS.tidewick);
      // It comes out on Tidewick's east road.
      expect(bot.at().x).toBeGreaterThan(45 * 32);
      // And the bot has played its way up the levels.
      expect((await apis.chars.progress.progress(bot.characterId)).level).toBeGreaterThan(1);
      expect(MOBS.snail).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    },
  );
});
