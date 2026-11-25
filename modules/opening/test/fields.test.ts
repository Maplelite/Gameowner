import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CLIFF_STEP, COLLISION_CELL_PX, parseMobLook, type MapGrid } from '@mmorpg/sdk';
import { ITEMS, MAPS, MOBS } from '../src/index.js';
import { FIELD_LINKS } from '../src/fields/maps.js';
import { ISLE_OBJECTS, readIsleObjects, readIsleTiles } from '../src/isle/art.js';
import type { Atlases, IsleMap } from '../src/isle/map.js';
import { islandMaps } from '../src/isle/maps/index.js';
import {
  ISLAND_TABLE,
  MOB_SPECS,
  PARTS,
  POTION_TABLE,
  lootKey,
  lootRows,
  mobRows,
  monsterNumbers,
  partValue,
  spawnerRows,
} from '../src/fields/monsters.js';
import { SPOTS } from '../src/fields/spots.js';
import { fieldStrings } from '../src/parts/island-fields.js';
import { OPENING_STRINGS } from '../src/strings.js';
import { readAtlas, readTownArt, tidewickMaps, type Atlas } from '../src/tidewick/world.js';
import { TIDEWICK_SPAWN } from '../src/tidewick/town.js';

/**
 * The island fields' data without a server (G4): every map can be walked from its arrival
 * to each portal and each hunting spot, the portals link Tidewick and the fields both ways,
 * and the monsters, parts and drop tables are the design's numbers.
 */

const CELL = COLLISION_CELL_PX;
let atlas: Atlas;
let fields: IsleMap[];
let atlases: Atlases;
let townGrid: MapGrid;
const field = (id: number) => fields.find((f) => f.id === id)!;

beforeAll(async () => {
  atlas = (await readAtlas()).atlas;
  const isle = await readIsleObjects();
  const tiles = await readIsleTiles();
  atlases = { [ISLE_OBJECTS]: isle.atlas.objects, 'opening-objects': atlas.objects };
  fields = islandMaps(tiles.terrains, atlases);
  townGrid = tidewickMaps(await readTownArt()).find((m) => m.id === MAPS.tidewick)!.grid;
});

/** Every collision cell a body can walk to from a start, four ways. */
function reach(grid: MapGrid, from: { x: number; y: number }): Set<number> {
  const w = grid.cellWidth;
  const seen = new Set<number>();
  const start = Math.floor(from.y / CELL) * w + Math.floor(from.x / CELL);
  const queue = [start];
  seen.add(start);
  while (queue.length) {
    const at = queue.pop()!;
    const cx = at % w;
    const cy = Math.floor(at / w);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= grid.cellHeight) continue;
      if (grid.solidCell(nx, ny)) continue;
      // A cliff (a height step with no ramp on either side) cannot be walked up or down.
      const k0 = grid.cellsPerTile;
      const [ax, ay, bx, by] = [
        Math.floor(cx / k0),
        Math.floor(cy / k0),
        Math.floor(nx / k0),
        Math.floor(ny / k0),
      ];
      if (
        Math.abs(grid.heightAt(ax, ay) - grid.heightAt(bx, by)) > CLIFF_STEP &&
        !grid.isRamp(ax, ay) &&
        !grid.isRamp(bx, by)
      )
        continue;
      const k = ny * w + nx;
      if (!seen.has(k)) {
        seen.add(k);
        queue.push(k);
      }
    }
  }
  return seen;
}

const cellOf = (grid: MapGrid, p: { x: number; y: number }) =>
  Math.floor(p.y / CELL) * grid.cellWidth + Math.floor(p.x / CELL);

