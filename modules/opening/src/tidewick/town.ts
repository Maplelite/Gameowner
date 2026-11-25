import type { MapGrid, Terrain } from '@mmorpg/sdk';
import { MAPS } from '../ids.js';
import { ISLE_OBJECTS } from '../isle/art.js';
import { IsleCanvas } from '../isle/canvas.js';
import { BUSHES, FLOWERS, LEAFY } from '../isle/kit.js';
import { inRect, Scatter, stand, type Atlases, type IslePlace } from '../isle/map.js';
import { blob, fbm, path } from '../isle/shape.js';
import { B, build, fill, px, solid, T, type House } from './build.js';
import { PLAN, type Footprint } from './plan.js';

/** Tidewick, 56 x 48 tiles (opening.md A4): the sea to the south and west, the harbour, houses. */
export const TOWN_SIZE = PLAN.size;

/** Where a new character appears: on the square, beside the well. */
export const TIDEWICK_SPAWN = { x: px(PLAN.spawn[0]), y: px(PLAN.spawn[1]) };

const ROOF = {
  red: [B.redRoof, B.redRoof, B.roofCap],
  slate: [B.slateRoof, B.slateEave, B.roofCap],
  brown: [B.brownRoof, B.brownRoof, B.roofCap],
} satisfies Record<string, House['tiles']>;

/** A building with a door that leads into a room of its own map. */
export interface Doorway {
  /** The room's map id (`MAPS`). */
  room: number;
  house: House;
  /** The tile column of the door on the south wall. */
  doorX: number;
}

/** Windows every other column of the south wall, clear of the door and the corners. */
function windows(f: Footprint): number[] {
  const [x0, , x1] = f.at;
  const out: number[] = [];
  for (let x = x0 + 1; x < x1; x += 2) if (f.door === null || Math.abs(x - f.door) > 1) out.push(x);
  return out;
}

const house = (
  f: Footprint,
  style: Omit<House, 'at' | 'doors' | 'door' | 'windows'> & { door?: number },
): House => ({
  at: [...f.at],
  doors: f.door === null ? [] : [f.door],
  door: style.door ?? B.door,
  windows: windows(f),
  ...style,
});

const H = PLAN.houses;

export const DOORWAYS: readonly Doorway[] = [
  {
    room: MAPS.store,
    doorX: H.store.door,
    house: house(H.store, {
      roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 32 },
      tiles: ROOF.red,
      wall: B.brick,
      window: B.flowerWindow,
    }),
  },
  {
    room: MAPS.inn,
    doorX: H.inn.door,
    house: house(H.inn, {
      roof: { shape: 'gable', ridge: 'x', pitch: 32, height: 64 },
      tiles: ROOF.brown,
      wall: B.timber,
      window: B.litWindow,
    }),
  },
  {
    room: MAPS.post,
    doorX: H.post.door,
    house: house(H.post, {
      roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 32 },
      tiles: ROOF.red,
      wall: B.creamStone,
      window: B.window,
    }),
  },
  {
    room: MAPS.tavern,
    doorX: H.tavern.door,
    house: house(H.tavern, {
      roof: { shape: 'gable', ridge: 'x', pitch: 32, height: 64 },
      tiles: ROOF.brown,
      wall: B.timber,
      window: B.litWindow,
    }),
  },
  {
    room: MAPS.guardhouse,
    doorX: H.guardhouse.door,
    house: house(H.guardhouse, {
      roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 32 },
      tiles: ROOF.slate,
      wall: B.creamStone,
      door: B.stoneDoor,
      window: B.window,
    }),
  },
  {
    room: MAPS.hut,
    doorX: H.hut.door,
    house: house(H.hut, {
      roof: { shape: 'gable', ridge: 'x', pitch: 32, height: 32 },
      tiles: ROOF.brown,
      wall: B.timber,
      window: B.flowerWindow,
    }),
  },
  {
    // The lighthouse on the north-west rise; its top floor is the Star-gazer's Loft.
    room: MAPS.loft,
    doorX: H.loft.door,
    house: house(H.loft, {
      roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 56 },
      tiles: ROOF.slate,
      wall: B.creamStone,
      door: B.stoneDoor,
      window: B.litWindow,
      rise: 176,
    }),
  },
];

/** The forge: a house with no door, its anvil and bench out front. */
export const SMITHY: House = house(H.smithy, {
  roof: { shape: 'hip', ridge: 'x', pitch: 32, height: 32 },
  tiles: ROOF.slate,
  wall: B.brick,
  window: B.litWindow,
});

