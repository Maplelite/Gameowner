import type { MapGrid } from '@mmorpg/sdk';
import { standObjects, px, roomMap, type AtlasObject, type Placement } from '../tidewick/build.js';
import { ROOM_ATMOSPHERE, type TownPortal } from '../tidewick/world.js';
import { CAPITAL_OBJECTS, CAPITAL_SPOTS, PLOTS, capitalMap } from './layout.js';
import { FERRY_OBJECTS, FERRY_SPOTS, ferryMap } from './ferry.js';
import { INTERIORS } from './interiors.js';
import type { Kingdom } from './kingdom.js';
import { MAPS } from '../ids.js';

/** One map as the seed writes it (the shape of Tidewick's). */
export interface CapitalMap {
  id: number;
  name: string;
  grid: MapGrid;
  objects: Placement[];
  spawn: { x: number; y: number };
  atmosphere: Record<string, unknown>;
  returnMap: number;
}

type Atlas = Readonly<Record<string, AtlasObject & Record<string, unknown>>>;

/** Where leaving a room puts you in the room it leads from: just inside its doorway. */
const inside = (height: number, doorX: number) => ({ x: px(doorX + 0.5), y: px(height - 2.8) });

/** The cathedral's light: stained glass casts beams down the nave. */
const SHOWCASE_ATMOSPHERE = {
  glow: { bloom: 0.5, lights: 0.7 },
  fog: { color: '#dfe9f2', density: 0.01, ground: 0.12, max: 0.3 },
  shafts: { intensity: 0.7, color: '#cfe0ff', beams: 6, breathing: 0.3 },
} as const;

/** The capital's outside, and every room of it that is built. */
export function capitalMaps(k: Kingdom, atlas: Atlas): CapitalMap[] {
  const town = capitalMap(k);
  const maps: CapitalMap[] = [
    {
      id: k.map,
      name: k.nameKey,
      grid: town,
      objects: standObjects(town, CAPITAL_OBJECTS, atlas),
      // A player who dies, or reads a Lamplight Scroll, wakes at the steps of the showcase.
      spawn: { x: px(CAPITAL_SPOTS.steps.x), y: px(CAPITAL_SPOTS.steps.y) },
      atmosphere: k.atmosphere,
      returnMap: k.map,
    },
  ];
  for (const room of INTERIORS) {
    const id = k.rooms[room.key];
    if (id === undefined) continue;
    const grid = roomMap(room.width, room.height, room.doorX);
    maps.push({
      id,
      name: `opening.map.${room.name}`,
      grid,
      objects: standObjects(grid, room.objects, atlas),
      spawn: inside(room.height, room.doorX),
      atmosphere: room.showcase ? SHOWCASE_ATMOSPHERE : ROOM_ATMOSPHERE,
      returnMap: k.map,
    });
  }
  return maps;
}

/** The two ferries: a boat on open water for each kingdom. */
export function ferryMaps(atlas: Atlas): CapitalMap[] {
  return [
    deckMap(atlas, MAPS.ferryAurenhold, 'opening.map.ferry-aurenhold', '#d4e4ea'),
    deckMap(atlas, MAPS.ferrySolmara, 'opening.map.ferry-solmara', '#f6e6c8'),
  ];
}

/**
 * A boat's deck on open water (the island ferries, and the travel routes' decks of 19 November,
 * placeholders the owner redesigns): the same deck, its own id, name and fog colour.
 */
export function deckMap(atlas: Atlas, id: number, name: string, fog: string): CapitalMap {
  const ferry = (): CapitalMap => {
    const grid = ferryMap();
    return {
      id,
      name,
      grid,
      objects: standObjects(grid, FERRY_OBJECTS, atlas),
      spawn: { x: px(FERRY_SPOTS.player.x), y: px(FERRY_SPOTS.player.y) },
      atmosphere: {
        sun: { azimuth: 150, elevation: 45, shadows: 0.4, softness: 0.5, shading: 1 },
        fog: { color: fog, density: 0.05, start: 3, ground: 0.3, max: 0.6, wisps: 0.6 },
        glow: { bloom: 0.3, lights: 0.6 },
      },
      returnMap: id,
    };
  };
  return ferry();
}

/**
 * The capital's doors: each building's door on the street leads into its room, and the
 * doorway of the room leads back out. A building whose room is not built has no portal.
 */
export function capitalPortals(k: Kingdom): TownPortal[] {
  const list: TownPortal[] = [];
  PLOTS.forEach((plot, i) => {
    const id = k.rooms[plot.key];
    const room = INTERIORS.find((r) => r.key === plot.key);
    if (id === undefined || !room) return;
    const y1 = plot.at[3];
    const there = inside(room.height, room.doorX);
    list.push({
      id: k.portalBase + i,
      map: k.map,
      x: px(plot.doorX + 0.5),
      y: px(y1 + 1.5),
      target_map: id,
      target_x: there.x,
      target_y: there.y,
      label: `opening.map.${room.name}`,
    });
    list.push({
      id: k.portalBase + 100 + i,
      map: id,
      x: px(room.doorX + 0.5),
      y: px(room.height - 1.5),
      target_map: k.map,
      target_x: px(plot.doorX + 0.5),
      target_y: px(y1 + 2.4),
      label: k.nameKey,
    });
  });
  return list;
}
