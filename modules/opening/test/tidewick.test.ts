import { beforeAll, describe, expect, it } from 'vitest';
import { COLLISION_CELL_PX, parseMobLook, type MapGrid } from '@mmorpg/sdk';
import { MAPS, NPCS, PEOPLE, SHOPS } from '../src/index.js';
import { ROOMS } from '../src/tidewick/rooms.js';
import { DOORWAYS } from '../src/tidewick/town.js';
import { readTownArt, tidewickMaps, tidewickPortals, type TownMap } from '../src/tidewick/world.js';
import { KICHI } from '../src/tidewick/people.js';
import {
  SHOP_ROWS,
  ITEM_ROWS,
  USE_ROWS,
  STATUS_ROWS,
  LEVEL_GIFTS,
} from '../src/parts/island-items.js';
import { OPENING_STRINGS } from '../src/strings.js';
import { readLpcManifest } from '../../../tests/support/lpc.js';

/**
 * Tidewick's data without a server (G3): every object stands, every door and every person can
 * be reached on foot, each door has its way back, the looks name parts LPC has, every string
 * exists and the shops and gifts are the design's.
 */

const CELL = COLLISION_CELL_PX;
let maps: TownMap[];
const mapOf = (id: number) => maps.find((m) => m.id === id)!;

beforeAll(async () => {
  maps = tidewickMaps(await readTownArt());
});

/** Every collision cell a body can stand on and walk to from a start, four ways. */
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
      if (grid.solidCell(nx, ny)) continue;
      const k = ny * w + nx;
      if (!seen.has(k)) {
        seen.add(k);
        queue.push(k);
      }
    }
  }
  return seen;
}

/** Whether some reached cell lies within `range` pixels of a point. */
function near(grid: MapGrid, cells: Set<number>, at: { x: number; y: number }, range: number) {
  const w = grid.cellWidth;
  for (const k of cells) {
    const x = (k % w) * CELL + CELL / 2;
    const y = Math.floor(k / w) * CELL + CELL / 2;
    if (Math.hypot(x - at.x, y - at.y) <= range) return true;
  }
  return false;
}

describe('the maps', () => {
  it('has the town and the eight rooms of the design, at the design sizes', () => {
    expect(maps.map((m) => [m.id, m.grid.size.width, m.grid.size.height])).toEqual([
      [MAPS.tidewick, 56, 48],
      [MAPS.guardhouse, 16, 12],
      [MAPS.loft, 16, 16],
      [MAPS.hut, 12, 10],
      [MAPS.tavern, 20, 16],
      [MAPS.cellar, 16, 12],
      [MAPS.store, 16, 12],
      [MAPS.inn, 16, 12],
      [MAPS.post, 12, 10],
    ]);
  });

  it('stands every object it places: none is dropped for a missing id', async () => {
    const wanted = [
      ...ROOMS.map((r) => r.objects.length),
      // The town's list is checked against what stood.
    ];
    for (const [i, r] of ROOMS.entries()) {
      expect(mapOf(r.map).objects.length, r.name).toBe(wanted[i]);
    }
    // The town's objects come from two sets, each placed object one its set has.
    const town = mapOf(MAPS.tidewick);
    expect(town.dressing.length).toBeGreaterThan(120);
    const art = await readTownArt();
    for (const [set, id] of town.dressing)
      expect(art.atlases[set]?.[id], `${set}/${id}`).toBeDefined();
  });

  it('lets a player walk from the spawn to every door, shop and person of the town', () => {
    const town = mapOf(MAPS.tidewick);
    const start = { x: 27.5 * 32, y: 24.5 * 32 };
    const cells = reach(town.grid, start);
    for (const p of tidewickPortals().filter((q) => q.map === MAPS.tidewick)) {
      expect(near(town.grid, cells, p, 12), `portal ${p.id}`).toBe(true);
    }
    for (const p of PEOPLE.filter((q) => q.map === MAPS.tidewick)) {
      const at = { x: p.at[0] * 32, y: p.at[1] * 32 };
      expect(town.grid.solidAt(at.x, at.y), `${p.key} stands in a wall`).toBe(false);
      expect(near(town.grid, cells, at, 80), `${p.key} cannot be reached`).toBe(true);
    }
    // The shrine, where anyone who falls wakes, is reachable too.
    expect(near(town.grid, cells, town.spawn, 12)).toBe(true);
    // The sea is not walkable: open water in the harbour bay is no reachable cell.
    const bay = { x: 4.5 * 32, y: 42.5 * 32 };
    expect(town.grid.solidAt(bay.x, bay.y)).toBe(true);
    expect(
      cells.has(Math.floor(bay.y / CELL) * town.grid.cellWidth + Math.floor(bay.x / CELL)),
    ).toBe(false);
  });

  it('lets a player walk from each doorway to the way out and to every person inside', () => {
    for (const r of ROOMS) {
      const m = mapOf(r.map);
      const entry = tidewickPortals().find((p) => p.target_map === r.map)!;
      const cells = reach(m.grid, { x: entry.target_x, y: entry.target_y });
      for (const p of tidewickPortals().filter((q) => q.map === r.map)) {
        expect(near(m.grid, cells, p, 24), `${r.name} portal ${p.id}`).toBe(true);
      }
      for (const p of PEOPLE.filter((q) => q.map === r.map)) {
        const at = { x: p.at[0] * 32, y: p.at[1] * 32 };
        expect(m.grid.solidAt(at.x, at.y), `${p.key} stands in a wall`).toBe(false);
        expect(near(m.grid, cells, at, 90), `${p.key} cannot be reached`).toBe(true);
      }
    }
  });

  it('gives every door a way back and lands every arrival on open floor', () => {
    const list = tidewickPortals();
    for (const p of list) {
      const target = mapOf(p.target_map);
      expect(target, `portal ${p.id} leads nowhere`).toBeDefined();
      expect(target.grid.solidAt(p.target_x, p.target_y), `portal ${p.id} lands in a wall`).toBe(
        false,
      );
      // The portal that leaves the target comes back to this map.
      const back = list.filter((q) => q.map === p.target_map && q.target_map === p.map);
      expect(back.length, `portal ${p.id} has no way back`).toBeGreaterThan(0);
    }
    expect(new Set(list.map((p) => p.id)).size).toBe(list.length);
    // Seven buildings have a street door; the tavern also has a cellar door.
    expect(list.filter((p) => p.map === MAPS.tidewick)).toHaveLength(DOORWAYS.length);
    expect(list.filter((p) => p.id >= 1200)).toHaveLength(2);
  });

  it('keeps each building standing on solid ground with a door in its south wall', () => {
    const town = mapOf(MAPS.tidewick).grid;
    for (const d of DOORWAYS) {
      const [x0, y0, x1, y1] = d.house.at;
      expect(d.doorX).toBeGreaterThanOrEqual(x0);
      expect(d.doorX).toBeLessThanOrEqual(x1);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) expect(town.solidAt(x * 32 + 16, y * 32 + 16)).toBe(true);
      }
    }
  });
});

