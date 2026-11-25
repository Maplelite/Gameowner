import { readFile } from 'node:fs/promises';
import type { MapGrid, Terrain } from '@mmorpg/sdk';
import { MAPS } from '../ids.js';
import { ISLE_OBJECTS, readIsleObjects, readIsleTiles } from '../isle/art.js';
import { standObjects, px, roomMap, type AtlasObject, type Placement } from './build.js';
import type { Atlases, IslePlace } from '../isle/map.js';
import { PLAN } from './plan.js';
import { CELLAR_DOOR, ROOMS } from './rooms.js';
import { DOORWAYS, doorSpot, townMap, TIDEWICK_SPAWN } from './town.js';

/** The object set the maps place their trees, lamps and stones from (the client's LPC atlas). */
export const OBJECT_SET = 'opening-objects';

const ATLAS = new URL(
  '../../../../packages/client-web/public/assets/lpc-objects/demo-objects',
  import.meta.url,
);
const atlasFile = (ext: string) => new URL(`${ATLAS.pathname}.${ext}`, ATLAS);

export interface Atlas {
  width: number;
  height: number;
  objects: Record<string, AtlasObject & Record<string, unknown>>;
}

/** Reads the LPC object atlas: its description and its image. */
export async function readAtlas(): Promise<{
  atlas: Atlas;
  image: Uint8Array;
  credits: string;
}> {
  const atlas = JSON.parse(await readFile(atlasFile('json'), 'utf8')) as Atlas;
  const image = new Uint8Array(await readFile(atlasFile('png')));
  const credits = await readFile(new URL('CREDITS.md', ATLAS), 'utf8').catch(() => '');
  return { atlas, image, credits };
}

/** How Tidewick looks (opening.md A4): sun from the south-east, light fog, petals, lamp glow. */
export const TOWN_ATMOSPHERE = {
  sun: { azimuth: 135, elevation: 55, shadows: 0.5, softness: 0.45, shading: 1 },
  fog: { color: '#e4f3ff', density: 0.02, ground: 0.12, max: 0.35 },
  glow: { bloom: 0.35, lights: 0.5 },
  particles: [{ kind: 'petals', count: 18 }],
} as const;

/** Rooms are lit by lamps and windows, with no sun. */
export const ROOM_ATMOSPHERE = { glow: { bloom: 0.25, lights: 0.6 } } as const;

/** One map of Tidewick as the seed writes it. */
export interface TownMap {
  id: number;
  name: string;
  grid: MapGrid;
  objects: Placement[];
  /** Objects of any set, [set, object, x, y]: the town's (a room's are in `objects`). */
  dressing: IslePlace[];
  spawn: { x: number; y: number };
  atmosphere: Record<string, unknown>;
}

/** A portal as the seed writes it. */
export type TownPortal = {
  id: number;
  map: number;
  x: number;
  y: number;
  target_map: number;
  target_x: number;
  target_y: number;
  label: string;
};

/** Where leaving the room puts you in the room it leads from: just inside its doorway. */
const inside = (height: number, doorX: number) => ({ x: px(doorX + 0.5), y: px(height - 2.8) });

/** What the town is drawn from: the LPC object atlas, the island's terrains and object sets. */
export interface TownArt {
  atlas: Atlas['objects'];
  terrains: readonly Terrain[];
  atlases: Atlases;
}

/** Reads the town's art: the object atlas, the island terrain sheet and the island objects. */
export async function readTownArt(): Promise<TownArt> {
  const [{ atlas }, tiles, isle] = await Promise.all([
    readAtlas(),
    readIsleTiles(),
    readIsleObjects(),
  ]);
  return {
    atlas: atlas.objects,
    terrains: tiles.terrains,
    atlases: { [OBJECT_SET]: atlas.objects, [ISLE_OBJECTS]: isle.atlas.objects },
  };
}

/** The town and its eight rooms, with their objects standing on solid ground. */
export function tidewickMaps(art: TownArt): TownMap[] {
  const town = townMap(art.terrains, art.atlases);
  const maps: TownMap[] = [
    {
      id: MAPS.tidewick,
      name: 'opening.map.tidewick',
      grid: town.grid,
      objects: [],
      dressing: town.objects,
      // Anyone who dies, or reads a Lamplight Scroll, wakes at the shrine.
      spawn: { x: px(PLAN.respawn[0]), y: px(PLAN.respawn[1]) },
      atmosphere: TOWN_ATMOSPHERE,
    },
  ];
  for (const r of ROOMS) {
    const grid = roomMap(r.width, r.height, r.doorX);
    maps.push({
      id: r.map,
      name: r.name,
      grid,
      objects: standObjects(grid, r.objects, art.atlas),
      dressing: [],
      spawn: inside(r.height, r.doorX),
      atmosphere: ROOM_ATMOSPHERE,
    });
  }
  return maps;
}

/**
 * The doors: each building's door on the street leads into its room, and the doorway of the
 * room leads back out; the tavern's back door leads down to the cellar and the cellar's
 * doorway back up. Ids 1000 on.
 */
export function tidewickPortals(): TownPortal[] {
  const list: TownPortal[] = [];
  const room = (map: number) => ROOMS.find((r) => r.map === map)!;
  DOORWAYS.forEach((d, i) => {
    const r = room(d.room);
    const { portal, arrival } = doorSpot(d);
    const there = inside(r.height, r.doorX);
    list.push({
      id: 1000 + i,
      map: MAPS.tidewick,
      ...portal,
      target_map: d.room,
      target_x: there.x,
      target_y: there.y,
      label: r.name,
    });
    list.push({
      id: 1100 + i,
      map: d.room,
      x: px(r.doorX + 0.5),
      y: px(r.height - 1.5),
      target_map: MAPS.tidewick,
      target_x: arrival.x,
      target_y: arrival.y,
      label: 'opening.map.tidewick',
    });
  });
  const tavern = room(MAPS.tavern);
  const cellar = room(MAPS.cellar);
  const down = inside(cellar.height, cellar.doorX);
  list.push({
    id: 1200,
    map: MAPS.tavern,
    x: px(CELLAR_DOOR.x),
    y: px(CELLAR_DOOR.y),
    target_map: MAPS.cellar,
    target_x: down.x,
    target_y: down.y,
    label: cellar.name,
  });
  list.push({
    id: 1201,
    map: MAPS.cellar,
    x: px(cellar.doorX + 0.5),
    y: px(cellar.height - 1.5),
    target_map: MAPS.tavern,
    target_x: px(CELLAR_DOOR.x),
    target_y: px(CELLAR_DOOR.y + 1.1),
    label: tavern.name,
  });
  return list;
}

export { TIDEWICK_SPAWN };
