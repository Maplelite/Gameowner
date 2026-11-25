import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import {
  circleBlocked,
  decodeChunks,
  defineModule,
  parseMobLook,
  standardEvents,
  type ModuleContext,
} from '@mmorpg/sdk';
import { startingKits, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import { expTable, jobs } from '@mmorpg/module-classes';
import { mapChunks, mapObjects, maps, objectSets, portals } from '@mmorpg/module-core-world';
import { hintDefs, hintsMessage, type HintsApi } from '@mmorpg/module-hints';
import { refusedMessage, usedMessage, useItem, type InventoryApi } from '@mmorpg/module-inventory';
import { itemDefs } from '@mmorpg/module-items';
import { lootTables } from '@mmorpg/module-loot';
import { mobDefs, spawners } from '@mmorpg/module-mobs';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import { HOTBAR_KINDS, hotbarMessage, skillDefs, type SkillsApi } from '@mmorpg/module-skills';
import {
  DEMO_STARTER_ITEMS,
  DEMO_STARTER_SKILLS,
  EXP_TABLE,
  ITEMS,
  JOBS,
  KING_HOME,
  MAPS,
  MEADOW_FROM_RUINS,
  MEADOW_FROM_TOWN,
  MEADOW_RUINS_GATE,
  MOBS,
  RUINS_ARRIVAL,
  SKILLS,
  TOWN_GATE,
  TOWN_SPAWN,
  type DemoWorldApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';
import { readLpcManifest } from '../../../tests/support/lpc.js';

/**
 * The demo world (B9.0) on the server: the seed builds it on an empty database, only when
 * its switch is on (so other tests keep their own sample content), and only once; it
 * publishes with no error; a new character starts in the town as a Warrior with a sword in
 * hand, potions and the four skills on keys 1 to 4; the maps can be walked as the bot walks
 * them; the numbers give level 3 to 5 in about ten minutes; first-time hints show once.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
let ctx: ModuleContext;

const probe = defineModule({
  manifest: {
    id: 'demo-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      'demo-world': '^0.1.0',
      hints: '^0.1.0',
      inventory: '^0.1.0',
      skills: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.characterLeftWorld, (e) => void left.push(e.characterId));
  },
  start(c) {
    ctx = c;
  },
});

/** Characters that have left the world (their leave saved). */
const left: number[] = [];

afterEach(async () => {
  await ts?.server.stop();
  ts = undefined;
});

/** A server with every enabled module, on an empty database; `demo` turns the seed on. */
async function boot(demo: boolean): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  if (demo) await ts.server.settings.set('demo-world', { seed: true });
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

const errorsOf = (issues: { severity: string }[]) => issues.filter((i) => i.severity === 'error');
const demo = () => ctx.modules.api<DemoWorldApi>('demo-world')!;

/** The skill bar's slots in order: [slot, kind, ref]. */
const DEMO_BAR = [
  ...DEMO_STARTER_SKILLS.map((s, i) => [i, 'skill', s]),
  ...DEMO_STARTER_ITEMS.map((s) => [s.slot, 'item', s.item]),
];

/** A character of the account `cookie` signs in to enters the world, with what it hears. */
async function enter(t: TestServer, cookie: string, id: number) {
  const res = await fetch(t.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket } = (await res.json()) as { ticket: string };
  const client = new GameClient();
  const heard = {
    entered: false,
    hints: [] as number[],
    bars: [] as { slot: number; kind: string; ref: number }[][],
    used: [] as { request: string; item: number }[],
    refused: [] as { request: string; messageKey: string; params: Record<string, string> }[],
  };
  client.on(enteredWorld, () => (heard.entered = true));
  client.on(hintsMessage, (m) => heard.hints.push(...m.hints.map((h) => h.id)));
  client.on(hotbarMessage, (m) =>
    heard.bars.push(m.slots.map((x) => ({ ...x, kind: HOTBAR_KINDS[x.kind] ?? 'empty' }))),
  );
  client.on(usedMessage, (m) => void heard.used.push(m));
  client.on(refusedMessage, (m) =>
    heard.refused.push({
      ...m,
      params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
    }),
  );
  client.register(enterWorld, useItem);
  await client.connect({ url: t.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: id });
  client.flush();
  await until(() => heard.entered, 10_000, 'entered');
  return { client, heard };
}

async function newCharacter(t: TestServer, email: string, name: string) {
  const cookie = await signUp(t, email);
  const res = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name, appearance: LOOK }),
  });
  const body = (await res.json()) as { character?: { id: number } };
  if (!body.character) throw new Error(`no character: ${res.status} ${JSON.stringify(body)}`);
  return { cookie, id: body.character.id };
}