describe('the people', () => {
  it('has the seventeen people of the design, Kichi, Gus at the cave and the scroll smith, each in a place that exists', () => {
    expect(PEOPLE.map((p) => p.key).sort()).toEqual(
      [
        'nell',
        'hobb',
        'marta',
        'dorran',
        'wenna',
        'oona',
        'teague',
        'saro',
        'abel',
        'odo',
        'liesl',
        'pim',
        'corwin',
        'ione',
        'rusk',
        'mags',
        'aldo',
        'gus',
        'scrollsmith',
      ].sort(),
    );
    expect(new Set([...PEOPLE.map((p) => p.id), KICHI.id]).size).toBe(PEOPLE.length + 1);
    expect(KICHI.id).toBe(NPCS.kichi);
    // Gus stands at the Mossy Cave mouth (an island field), the others in Tidewick.
    for (const p of PEOPLE.filter((p) => p.key !== 'gus'))
      expect(
        maps.some((m) => m.id === p.map),
        p.key,
      ).toBe(true);
    expect(PEOPLE.find((p) => p.key === 'gus')!.map).toBe(MAPS.cave);
  });

  it('keeps shopkeepers at their shops, the post office at the post office, storage at the inn', () => {
    const role = (key: string) => PEOPLE.find((p) => p.key === key)!;
    expect(role('marta')).toMatchObject({
      map: MAPS.store,
      roles: [{ role: 'shop', params: { shop: String(SHOPS.store) } }],
    });
    expect(role('dorran').roles).toEqual([
      { role: 'shop', params: { shop: String(SHOPS.smithy) } },
    ]);
    expect(role('wenna').roles).toEqual([
      { role: 'shop', params: { shop: String(SHOPS.herbalist) } },
    ]);
    expect(role('oona')).toMatchObject({ map: MAPS.post, roles: [{ role: 'mail' }] });
    expect(role('teague')).toMatchObject({ map: MAPS.inn, roles: [{ role: 'storage' }] });
    // Teachers wait where the design puts them.
    expect(role('corwin').map).toBe(MAPS.guardhouse);
    expect(role('ione').map).toBe(MAPS.loft);
    expect(role('rusk').map).toBe(MAPS.hut);
    expect(role('mags').map).toBe(MAPS.cellar);
  });

  it('dresses everyone in LPC parts and palettes the library has', () => {
    const lpc = readLpcManifest();
    for (const p of PEOPLE) {
      const look = parseMobLook(p.look);
      expect('error' in look, `${p.key}: ${'error' in look ? look.error : ''}`).toBe(false);
      for (const layer of p.look.split(' ')) {
        const [part, palette] = layer.split('=')[1]!.split('@');
        expect(lpc.parts[part!], `${p.key}: ${part}`).toBeDefined();
        if (palette) expect(lpc.palettes[palette], `${p.key}: ${palette}`).toBeDefined();
      }
    }
    expect(parseMobLook(KICHI.look)).toMatchObject({
      look: { kind: 'sheet', sheet: 'kichi-tuxedo' },
    });
  });

  it('writes every name and every line in plain English, with no empty string', () => {
    for (const p of PEOPLE) {
      expect(OPENING_STRINGS[`opening.npc.${p.key}`], p.key).toBe(p.name);
      const pages = OPENING_STRINGS[`opening.npc.${p.key}.hi`]!.split('\n\n');
      expect(pages.length, p.key).toBeGreaterThanOrEqual(2);
      for (const page of pages) expect(page.trim().length).toBeGreaterThan(5);
    }
    expect(OPENING_STRINGS['opening.npc.kichi.hi']).toBe('Kichi blinks slowly.');
    for (const r of ROOMS) expect(OPENING_STRINGS[r.name]).toBeTruthy();
  });
});

