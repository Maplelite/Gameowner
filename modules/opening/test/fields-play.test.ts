import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { LootApi } from '@mmorpg/module-loot';
import type { MobsApi } from '@mmorpg/module-mobs';
import type { MovementApi } from '@mmorpg/module-movement';
import { ITEMS, MAPS, TIDEWICK_SPAWN } from '../src/index.js';
import { MOB_SPECS, type MobSpec } from '../src/fields/monsters.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

/**
 * The island fields played by a bot on a real server with the opening seeded (G4, the
 * done-when): from Tidewick it takes each portal to the beach, the meadow, the marsh, the
 * cave and the orchard, kills a monster in each for EXP, a drop and gold, picks the drop up,
 * and then plays from level 1 to 10 on the island, choosing a field by its level. The bot
 * reads the portals the server published and crosses them with `usePortal`; the browser
 * test (tests/e2e/opening-fields.test.ts) walks the same roads on foot.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
let apis: {
  world: WorldApi;
  mobs: MobsApi;
  combat: CombatApi;
  loot: LootApi;
  chars: CharactersApi;
  inventory: InventoryApi;
  movement: MovementApi;
};

const probe = defineModule({
  manifest: {
    id: 'fields-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      'core-world': '^0.1.0',
      mobs: '^0.1.0',
      combat: '^0.1.0',
      loot: '^0.1.0',
      characters: '^0.1.0',
      inventory: '^0.1.0',
      movement: '^0.1.0',
    },
  },
  start(c) {
    apis = {
      world: c.modules.api<WorldApi>('core-world')!,
      mobs: c.modules.api<MobsApi>('mobs')!,
      combat: c.modules.api<CombatApi>('combat')!,
      loot: c.modules.api<LootApi>('loot')!,
      chars: c.modules.api<CharactersApi>('characters')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      movement: c.modules.api<MovementApi>('movement')!,
    };
  },
});

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

async function boot(): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  return ts;
}

/** One choice of each paperdoll sample category, as the creation screen sends them. */
const LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

let names = 0;

/** The bot: a new character standing in Tidewick, and what it does from there. */
class Bot {
  entity: EntityId = -1;
  kills = 0;
  gold = 0;
  drops = 0;

  private constructor(readonly id: number) {}