/** The portal in front of a doorway, in pixels, and where leaving the room puts you. */
export function doorSpot(d: Doorway): {
  portal: { x: number; y: number };
  arrival: { x: number; y: number };
} {
  const y1 = d.house.at[3];
  return {
    portal: { x: px(d.doorX + 0.5), y: px(y1 + 1.5) },
    arrival: { x: px(d.doorX + 0.5), y: px(y1 + 2.4) },
  };
}

/** The starter set's water (the capitals' maps use it). */
export function water(g: MapGrid, x: number, y: number): void {
  g.setTile('ground0', x, y, T.water);
  g.setTile('ground1', x, y, 0);
  solid(g, x, y);
}

/** Planks over the water: walkable, so the cells are open again. */
export function planks(g: MapGrid, x0: number, y0: number, x1: number, y1: number): void {
  fill(g, x0, y0, x1, y1, B.woodFloor);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      g.setTile('ground2', x, y, 0);
      solid(g, x, y, false);
    }
}

const O = ISLE_OBJECTS;
const G = 'opening-objects';
const inside = (r: readonly number[], x: number, y: number) =>
  x >= r[0]! && x <= r[2]! + 1 && y >= r[1]! && y <= r[3]! + 1;

/**
 * The town: its ground painted with the island's terrains, its houses and piers built on it,
 * and its objects placed (the square's well and stalls, lamps along the roads, the harbour's
 * boats and stores, the shrine's columns, the garden's beds), then trees and flowers on the
 * open grass. Returns the grid and the objects, standing on solid ground.
 */
