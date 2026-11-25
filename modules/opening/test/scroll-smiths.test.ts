import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { COLLISION_CELL_PX, type MapGrid } from '@mmorpg/sdk';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { AURENHOLD, SOLMARA } from '../src/capitals/kingdom.js';
import { CANDLEMERE_PEOPLE, SAFFRON_PEOPLE } from '../src/capitals/people.js';
import { capitalMaps } from '../src/capitals/world.js';
import { CAPITAL_NPC_BASE, MAPS, PEOPLE } from '../src/index.js';
import { OPENING_STRINGS } from '../src/strings.js';
import { readAtlas, readTownArt, tidewickMaps, type Atlas } from '../src/tidewick/world.js';
import { boot, stopAll } from './bot.js';

/**
 * The scroll smiths (B6.5, owner 7 November: a scrolling NPC in each town): Tidewick and each
 * capital has one with the `enhancement` role, standing on open ground a player reaches on foot
 * from the map's spawn, with its name and greeting in the Text table.
 */

const CELL = COLLISION_CELL_PX;
let atlas: Atlas;
beforeAll(async () => {
  atlas = (await readAtlas()).atlas;
});
afterEach(stopAll);

function reach(grid: MapGrid, from: { x: number; y: number }): Set<number> {
  const w = grid.cellWidth;
  const start = Math.floor(from.y / CELL) * w + Math.floor(from.x / CELL);
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const at = queue.pop()!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = (at % w) + dx;
      const ny = Math.floor(at / w) + dy;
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

/** Whether a reached cell lies within `range` pixels of a point (talk range is longer). */
function near(grid: MapGrid, cells: Set<number>, at: { x: number; y: number }, range: number) {
  for (const k of cells) {
    const x = (k % grid.cellWidth) * CELL + CELL / 2;
    const y = Math.floor(k / grid.cellWidth) * CELL + CELL / 2;
    if (Math.hypot(x - at.x, y - at.y) <= range) return true;
  }
  return false;
}

const smiths = [
  { town: 'Tidewick', map: MAPS.tidewick, id: 122, prefix: 'tidewick' },
  { town: 'Candlemere', map: MAPS.candlemere, id: CAPITAL_NPC_BASE.aurenhold + 40, prefix: 'cm' },
  { town: 'Port Saffron', map: MAPS.portSaffron, id: CAPITAL_NPC_BASE.solmara + 40, prefix: 'ps' },
];

describe('the scroll smiths', () => {
  it('has one in every town, with the enhancement role, by the twin rule', () => {
    expect(CAPITAL_NPC_BASE.solmara + 40).toBe(CAPITAL_NPC_BASE.aurenhold + 40 + 100);
    expect(PEOPLE.find((p) => p.id === 122)!.roles).toEqual([{ role: 'enhancement' }]);
    for (const list of [CANDLEMERE_PEOPLE, SAFFRON_PEOPLE]) {
      expect(list.find((p) => p.n === 40)!.roles).toEqual([{ role: 'enhancement' }]);
    }
  });

  it('stands on open ground a player reaches on foot from the town’s spawn', async () => {
    const towns = [
      ...tidewickMaps(await readTownArt()).filter((m) => m.id === MAPS.tidewick),
      ...capitalMaps(AURENHOLD, atlas.objects).filter((m) => m.id === MAPS.candlemere),
      ...capitalMaps(SOLMARA, atlas.objects).filter((m) => m.id === MAPS.portSaffron),
    ];
    const at = new Map<number, [number, number]>([
      [MAPS.tidewick, PEOPLE.find((p) => p.id === 122)!.at],
      [MAPS.candlemere, CANDLEMERE_PEOPLE.find((p) => p.n === 40)!.at],
      [MAPS.portSaffron, SAFFRON_PEOPLE.find((p) => p.n === 40)!.at],
    ]);
    expect(towns).toHaveLength(3);
    for (const town of towns) {
      const [tx, ty] = at.get(town.id)!;
      const spot = { x: tx * 32, y: ty * 32 };
      expect(town.grid.solidAt(spot.x, spot.y), `map ${town.id}`).toBe(false);
      expect(near(town.grid, reach(town.grid, town.spawn), spot, 80), `map ${town.id}`).toBe(true);
    }
    // The service people beside the smith (auction, wanted board, dyer, Guild Center: 41 to 44).
    const lists = new Map<number, typeof CANDLEMERE_PEOPLE>([
      [MAPS.candlemere, CANDLEMERE_PEOPLE],
      [MAPS.portSaffron, SAFFRON_PEOPLE],
    ]);
    for (const town of towns.filter((t) => lists.has(t.id))) {
      const cells = reach(town.grid, town.spawn);
      for (const p of lists.get(town.id)!.filter((q) => q.n >= 41 && q.n <= 44)) {
        const spot = { x: p.at[0] * 32, y: p.at[1] * 32 };
        expect(town.grid.solidAt(spot.x, spot.y), `${town.id} n${p.n} in a wall`).toBe(false);
        expect(near(town.grid, cells, spot, 80), `${town.id} n${p.n} unreachable`).toBe(true);
      }
    }
  });

  it('has names and greetings in the Text table', () => {
    for (const s of smiths) {
      const name =
        s.prefix === 'tidewick' ? 'opening.npc.scrollsmith' : `opening.npc.${s.prefix}.scrollsmith`;
      expect(OPENING_STRINGS[name], name).toBeTruthy();
      expect(OPENING_STRINGS[`${name}.hi`], name).toBeTruthy();
    }
  });

  it(
    'is published in the seeded game: each town map has an NPC with the enhancement role',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const snap = t.server.content.snapshot();
      const defs = snap.all(npcDefs);
      for (const s of smiths) {
        const here = [...snap.all(placements).values()].filter((p) => p.map === s.map);
        const smith = here.find((p) =>
          [...defs.values()]
            .find((d) => d.id === p.npc)
            ?.roles.some((r) => r.role === 'enhancement'),
        );
        expect(smith, s.town).toBeDefined();
        expect(smith!.npc, s.town).toBe(s.id);
      }
    },
  );
});