describe('the demo world (B9.0)', () => {
  it('is not seeded unless switched on: a test game keeps the starter field alone', async () => {
    const t = await boot(false);
    expect(await t.server.seed()).toContain('demo-world');
    const ids = (await t.server.content.drafts(maps)).map((d) => d.row.id);
    expect(ids).toEqual([1]);
    expect(await t.server.content.drafts(mobDefs)).toEqual([]);
    expect((await t.server.content.drafts(startingKits))[0]!.row).toMatchObject({ map_id: 1 });
    expect(errorsOf((await t.server.content.publish({ author: 'test' })).issues)).toEqual([]);
    // No starter skills either: a character of a test game learns nothing by itself.
    const { id } = await newCharacter(t, 'ann@example.com', 'Ann');
    await demo().starting(id);
    expect(await ctx.modules.api<SkillsApi>('skills')!.hotbar(id)).toEqual([]);
    expect([...(await ctx.modules.api<SkillsApi>('skills')!.learned(id)).keys()]).toEqual([]);
  });

  it(
    'builds on an empty database through the first start, publishes clean, once',
    { timeout: 60_000 },
    async () => {
      const t = await boot(true);
      const version = await t.server.seedIfEmpty();
      expect(version).toBeGreaterThan(0);
      // Clean: no warnings (the Blue Potion restores MP through characters.restore, B6.3).
      const warnings = t.logs.filter((l) => l.msg === 'the seeded content has warnings');
      expect(warnings.map((w) => w.data)).toEqual([]);
      const snap = ctx.content.snapshot();
      // A town, a hunting field and a small dungeon (and the starter field, unused).
      expect([...snap.all(maps).values()].map((m) => m.id).sort()).toEqual([
        1,
        MAPS.town,
        MAPS.meadow,
        MAPS.ruins,
      ]);
      const town = snap.get(maps, MAPS.town)!;
      expect(town).toMatchObject({
        name: 'demo-world.map.town',
        spawn_x: TOWN_SPAWN.x,
        spawn_y: TOWN_SPAWN.y,
      });
      // Every demo map returns to the town (where the dead wake), with its objects placed.
      for (const id of [MAPS.town, MAPS.meadow, MAPS.ruins]) {
        expect(snap.get(maps, id)!.return_map).toBe(MAPS.town);
      }
      const objects = [...snap.all(mapObjects).values()];
      expect(objects.filter((o) => o.map === MAPS.town).length).toBeGreaterThan(20);
      expect(objects.filter((o) => o.map === MAPS.meadow).length).toBeGreaterThan(20);
      expect(objects.filter((o) => o.map === MAPS.ruins).length).toBeGreaterThan(10);
      const set = snap.get(objectSets, 'demo-objects')!;
      expect(await t.server.assets.has(set.image)).toBe(true);
      expect(set.credits).toMatch(/Liberated Pixel Cup/);
      // 3 kinds of monster and a boss, with a loot table that drops gold each.
      const mobs = [...snap.all(mobDefs).values()];
      expect(mobs.map((m) => m.id).sort()).toEqual(Object.values(MOBS).sort());
      expect(mobs.filter((m) => m.boss).map((m) => m.id)).toEqual([MOBS.boneKing]);
      for (const m of mobs) {
        expect(snap.get(lootTables, m.loot_table)!.gold_chance).toBeGreaterThan(0);
        expect(m.sprite).not.toBe('');
      }
      // Every look names art the game client has: a monster sheet it ships, or LPC parts and
      // palettes of its paper-doll manifest with a body (else it draws a stand-in).
      const art = resolve(root, 'packages/client-web/public/assets');
      const sheets = JSON.parse(readFileSync(resolve(art, 'lpc-monsters/monsters.json'), 'utf8'));
      const lpc = readLpcManifest();
      for (const m of mobs) {
        const parsed = parseMobLook(m.sprite);
        if (!('look' in parsed)) throw new Error(`mob ${m.id}: ${parsed.error}`);
        const look = parsed.look;
        if (look.kind === 'sheet') {
          expect(Object.keys(sheets), `mob ${m.id}`).toContain(look.sheet);
        } else {
          expect(look.kind, `mob ${m.id}`).toBe('paperdoll');
          if (look.kind !== 'paperdoll') continue;
          expect(look.layers.body, `mob ${m.id} has a body`).toBeDefined();
          for (const [layer, worn] of Object.entries(look.layers)) {
            expect(Object.keys(lpc.parts), `mob ${m.id} ${layer}`).toContain(worn!.part);
            if (worn!.palette) {
              expect(Object.keys(lpc.palettes), `mob ${m.id} ${layer}`).toContain(worn!.palette);
            }
          }
        }
      }
      const king = snap.get(mobDefs, MOBS.boneKing)!;
      expect(king.skills.map((s) => s.skill)).toEqual([SKILLS.boneSlam, SKILLS.boneToss]);
      // The slam is telegraphed: its circle shows before it lands.
      expect(snap.get(skillDefs, SKILLS.boneSlam)!.spawn).toMatchObject({
        kind: 'zone',
        delay_ms: 900,
      });
      const spawned = [...snap.all(spawners).values()];
      expect(new Set(spawned.filter((s) => s.map === MAPS.meadow).map((s) => s.mob))).toEqual(
        new Set([MOBS.slime, MOBS.watcher]),
      );
      expect(new Set(spawned.filter((s) => s.map === MAPS.ruins).map((s) => s.mob))).toEqual(
        new Set([MOBS.bat, MOBS.boneKing]),
      );
      // Field monsters from level 1 to 5.
      for (const s of spawned.filter((x) => x.map === MAPS.meadow)) {
        expect(snap.get(mobDefs, s.mob)!.level).toBeLessThanOrEqual(5);
      }
      // One class with a basic attack (its sword) and four skills of different kinds.
      expect([...snap.all(jobs).values()].map((j) => j.id).sort((a, b) => a - b)).toEqual([
        JOBS.warrior,
        JOBS.monsters,
      ]);
      const mine = [...snap.all(skillDefs).values()].filter((s) => s.job === JOBS.warrior);
      expect(mine.map((s) => s.id).sort()).toEqual([...DEMO_STARTER_SKILLS].sort());
      const power = snap.get(skillDefs, SKILLS.powerStrike)!;
      // The main attack costs MP and has no cooldown (owner, combat-fight-rhythm).
      expect(power.cost.mp).toBeGreaterThan(0);
      expect(power.timing.cooldown_ms).toBe(0);
      expect(snap.get(skillDefs, SKILLS.slashBlast)!.targeting.max_targets).toBeGreaterThan(1);
      expect(snap.get(skillDefs, SKILLS.warCry)!.category).toBe('buff');
      expect(snap.get(skillDefs, SKILLS.charge)!.movement.kind).toBe('dash');
      // 5 to 8 items: weapons, armour that shows, potions; gear rolls its stats.
      const items = [...snap.all(itemDefs).values()];
      expect(items.length).toBeGreaterThanOrEqual(5);
      expect(items.length).toBeLessThanOrEqual(8);
      const gear = items.filter((i) => i.kind === 'equipment');
      for (const g of gear) {
        expect(g.look.length).toBeGreaterThan(0);
        expect(g.stats.some((s) => s.variance > 0)).toBe(true);
      }
      expect(snap.get(itemDefs, ITEMS.warAxe)!.stat_minimums).toEqual([{ stat: 'str', min: 20 }]);
      expect(items.filter((i) => i.kind === 'consumable').length).toBe(2);
      expect([...snap.all(hintDefs).values()].length).toBeGreaterThanOrEqual(6);
      expect(snap.get(statDefs, 'max_hp')!.kind).toBe('derived');
      // Seeding again (a restart) writes nothing, and nothing new is published.
      expect(await t.server.seedIfEmpty()).toBeUndefined();
      const drafts = (await t.server.content.drafts(maps)).length;
      await t.server.seed();
      expect((await t.server.content.drafts(maps)).length).toBe(drafts);
    },
  );

  it(
    'starts a new Warrior in town with a sword in hand, potions and four skills on keys 1 to 4',
    { timeout: 60_000 },
    async () => {
      const t = await boot(true);
      await t.server.seedIfEmpty();
      const { id } = await newCharacter(t, 'bea@example.com', 'Bea');
      const [row] = await t.server.db.query<{ map_id: number; x: number; y: number }>(
        'SELECT map_id, x, y FROM characters WHERE id = $1',
        [id],
      );
      expect(row).toEqual({ map_id: MAPS.town, ...TOWN_SPAWN });
      const inv = ctx.modules.api<InventoryApi>('inventory')!;
      await expect.poll(async () => (await inv.worn(id)).weapon?.itemId).toBe(ITEMS.shortSword);
      expect(await inv.count(id, ITEMS.redPotion)).toBe(5);
      expect(await inv.count(id, ITEMS.bluePotion)).toBe(3);
      const skills = ctx.modules.api<SkillsApi>('skills')!;
      // The four skills on keys 1 to 4, the potions on keys 6 and 7 (the touch potion buttons).
      await demo().starting(id);
      expect((await skills.hotbar(id)).map((s) => [s.slot, s.kind, s.ref])).toEqual(DEMO_BAR);
      expect([...(await skills.learned(id)).entries()].sort()).toEqual(
        DEMO_STARTER_SKILLS.map((s) => [s, 1]),
      );
      const chars = ctx.modules.api<CharactersApi>('characters')!;
      expect((await chars.stats.state(id)).jobId).toBe(JOBS.warrior);
      // The same event again gives nothing twice.
      ctx.events.emit(standardEvents.characterCreated, {
        characterId: id,
        accountId: 1,
        startingItems: [],
      });
      await demo().starting(id);
      expect((await skills.hotbar(id)).map((s) => [s.slot, s.kind, s.ref])).toEqual(DEMO_BAR);
      expect([...(await skills.learned(id)).values()]).toEqual([1, 1, 1, 1]);
    },
  );

  it(
    'shows the town hints once, on entering at once after creation, with the skill bar full',
    { timeout: 60_000 },
    async () => {
      const t = await boot(true);
      await t.server.seedIfEmpty();
      const { cookie, id } = await newCharacter(t, 'cy@example.com', 'Cyra');
      // Straight in after creation, maybe before the skills are learned: the last skill bar
      // the client hears has all four and the two potions.
      const first = await enter(t, cookie, id);
      await until(() => first.heard.hints.length === 2, 10_000, 'the town hints');
      expect(first.heard.hints).toEqual([1, 2]);
      await until(() => first.heard.bars.at(-1)?.length === 6, 10_000, 'the full skill bar');
      expect(first.heard.bars.at(-1)!.map((s) => [s.slot, s.kind, s.ref])).toEqual(DEMO_BAR);
      // Seen: the rows are there, so no entry can send them again.
      const hints = ctx.modules.api<HintsApi>('hints')!;
      expect(await hints.seen(id)).toEqual([1, 2]);
      first.client.close();
      await until(() => left.includes(id), 10_000, 'left the world');
      const again = await enter(t, cookie, id);
      // What an entry shows, asked once more after this one: nothing.
      expect(await hints.entered(id)).toEqual([]);
      await until(() => again.heard.bars.length > 0, 10_000, 'the skill bar again');
      expect(again.heard.hints).toEqual([]);
      again.client.close();
    },
  );

  it(
    'drinks the starting potions from keys 6 and 7: HP and MP back, and their 0.15 s wait',
    { timeout: 60_000 },
    async () => {
      const t = await boot(true);
      await t.server.seedIfEmpty();
      const { cookie, id } = await newCharacter(t, 'dee@example.com', 'Dee');
      await demo().starting(id);
      const p = await enter(t, cookie, id);
      const fight = ctx.modules.api<CombatApi>('combat')!;
      const chars = ctx.modules.api<CharactersApi>('characters')!;
      const inv = ctx.modules.api<InventoryApi>('inventory')!;
      const entity = fight.entityOf(id)!;
      const hp = () => fight.health(entity)!.hp;
      const mp = () => chars.stats.resource(id, 'mp').value;
      fight.damage(entity, 30);
      await chars.stats.spend(id, 'mp', 10);
      const [hp0, mp0] = [hp(), mp()];
      // Key 6 twice at once: one Red Potion; the second meets the shared wait, said in tenths.
      p.client.send(useItem, { request: 'r1', item: ITEMS.redPotion });
      p.client.send(useItem, { request: 'r2', item: ITEMS.redPotion });
      p.client.flush();
      await until(() => p.heard.used.length + p.heard.refused.length === 2, 10_000, 'answers');
      expect(p.heard.used.map((u) => u.request)).toEqual(['r1']);
      expect(p.heard.refused).toEqual([
        {
          request: 'r2',
          messageKey: 'inventory.error.cooldown',
          params: { seconds: expect.stringMatching(/^0\.[12]$/) },
        },
      ]);
      expect(hp()).toBeGreaterThan(hp0);
      expect(await inv.count(id, ITEMS.redPotion)).toBe(4);
      // Key 7 once the wait is over: a Blue Potion gives MP back.
      await new Promise((r) => setTimeout(r, 200));
      p.client.send(useItem, { request: 'b1', item: ITEMS.bluePotion });
      p.client.flush();
      await until(() => p.heard.used.length === 2, 10_000, 'the blue potion');
      expect(mp()).toBeGreaterThan(mp0);
      expect(await inv.count(id, ITEMS.bluePotion)).toBe(2);
      p.client.close();
    },
  );

  it('can be walked as the bot walks it: straight lines from each arrival to each portal', async () => {
    const t = await boot(true);
    await t.server.seed();
    const grids = new Map<number, ReturnType<typeof decodeChunks>>();
    for (const id of [MAPS.town, MAPS.meadow, MAPS.ruins]) {
      const m = (await t.server.content.drafts(maps)).find((d) => d.row.id === id)!.row;
      const chunks = (await t.server.content.drafts(mapChunks))
        .map((d) => d.row)
        .filter((c) => c.map === id);
      grids.set(
        id,
        decodeChunks(
          { width: m.width, height: m.height, tileSize: m.tile_size },
          chunks.map((c) => ({ layer: c.layer as never, cx: c.cx, cy: c.cy, data: c.data })),
        ),
      );
    }
    /** Whether a body of 8 pixels fits all along a straight line. */
    const clear = (map: number, a: { x: number; y: number }, b: { x: number; y: number }) => {
      const g = grids.get(map)!;
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4);
      for (let i = 0; i <= steps; i++) {
        const x = a.x + ((b.x - a.x) * i) / steps;
        const y = a.y + ((b.y - a.y) * i) / steps;
        if (circleBlocked(g, x, y, 8)) return `blocked at ${Math.round(x)},${Math.round(y)}`;
      }
      return 'clear';
    };
    expect(clear(MAPS.town, TOWN_SPAWN, TOWN_GATE)).toBe('clear');
    expect(clear(MAPS.meadow, MEADOW_FROM_TOWN, MEADOW_RUINS_GATE)).toBe('clear');
    expect(clear(MAPS.meadow, MEADOW_FROM_RUINS, MEADOW_RUINS_GATE)).toBe('clear');
    expect(clear(MAPS.ruins, RUINS_ARRIVAL, KING_HOME)).toBe('clear');
    // Every portal leads to a place a body fits, on a demo map.
    for (const { row: p } of await t.server.content.drafts(portals)) {
      const g = grids.get(p.target_map);
      if (!g) continue;
      expect(circleBlocked(g, p.target_x, p.target_y, 8)).toBe(false);
    }
  });

  it('levels a new player to 3 in the meadow and to 4 or 5 by the end of the ruins', async () => {
    const t = await boot(true);
    await t.server.seed();
    const snap = new Map((await t.server.content.drafts(mobDefs)).map((d) => [d.row.id, d.row]));
    const table = (await t.server.content.drafts(expTable)).map((d) => d.row);
    expect(table.map((r) => r.exp)).toEqual([...EXP_TABLE]);
    /** The level a total of EXP reaches. */
    const levelAt = (exp: number) => {
      let level = 1;
      for (const need of EXP_TABLE) {
        if (exp < need) break;
        exp -= need;
        level++;
      }
      return level;
    };
    const exp = (mob: number, kills: number) => snap.get(mob)!.exp * kills;
    // About ten minutes: a few slimes, a few watchers, the bats on the way, the Bone King.
    const meadow = exp(MOBS.slime, 6) + exp(MOBS.watcher, 4);
    expect(levelAt(exp(MOBS.slime, 5))).toBe(2);
    expect(levelAt(meadow)).toBe(3);
    const end = meadow + exp(MOBS.bat, 4) + exp(MOBS.boneKing, 1);
    expect(levelAt(end)).toBeGreaterThanOrEqual(4);
    expect(levelAt(end)).toBeLessThanOrEqual(5);
  });
});