export function townMap(
  terrains: readonly Terrain[],
  atlases: Atlases,
): { grid: MapGrid; objects: IslePlace[] } {
  const { width: W, height: Hh } = PLAN.size;
  const c = new IsleCanvas(W, Hh, terrains, 'Grass');
  c.use('Grass_Light', 'ground1').use('Sand', 'ground1').use('Soil', 'ground1');
  c.use('Water', 'ground2', true)
    .use('Stone_Tan', 'ground2')
    .use('Stone_White', 'ground2')
    .use('Dirt_Tan', 'ground2');

  // The sea: west below the rise, the south shore either side of the beach road, and the bay.
  const bay = blob(12, 41, 10, 7.5, 9201, 0.15);
  const westSea = (x: number, y: number) => y > 13 && x < 2 + fbm(0, y, 6, 9202) * 2;
  const southSea = (x: number, y: number) =>
    y > 44.5 + (fbm(x, 0, 6, 9203) - 0.5) * 2 && (x < 27 || x > 38);
  const sea = (x: number, y: number) => westSea(x, y) || southSea(x, y) || bay(x, y);
  const shore = (x: number, y: number) =>
    !sea(x, y) && (sea(x - 1.5, y) || sea(x + 1.5, y) || sea(x, y + 1.5) || sea(x, y - 1.5));
  c.mark('Water', sea);
  c.mark('Sand', (x, y) => shore(x, y) || (y > 41 && x > 26 && x < 39));
  c.mark('Grass_Light', (x, y) => fbm(x, y, 7, 9204) > 0.6);

  // The roads: north from the meadow gate to the square, south to the beach gate, east to the
  // farm gate, west to the tavern and down to the harbour, up the rise to the lighthouse.
  const [gx] = PLAN.gates.north.at;
  const roads = [
    path(
      [
        [gx, 0],
        [gx, PLAN.square[1]],
      ],
      2.6,
      9210,
    ),
    path(
      [
        [PLAN.gates.south.at[0], PLAN.square[3]],
        [PLAN.gates.south.at[0], 47],
      ],
      2.6,
      9211,
    ),
    path(
      [
        [PLAN.square[2], 18.5],
        [56, 18.5],
      ],
      2.6,
      9212,
    ),
    path(
      [
        [PLAN.square[0], 19.5],
        [16.5, 20.5],
        [22.5, 24],
        [22.5, 32],
      ],
      2.4,
      9213,
    ),
    path(
      [
        [16.5, 20.5],
        [12, 23],
        [12.5, 29.5],
        [8.5, 30],
      ],
      2.2,
      9214,
    ),
    path(
      [
        [gx - 1, 10.5],
        [16, 10.5],
        [7.5, 10],
      ],
      2,
      9215,
    ),
    path(
      [
        [49.5, 9.6],
        [49.5, 12],
        [43, 15.5],
        [PLAN.square[2], 16.5],
      ],
      2,
      9216,
    ),
  ];
  // A paved step in front of each door joins it to the roads.
  const steps = DOORWAYS.map((d) => [
    d.doorX - 1,
    d.house.at[3] + 1,
    d.doorX + 1,
    d.house.at[3] + 2,
  ]);
  c.mark(
    'Stone_Tan',
    (x, y) => (roads.some((r) => r(x, y)) || steps.some((r) => inside(r, x, y))) && !sea(x, y),
  );
  c.mark('Stone_White', (x, y) => inside(PLAN.square, x, y) || inside(PLAN.shrine, x, y));
  c.mark('Dirt_Tan', (x, y) => y > 30 && y < 34 && x > 5 && x < 25 && !sea(x, y));
  c.mark('Soil', (x, y) => inside(PLAN.garden, x, y) && (Math.floor(y) % 3 !== 0 || x < 43));
  const g = c.paint();

  // The piers over the bay, and the houses.
  const [px0, py0, px1, py1] = PLAN.ferryPier;
  planks(g, px0, py0, px1, py1);
  const [jx0, jy0, jx1, jy1] = PLAN.jetty;
  planks(g, jx0, jy0, jx1, jy1);
  for (const d of DOORWAYS) {
    build(g, d.house);
  }
  build(g, SMITHY);

  // What stands in the town, placed by the plan.
  const keep = keepClear();
  const free = (x: number, y: number) =>
    !keep.some(([kx, ky, r]) => Math.hypot(kx - x, ky - y) < r);
  const s = new Scatter(c, (x, y) => !free(x, y), 9301, ['Water']);
  const put = (set: string, name: string, x: number, y: number, room = 1) =>
    free(x, y) && s.place(set, name, x, y, room);
  const [sx0, sy0, sx1, sy1] = PLAN.square;
  // The square: the well, benches, the market stalls along the north and south edges.
  put(O, 'well-roofed', PLAN.well[0], PLAN.well[1], 2);
  for (const [x, y] of [
    [sx0 + 2, sy0 + 2],
    [sx1 - 1, sy0 + 2],
    [sx0 + 2, sy1 - 1],
    [sx1 - 1, sy1 - 1],
  ] as const)
    put(G, 'lamp-post-twin', x, y);
  put(G, 'flower-stall', sx0 + 4.5, sy1 - 0.6, 2);
  put(G, 'potion-stall', sx1 - 4.5, sy1 - 0.6, 2);
  put(O, 'covered-wagon', sx0 + 8.5, sy1 - 0.4, 2);
  put(O, 'sacks', sx1 - 7.5, sy1 - 0.4);
  put(O, 'barrels', sx1 - 8.8, sy1 - 0.6);
  put(G, 'garden-bench', sx0 + 4.5, sy0 + 4.4, 1.5);
  put(G, 'garden-bench', sx1 - 4.5, sy0 + 4.4, 1.5);
  put(G, 'round-planter', sx0 + 1.2, sy0 + 6.5);
  put(G, 'round-planter', sx1 - 0.2, sy0 + 6.5);
  // Lamps along the roads.
  for (const y of [3, 7, 11]) put(G, 'lamp-post', PLAN.gates.north.at[0] + 2.2, y);
  for (const y of [27, 32, 37, 41]) put(G, 'lamp-post', PLAN.gates.south.at[0] + 2.2, y);
  for (const x of [43, 48, 53]) put(G, 'lamp-post', x, 17);
  // The harbour: boats in the bay, stores and nets on the quay.
  put(O, 'rowboat', 5.5, 37.6, 2);
  put(O, 'rowboat-long', 14.5, 44.6, 3);
  put(O, 'rowboat', 18.5, 43.6, 2);
  for (const [n, x, y] of [
    ['barrels', 20.5, 31.6],
    ['mine-crate', 18.5, 32.2],
    ['sacks', 16.5, 31.4],
    ['barrel', 14.5, 31.8],
    ['firewood', 6.5, 31.6],
  ] as const)
    put(O, n, x, y);
  put(O, 'laundry-line', 4.8, 23.4, 2);
  put(O, 'laundry-line', 21, 12.6, 2);
  put(O, 'signpost', PLAN.gates.south.at[0] + 2.4, 43.6);
  put(O, 'signpost', PLAN.gates.north.at[0] - 2.2, 2.6);
  put(O, 'signpost', 52.5, 16.6);
  // The forge's yard and the inn's barrels.
  put(O, 'woodpile-big', H.smithy.at[0] - 1.6, 22.6, 1.5);
  put(O, 'chopping-block', H.smithy.at[2] + 1.6, 24.6);
  put(G, 'table', H.smithy.at[0] + 1.5, 26.2);
  put(O, 'barrel-tall', H.inn.at[2] + 1.4, 9.6);
  put(O, 'barrel-2', H.store.at[0] - 1.2, 9.6);
  // The shrine: its columns and statue, the cypresses and lamps at the front.
  const [hx0, hy0, hx1, hy1] = PLAN.shrine;
  for (const [x, y] of [
    [hx0 + 1, hy0 + 1.6],
    [hx1 - 0.2, hy0 + 1.6],
    [hx0 + 1, hy1 + 0.4],
    [hx1 - 0.2, hy1 + 0.4],
  ] as const)
    put(G, 'standing-stone', x, y);
  put(G, 'statue', (hx0 + hx1 + 1) / 2, hy0 + 1.8, 1.5);
  put(G, 'cypress-planter', hx0 + 2.6, hy1 + 0.8);
  put(G, 'cypress-planter', hx1 - 1.8, hy1 + 0.8);
  // The herb garden: beds in rows, a fence along the road, a scarecrow.
  const [ex0, ey0, ex1, ey1] = PLAN.garden;
  for (let y = ey0 + 1.6; y < ey1; y += 3)
    for (let x = ex0 + 3; x < ex1; x += 2.5)
      put(O, (x + y) % 2 < 1 ? 'cabbage' : 'lettuce', x, y, 0.8);
  put(G, 'hedge-bed', ex0 + 0.8, ey0 + 2, 1.5);
  put(G, 'flower-hedge-bed', ex0 + 0.8, ey0 + 6, 1.5);
  put(O, 'scarecrow', ex1 - 1, ey1 - 1, 1.5);
  put(O, 'rope-fence', ex0 + 3, ey0 - 0.4, 0.5);
  put(O, 'rope-fence', ex0 + 7, ey0 - 0.4, 0.5);
  put(O, 'wheelbarrow', ex1 + 1.2, ey0 + 2);
  // The hay and the carts by the farm gate.
  put(O, 'haystack', 53.4, 24.6, 2);
  put(O, 'hay-bales', 51, 26.4, 1.5);
  put(O, 'hand-cart', 54, 13.6, 1.5);

  // Trees on the edges and in the corners, bushes and flowers on the open grass.
  // Open grass: not the sea or its shore, a building's plot (with a tile round it and two in
  // front), the paved square, the shrine, the garden or a road.
  const plots = [...DOORWAYS.map((d) => d.house.at), SMITHY.at].map(
    ([x0, y0, x1, y1]) => [x0 - 1, y0 - 1, x1 + 1, y1 + 3] as const,
  );
  const paved = (x: number, y: number) =>
    plots.some((r) => inside(r, x, y)) ||
    inside(PLAN.square, x, y) ||
    inside(PLAN.shrine, x, y) ||
    inside(PLAN.garden, x, y) ||
    roads.some((r) => r(x, y));
  const open = (x: number, y: number) => !sea(x, y) && !shore(x, y) && !paved(x, y);
  const town = (x: number, y: number) =>
    inRect([sx0 - 2, sy0 - 2, sx1 + 2, sy1 + 2], x, y) || roads.some((r) => r(x, y));
  s.sprinkle({
    mix: LEAFY,
    count: 46,
    room: 2.6,
    accept: (x, y) =>
      open(x, y) &&
      !town(x, y) &&
      (x < 4 || x > 52 || y < 3 || (y < 13 && x > 11 && x < 24) || (y > 36 && x > 40)),
  });
  s.sprinkle({
    mix: [
      [G, 'blossom-tree', 3],
      [G, 'fruit-tree', 1],
    ],
    count: 14,
    room: 3,
    accept: (x, y) => open(x, y) && !town(x, y),
  });
  s.sprinkle({ mix: BUSHES, count: 40, room: 1.8, accept: (x, y) => open(x, y) && !town(x, y) });
  s.sprinkle({
    mix: FLOWERS,
    count: 90,
    room: 1.1,
    accept: (x, y) => open(x, y) && !roads.some((r) => r(x, y)),
  });
  return { grid: g, objects: stand(g, s.places, atlases) };
}

/**
 * Where nothing is placed, in tiles with a radius: the doors and the gates, the people and
 * the story's steps, the spawns, the gangway, the trial door.
 */
export function keepClear(): [number, number, number][] {
  const keep: [number, number, number][] = [];
  for (const d of DOORWAYS) keep.push([d.doorX + 0.5, d.house.at[3] + 1.8, 2.2]);
  for (const g of Object.values(PLAN.gates)) keep.push([...g.at, 3], [...g.arrive, 2]);
  for (const p of Object.values(PLAN.people)) keep.push([...p.at, 1.8]);
  for (const k of Object.values(PLAN.kichi)) keep.push([...k, 1.6]);
  for (const t of PLAN.touches) keep.push([...t, 1.6]);
  keep.push([...PLAN.spawn, 2], [...PLAN.respawn, 2], [...PLAN.gangway, 1.6]);
  keep.push([...PLAN.trialDoor.at, 1.4], [...PLAN.trialDoor.out, 1.4]);
  return keep;
}
