import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, standardEvents, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import {
  BAT_CHAMBER,
  DEMO_STARTER_ITEMS,
  DEMO_STARTER_SKILLS,
  ITEMS,
  KING_HOME,
  MAPS,
  MEADOW_RUINS_GATE,
  MOBS,
  RUINS_ARRIVAL,
  TOWN_GATE,
} from '@mmorpg/module-demo-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { LootApi } from '@mmorpg/module-loot';
import type { MobsApi } from '@mmorpg/module-mobs';
import { launchBrowser, startClientWeb } from '../support/browser.js';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { TEST_PASSWORD } from '../support/accounts.js';

/**
 * The demo world played by a bot (B9.0, the done-when): on an empty database the first start
 * builds the demo world; in a browser the bot signs up, makes a Warrior, sees the first-time
 * hints, walks from the town to the meadow through the portal, fights slimes with the basic
 * attack (J) and the four skills (1 to 4), levels up, picks up a drop (Z) and wears it from
 * the bag (I), walks down to the ruins, fights the bats that come at it and beats the Bone
 * King. The bot uses the keyboard only; it reads where things are from the server (a probe),
 * as a player reads the screen. Drops always drop here (the loot rolls are fixed), so the
 * run takes the same path each time.
 */

const root = resolve(import.meta.dirname, '../..');
const dir = resolve(root, 'tests/.tmp');
let ts: TestServer;
let browser: Browser;
let client: { url: string; close(): Promise<void> };
const errors: string[] = [];

