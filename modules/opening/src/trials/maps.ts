import type { MapGrid } from '@mmorpg/sdk';
import { AURENHOLD, SOLMARA, type BuildingKey } from '../capitals/kingdom.js';
import { PLOTS } from '../capitals/layout.js';
import { HEART_PORTALS, MAPS, SOLMARA_TRIAL } from '../ids.js';
import { build, type FieldMap, type FieldPortal, type Layout } from '../fields/maps.js';
import { px, T } from '../tidewick/build.js';
import type { Atlas } from '../tidewick/world.js';
import type { Rect } from '../fields/spots.js';

/**
 * The Orchard Heart and the five level-10 trials (opening.md A4, A10): small instance maps made
 * with the same builder as the island fields. Regions (painted on the map, named by rows in
 * `regions`) are what the events count foes in: the Pier Gate, the lamps, the racks, the
 * flame and the hatch. Layout is code; the art is the repository's LPC tiles and objects.
 */

const W = T.water;

/** A region: its id, and the tiles it covers (inclusive). */
export interface RegionSpec {
  id: number;
  name: string;
  rect: Rect;
}

export interface InstanceMap extends FieldMap {
  regions: RegionSpec[];
  /** Where each trial's foes appear and the things its events use, in tiles. */
  points: Record<string, [number, number]>;
}

interface Plan {
  layout: Layout;
  regions: RegionSpec[];
  points: Record<string, [number, number]>;
}

const base = (id: number, name: string, width: number, height: number): Layout => ({
  id,
  name,
  width,
  height,
  flowers: 1000,
  ground: () => T.grass,
  lanes: [],
  laneTile: T.path,
  blobs: [],
  walls: [],
  scatter: [],
  spawn: [width / 2 + 0.5, height - 4.5],
  atmosphere: {},
});

/** One solid ring round a map. */
const ring = (w: number, h: number, tile: number): Layout['walls'] => [
  [0, 0, w - 1, 0, tile],
  [0, h - 1, w - 1, h - 1, tile],
  [0, 0, 0, h - 1, tile],
  [w - 1, 0, w - 1, h - 1, tile],
];

const pattern = (a: number, b: number, mod: number) => (x: number, y: number) =>
  (x * 7 + y * 13) % mod === 0 ? b : a;

/** Where a player arrives on each trial map, in tiles. */
const TRIAL_SPAWN: Record<number, [number, number]> = {
  [MAPS.trialTollbearer]: [13.5, 15.5],
  [MAPS.trialWhetborn]: [14.5, 18.5],
  [MAPS.trialSparkbound]: [14.5, 16.5],
  [MAPS.trialTracer]: [14.5, 16.5],
  [MAPS.trialLonghand]: [14.5, 12.5],
};

/** The five lamps, racks and crates sit at these tiles. */
export const LAMPS: [number, number][] = [
  [4, 5],
  [10, 3.5],
  [17, 3.5],
  [23, 5],
  [14, 9],
];
export const RACKS: [number, number][] = [
  [5, 6],
  [11, 4.5],
  [17, 4.5],
  [23, 6],
  [14, 10],
];
export const CRATES: [number, number][] = [
  [4, 4],
  [23, 4],
  [6, 9],
  [21, 10],
  [4, 15],
  [23, 15],
];

const around = (id: number, name: string, [x, y]: [number, number], r: number): RegionSpec => ({
  id,
  name,
  rect: [Math.floor(x - r), Math.floor(y - r), Math.ceil(x + r), Math.ceil(y + r)],
});

