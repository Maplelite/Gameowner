import { beforeAll, describe, expect, it } from 'vitest';
import { CLIFF_STEP, COLLISION_CELL_PX, type MapGrid } from '@mmorpg/sdk';
import { ITEMS, MAPS, NPCS } from '../src/index.js';
import { ISLE_OBJECTS, readIsleObjects, readIsleTiles } from '../src/isle/art.js';
import type { Atlases, IsleMap } from '../src/isle/map.js';
import { islandMaps } from '../src/isle/maps/index.js';
import { SQ } from '../src/story/ids.js';
import {
  sideEventRows,
  sideGate,
  sideItemRows,
  sideQuestRows,
  sideStrings,
  TILLY_AT,
  TILLY_GOAL,
} from '../src/story/side.js';
import { OPENING_STRINGS } from '../src/strings.js';
import { readAtlas, readTownArt, tidewickMaps } from '../src/tidewick/world.js';
import { keepClear } from '../src/tidewick/town.js';
import { DOORWAYS, doorSpot, TIDEWICK_SPAWN } from '../src/tidewick/town.js';
import { TIDEWICK_GATES } from '../src/tidewick/gates.js';

/**
 * The side quests and the island's secrets (opening.md A4b, B12) without a server: every
 * action spot can be reached on its map from the map's arrival, every door lands on open
 * ground, Tilly can be led out, and every quest, item and line has its words.
 */

const C = COLLISION_CELL_PX;
let maps: IsleMap[];
let town: ReturnType<typeof tidewickMaps>[number];
const map = (id: number) => maps.find((m) => m.id === id)!;

beforeAll(async () => {
  const atlas = (await readAtlas()).atlas;
  const isle = await readIsleObjects();
  const tiles = await readIsleTiles();
  const atlases: Atlases = { [ISLE_OBJECTS]: isle.atlas.objects, 'opening-objects': atlas.objects };
  maps = islandMaps(tiles.terrains, atlases);
  town = tidewickMaps(await readTownArt())[0]!;
});

/** The cells a walker can reach from a point: no solid cell, no cliff without a ramp. */
function reach(grid: MapGrid, from: { x: number; y: number }): Set<number> {
  const w = grid.cellWidth;
  const k = grid.cellsPerTile;
  const seen = new Set<number>();
  const start = Math.floor(from.y / C) * w + Math.floor(from.x / C);
  const queue = [start];
  seen.add(start);
  while (queue.length) {
    const at = queue.pop()!;
    const cx = at % w;
    const cy = (at - cx) / w;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= grid.cellHeight || grid.solidCell(nx, ny)) continue;
      const [ax, ay, bx, by] = [cx, cy, nx, ny].map((v) => Math.floor(v / k)) as number[];
      if (
        Math.abs(grid.heightAt(ax!, ay!) - grid.heightAt(bx!, by!)) > CLIFF_STEP &&
        !grid.isRamp(ax!, ay!) &&
        !grid.isRamp(bx!, by!)
      )
        continue;
      const n = ny * w + nx;
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return seen;
}

/** Whether some reached cell's middle lies within `range` pixels of a point. */
function within(grid: MapGrid, cells: Set<number>, p: { x: number; y: number }, range: number) {
  const w = grid.cellWidth;
  for (const n of cells) {
    const x = ((n % w) + 0.5) * C;
    const y = (Math.floor(n / w) + 0.5) * C;
    if (Math.hypot(x - p.x, y - p.y) <= range) return true;
  }
  return false;
}

type Row = Record<string, unknown>;