describe('the island maps (opening.md A4b)', () => {
  it('have the designed sizes and look', () => {
    const sizes = Object.fromEntries(
      fields.map((f) => [f.id, [f.grid.size.width, f.grid.size.height]]),
    );
    expect(sizes).toEqual({
      [MAPS.beach]: [80, 56],
      [MAPS.meadow]: [96, 72],
      [MAPS.marsh]: [96, 72],
      [MAPS.cave]: [72, 64],
      [MAPS.orchard]: [104, 80],
      [MAPS.cliffs]: [80, 64],
      [MAPS.farm]: [96, 72],
      [MAPS.ruins]: [96, 72],
      [MAPS.cove]: [48, 40],
      [MAPS.grotto]: [48, 44],
      [MAPS.hollow]: [32, 28],
    });
    // At least ten maps to walk on the island besides the town (owner, 15 November).
    expect(fields.length).toBeGreaterThanOrEqual(10);
    // The cave is dark, the marsh misty, the orchard grey; nothing is drawn in code.
    expect((field(MAPS.cave).atmosphere.fog as { color: string }).color).toBe('#22302c');
    expect((field(MAPS.marsh).atmosphere.fog as { color: string }).color).toBe('#e0efe6');
    expect(
      field(MAPS.meadow).objects.filter(([, o]) => o === 'blossom-tree').length,
    ).toBeGreaterThan(12);
    for (const f of fields) {
      for (const [set, object] of f.objects) expect(atlases[set]?.[object], object).toBeDefined();
      // Full maps (owner: "make the maps look good and full"), but not so full they cannot load.
      expect(f.objects.length, `objects in map ${f.id}`).toBeGreaterThan(f.grid.size.width);
      expect(f.objects.length).toBeLessThan(1500);
    }
  });

  it('can be walked from the arrival to every portal, every spot and every spawn area', () => {
    for (const f of fields) {
      const open = reach(f.grid, f.spawn);
      expect(f.grid.solidCell(Math.floor(f.spawn.x / CELL), Math.floor(f.spawn.y / CELL))).toBe(
        false,
      );
      for (const p of FIELD_LINKS.filter((l) => l.map === f.id)) {
        expect(open.has(cellOf(f.grid, p)), `portal ${p.id} in map ${f.id}`).toBe(true);
      }
      for (const p of FIELD_LINKS.filter((l) => l.target_map === f.id)) {
        const at = { x: p.target_x, y: p.target_y };
        expect(open.has(cellOf(f.grid, at)), `arrival of portal ${p.id} in map ${f.id}`).toBe(true);
      }
      for (const [key, [x0, y0, x1, y1]] of Object.entries(SPOTS[f.id] ?? {})) {
        // Most of a spot is open ground a monster can stand on and a player can reach.
        let cells = 0;
        let reached = 0;
        for (let cy = y0 * 2; cy < (y1 + 1) * 2; cy++)
          for (let cx = x0 * 2; cx < (x1 + 1) * 2; cx++) {
            cells++;
            if (open.has(cy * f.grid.cellWidth + cx)) reached++;
          }
        expect(reached / cells, `${key} in map ${f.id}`).toBeGreaterThan(0.7);
        // And the open ground is one piece with the arrival.
        expect(reached, key).toBeGreaterThan(0);
      }
    }
  });

  it('keep objects off the portals', () => {
    for (const f of fields) {
      for (const p of FIELD_LINKS.filter((l) => l.map === f.id)) {
        for (const [, , tx, ty] of f.objects) {
          expect(Math.hypot(tx * 32 - p.x, ty * 32 - p.y), `${p.id}`).toBeGreaterThan(24);
        }
      }
    }
  });
});