/** Each character's body on its map. */
const bodies = new Map<number, EntityId>();
/** Skills cast by players, and hits while the bot fought with the basic attack alone. */
const casts = new Map<number, number>();
let basicHits = 0;
let basicOnly = false;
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
    id: 'demo-e2e-probe',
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
    c.events.on(standardEvents.skillCastStarted, (e) => {
      if ([...bodies.values()].includes(e.caster)) {
        casts.set(e.skillId, (casts.get(e.skillId) ?? 0) + 1);
      }
    });
    c.events.on(standardEvents.entityDamaged, (e) => {
      if (basicOnly && e.source !== null && [...bodies.values()].includes(e.source)) basicHits++;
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
  // As the deploy image starts (DEMO_WORLD=1, SEED_EMPTY=1): the demo world on an empty database.
  await ts.server.settings.set('demo-world', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  // Every drop drops: the bot's path is the same each run.
  apis.loot.rollWith(() => 0);
  [browser, client] = await Promise.all([launchBrowser(), startClientWeb(ts.server.url())]);
  await mkdir(dir, { recursive: true });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await client?.close();
  await ts?.server.stop();
});

type Point = { x: number; y: number };
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The bot: one player in a browser, with its keys and what the server says of it. */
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

  mp(): number {
    return apis.chars.stats.resource(this.characterId, 'mp').value;
  }

  private turn = 0;
  private warCryAt = -Infinity;

  /**
   * The next attack key, as a player plays the Warrior: War Cry whenever it is ready again,
   * else in turn Power Strike, the basic attack, Slash Blast and Charge, and the basic
   * attack (J) whenever MP runs short.
   */
  private nextKey(): string {
    if (basicOnly) return 'KeyJ';
    const mp = this.mp();
    if (Date.now() - this.warCryAt > 25_000 && mp >= 8) {
      this.warCryAt = Date.now();
      return 'Digit3';
    }
    const order = ['Digit1', 'KeyJ', 'Digit2', 'Digit1', 'Digit4', 'KeyJ', 'Digit1'];
    const cost: Record<string, number> = { Digit1: 3, Digit2: 6, Digit4: 5, KeyJ: 0 };
    const key = order[this.turn++ % order.length]!;
    return mp >= cost[key]! ? key : 'KeyJ';
  }

  /** Holds exactly these keys down. */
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

  /** The keys that walk towards a point. */
  private towards(to: Point): string[] {
    const from = this.at();
    const keys: string[] = [];
    if (to.x - from.x > 6) keys.push('KeyD');
    else if (from.x - to.x > 6) keys.push('KeyA');
    if (to.y - from.y > 6) keys.push('KeyS');
    else if (from.y - to.y > 6) keys.push('KeyW');
    return keys;
  }

  /**
   * Walks until within `near` pixels of a point (the server's position), going round what is
   * in the way by a sidestep when it stops getting closer. `stop` ends the walk early.
   */
  async walkTo(
    to: Point | (() => Point | undefined),
    near = 12,
    stop?: () => boolean,
    timeoutMs = 60_000,
  ) {
    const target = typeof to === 'function' ? to : () => to;
    const deadline = Date.now() + timeoutMs;
    let best = Infinity;
    let since = Date.now();
    for (;;) {
      const t = target();
      if (!t || stop?.()) break;
      const d = dist(this.at(), t);
      if (d <= near) break;
      if (Date.now() > deadline) {
        await this.hold([]);
        throw new Error(`could not walk to ${Math.round(t.x)},${Math.round(t.y)}`);
      }
      if (d < best - 4) [best, since] = [d, Date.now()];
      if (Date.now() - since > 1500) {
        // Stuck: a step to the side, then on.
        await this.hold([Math.random() < 0.5 ? 'KeyA' : 'KeyD', 'KeyS']);
        await this.page.waitForTimeout(300);
        [best, since] = [Infinity, Date.now()];
      }
      await this.hold(this.towards(t));
      await this.page.waitForTimeout(40);
    }
    await this.hold([]);
  }

  /** Living monsters of a kind on the bot's map, nearest first. */
  monsters(mob?: number): EntityId[] {
    const space = apis.world.spaceOf(this.entity)!.id;
    const me = this.at();
    return apis.mobs
      .mobsIn(space)
      .filter((e) => mob === undefined || apis.mobs.mobOf(e)?.mob === mob)
      .filter((e) => apis.combat.health(e) && !apis.combat.health(e)!.dead)
      .sort((a, b) => dist(me, apis.world.position(a)!) - dist(me, apis.world.position(b)!));
  }

  /**
   * Fights one monster to its death: walks up to it, then attacks with the skills while MP
   * lasts (War Cry first, Charge and Slash Blast now and then, Power Strike most) and the
   * basic attack (J) in between. The server aims at the nearest enemy (targeting).
   */
  async fight(target: EntityId): Promise<void> {
    const alive = () => {
      const h = apis.combat.health(target);
      return h !== undefined && !h.dead;
    };
    const deadline = Date.now() + 120_000;
    while (alive()) {
      if (Date.now() > deadline) throw new Error(`monster ${target} did not die`);
      if (apis.combat.health(this.entity)?.dead) {
        const h = apis.combat.health(target);
        throw new Error(`the bot died; its foe has ${h?.hp} of ${h?.max} HP (${diary.join('; ')})`);
      }
      const at = apis.world.position(target);
      if (!at) {
        // Between spaces for a moment: look again on the next frame.
        await this.page.waitForTimeout(100);
        continue;
      }
      if (dist(this.at(), at) > 40) {
        await this.walkTo(
          () => apis.world.position(target),
          34,
          () => !alive(),
        );
        continue;
      }
      const key = this.nextKey();
      await this.page.keyboard.press(key);
      await this.page.waitForTimeout(key === 'KeyJ' ? 620 : 560);
    }
    await this.hold([]);
  }

  /**
   * Picks up what lies around: walks to each item and presses Z, until none is left that it
   * can reach.
   */
  async pickUp(): Promise<void> {
    const skipped = new Set<number>();
    for (;;) {
      const me = this.at();
      const items = (await shown(this.page))
        .filter((i) => !skipped.has(i.id))
        .sort((a, b) => dist(me, a) - dist(me, b));
      const next = items[0];
      if (!next) return;
      try {
        await this.walkTo(next, 14, undefined, 10_000);
      } catch {
        skipped.add(next.id);
        continue;
      }
      await this.page.keyboard.press('KeyZ');
      await this.page.waitForTimeout(250);
      if ((await shown(this.page)).some((i) => i.id === next.id)) skipped.add(next.id);
    }
  }

  /** Stands by a portal and uses it (E); waits for the next map. */
  async usePortal(at: Point, to: number): Promise<void> {
    await this.walkTo(at, 10);
    await this.page.keyboard.press('KeyE');
    await this.page.locator(`#world[data-map="${to}"]`).waitFor({ timeout: 30_000 });
    await expect.poll(() => this.mapId(), { timeout: 15_000 }).toBe(to);
  }
}