describe('the island secrets and side quests (opening.md A4b)', () => {
  it('lets a player reach every action spot and land on open ground through every door', () => {
    const { events, pages } = sideEventRows();
    const reached = new Map<number, Set<number>>();
    const from = (id: number) => {
      if (!reached.has(id)) reached.set(id, reach(map(id).grid, map(id).spawn));
      return reached.get(id)!;
    };
    for (const e of events) {
      const m = map(e.map as number);
      const mine = pages.filter((p) => p.event === e.id);
      // The widest reach of its pages: touch spots must be stood on.
      const range = Math.max(
        ...mine.map((p) => (p.trigger === 'touch' ? C : (p.range as number) || C)),
      );
      expect(
        within(m.grid, from(m.id), { x: e.x as number, y: e.y as number }, range),
        `event ${e.id} on map ${m.id} at ${(e.x as number) / 32},${(e.y as number) / 32}`,
      ).toBe(true);
      for (const p of mine) {
        for (const c of p.commands as Row[]) {
          if (c.command !== 'events.transfer') continue;
          const to = c.params as { map: number; x: number; y: number };
          const g = map(to.map).grid;
          expect(g.solidAt(to.x, to.y), `event ${e.id} lands on open ground`).toBe(false);
          expect(from(to.map).has(Math.floor(to.y / C) * g.cellWidth + Math.floor(to.x / C))).toBe(
            true,
          );
        }
      }
    }
  });

  it('has three doors that say why they are shut until their quest opens them', () => {
    const { pages } = sideEventRows();
    const doors = pages.filter((p) =>
      (p.commands as Row[]).some((c) => c.command === 'events.transfer' && p.trigger === 'action'),
    );
    expect(doors).toHaveLength(3);
    for (const d of doors) {
      expect(d.page).toBe(2);
      expect((d.conditions as Row).when).toBeTruthy();
      const shut = pages.find((p) => p.event === d.event && p.page === 1)!;
      expect((shut.commands as Row[])[0]!.command).toBe('events.show-text');
    }
  });

  it('gives each secret chest once for each player', () => {
    const { pages } = sideEventRows();
    const gives = pages.filter((p) =>
      (p.commands as Row[]).some(
        (c) =>
          c.command === 'inventory.give' &&
          ([ITEMS.smugglersCompass, ITEMS.glowmossCharm, ITEMS.catsCushion] as number[]).includes(
            (c.params as { item: number }).item,
          ),
      ),
    );
    expect(gives).toHaveLength(3);
    for (const g of gives) {
      expect((g.commands as Row[]).some((c) => c.command === 'events.self-switch')).toBe(true);
      const open = pages.find((p) => p.event === g.event && p.page === 2)!;
      expect(open.conditions).toEqual({ self_switch: 'A' });
    }
  });

  it('lets Tilly be found and led out of the cave', () => {
    const cave = map(MAPS.cave);
    const cells = reach(cave.grid, cave.spawn);
    const p = (t: readonly [number, number]) => ({ x: t[0] * 32, y: t[1] * 32 });
    expect(within(cave.grid, cells, p(TILLY_AT), 48)).toBe(true);
    expect(within(cave.grid, cells, p(TILLY_GOAL), 48)).toBe(true);
    const q = sideQuestRows().find((r) => r.id === SQ(4))!;
    const steps = q.steps as { objectives: Row[] }[];
    expect(steps.map((s) => s.objectives[0]!.kind)).toEqual(['talk', 'escort', 'talk']);
    expect(steps[1]!.objectives[0]!.npc).toBe(NPCS.tilly);
  });

  it('has the twelve side quests, each with its words and its rewards written', () => {
    const quests = sideQuestRows();
    expect(quests.map((q) => q.id)).toEqual(Array.from({ length: 12 }, (_, i) => SQ(i + 1)));
    const items = new Set(sideItemRows().map((r) => r.id));
    for (const q of quests) {
      expect(q.heading).toBe('side');
      for (const k of [q.name, q.summary, ...(q.steps as Row[]).map((s) => s.text)]) {
        expect(OPENING_STRINGS[k as string], String(k)).toBeTruthy();
      }
      for (const r of (q.rewards as { items: { item: number }[] }).items) {
        expect(
          items.has(r.item) || Object.values(ITEMS).includes(r.item as never),
          `${q.id} reward ${r.item}`,
        ).toBe(true);
      }
    }
    for (const r of sideItemRows()) {
      expect(OPENING_STRINGS[r.name as string], String(r.name)).toBeTruthy();
      expect(OPENING_STRINGS[r.description as string], String(r.description)).toBeTruthy();
    }
  });

  it('has every line the events and the teachers say', () => {
    const { events, pages } = sideEventRows();
    const said = (cmds: Row[]) =>
      cmds.flatMap((c) =>
        c.command === 'events.show-text'
          ? (c.params as { pages: string[] }).pages
          : c.command === 'events.choices'
            ? (c.params as { choices: string[] }).choices
            : [],
      );
    const keys = [
      ...events.map((e) => e.name as string).filter(Boolean),
      ...pages.flatMap((p) => said(p.commands as Row[])),
      ...[NPCS.rusk, NPCS.aldo, NPCS.ione].flatMap((n) => said(sideGate(n) as Row[])),
    ];
    expect(keys.length).toBeGreaterThan(30);
    for (const k of keys) expect(sideStrings()[k] ?? OPENING_STRINGS[k], k).toBeTruthy();
  });

  it('fills Tidewick with gardens, boats, washing and trees, and keeps every way open', () => {
    expect(town.dressing.length).toBeGreaterThan(120);
    const names = new Set(town.dressing.map((d) => d[1]));
    for (const n of ['cabbage', 'scarecrow', 'haystack', 'rowboat', 'laundry-line', 'woodpile-big'])
      expect(names.has(n), n).toBe(true);
    const cells = reach(town.grid, TIDEWICK_SPAWN);
    const spots = [
      ...DOORWAYS.map((d) => doorSpot(d).portal),
      ...Object.values(TIDEWICK_GATES).map((g) => ({ x: g.at[0] * 32, y: g.at[1] * 32 })),
      ...keepClear().map(([x, y]) => ({ x: x * 32, y: y * 32 })),
    ];
    for (const p of spots) {
      expect(within(town.grid, cells, p, 40), `${p.x / 32},${p.y / 32}`).toBe(true);
    }
  });
});
