import {
  starterTileset,
  type AtmosphereData,
  type ObjectLayer,
  type ParticleArt,
  type Tileset,
} from '@mmorpg/render-core';
import {
  COLLISION_CELL_PX,
  MapGrid,
  STARTER_TILES,
  surfaceZ,
  type ObjectAtlas,
} from '@mmorpg/shared';
import { rasterUv } from '@mmorpg/render-core';

const T = STARTER_TILES;

/** The garden's own tiles in the LPC demo tileset (`tools/lpc/demo-tiles.json`, ids 16-23). */
export const GARDEN_TILES = {
  paving: 16,
  cobbles: 17,
  goldCobbles: 18,
  hedgeTop: 19,
  hedgeSide: 20,
  mansionWall: 21,
  litWindow: 22,
  mansionRoof: 23,
} as const;

const G = GARDEN_TILES;

/**
 * The starter tiles with the garden's: walls by the tile on top (hedges, the mansion's
 * plain and lit walls), and what glows (B2.17): the lit windows and the glints on water.
 */
export const gardenTileset: Tileset = {
  ...starterTileset,
  walls: {
    ...starterTileset.walls,
    [G.hedgeTop]: G.hedgeSide,
    [G.mansionRoof]: G.mansionWall,
    [T.roof]: G.litWindow,
    [G.paving]: T.stone,
    [G.cobbles]: T.stone,
    [G.goldCobbles]: T.stone,
  },
  emissive: { [G.litWindow]: 1, [T.water]: 0.25 },
  used: G.mansionRoof,
};

/** Ground height, so the canal can sit below it. */
const GROUND = 16;
const MANSION = GROUND + 96;
const HEDGE = GROUND + 28;

/** Where the player stands in the shot: on the path across the lawn, the mansion ahead. */
export const GARDEN_FOCUS = { x: 20 * 32, y: 14.5 * 32 };

/**
 * The garden of the owner's shots (30 October) rebuilt in LPC tiles, 40 x 30 tiles: a
 * mansion with lit windows at the back, a lawn walled by hedges with a fountain, flower
 * beds and conifers, a canal, a gold cobble path to the door and a paved plaza in front.
 */
export function createGardenMap(): MapGrid {
  const g = new MapGrid({ width: 40, height: 30, tileSize: 32 });
  const fill = (x0: number, y0: number, x1: number, y1: number, tile: number, height = GROUND) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        g.setTile('ground0', x, y, tile);
        g.setTile('ground1', x, y, 0);
        g.setHeight(x, y, height);
      }
    }
  };
  const solid = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0 * 2; y <= y1 * 2 + 1; y++)
      for (let x = x0 * 2; x <= x1 * 2 + 1; x++) g.setSolidCell(x, y, true);
  };
  for (let y = 0; y < 30; y++)
    for (let x = 0; x < 40; x++) {
      g.setHeight(x, y, GROUND);
      g.setTile('ground0', x, y, (x * 7 + y * 13) % 5 === 0 ? T.grassDark : T.grass);
    }
  // The mansion: a block three tiles high, lit windows between plain wall along its front.
  fill(11, 1, 28, 6, G.mansionRoof, MANSION);
  for (const x of [12, 13, 16, 17, 22, 23, 26, 27]) g.setTile('ground0', x, 6, T.roof);
  solid(11, 1, 28, 6);
  // The gold path to the door and the paved plaza in front of the garden.
  fill(19, 7, 20, 29, G.goldCobbles);
  fill(0, 21, 39, 29, G.paving);
  fill(0, 21, 39, 21, G.cobbles);
  fill(19, 21, 20, 29, G.goldCobbles);
  // A canal across the front of the garden, below the ground, the path crossing it.
  for (const [x0, x1] of [
    [3, 18],
    [21, 36],
  ] as const) {
    fill(x0, 19, x1, 20, T.water, 0);
    solid(x0, 19, x1, 20);
  }
  // Hedges around the lawn: a block of hedge one tile high, open at the path.
  for (const [x0, y0, x1, y1] of [
    [5, 8, 5, 17],
    [34, 8, 34, 17],
    [5, 17, 17, 17],
    [22, 17, 34, 17],
  ] as const) {
    fill(x0, y0, x1, y1, G.hedgeTop, HEDGE);
    solid(x0, y0, x1, y1);
  }
  // Flowers scattered on the lawn.
  for (let y = 8; y < 17; y++)
    for (let x = 6; x < 34; x++)
      if ((x * 31 + y * 17) % 19 === 0 && g.tile('ground0', x, y) !== G.goldCobbles)
        g.setTile('ground1', x, y, T.flowers);
  return g;
}

/** [object id, tile x, tile y]: where each object's foot stands. */
type Placement = readonly [string, number, number];

