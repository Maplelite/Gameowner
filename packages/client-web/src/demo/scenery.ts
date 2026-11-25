import type { ObjectLayer } from '@mmorpg/render-core';
import { surfaceZ, type MapGrid } from '@mmorpg/shared';

/** [object id, tile x, tile y]: the object's foot stands at that point of the map, in tiles. */
type Placement = readonly [string, number, number];

const NORTH_EDGE = ['oak', 'fir', 'round-tree', 'spruce', 'leafy-tree', 'fir-huge', 'broadleaf'];

/** The demo map's trees, rocks and props (B2.13), around the field, lake, plateau and hut. */
const SCENERY: readonly Placement[] = [
  // A tree line along the north edge.
  ...Array.from({ length: 21 }, (_, i): Placement => {
    const x = 2 + i * 3;
    return [NORTH_EDGE[i % NORTH_EDGE.length]!, x + (x % 2) * 0.3, 2];
  }),
  // Conifers and a dolmen on the plateau.
  ['fir', 44, 32],
  ['spruce', 48, 34],
  ['fir-small', 52, 31],
  ['fir-young', 46, 38],
  ['fir', 53, 39],
  ['dolmen', 49.5, 37],
  // Bushes in the field.
  ['bush-round', 30, 20],
  ['shrub', 33, 28],
  ['bush-small', 8, 26],
  ['bush-round', 58, 22],
  // Rocks on the lake shore.
  ['rock-pile', 5, 9],
  ['boulder', 27, 13],
  ['rock-flat', 11, 18.5],
  ['standing-stone', 25, 6],
  // Lamps along the north side of the road.
  ...[4, 16, 28, 40, 52].map((x, i): Placement => [
    i % 2 === 0 ? 'lamp-post' : 'lamp-post-twin',
    x,
    23.9,
  ]),
  // A graveyard in the north-east corner, by a bare tree.
  ...[56, 58, 60, 62].flatMap((x, i) =>
    [8, 10, 12].map((y, j): Placement => {
      const graves = ['headstone', 'stone-cross', 'headstone-dark', 'wooden-cross'];
      return [graves[(i + j) % graves.length]!, x, y];
    }),
  ),
  ['bare-tree', 60.5, 14.5],
  // Market stalls south of the road, west of the orchard.
  ['flower-stall', 19, 28.5],
  ['potion-stall', 22, 28.5],
  ['potion-stall', 24, 28.5],
  // An orchard south of the road.
  ...[29, 32, 35].flatMap((x, i) =>
    [34, 37, 40].map((y, j): Placement => {
      const trees = ['fruit-tree', 'fruit-tree-tall', 'purple-tree', 'blossom-tree'];
      return [trees[(i + j) % trees.length]!, x, y];
    }),
  ),
];

/**
 * Puts the demo scenery on the map from the LPC object atlas; objects it lacks are left
 * out. Returns how many were placed.
 */
export function placeScenery(layer: ObjectLayer, grid: MapGrid): number {
  const ts = grid.size.tileSize;
  const ground = (x: number, y: number) => surfaceZ(grid, x, y);
  const objects = layer.atlas.objects;
  let placed = 0;
  for (const [id, tx, ty] of SCENERY) {
    if (!objects[id]) continue;
    const x = tx * ts;
    const y = ty * ts;
    layer.add(id, x, y, ground(x, y));
    placed++;
  }
  // A plank bridge across the lake, made of as many pieces as it takes.
  const bridge = objects.bridge;
  if (bridge) {
    const span = 9 * ts;
    const pieces = Math.ceil(span / bridge.sprite.h);
    const top = 11 * ts - (pieces * bridge.sprite.h) / 2;
    for (let i = 0; i < pieces; i++) {
      const y = top + (i + 0.5) * bridge.sprite.h;
      layer.add('bridge', 16 * ts, y, ground(16 * ts, 11 * ts));
      placed++;
    }
  }
  return placed;
}
