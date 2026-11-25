import {
  chunkRows,
  mapChunks,
  mapObjects,
  maps,
  portals,
  regions,
} from '@mmorpg/module-core-world';
import { lootTables } from '@mmorpg/module-loot';
import { mapRules, mobDefs, spawners } from '@mmorpg/module-mobs';
import { dungeonDefs } from '@mmorpg/module-dungeons';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { STORY_GIVERS } from '../story/main.js';
import { dockEventOf } from './travel.js';
import { CAPITAL_SIZE, CAPITAL_SPOTS } from '../capitals/layout.js';
import { build, type Layout } from '../fields/maps.js';
import { MAPS } from '../ids.js';
import { px, T } from '../tidewick/build.js';
import { OBJECT_SET, readAtlas } from '../tidewick/world.js';
import {
  BIOMES,
  markerOf,
  dropsOf,
  FIELD_SIZE,
  lookOf,
  readWorld,
  slotTile,
  TOWN_SIZE,
  type Biome,
  type Monster,
  type World,
} from '../world/build.js';
import type { Part, Writer } from '../write.js';

/**
 * The world from level 10 to 100 (owner, 19 November: "Import all of them"; the Project's
 * world, settlement and drop plans): 32 towns, 274 maps joined by portals, their monsters with
 * their drops, and the towns' people, whose services say they are not open yet. The maps are
 * plain first drafts (a biome's ground, lanes between the portals, a few trees and rocks) for
 * the owner to shape in the editor.
 */

const PLAYER_SPEED = 150;
const capitals = new Set<number>([MAPS.candlemere, MAPS.portSaffron]);

/**
 * The standard monster curve (plans/exp-and-monster-stats.md: Classic's anchors to 75, then
 * carried on to 100): level → HP, EXP, physical and magic damage, defences, accuracy, avoid.
 */
const CURVE: [number, number, number, number, number, number, number, number, number][] = [
  [1, 45, 2, 3, 0, 0, 0, 35, 0],
  [10, 172, 19, 27, 0, 0, 0, 62, 4],
  [20, 450, 38, 90, 0, 5, 10, 90, 12],
  [30, 850, 60, 150, 0, 10, 10, 110, 20],
  [40, 1800, 100, 200, 0, 10, 15, 124, 25],
  [50, 2950, 133, 287, 0, 15, 15, 129, 27],
  [60, 5184, 211, 306, 336, 15, 15, 150, 35],
  [70, 9328, 337, 386, 386, 25, 5, 144, 41],
  [75, 12535, 429, 410, 410, 5, 25, 147, 48],
  [80, 15500, 480, 430, 430, 15, 15, 160, 50],
  [90, 22000, 620, 470, 470, 15, 15, 170, 55],
  [100, 30000, 760, 510, 510, 15, 20, 180, 60],
];

/** The curve at a level, read straight between its rows. */
export function curveAt(level: number): number[] {
  const i = CURVE.findIndex((r) => r[0] >= level);
  if (i <= 0) return CURVE[i === 0 ? 0 : CURVE.length - 1]!.slice(1);
  const [a, b] = [CURVE[i - 1]!, CURVE[i]!];
  const t = (level - a[0]) / (b[0] - a[0]);
  return a.slice(1).map((v, k) => v + (b[k + 1]! - v) * t);
}

/** A monster's numbers: the curve at its level, times its role's (mini-boss, boss). */
export function numbers(m: Monster) {
  const [hp, exp, pdmg, mdmg, pdef, mdef, acc, avoid] = curveAt(m.level) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const [h, e, d] =
    m.rank === 'boss' ? [150, 80, 1.8] : m.rank === 'mini' ? [20, 15, 1.4] : [1, 1, 1];
  return {
    hp: Math.round(hp * h),
    exp: Math.round(exp * e),
    gold: 1.2 * Math.pow(m.level, 1.3) * (m.rank ? 10 : 1),
    attack: Math.round(pdmg * d),
    magicAttack: Math.round(mdmg * d),
    defense: Math.round(pdef),
    magicDefense: Math.round(mdef),
    accuracy: Math.round(acc),
    avoid: Math.round(avoid),
  };
}