const PLACES: readonly Placement[] = [
  // Trees beyond the mansion and at the corners.
  ['oak', 4, 4],
  ['fir-huge', 35.5, 4.5],
  ['blossom-tree', 8, 5],
  ['spruce', 31.5, 5.5],
  ['fir', 2, 12],
  ['broadleaf', 38, 13],
  // Conifers along the front of the mansion.
  ...[8.5, 11, 13.5, 26.5, 29, 31.5].map((x): Placement => ['cypress-planter', x, 7.9]),
  // Lamps by the door, far enough in front of the wall that their heads clear it (a
  // billboard leans back by the camera's pitch), and on the plaza.
  ['lamp-post-twin', 17.6, 9.6],
  ['lamp-post-twin', 22.4, 9.6],
  ['lamp-post', 17.5, 22.2],
  ['lamp-post', 22.5, 22.2],
  ['lamp-post-twin', 8, 27],
  ['lamp-post-twin', 32, 27],
  // The lawn: a fountain, a bench, tall hedges and beds of flowers.
  ['tall-fountain', 11, 12.5],
  ['garden-bench', 28.5, 11],
  ['tall-hedge', 7, 10],
  ['tall-hedge-flowers', 33, 10],
  ['tulips-red', 9, 15.6],
  ['flowers-roses', 13.5, 15.6],
  ['flowers-yellow', 26, 15.6],
  ['flowers-purple', 30.5, 15.6],
  ['round-flower-bed', 15.5, 11],
  ['rose-planter', 24.5, 11.5],
  // The plaza: planters, hedge beds and flowers.
  ['topiary-planter', 6, 22.6],
  ['topiary-planter', 34, 22.6],
  ['cypress-planter', 16, 22.8],
  ['cypress-planter', 24, 22.8],
  ['flower-hedge-bed', 11, 24.8],
  ['twin-hedge-bed', 29, 24.8],
  ['flowers-orange', 13, 28],
  ['flowers-blue', 27, 28],
  ['red-flower-pot', 3, 26],
  ['blue-flower-pot', 37, 26],
];

/**
 * Places the garden's LPC objects, each blocking the ground it stands on so walkers go
 * round fountains, beds and planters (a tree only at its trunk); returns how many it
 * placed (objects missing are left out).
 */
export function placeGarden(layer: ObjectLayer, grid: MapGrid): number {
  const ts = grid.size.tileSize;
  const cell = COLLISION_CELL_PX;
  let placed = 0;
  for (const [id, tx, ty] of PLACES) {
    const o = layer.atlas.objects[id];
    if (!o) continue;
    const x = tx * ts;
    const y = ty * ts;
    layer.add(id, x, y, surfaceZ(grid, x, y));
    const tree = o.kind === 'tree';
    const half = (o.sprite.w * (tree ? 0.25 : 0.8)) / 2;
    const depth = tree ? cell : Math.min(o.sprite.w / 2, 48);
    for (let cy = Math.floor((y - depth) / cell); cy <= Math.floor((y - 1) / cell); cy++)
      for (let cx = Math.floor((x - half) / cell); cx <= Math.floor((x + half) / cell); cx++)
        grid.setSolidCell(cx, cy, true);
    placed++;
  }
  return placed;
}

/**
 * The garden shot's atmosphere (docs/design/visual-reference.md, from the owner's shots):
 * a low sun from the west-north-west casting long soft shadows sideways across the lawn
 * and beams slanting in from the top-left corner, a light haze over the far back only (it
 * stays clear and keeps its colour, softened by the depth of field), warm windows and
 * lamps, dust motes, petals and a few fireflies.
 */
export const GARDEN_ATMOSPHERE: AtmosphereData = {
  sun: { azimuth: 290, elevation: 34, shadows: 0.55, softness: 0.45, shading: 0.5 },
  fog: {
    color: '#d4d6ce',
    density: 0.2,
    start: 6,
    ground: 0.02,
    height: 3,
    max: 0.5,
    wisps: 0.4,
  },
  depth_of_field: { blur: 6, near: 3, far: 3.5, range: 8 },
  shafts: { intensity: 0.6, color: '#eef2ff', beams: 5, breathing: 0.2 },
  glow: { bloom: 0.5, radius: 0.35, lights: 0.4 },
  particles: [
    { kind: 'motes', count: 90 },
    { kind: 'petals', count: 18 },
    { kind: 'fireflies', count: 10 },
  ],
};

/** The leaf and petal pictures in the LPC object atlas (`kind` leaf and petal), each in its shape. */
export function particleArt(atlas: ObjectAtlas, texture: ParticleArt['texture']): ParticleArt {
  const of = (kind: string) =>
    Object.values(atlas.objects)
      .filter((o) => o.kind === kind)
      .map(({ sprite: r }) => ({ ...rasterUv(atlas, r.x, r.y, r.w, r.h), aspect: r.w / r.h }));
  return { texture, leaves: of('leaf'), petals: of('petal') };
}
