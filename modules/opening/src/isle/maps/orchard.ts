import type { Terrain } from '@mmorpg/sdk';
import { MAPS } from '../../ids.js';
import { SPOTS } from '../../fields/spots.js';
import { IsleCanvas } from '../canvas.js';
import { BARE, border, clearOf, G, GREY_ROCKS, LEAFY, O } from '../kit.js';
import { Scatter, stand, type Atlases, type IsleMap } from '../map.js';
import { blob, fbm, path } from '../shape.js';

const W = 104;
const H = 80;
/** West to Bramble Farm, north to the Shrine Ruins; the Hollow's door is the Orchard Heart. */
export const ORCHARD_EXITS = { west: [1.5, 40], north: [30, 1.5] } as const;
/** The door into the Orchard Heart (trials/maps.ts `heartLinks`). */
export const HEART_DOOR = [74.5, 15] as const;

/**
 * Old Orchard (8-10): rows of fruit trees in green grass in the west that turn grey, pale and
 * then bare towards the east; the grass dies and the furrows crack; in the north-east the
 * Hollow, a ring of dead trees round the door of the Orchard Heart.
 */
export function orchardMap(terrains: readonly Terrain[], atlases: Atlases): IsleMap {
  const c = new IsleCanvas(W, H, terrains, 'Grass');
  const spots = SPOTS[MAPS.orchard]!;
  /** How far the grey has come: 0 in the west, 1 in the east, broken by noise. */
  const grey = (x: number, y: number) =>
    Math.max(0, Math.min(1, (x - 30) / 56 + (fbm(x, y, 9, 401) - 0.5) * 0.9));
  c.use('Grass_Dead', 'ground1').use('Soil', 'ground1');
  c.use('Dirt_Tan', 'ground2').use('Mudstone_Gray', 'ground2');
  c.mark('Grass_Dead', (x, y) => grey(x, y) > 0.45);
  // Furrows between the rows in the west half: tilled soil.
  const rows = (x: number, y: number) =>
    x > 8 && x < 46 && y > 44 && y < 76 && (Math.floor(y) % 6 === 2 || Math.floor(y) % 6 === 3);
  c.mark('Soil', (x, y) => rows(x, y) && grey(x, y) < 0.45);
  const lane = path(
    [
      [0, 40],
      [16, 40],
      [30, 36],
      [44, 38],
      [58, 30],
      [70, 22],
      [74, 16],
    ],
    2.8,
    402,
  );
  const north = path(
    [
      [30, 0],
      [30, 14],
      [28, 28],
      [30, 36],
    ],
    2.4,
    403,
  );
  c.mark('Dirt_Tan', (x, y) => lane(x, y) || north(x, y));
  c.mark(
    'Mudstone_Gray',
    (x, y) => !lane(x, y) && !north(x, y) && grey(x, y) > 0.78 && fbm(x, y, 5, 404) > 0.45,
  );
  const g = c.paint();

  const s = new Scatter(
    c,
    clearOf({
      exits: [...Object.values(ORCHARD_EXITS), HEART_DOOR],
      spots: Object.values(spots),
      paths: [lane, north],
      open: 0.55,
      seed: 405,
    }),
    7401,
  );
  // The rows: fruit trees every four tiles, green to grey to bare from west to east.
  for (let y = 46; y <= 76; y += 6)
    for (let x = 10; x <= 98; x += 4) {
      const gx = grey(x, y);
      const tree =
        gx < 0.3
          ? x % 8 === 2
            ? 'apple-tree'
            : 'pear-tree'
          : gx < 0.55
            ? 'plum-tree'
            : gx < 0.8
              ? 'bare-tree-b'
              : 'bare-tree-a';
      if (!lane(x + 0.5, y + 1) && !north(x + 0.5, y + 1)) s.place(O, tree, x + 0.5, y + 0.9, 1.5);
    }
  for (let y = 8; y <= 40; y += 6)
    for (let x = 6; x <= 50; x += 4) {
      const gx = grey(x, y);
      s.tryPlace(
        O,
        gx < 0.4 ? 'apple-tree' : gx < 0.7 ? 'lemon-tree' : 'bare-tree-d',
        x + 0.5,
        y + 0.9,
        1.5,
      );
    }
  // The Hollow: dead and twisted trees in a ring around the door.
  const hollow = blob(HEART_DOOR[0], HEART_DOOR[1] - 1, 13, 9, 406);
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 9) {
    const x = HEART_DOOR[0] + Math.cos(a) * 11;
    const y = HEART_DOOR[1] - 1 + Math.sin(a) * 7.5;
    if (!lane(x, y)) s.place(O, a % 3 < 1 ? 'twisted-tree' : 'dead-tree', x, y, 1.5);
  }
  s.place(O, 'altar-steps', HEART_DOOR[0], HEART_DOOR[1] - 1.6, 2.5);
  border(s, W, H, LEAFY, 6, 407, { n: true, s: true, w: true, e: false });
  border(s, W, H, BARE, 7, 408, { n: false, s: false, w: false, e: true });
  s.sprinkle({
    mix: BARE,
    count: 30,
    room: 2.5,
    accept: (x, y) => grey(x, y) > 0.6 && !hollow(x, y),
  });
  s.sprinkle({
    mix: [
      [G, 'bush-round', 2],
      [G, 'bush-small', 2],
      [O, 'fern', 1],
    ],
    count: 40,
    room: 1.6,
    accept: (x, y) => grey(x, y) < 0.5,
  });
  s.sprinkle({
    mix: [
      [G, 'flowers-yellow', 2],
      [G, 'tulips-red', 1],
      [G, 'flowers-roses', 1],
    ],
    count: 60,
    room: 1.1,
    accept: (x, y) => grey(x, y) < 0.35,
  });
  s.sprinkle({
    mix: [
      [G, 'leaf-brown-1', 1],
      [G, 'leaf-brown-2', 1],
      [G, 'leaf-orange-3', 1],
      [G, 'leaf-red-2', 1],
    ],
    count: 70,
    room: 0.8,
    accept: (x, y) => grey(x, y) > 0.3,
  });
  s.sprinkle({ mix: GREY_ROCKS, count: 18, room: 2 });
  // The orchard keeper's things by the west gate: baskets of apples and a cart.
  s.place(O, 'hand-cart', 10.5, 34.6, 2);
  s.place(O, 'sacks', 13.5, 33.4, 1);
  s.place(O, 'barrel', 8.5, 33.8, 1);
  s.place(O, 'well-stone', 22.5, 30.4, 2.5);
  s.place(O, 'signpost', 31.5, 38.6, 1);
  return {
    id: MAPS.orchard,
    name: 'opening.map.orchard',
    grid: g,
    objects: stand(g, s.places, atlases),
    spawn: { x: 4.5 * 32, y: 40.5 * 32 },
    atmosphere: {
      sun: { azimuth: 120, elevation: 42, shadows: 0.4, softness: 0.6, shading: 0.8 },
      fog: { color: '#cfd6d1', density: 0.03, ground: 0.2, max: 0.5, wisps: 0.4 },
      glow: { bloom: 0.2, lights: 0 },
      particles: [
        { kind: 'petals', count: 14 },
        { kind: 'motes', count: 22, color: '#b9bdbb', speed: 0.6 },
      ],
    },
  };
}