const mapKey = (id: number) =>
  id === MAPS.candlemere
    ? 'opening.map.candlemere'
    : id === MAPS.portSaffron
      ? 'opening.map.port-saffron'
      : `opening.world.map.${id}`;
const mobKey = (id: number) => `opening.world.mob.${id}`;
const npcKey = (id: number) => `opening.world.npc.${id}`;

/** The world's text: map, monster and people's names, and what the people say. */
export function worldStrings(): Record<string, string> {
  const w = readWorld();
  const out: Record<string, string> = {};
  for (const t of w.towns) out[mapKey(t.id)] = t.name;
  for (const m of w.maps) {
    out[mapKey(m.id)] = m.name;
    for (const mob of m.monsters) out[mobKey(mob.id)] = mob.name;
  }
  for (const p of w.people) {
    out[npcKey(p.id)] = p.name;
    out[`${npcKey(p.id)}.hi`] = p.greeting;
  }
  return out;
}

/** Each link's two portals: a free slot on each map, and where each one arrives. */
function portalsOf(w: World) {
  const used = new Map<number, number>();
  const sizeOf = (id: number) =>
    capitals.has(id) ? CAPITAL_SIZE : w.towns.some((t) => t.id === id) ? TOWN_SIZE : FIELD_SIZE;
  const take = (id: number): [number, number] => {
    if (capitals.has(id)) {
      // The capitals' East Gate, then spots beside it along the wall.
      const n = used.get(id) ?? 0;
      used.set(id, n + 1);
      return [CAPITAL_SPOTS.gate.x - 0.5, CAPITAL_SPOTS.gate.y - 0.5 - n * 3];
    }
    const n = used.get(id) ?? 0;
    used.set(id, n + 1);
    const { width, height } = sizeOf(id);
    return slotTile(n, width, height);
  };
  /** A step from a portal toward the map's middle, so arriving never stands on it again. */
  const inward = (id: number, [x, y]: [number, number]): [number, number] => {
    const { width, height } = sizeOf(id);
    const dx = Math.sign(width / 2 - x) * 2;
    const dy = Math.sign(height / 2 - y) * 2;
    return [x + dx, y + dy];
  };
  const out: {
    id: number;
    map: number;
    at: [number, number];
    to: number;
    arrive: [number, number];
  }[] = [];
  const slots = new Map<number, [number, number][]>();
  w.links.forEach((l, i) => {
    const a = take(l.a);
    const b = take(l.b);
    slots.set(l.a, [...(slots.get(l.a) ?? []), a]);
    slots.set(l.b, [...(slots.get(l.b) ?? []), b]);
    out.push({ id: 50000 + i * 2, map: l.a, at: a, to: l.b, arrive: inward(l.b, b) });
    out.push({ id: 50001 + i * 2, map: l.b, at: b, to: l.a, arrive: inward(l.a, a) });
  });
  return { portals: out, slots };
}

/** The world's dungeon rows, 100 on (the island's are 1 to 20). */
const WORLD_DUNGEONS = 100;

/** A first-draft map: its biome's ground, lanes from each portal to the middle, trees and rocks. */
export function layoutOf(
  id: number,
  name: string,
  biome: Biome,
  size: { width: number; height: number },
  ends: [number, number][],
  town: boolean,
): Layout {
  const { ground, objects } = BIOMES[biome];
  const mid: [number, number] = [Math.floor(size.width / 2), Math.floor(size.height / 2)];
  return {
    id,
    name,
    width: size.width,
    height: size.height,
    ground: () => ground,
    flowers: biome === 'grass' ? 23 : 1_000_000,
    lanes: ends.map((e) => [e, mid]),
    laneTile: T.path,
    blobs: biome === 'coast' ? [[size.width / 2, 2, size.width / 2, 3, T.water]] : [],
    walls: [],
    scatter: objects.map((object) => ({ object, count: town ? 1 : 2 })),
    spawn: mid,
    atmosphere: {},
  };
}