describe('the portals', () => {
  const byId = new Map(FIELD_LINKS.map((l) => [l.id, l]));

  it('link Tidewick and the fields both ways, and every field is reachable from Tidewick', () => {
    for (const l of FIELD_LINKS) {
      const back = FIELD_LINKS.find((b) => b.map === l.target_map && b.target_map === l.map);
      expect(back, `the way back from ${l.target_map} to ${l.map}`).toBeDefined();
      expect(byId.size).toBe(FIELD_LINKS.length);
    }
    const seen = new Set<number>([MAPS.tidewick]);
    for (let again = true; again;) {
      again = false;
      for (const l of FIELD_LINKS)
        if (seen.has(l.map) && !seen.has(l.target_map)) {
          seen.add(l.target_map);
          again = true;
        }
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(
      [
        MAPS.tidewick,
        MAPS.beach,
        MAPS.meadow,
        MAPS.marsh,
        MAPS.cave,
        MAPS.orchard,
        MAPS.cliffs,
        MAPS.farm,
        MAPS.ruins,
      ].sort((a, b) => a - b),
    );
    // The design's links (A4b): Tidewick to the beach, meadow and farm; the meadow to the marsh,
    // the cave and the cliffs; the beach to the cliffs; the farm to the marsh and the orchard;
    // the marsh to the ruins; the ruins to the orchard.
    const pairs = new Set(FIELD_LINKS.map((l) => `${l.map}>${l.target_map}`));
    for (const [a, b] of [
      [MAPS.tidewick, MAPS.beach],
      [MAPS.tidewick, MAPS.meadow],
      [MAPS.tidewick, MAPS.farm],
      [MAPS.meadow, MAPS.marsh],
      [MAPS.meadow, MAPS.cave],
      [MAPS.meadow, MAPS.cliffs],
      [MAPS.beach, MAPS.cliffs],
      [MAPS.farm, MAPS.marsh],
      [MAPS.farm, MAPS.orchard],
      [MAPS.marsh, MAPS.ruins],
      [MAPS.ruins, MAPS.orchard],
    ]) {
      expect(pairs.has(`${a}>${b}`) && pairs.has(`${b}>${a}`), `${a} and ${b}`).toBe(true);
    }
  });

  it('start from open ground in Tidewick and arrive three tiles inside the next edge', () => {
    const open = reach(townGrid, TIDEWICK_SPAWN);
    for (const l of FIELD_LINKS.filter((p) => p.map === MAPS.tidewick)) {
      expect(open.has(cellOf(townGrid, l)), `portal ${l.id}`).toBe(true);
    }
    for (const l of FIELD_LINKS.filter((p) => p.target_map === MAPS.tidewick)) {
      expect(open.has(cellOf(townGrid, { x: l.target_x, y: l.target_y })), `arrival ${l.id}`).toBe(
        true,
      );
    }
    // Arrivals are never on the portal that leads straight back (no bounce).
    for (const l of FIELD_LINKS) {
      const back = FIELD_LINKS.find((b) => b.map === l.target_map && b.target_map === l.map)!;
      expect(Math.hypot(back.x - l.target_x, back.y - l.target_y)).toBeGreaterThan(back.radius);
    }
  });
});

describe('the monsters', () => {
  it('are twenty-nine kinds, all passive, with art the client has and the design’s levels', () => {
    expect(MOB_SPECS).toHaveLength(29);
    const sheets = new Set(
      Object.keys(
        JSON.parse(
          readFileSync(
            resolve(
              import.meta.dirname,
              '../../../packages/client-web/public/assets/lpc-monsters/monsters.json',
            ),
            'utf8',
          ),
        ) as object,
      ),
    );
    const levels: Record<string, number> = {
      snail: 1,
      hen: 2,
      tide_slime: 3,
      bunny: 3,
      petal_slime: 4,
      beetle: 5,
      big_bun: 7,
      mouse: 5,
      bee: 6,
      capling: 7,
      old_capling: 9,
      cave_rat: 5,
      cave_bat: 7,
      gnawtooth: 9,
      ash_slime: 8,
      ashcap_walker: 9,
      // A4b's new ones.
      cliff_gull: 2,
      jelly_drifter: 3,
      piglet: 4,
      field_mouse: 4,
      crow: 5,
      big_sow: 6,
      cove_rat: 5,
      glimmer_snail: 5,
      grotto_bat: 8,
      glowcap: 8,
      lichen_sentinel: 9,
      ash_imp: 10,
      grey_watcher: 10,
    };
    const counts: Record<string, number> = {
      snail: 14,
      hen: 8,
      tide_slime: 12,
      bunny: 14,
      petal_slime: 14,
      beetle: 12,
      big_bun: 1,
      mouse: 14,
      bee: 12,
      capling: 12,
      old_capling: 1,
      cave_rat: 16,
      cave_bat: 14,
      gnawtooth: 1,
      ash_slime: 16,
      ashcap_walker: 14,
      cliff_gull: 12,
      jelly_drifter: 12,
      piglet: 14,
      field_mouse: 8,
      crow: 15,
      big_sow: 1,
      cove_rat: 9,
      glimmer_snail: 2,
      grotto_bat: 9,
      glowcap: 8,
      lichen_sentinel: 12,
      ash_imp: 16,
      grey_watcher: 1,
    };
    for (const m of MOB_SPECS) {
      expect(sheets.has(m.sheet), m.sheet).toBe(true);
      expect(m.level, m.key).toBe(levels[m.key]);
      expect(m.count, m.key).toBe(counts[m.key]);
      expect(SPOTS[m.map]![m.spot], `${m.key}'s spot`).toBeDefined();
    }
    for (const row of mobRows()) {
      expect(row[1].aggro).toBe('passive');
      expect('error' in parseMobLook(row[1].sprite as string)).toBe(false);
      expect(row[1].weapon).toBe('monster_melee');
    }
  });

  it('follow the island formulas and multipliers', () => {
    const spec = (key: string) => MOB_SPECS.find((m) => m.key === key)!;
    // Level 1 snail: HP 16, EXP 7, attack 4 (A2's table), slow = half a player's speed.
    expect(monsterNumbers(spec('snail'))).toMatchObject({ hp: 16, exp: 7, attack: 4, speed: 75 });
    // Level 5 beetle is sturdy: HP 32 x 1.8, EXP 26 x 1.5.
    expect(monsterNumbers(spec('beetle'))).toMatchObject({ hp: 58, exp: 39, attack: 12 });
    // Level 5 mouse: the plain level 5 line (HP 32, EXP 26), fast = 110 percent.
    expect(monsterNumbers(spec('mouse'))).toMatchObject({ hp: 32, exp: 26, speed: 165 });
    // Swarm: half. Level 6 bee: HP 36 / 2, EXP 5 + 1.6 x 6^1.6 = 33 / 2.
    expect(monsterNumbers(spec('bee'))).toMatchObject({ hp: 18, exp: 17 });
    // Field mini-boss x10 with attack x1.5; the party mini-boss x20 HP and x15 EXP.
    expect(monsterNumbers(spec('big_bun'))).toMatchObject({ hp: 400, exp: 410, attack: 23 });
    expect(monsterNumbers(spec('gnawtooth'))).toMatchObject({ hp: 960, attack: 29 });
    expect(monsterNumbers(spec('gnawtooth')).exp).toBe(Math.round((5 + 1.6 * 9 ** 1.6) * 15));
    // The rest of the stat lines: defence 0.8, magic defence 0.6, accuracy 1.5 + 5, avoid 0.8.
    expect(monsterNumbers(spec('ash_slime'))).toMatchObject({
      defense: 6,
      magicDefense: 5,
      accuracy: 17,
      avoid: 6,
    });
    // A part sells for 0.6 x level^1.3 + 1; its item value is 4 times that.
    expect(partValue(1)).toBe(8);
    expect(partValue(9)).toBe(4 * Math.round(0.6 * 9 ** 1.3 + 1));
  });

  it('spawn in their spots on the island clock, minis once on a long clock', () => {
    const list = spawnerRows()
      .filter(([def]) => def.id === 'mobs.spawner')
      .map((r) => r[1]);
    expect(list).toHaveLength(MOB_SPECS.length);
    for (const s of list) {
      const m = MOB_SPECS.find((x) => x.id === s.mob)!;
      expect(s.map).toBe(m.map);
      expect(s.count).toBe(m.count);
      const [x0, y0, x1, y1] = SPOTS[m.map]![m.spot]!;
      expect([s.x, s.y, s.width, s.height]).toEqual([
        x0 * 32,
        y0 * 32,
        (x1 - x0 + 1) * 32,
        (y1 - y0 + 1) * 32,
      ]);
      if (m.mini === undefined) {
        expect(s.respawn_ms).toBe(8000);
        expect(s.marker).toBe(false);
      } else {
        expect(s.marker).toBe(true);
        expect(s.respawn_ms).toBe(m.key === 'gnawtooth' ? 15 * 60_000 : 20 * 60_000);
        expect(s.respawn_window_ms).toBe(5 * 60_000);
      }
    }
    const rules = spawnerRows().filter(([def]) => def.id === 'mobs.map-rule');
    expect(rules.map((r) => r[1].map).sort()).toEqual(
      [
        MAPS.beach,
        MAPS.meadow,
        MAPS.marsh,
        MAPS.cave,
        MAPS.orchard,
        MAPS.cliffs,
        MAPS.farm,
        MAPS.ruins,
        MAPS.cove,
        MAPS.grotto,
      ].sort(),
    );
  });

  it('drop gold 70 percent of the time and their part 50 (minis always, 3 to 5)', () => {
    const tables = new Map(lootRows().map(([, r]) => [r.key as string, r]));
    for (const m of MOB_SPECS) {
      const t = tables.get(lootKey(m.key))! as {
        gold_chance: number;
        gold_min: number;
        gold_max: number;
        entries: { item: number; chance: number; min: number; max: number }[];
      };
      const n = monsterNumbers(m);
      expect(t.gold_chance).toBe(70);
      expect(t.gold_min).toBe(Math.max(1, Math.round(n.gold * 0.8)));
      expect(t.gold_max).toBe(Math.max(1, Math.round(n.gold * 1.2)));
      const part = t.entries.find((e) => e.item === m.part)!;
      if (m.mini) expect(part).toMatchObject({ chance: 100, min: 3, max: 5 });
      else expect(part).toMatchObject({ chance: 50 });
    }
    // Gold: level 1 about 1, level 9 about 20 (80 to 120 percent of a pile of 1.2 x L^1.3).
    expect(tables.get(lootKey('snail'))).toMatchObject({ gold_min: 1, gold_max: 1 });
    // The quest drops, and Gnawtooth's three Tide Copper.
    const snail = tables.get(lootKey('snail'))! as { entries: { item: number }[] };
    expect(snail.entries.map((e) => e.item)).toContain(ITEMS.shinyPebble);
    const ash = tables.get(lootKey('ash_slime'))! as { entries: { item: number }[] };
    expect(ash.entries.map((e) => e.item)).toContain(ITEMS.greyAsh);
    const gnaw = tables.get(lootKey('gnawtooth'))! as {
      entries: { item: number; chance: number; min: number; max: number }[];
    };
    expect(gnaw.entries.find((e) => e.item === ITEMS.tideCopper)).toMatchObject({
      chance: 100,
      min: 3,
      max: 3,
    });
    // The shared tables: the island's (tonics, gear, copper) and the band's potions.
    const island = tables.get(ISLAND_TABLE)! as {
      shared: boolean;
      max_level: number;
      entries: { item: number; chance: number }[];
    };
    expect(island.shared).toBe(true);
    expect(island.max_level).toBe(9);
    expect(island.entries.find((e) => e.item === ITEMS.tideCopper)?.chance).toBe(1);
    expect(island.entries.find((e) => e.item === ITEMS.fishersGaff)?.chance).toBe(0.5);
    expect(
      island.entries.filter((e) => e.item >= ITEMS.tonicMight && e.item < ITEMS.tonicMight + 5),
    ).toHaveLength(5);
    const potions = tables.get(POTION_TABLE)! as { entries: { item: number; chance: number }[] };
    expect(potions.entries).toEqual([
      { item: ITEMS.petalTonic, chance: 3 },
      { item: ITEMS.dewdropTonic, chance: 3 },
    ]);
  });

  it('name every string they use, and the parts have ids of their own', () => {
    const strings = fieldStrings();
    for (const key of Object.keys(strings)) expect(OPENING_STRINGS[key]).toBe(strings[key]);
    for (const m of MOB_SPECS) expect(OPENING_STRINGS[`opening.mob.${m.key}`]).toBe(m.name);
    for (const p of PARTS) expect(OPENING_STRINGS[`opening.item.${p.key}`]).toBe(p.name);
    for (const f of fields) expect(OPENING_STRINGS[f.name]).toBeTruthy();
    const ids = [...PARTS.map((p) => p.id), ...MOB_SPECS.map((m) => m.id)];
    expect(new Set(ids).size).toBe(ids.length);
    // The island's own sixteen; the trial foes and Hollowbough (G6) take 117 on; A4b's 130 on.
    expect(Object.values(MOBS).filter((id) => id < 117)).toHaveLength(16);
    expect(Object.values(MOBS).filter((id) => id >= 130 && id < 150)).toHaveLength(13);
  });
});