function plans(): Plan[] {
  // The Orchard Heart: a 24 x 24 clearing round a vast grey tree.
  const heart = base(MAPS.orchardHeart, 'opening.map.orchard_heart', 24, 24);
  heart.ground = (x, y) => (Math.hypot(x - 12, y - 11) < 8.5 ? T.path : T.grassDark);
  heart.walls = ring(24, 24, T.grassDark);
  heart.grid = [{ object: 'bare-tree', x0: 2, y0: 2, x1: 21, y1: 21, dx: 4, dy: 19 }];
  heart.fixed = [
    ['bare-tree', 12.5, 6.2],
    ['standing-stone', 7, 13],
    ['standing-stone', 18, 13],
  ];
  heart.scatter = [{ object: 'headstone-dark', count: 4, area: [3, 3, 20, 20] }];
  heart.spawn = [12.5, 20.5];
  heart.atmosphere = {
    sun: { azimuth: 120, elevation: 40, shadows: 0.35, softness: 0.6, shading: 0.8 },
    fog: { color: '#b9bdbb', density: 0.05, ground: 0.2, max: 0.6, wisps: 0.4 },
    glow: { bloom: 0.2, lights: 0 },
    particles: [{ kind: 'motes', count: 26, color: '#b9bdbb', speed: 0.6 }],
  };

  // The Pier Gate: an old pier at dusk, a stone gate at its foot.
  const pier = base(MAPS.trialTollbearer, 'opening.map.trial_pier', 28, 22);
  pier.ground = (x, y) => (y < 3 ? T.sand : (x + y) % 5 === 0 ? T.stone : T.sand);
  pier.walls = [...ring(28, 22, W), [1, 1, 9, 20, W], [18, 1, 26, 20, W]];
  pier.fixed = [
    ['dolmen', 13.5, 20.4],
    ['boulder', 10.5, 5],
    ['boulder', 17, 9],
  ];
  pier.spawn = TRIAL_SPAWN[MAPS.trialTollbearer]!;
  pier.atmosphere = {
    sun: { azimuth: 250, elevation: 12, shadows: 0.7, softness: 0.5, shading: 1 },
    fog: { color: '#f2c9a0', density: 0.04, ground: 0.2, max: 0.5 },
    glow: { bloom: 0.4, lights: 0.4 },
  };

  // The Rat Cellar: barrels and crates in the dark, one candle.
  const cellar = base(MAPS.trialWhetborn, 'opening.map.trial_cellar', 28, 22);
  cellar.ground = pattern(T.floor, T.stone, 11);
  cellar.walls = [...ring(28, 22, T.rock), [8, 6, 8, 11, T.rock], [19, 11, 19, 16, T.rock]];
  cellar.fixed = [
    ['lamp-post', 14, 19.4],
    ['table', 12, 8],
    ['table', 16, 13],
    ...CRATES.map(([x, y]): [string, number, number] => ['chest', x, y + 0.9]),
  ];
  cellar.spawn = TRIAL_SPAWN[MAPS.trialWhetborn]!;
  cellar.atmosphere = {
    fog: { color: '#151515', density: 0.12, ground: 0.3, max: 0.85 },
    glow: { bloom: 0.5, lights: 0.8, radius: 0.5 },
  };

  // The Star Lamp Loft: a cliff garden at night with five lamps.
  const loft = base(MAPS.trialSparkbound, 'opening.map.trial_loft', 28, 22);
  loft.ground = pattern(T.grassDark, T.grass, 6);
  loft.walls = [...ring(28, 22, T.cliff), [0, 19, 27, 21, T.cliff]];
  loft.fixed = [
    ...LAMPS.map(([x, y]): [string, number, number] => ['lamp-post', x, y + 0.9]),
    ['round-tree', 2.5, 12],
    ['round-tree', 25, 12],
    ['hedge-pot', 8, 15],
    ['hedge-pot', 20, 15],
  ];
  loft.spawn = TRIAL_SPAWN[MAPS.trialSparkbound]!;
  loft.atmosphere = {
    fog: { color: '#1b2540', density: 0.07, ground: 0.2, max: 0.7 },
    glow: { bloom: 0.6, lights: 0.8, radius: 0.5 },
    particles: [{ kind: 'fireflies', count: 30, color: '#cfe3ff', size: 0.7 }],
  };

  // The Fish Rack Dunes: sand above the harbour, five drying racks.
  const dunes = base(MAPS.trialTracer, 'opening.map.trial_dunes', 28, 22);
  dunes.ground = pattern(T.sand, T.grass, 17);
  dunes.walls = [...ring(28, 22, W), [0, 19, 27, 21, W]];
  dunes.fixed = [
    ...RACKS.map(([x, y]): [string, number, number] => ['table', x, y + 0.9]),
    ['boulder', 3, 14],
    ['boulder', 25, 13],
    ['rock-pile', 8, 15],
  ];
  dunes.spawn = TRIAL_SPAWN[MAPS.trialTracer]!;
  dunes.atmosphere = {
    sun: { azimuth: 135, elevation: 50, shadows: 0.5, softness: 0.4, shading: 1 },
    fog: { color: '#e9f0f2', density: 0.025, ground: 0.12, max: 0.35 },
  };

  // The Shrine Yard: columns, the shrine flame and its ring of holy ground.
  const yard = base(MAPS.trialLonghand, 'opening.map.trial_yard', 28, 22);
  yard.ground = (x, y) => (Math.hypot(x - 14, y - 17) < 4 ? T.path : T.floor);
  yard.walls = ring(28, 22, T.stone);
  yard.fixed = [
    ['lamp-post-twin', 14, 17.9],
    ['standing-stone', 6, 6],
    ['standing-stone', 22, 6],
    ['standing-stone', 6, 13],
    ['standing-stone', 22, 13],
    ['statue', 14, 3],
  ];
  yard.spawn = TRIAL_SPAWN[MAPS.trialLonghand]!;
  yard.atmosphere = {
    sun: { azimuth: 150, elevation: 35, shadows: 0.5, softness: 0.5, shading: 0.9 },
    fog: { color: '#e8e4da', density: 0.03, ground: 0.15, max: 0.4 },
    glow: { bloom: 0.45, lights: 0.7 },
  };

  return [
    {
      layout: heart,
      regions: [{ id: 1, name: 'opening.region.clearing', rect: [4, 3, 19, 19] }],
      points: { boss: [12, 9], arrive: [12.5, 20.5] },
    },
    {
      layout: pier,
      regions: [{ id: 1, name: 'opening.region.gate', rect: [10, 18, 17, 20] }],
      points: { top: [13.5, 3.5] },
    },
    {
      layout: cellar,
      regions: [{ id: 7, name: 'opening.region.hatch', rect: [11, 17, 17, 20] }],
      points: {
        a: [4, 7],
        b: [22, 8],
        c: [14, 3],
      },
    },
    {
      layout: loft,
      regions: LAMPS.map((p, i) => around(i + 1, 'opening.region.lamp', p, 3)),
      points: { left: [3, 14], right: [24, 14], top: [14, 2] },
    },
    {
      layout: dunes,
      regions: RACKS.map((p, i) => around(i + 1, 'opening.region.rack', p, 2.5)),
      points: { left: [2, 3], right: [25, 3], top: [14, 2] },
    },
    {
      layout: yard,
      regions: [{ id: 1, name: 'opening.region.flame', rect: [11, 15, 17, 19] }],
      points: { left: [4, 3], right: [24, 3], top: [14, 2] },
    },
  ];
}