type Ground = { id: number; item: number; x: number; y: number };
/** What the page draws on the ground. */
const shown = (page: Page) =>
  page.evaluate(() =>
    (
      globalThis as unknown as { mmorpgDebug: { world: { ground: { shown(): Ground[] } } } }
    ).mmorpgDebug.world.ground.shown(),
  );

/** What happened on the way, for a failure's message. */
const diary: string[] = [];

/** Every first-time hint the bot has read, in order. */
const hintsRead: string[] = [];

/**
 * Reads the first-time hints as they show, dismissing each ("Got it"), until one says what
 * is looked for; answers that one.
 */
async function readHint(page: Page, until: RegExp): Promise<string> {
  const hint = page.locator('#hint');
  for (;;) {
    await hint.waitFor({ timeout: 15_000 });
    const text = (await hint.textContent()) ?? '';
    const id = await hint.getAttribute('data-hint');
    hintsRead.push(text);
    await hint.getByRole('button', { name: 'Got it' }).click();
    // The next one, if any, replaces it.
    await page.locator(`#hint[data-hint="${id}"]`).waitFor({ state: 'detached' });
    if (until.test(text)) return text;
  }
}

describe('the demo world, played by a bot (B9.0)', () => {
  it(
    'signs up, makes a Warrior, goes through the portal, fights, levels up, wears a drop and beats the Bone King',
    // Longer than the ten minutes the run must stay under, so that bound is a check of its own.
    { timeout: 720_000 },
    async () => {
      const started = Date.now();
      const page = await (
        await browser.newContext({ viewport: { width: 1280, height: 720 } })
      ).newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      const bot = new Bot(page);

      // Sign up as a new player and make a character: every character starts a Warrior.
      await page.goto(client.url);
      await page
        .locator('#game[data-screen="login"]')
        .waitFor({ state: 'attached', timeout: 60_000 });
      await page.getByRole('button', { name: 'New here? Create an account' }).click();
      await page.getByLabel('Email').fill('bot@example.com');
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByLabel('Date of birth').fill('1990-04-12');
      await page.getByLabel('Country').selectOption('US');
      await page.getByLabel('I accept the terms of service and the privacy policy').check();
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await page.locator('#game[data-screen="characters"]').waitFor({ state: 'attached' });
      await page.locator('.slot-empty').first().click();
      await page.getByLabel('New character name').fill('Botan');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      const row = page.locator('.character[data-name="Botan"]');
      await row.waitFor();
      await row.getByRole('button', { name: 'Play' }).click();
      await page.locator('#world[data-character="Botan"]').waitFor({ timeout: 60_000 });
      const [me] = await ts.server.db.query<{ id: number }>(
        "SELECT id FROM characters WHERE name = 'Botan'",
      );
      bot.characterId = me!.id;
      expect((await apis.chars.stats.state(bot.characterId)).jobId).toBe(0);

      // In the town, with a sword in hand and the four skills on keys 1 to 4.
      expect(bot.mapId()).toBe(MAPS.town);
      await expect
        .poll(async () => (await apis.inventory.worn(bot.characterId)).weapon?.itemId)
        .toBe(ITEMS.shortSword);
      for (const [i] of DEMO_STARTER_SKILLS.entries()) {
        await page
          .locator(`#skill-bar .hud-slot[data-slot="${i}"][data-kind="skill"]`)
          .waitFor({ timeout: 15_000 });
      }
      // The starting potions on keys 6 and 7.
      for (const { slot } of DEMO_STARTER_ITEMS) {
        await page
          .locator(`#skill-bar .hud-slot[data-slot="${slot}"][data-kind="item"]`)
          .waitFor({ timeout: 15_000 });
      }
      // The first-time hints say the keys, once each.
      await readHint(page, /WASD/);
      await readHint(page, /press E/);
      await page.waitForTimeout(800);
      await writeFile(resolve(dir, 'demo-town.png'), await page.screenshot());

      // Down the street to the portal, and through it to the meadow.
      await bot.usePortal(TOWN_GATE, MAPS.meadow);
      await readHint(page, /Press J/);
      await readHint(page, /1 to 4/);

      // The first slime with the basic attack (J) alone: J swings and hits, and the slime falls.
      const level = async () => (await apis.chars.progress.progress(bot.characterId)).level;
      await expect
        .poll(() => bot.monsters(MOBS.slime).length, { timeout: 30_000 })
        .toBeGreaterThan(0);
      const castsBefore = [...casts.values()].reduce((a, b) => a + b, 0);
      basicOnly = true;
      await bot.fight(bot.monsters(MOBS.slime)[0]!);
      basicOnly = false;
      expect(basicHits).toBeGreaterThan(0);
      expect([...casts.values()].reduce((a, b) => a + b, 0)).toBe(castsBefore);
      await bot.pickUp();
      // Then slimes with J and the skills, until the first level-up, picking up the drops.
      let kills = 1;
      while ((await level()) < 2) {
        await expect
          .poll(() => bot.monsters(MOBS.slime).length, { timeout: 30_000 })
          .toBeGreaterThan(0);
        await bot.fight(bot.monsters(MOBS.slime)[0]!);
        kills++;
        await bot.pickUp();
        if (kills > 12) throw new Error('no level-up after 12 slimes');
      }
      expect(await level()).toBe(2);
      await expect
        .poll(() => page.locator('#hud-bar').getAttribute('data-level'), { timeout: 15_000 })
        .toBe('2');
      await writeFile(resolve(dir, 'demo-meadow.png'), await page.screenshot());

      // The drops are in the bag: wear the hood from it (double-click).
      expect(await apis.inventory.count(bot.characterId, ITEMS.hood)).toBeGreaterThan(0);
      await page.keyboard.press('KeyI');
      const bag = page.locator('#inventory-bag');
      await bag.waitFor();
      await bag.locator(`[data-bag="equipment"][data-item="${ITEMS.hood}"]`).first().dblclick();
      await expect
        .poll(async () => (await apis.inventory.worn(bot.characterId)).hat?.itemId, {
          timeout: 15_000,
        })
        .toBe(ITEMS.hood);
      // Leather armour, now that the level allows it; then close the bag.
      await bag
        .locator(`[data-bag="equipment"][data-item="${ITEMS.leatherArmor}"]`)
        .first()
        .dblclick();
      await expect
        .poll(async () => (await apis.inventory.worn(bot.characterId)).top?.itemId, {
          timeout: 15_000,
        })
        .toBe(ITEMS.leatherArmor);
      await page.keyboard.press('KeyI');
      await bag.waitFor({ state: 'detached' });

      // Key 6 drinks a Red Potion, key 7 a Blue Potion: one each.
      const drink = async (key: string, item: number) => {
        const before = await apis.inventory.count(bot.characterId, item);
        await page.keyboard.press(key);
        await expect
          .poll(() => apis.inventory.count(bot.characterId, item), { timeout: 15_000 })
          .toBe(before - 1);
      };
      await drink('Digit6', ITEMS.redPotion);
      await page.waitForTimeout(200);
      await drink('Digit7', ITEMS.bluePotion);

      // South along the path to the ruins' gate.
      const path = MEADOW_RUINS_GATE.x;
      await bot.walkTo({ x: path, y: bot.at().y }, 12);
      await bot.usePortal(MEADOW_RUINS_GATE, MAPS.ruins);
      await readHint(page, /Bone King/);
      // On the way the hints for the pick-up key, the bag, the gear worn and the level-up were
      // sent (the bot read some; others went by themselves while it fought), each once.
      const sent = await ts.server.db.query<{ hint_id: number }>(
        'SELECT hint_id FROM hints_seen WHERE character_id = $1 ORDER BY hint_id',
        [bot.characterId],
      );
      expect(sent.map((r) => r.hint_id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(new Set(hintsRead).size).toBe(hintsRead.length);

      // North into the bats' chamber: every bat, then on to the Bone King.
      const king = () => bot.monsters(MOBS.boneKing)[0];
      await expect.poll(() => king() !== undefined, { timeout: 30_000 }).toBe(true);
      const boss = king()!;
      await bot.walkTo({ x: RUINS_ARRIVAL.x, y: BAT_CHAMBER.y + BAT_CHAMBER.height }, 16);
      await expect
        .poll(() => bot.monsters(MOBS.bat).length, { timeout: 30_000 })
        .toBeGreaterThan(0);
      for (let bats = 0; bats < 4 && bot.monsters(MOBS.bat).length > 0; bats++) {
        await bot.fight(bot.monsters(MOBS.bat)[0]!);
        await bot.pickUp();
      }
      const deadline = Date.now() + 240_000;
      for (;;) {
        if (Date.now() > deadline) throw new Error('did not reach the Bone King');
        // Every turn waits a frame, so the server and the page run between them.
        await page.waitForTimeout(50);
        const near = bot
          .monsters()
          .filter((e) => e !== boss && dist(bot.at(), apis.world.position(e)!) < 90);
        if (near.length > 0) {
          await bot.fight(near[0]!);
          continue;
        }
        if (dist(bot.at(), apis.world.position(boss)!) < 150) break;
        await bot.walkTo({ x: KING_HOME.x, y: KING_HOME.y + 60 }, 140, () =>
          bot.monsters().some((e) => e !== boss && dist(bot.at(), apis.world.position(e)!) < 90),
        );
        if (dist(bot.at(), apis.world.position(boss)!) < 150) break;
      }
      diary.push(
        `at the Bone King: level ${await level()}, HP ${JSON.stringify(apis.combat.health(bot.entity))}, MP ${bot.mp()}, casts ${JSON.stringify([...casts])}`,
      );
      await bot.fight(boss);
      expect(apis.combat.health(boss)?.dead ?? true).toBe(true);
      await page.waitForTimeout(800);
      await writeFile(resolve(dir, 'demo-ruins.png'), await page.screenshot());
      // The boss's drops on the ground: its War Axe (no other monster drops one) and its gold.
      await expect
        .poll(async () => (await shown(page)).some((i) => i.item === ITEMS.warAxe), {
          timeout: 15_000,
        })
        .toBe(true);
      const axe = (await shown(page)).find((i) => i.item === ITEMS.warAxe)!;
      expect(
        (await shown(page)).some((i) => i.item === 0 && dist(i, axe) < 120),
        'gold beside the axe',
      ).toBe(true);

      // Fought with every skill; levelled; all in a few minutes here.
      for (const s of DEMO_STARTER_SKILLS) expect(casts.get(s) ?? 0).toBeGreaterThan(0);
      expect(await level()).toBeGreaterThanOrEqual(3);
      expect(Date.now() - started).toBeLessThan(10 * 60_000);
      expect(errors).toEqual([]);
    },
  );
});