  static async make(t: TestServer): Promise<Bot> {
    const cookie = await signUp(t, `bot${++names}@example.com`);
    const res = await fetch(t.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: `Bot${names}`, appearance: LOOK }),
    });
    const { character } = (await res.json()) as { character: { id: number } };
    const bot = new Bot(character.id);
    await apis.chars.stats.load(bot.id);
    const space = apis.world.field(MAPS.tidewick).id;
    bot.entity = apis.world.spawn(space, TIDEWICK_SPAWN, bot.id);
    return bot;
  }

  get map(): number {
    return apis.world.instance(apis.world.spaceOf(this.entity)!.id)!.mapId;
  }

  get space(): string {
    return apis.world.spaceOf(this.entity)!.id;
  }

  at() {
    return apis.world.position(this.entity)!;
  }

  progress() {
    return apis.chars.progress.progress(this.id);
  }

  /** The portals to take from here to a map, found in the published portals. */
  route(to: number): number[] {
    const seen = new Map<number, number | null>([[this.map, null]]);
    const via = new Map<number, { portal: number; from: number }>();
    for (const queue = [this.map]; queue.length;) {
      const here = queue.shift()!;
      for (const p of apis.world.portalsIn(apis.world.field(here).id)) {
        if (seen.has(p.target_map)) continue;
        seen.set(p.target_map, here);
        via.set(p.target_map, { portal: p.id, from: here });
        queue.push(p.target_map);
      }
    }
    const path: number[] = [];
    for (let at = to; at !== this.map;) {
      const step = via.get(at);
      if (!step) throw new Error(`no way from map ${this.map} to ${to}`);
      path.unshift(step.portal);
      at = step.from;
    }
    return path;
  }

  /** Goes to a map: stands at each portal and uses it. */
  async goTo(to: number): Promise<void> {
    for (const id of this.route(to)) {
      const portal = apis.world.portalsIn(this.space).find((p) => p.id === id)!;
      apis.movement.teleport(this.entity, portal.x, portal.y);
      const result = apis.world.usePortal(this.entity, id);
      expect(result.ok, `portal ${id} from map ${this.map}`).toBe(true);
      await until(() => this.map === portal.target_map, 5000, 'the new map');
    }
  }

  /** Living, standing monsters of a kind (or any) on the map, nearest first. */
  monsters(spec?: MobSpec): EntityId[] {
    const me = this.at();
    return apis.mobs
      .mobsIn(this.space)
      .filter((e) => !spec || apis.mobs.mobOf(e)?.mob === spec.id)
      .filter((e) => apis.combat.health(e) && !apis.combat.health(e)!.dead)
      .filter((e) => apis.world.position(e))
      .sort(
        (a, b) =>
          Math.hypot(me.x - apis.world.position(a)!.x, me.y - apis.world.position(a)!.y) -
          Math.hypot(me.x - apis.world.position(b)!.x, me.y - apis.world.position(b)!.y),
      );
  }

  /**
   * Kills one monster of a kind: goes to it, strikes it down, takes what it drops. With
   * `certain` (every roll lands) it waits for the drop too.
   */
  async kill(
    spec: MobSpec,
    certain = false,
  ): Promise<{ exp: number; items: number[]; gold: number }> {
    await until(() => this.monsters(spec).length > 0, 10_000, `a ${spec.name}`);
    const mob = this.monsters(spec)[0]!;
    const at = apis.world.position(mob)!;
    apis.movement.teleport(this.entity, at.x - 20, at.y);
    const before = await this.progress();
    const hits = apis.combat.damage(mob, 100_000, { source: this.entity });
    expect(hits).toBeGreaterThan(0);
    expect(apis.combat.health(mob)?.dead).toBe(true);
    // The kill is handled in the next ticks: EXP first, then the drops.
    const deadline = performance.now() + 5000;
    for (;;) {
      const now = await this.progress();
      const dropped = apis.loot.groundIn(this.space).some((g) => g.owners.includes(this.id));
      if ((now.exp > before.exp || now.level > before.level) && (dropped || !certain)) break;
      if (performance.now() > deadline) throw new Error(`the kill of ${spec.name} gave nothing`);
      await new Promise((r) => setTimeout(r, 10));
    }
    await apis.loot.idle();
    const taken = { exp: 0, items: [] as number[], gold: 0 };
    for (const g of apis.loot.groundIn(this.space)) {
      if (!g.owners.includes(this.id)) continue;
      apis.movement.teleport(this.entity, g.x, g.y);
      try {
        await apis.loot.pickup(this.id, g.id);
      } catch {
        continue;
      }
      if (g.stack) taken.items.push(g.stack.item);
      else taken.gold += g.gold;
    }
    this.kills++;
    this.gold += taken.gold;
    this.drops += taken.items.length;
    const after = await this.progress();
    taken.exp = after.exp - before.exp + (after.level - before.level) * 1e9;
    return taken;
  }
}

const spec = (key: string) => MOB_SPECS.find((m) => m.key === key)!;
const FIELDS: [number, string][] = [
  [MAPS.beach, 'snail'],
  [MAPS.meadow, 'bunny'],
  [MAPS.marsh, 'mouse'],
  [MAPS.cave, 'cave_rat'],
  [MAPS.orchard, 'ash_slime'],
];