describe('the items and shops', () => {
  const byItem = (shop: number, item: number) =>
    SHOP_ROWS.map(([, row]) => row).find((r) => r.shop === shop && r.item === item);

  it('sells what the design says at the design prices', () => {
    const price = (shop: number, item: number) => byItem(shop, item)?.price;
    expect(price(SHOPS.store, 5001)).toBe(8);
    expect(price(SHOPS.store, 5002)).toBe(10);
    expect(price(SHOPS.store, 5020)).toBe(12);
    expect(price(SHOPS.store, 5062)).toBe(40);
    expect(price(SHOPS.store, 5067)).toBe(3);
    // Gear: the smith's island list, prices from the design.
    expect([1002, 1003, 1007, 1009, 1010, 1011, 1012].map((i) => price(SHOPS.smithy, i))).toEqual([
      300, 700, 120, 150, 150, 250, 200,
    ]);
    // The Straw Hat is a quest reward and the starting kit is never sold.
    expect(byItem(SHOPS.smithy, 1008)).toBeUndefined();
    expect(byItem(SHOPS.smithy, 1001)).toBeUndefined();
  });

  it('sells arrows and bolts to anyone and holds the star back until level 10, in packs of 100', () => {
    for (const item of [5201, 5202]) {
      expect(byItem(SHOPS.store, item)).toMatchObject({ bundle: 100 });
      expect(byItem(SHOPS.store, item)!.conditions).toBeUndefined();
      expect(byItem(SHOPS.store, item)!.price).toBe(30);
    }
    expect(byItem(SHOPS.store, 5203)).toMatchObject({
      bundle: 100,
      conditions: { condition: 'characters.level', params: { min: 10 } },
    });
    expect(byItem(SHOPS.store, 5203)!.price).toBe(200);
  });

  it('gives every item a use that exists, and every tonic a status of ten minutes', () => {
    const uses = new Set(USE_ROWS.map(([, row]) => row.key));
    const statuses = new Map(STATUS_ROWS.map(([, row]) => [row.key as string, row]));
    for (const [, item] of ITEM_ROWS) {
      if (item.use) expect(uses.has(item.use as string), String(item.id)).toBe(true);
    }
    expect(statuses.size).toBe(13);
    for (const s of statuses.values()) expect(s.duration_ms).toBe(600_000);
    // Potions share a group with the 0.15 second wait; food has its own, ten seconds.
    const use = (key: string) => USE_ROWS.map(([, r]) => r).find((r) => r.key === key)!;
    expect(use('i_petal_tonic')).toMatchObject({ cooldown_group: 'potion', cooldown_ms: 150 });
    expect(use('i_dewdrop_tonic')).toMatchObject({ cooldown_group: 'potion', cooldown_ms: 150 });
    expect(use('i_fish_skewer')).toMatchObject({ cooldown_group: 'food', cooldown_ms: 10_000 });
    expect(use('i_petal_tonic').effects).toEqual([{ type: 'combat.heal', params: { amount: 60 } }]);
    expect(use('i_fish_skewer').effects).toEqual([
      { type: 'combat.heal', params: { amount: 250, over_ms: 10_000 } },
    ]);
  });

  it('makes island gear classless: no job, no scroll slots, a level only', () => {
    for (const [, item] of ITEM_ROWS.filter(
      ([, r]) => (r.id as number) >= 1002 && (r.id as number) < 1100,
    )) {
      expect(item.jobs ?? [], String(item.id)).toEqual([]);
      expect(item.stat_minimums ?? [], String(item.id)).toEqual([]);
      expect(item.tier ?? 0).toBe(0);
    }
  });

  it('lists the level gifts of the island in the order of the design', () => {
    expect(LEVEL_GIFTS.map((g) => g.level)).toEqual([5, 10, 20, 30]);
    expect(LEVEL_GIFTS[0]!.items).toEqual([
      { item: 5001, quantity: 15 },
      { item: 5002, quantity: 15 },
    ]);
  });
});