/**
 * A region's id is global (a content row keyed by it), so each map's regions are numbered from
 * its map id: region 1 of map 31 is 3101.
 */
export const regionId = (map: number, n: number): number => map * 100 + n;

/**
 * The six instance maps with their regions painted; with `side` 's', Solmara's copies of the
 * five trials (their maps 50 on, their regions numbered from those maps).
 */
export function instanceMaps(atlas: Atlas['objects'], side: 'a' | 's' = 'a'): InstanceMap[] {
  const list = plans();
  const chosen =
    side === 'a'
      ? list
      : list
          .filter((p) => p.layout.id !== MAPS.orchardHeart)
          .map((p) => ({ ...p, layout: { ...p.layout, id: p.layout.id + SOLMARA_TRIAL.map } }));
  return chosen.map((p) => {
    const m = build(p.layout, atlas) as InstanceMap;
    const regions = p.regions.map((r) => ({ ...r, id: regionId(p.layout.id, r.id) }));
    paint(m.grid, regions);
    m.regions = regions;
    m.points = p.points;
    return m;
  });
}

function paint(grid: MapGrid, regions: RegionSpec[]): void {
  for (const r of regions) {
    const [x0, y0, x1, y1] = r.rect;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid.setRegion(x, y, r.id);
  }
}