export const world: Part = {
  id: 'world',
  async write(w: Writer) {
    const data = readWorld();
    const { atlas } = await readAtlas();
    const { portals: links, slots } = portalsOf(data);
    const places = [
      ...data.towns.map((t) => ({ id: t.id, biome: t.biome, size: TOWN_SIZE, town: true })),
      ...data.maps.map((m) => ({ id: m.id, biome: m.biome, size: FIELD_SIZE, town: false })),
    ];
    // Dungeons and raids (the world doc's D and R maps) are copies for each party: instance maps
    // with a dungeon row, left by the way they came in.
    const instanced = new Map(
      data.maps.filter((m) => m.flag === 'D' || m.flag === 'R').map((m) => [m.id, m]),
    );
    const outOf = (id: number) => links.find((l) => l.map === id && !instanced.has(l.to));
    for (const [n, p] of places.entries()) {
      // A line every 25 maps: writing the world is the longest part of a first start.
      if (n > 0 && n % 25 === 0)
        w.ctx.log.info('world maps written', { done: n, of: places.length });
      const built = build(
        layoutOf(p.id, mapKey(p.id), p.biome, p.size, slots.get(p.id) ?? [], p.town),
        atlas.objects,
      );
      await w.save(maps, {
        id: p.id,
        name: mapKey(p.id),
        kind: instanced.has(p.id) ? 'instance' : 'field',
        ...(instanced.has(p.id) && outOf(p.id) ? { return_map: outOf(p.id)!.to } : {}),
        width: p.size.width,
        height: p.size.height,
        spawn_x: built.spawn.x,
        spawn_y: built.spawn.y,
        // Ambiance (owner, 20 November): snow in the snowlands, fog in the dark woods.
        atmosphere:
          p.biome === 'snow'
            ? { weather: { kind: 'snow' } }
            : p.biome === 'dark'
              ? { weather: { kind: 'fog', opacity: 0.5 } }
              : {},
        sort: p.id,
      });
      // A field's marker: a 4 x 4 tile place in the middle that a quest can send players to
      // (the owner builds the map round it). Towns have none.
      if (!p.town) {
        const cx = Math.floor(p.size.width / 2);
        const cy = Math.floor(p.size.height / 2);
        for (let y = cy - 2; y < cy + 2; y++)
          for (let x = cx - 2; x < cx + 2; x++) built.grid.setRegion(x, y, markerOf(p.id));
        await w.save(regions, {
          id: markerOf(p.id),
          map: p.id,
          name: mapKey(p.id),
          kind: 'marker',
          data: {},
        });
      }
      for (const row of chunkRows(p.id, built.grid)) await w.save(mapChunks, row);
      for (const [i, [object, tx, ty]] of built.objects.entries())
        await w.save(mapObjects, {
          id: p.id * 1000 + i + 1,
          map: p.id,
          set: OBJECT_SET,
          object,
          x: px(tx),
          y: px(ty),
        });
    }
    for (const l of links)
      await w.save(portals, {
        id: l.id,
        map: l.map,
        x: px(l.at[0] + 0.5),
        y: px(l.at[1] + 0.5),
        radius: 24,
        target_map: l.to,
        target_x: px(l.arrive[0] + 0.5),
        target_y: px(l.arrive[1] + 0.5),
        label: mapKey(l.to),
      });
    if (w.ctx.modules.has('dungeons')) {
      let n = 0;
      for (const m of instanced.values()) {
        const out = outOf(m.id);
        const boss = m.monsters.find((x) => x.rank === 'boss');
        await w.save(dungeonDefs, {
          id: WORLD_DUNGEONS + n++,
          name: mapKey(m.id),
          map: m.id,
          min_level: Math.max(1, m.level - 5),
          max_level: 0,
          party_required: false,
          min_party: 1,
          // A dungeon takes a party; a raid, two.
          max_party: m.flag === 'R' ? 12 : 6,
          time_limit_s: m.flag === 'R' ? 5400 : 3600,
          grace_s: 300,
          linger_s: 60,
          boss: boss?.id ?? 0,
          exit_map: out?.to ?? 0,
          exit_x: out ? px(out.arrive[0] + 0.5) : 0,
          exit_y: out ? px(out.arrive[1] + 0.5) : 0,
        });
      }
    }
    // Monsters, their spawners and drops.
    const monsters = data.maps.flatMap((m) => m.monsters);
    for (const m of monsters) {
      const n = numbers(m);
      await w.save(mobDefs, {
        id: m.id,
        name: mobKey(m.id),
        sprite: `sheet:${m.sheet}`,
        level: m.level,
        hp: n.hp,
        radius: m.rank ? 20 : 12,
        type: 'melee',
        aggro: 'passive',
        leash: m.rank ? 640 : 480,
        reset_ms: m.rank ? 5000 : 0,
        wander_radius: 96,
        speed: Math.round(PLAYER_SPEED * 0.75),
        exp: n.exp,
        loot_table: `w_${m.id}`,
        mini_boss: m.rank !== undefined,
        weapon: 'monster_melee',
        stats: [
          { stat: 'attack', value: n.attack },
          ...(n.magicAttack ? [{ stat: 'magic_attack', value: n.magicAttack }] : []),
          { stat: 'defense', value: n.defense },
          { stat: 'magic_defense', value: n.magicDefense },
          { stat: 'accuracy', value: n.accuracy },
          { stat: 'avoid', value: n.avoid },
          ...(m.rank ? [{ stat: 'knockback_resist', value: 50 }] : []),
        ],
      });
      await w.save(lootTables, {
        key: `w_${m.id}`,
        name: mobKey(m.id),
        gold_chance: 70,
        gold_min: Math.max(1, Math.round(n.gold * 0.8)),
        gold_max: Math.max(1, Math.round(n.gold * 1.2)),
        entries: dropsOf(m, data.maps.find((x) => x.id === m.map)!.name),
      });
      // Monsters roam the middle of the map, clear of the portals at its edges.
      const { width, height } = FIELD_SIZE;
      await w.save(spawners, {
        id: 30000 + (m.id - 10000),
        map: m.map,
        mob: m.id,
        x: px(6),
        y: px(6),
        width: px(width - 12),
        height: px(height - 12),
        count: m.rank ? 1 : 6,
        respawn_ms: m.rank ? (m.rank === 'boss' ? 30 : 20) * 60_000 : 8000,
        respawn_window_ms: m.rank ? 5 * 60_000 : 0,
        marker: m.rank !== undefined,
      });
    }
    for (const m of data.maps) await w.save(mapRules, { map: m.id, aggro: 'monster' });
    // The towns' people, in a ring round each town's middle.
    const byTown = new Map<number, number>();
    for (const p of data.people) {
      const n = byTown.get(p.town) ?? 0;
      byTown.set(p.town, n + 1);
      const angle = (n / 8) * Math.PI * 2 + Math.floor(n / 8) * 0.4;
      const r = 5 + Math.floor(n / 8) * 3;
      await w.save(npcDefs, {
        id: p.id,
        name: npcKey(p.id),
        sprite: lookOf(p.id),
        greeting: `${npcKey(p.id)}.hi`,
        roles: STORY_GIVERS.has(p.id) ? [{ role: 'quests', params: {} }] : [],
      });
      await w.save(placements, {
        id: p.id,
        npc: p.id,
        map: p.town,
        x: px(TOWN_SIZE.width / 2 + Math.cos(angle) * r),
        y: px(TOWN_SIZE.height / 2 + Math.sin(angle) * r * 0.7),
        facing: 'down',
        // A dock town's travel person boards its ferries and airships (parts/travel.ts).
        common_event:
          p.service === 'Tr' && w.ctx.modules.has('travel') && w.ctx.modules.has('events')
            ? (dockEventOf(data.towns.find((t) => t.id === p.town)!.code) ?? null)
            : null,
      });
    }
  },
};