describe('the island fields on a real server', () => {
  it(
    'publishes clean, and a bot walks Tidewick to each field and kills for EXP, a drop and gold',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      expect(t.logs.filter((l) => l.msg === 'the seeded content has warnings')).toEqual([]);
      // Every drop drops, so the bot's path is the same each run.
      apis.loot.rollWith(() => 0);
      const bot = await Bot.make(t);
      expect(bot.map).toBe(MAPS.tidewick);
      // Nothing is on the fields until someone is there to see.
      for (const [map, key] of FIELDS) {
        await bot.goTo(map);
        expect(bot.map).toBe(map);
        const mob = spec(key);
        await until(() => bot.monsters(mob).length > 0, 10_000, `the ${mob.name}s`);
        // The field is full of its monsters, all passive.
        await until(
          () => apis.mobs.mobsIn(bot.space).length >= 10,
          10_000,
          'the spawners to fill the field',
        );
        const got = await bot.kill(mob, true);
        expect(got.exp, `EXP in map ${map}`).toBeGreaterThan(0);
        expect(got.items, `a drop in map ${map}`).toContain(mob.part);
        expect(got.gold, `gold in map ${map}`).toBeGreaterThan(0);
        expect(await apis.inventory.count(bot.id, mob.part)).toBeGreaterThan(0);
        // The way home: every field is a road from Tidewick and back.
        expect(bot.route(MAPS.tidewick).length).toBeGreaterThan(0);
      }
      // Back to Tidewick by the same roads.
      await bot.goTo(MAPS.tidewick);
      expect(bot.map).toBe(MAPS.tidewick);
    },
  );

  it(
    'refuses a portal from too far, and wakes the fallen in Tidewick',
    { timeout: 120_000 },
    async () => {
      const t = await boot();
      const bot = await Bot.make(t);
      const portal = apis.world.portalsIn(bot.space).find((p) => p.target_map === MAPS.beach)!;
      // The square is far from the south gate.
      expect(apis.world.usePortal(bot.entity, portal.id)).toEqual({ ok: false, reason: 'too_far' });
      expect(bot.map).toBe(MAPS.tidewick);
      // A portal of another map is not here.
      const other = apis.world.portalsIn(apis.world.field(MAPS.beach).id)[0]!;
      expect(apis.world.usePortal(bot.entity, other.id)).toEqual({ ok: false, reason: 'not_here' });
      // Every field's return point is Tidewick's spawn.
      await bot.goTo(MAPS.cave);
      const back = apis.world.returnPoint(bot.space);
      expect(back.mapId).toBe(MAPS.tidewick);
      const town = apis.world.spawnPoint(apis.world.field(MAPS.tidewick).id);
      expect({ x: back.x, y: back.y }).toEqual({ x: town.x, y: town.y });
    },
  );

  it(
    'lets a bot level from 1 to 10 on the island, field by field',
    { timeout: 300_000 },
    async () => {
      const t = await boot();
      // The EXP rate is the owner's setting; the bot plays with a high one to be quick, but not
      // so high that Classic's small early EXP table skips fields.
      await t.server.settings.set('characters', { expRate: 6 });
      const bot = await Bot.make(t);
      const visited = new Set<number>();
      const kinds = new Set<string>();
      /** The monster a character of this level hunts: the strongest that is not above it. */
      const target = (level: number): MobSpec =>
        MOB_SPECS.filter((m) => !m.mini && m.level <= level).sort((a, b) => b.level - a.level)[0]!;
      let level = (await bot.progress()).level;
      expect(level).toBe(1);
      for (let guard = 0; level < 10 && guard < 400; guard++) {
        const mob = target(level);
        if (bot.map !== mob.map) await bot.goTo(mob.map);
        visited.add(bot.map);
        await bot.kill(mob);
        kinds.add(mob.key);
        level = (await bot.progress()).level;
      }
      expect(level).toBe(10);
      // It had to move through the fields to do it, and drops came on the way.
      expect(visited.size).toBeGreaterThanOrEqual(4);
      expect(kinds.size).toBeGreaterThanOrEqual(5);
      expect(bot.gold).toBeGreaterThan(0);
      expect(bot.drops).toBeGreaterThan(0);
      expect(ITEMS.snailShell).toBeGreaterThan(0);
    },
  );
});