// ------------------------------------------------------------------ doors

/**
 * A trial's door and its way out, for one side. Aurenhold's are on the east side of the class halls
 * in Candlemere (the hall rooms), Solmara's at the halls' doors in Port Saffron (it has no hall
 * rooms yet). The trainer stands beside the door.
 */
export interface TrialDoor {
  portal: number;
  /** The trial map this door leads into (Solmara's copy for Solmara). */
  trial: number;
  side: 'a' | 's';
  map: number;
  at: [number, number];
  /** Where the trial sends a player out to: in front of the door. */
  out: [number, number];
  /** Where the trainer stands, facing the room. */
  trainer: [number, number];
}

/** The class hall of each trial. */
const HALL_OF: Record<number, BuildingKey> = {
  [MAPS.trialTollbearer]: 'hallShield',
  [MAPS.trialSparkbound]: 'hallLibrary',
  [MAPS.trialTracer]: 'hallBow',
  [MAPS.trialWhetborn]: 'hallQuiet',
  [MAPS.trialLonghand]: 'hallChapel',
};

/** The five trials' doors of each side (the trial map ids of Aurenhold are the keys). */
export function trialDoors(): TrialDoor[] {
  const out: TrialDoor[] = [];
  Object.entries(HALL_OF).forEach(([map, hall], i) => {
    const trial = Number(map);
    const room = AURENHOLD.rooms[hall]!;
    out.push({
      portal: HEART_PORTALS + 10 + i,
      trial,
      side: 'a',
      map: room,
      // The east side of the hall's floor, clear of every hall's furniture.
      at: [21, 12.5],
      out: [19.5, 12.8],
      trainer: [21, 14.6],
    });
    const plot = PLOTS.find((p) => p.key === hall)!;
    const y1 = plot.at[3];
    out.push({
      portal: HEART_PORTALS + 30 + i,
      trial: trial + SOLMARA_TRIAL.map,
      side: 's',
      map: SOLMARA.map,
      at: [plot.doorX + 0.5, y1 + 1.5],
      out: [plot.doorX + 0.5, y1 + 2.8],
      trainer: [plot.doorX + 2, y1 + 2.4],
    });
  });
  return out;
}

/** A side's door of a trial (by Aurenhold's trial map id). */
export const doorOf = (trial: number, side: 'a' | 's'): TrialDoor =>
  trialDoors().find(
    (d) => d.side === side && d.trial === trial + (side === 's' ? SOLMARA_TRIAL.map : 0),
  )!;

const door = (
  id: number,
  map: number,
  at: [number, number],
  to: number,
  arrive: [number, number],
  label: string,
): FieldPortal => ({
  id,
  map,
  x: px(at[0]),
  y: px(at[1]),
  radius: 28,
  target_map: to,
  target_x: px(arrive[0]),
  target_y: px(arrive[1]),
  label,
});

/** The doors in (each trial's, and the Hollow's) and the ways out. */
export function heartLinks(): FieldPortal[] {
  const list: FieldPortal[] = [
    door(
      HEART_PORTALS,
      MAPS.orchard,
      [74.5, 15],
      MAPS.orchardHeart,
      [12.5, 20.5],
      'opening.map.orchard_heart',
    ),
    door(
      HEART_PORTALS + 1,
      MAPS.orchardHeart,
      [12.5, 22.4],
      MAPS.orchard,
      [74.5, 17.5],
      'opening.map.orchard',
    ),
  ];
  for (const d of trialDoors()) {
    const own = d.trial - (d.side === 's' ? SOLMARA_TRIAL.map : 0);
    const spawn = TRIAL_SPAWN[own]!;
    list.push(
      door(d.portal, d.map, d.at, d.trial, spawn, `opening.trial.door.${own}`),
      door(d.portal + 10, d.trial, [spawn[0] + 2, spawn[1]], d.map, d.out, 'opening.trial.way_out'),
    );
  }
  return list;
}
