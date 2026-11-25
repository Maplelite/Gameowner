import {
  chunkRows,
  mapChunks,
  mapObjects,
  maps,
  objectSets,
  portals,
  tilesets,
} from '@mmorpg/module-core-world';
import { MAPS } from '../ids.js';
import { FIELD_LINKS } from '../fields/maps.js';
import {
  ISLE_COLUMNS,
  ISLE_OBJECTS,
  ISLE_ROWS,
  ISLE_TILESET,
  readIsleObjects,
  readIsleTiles,
} from '../isle/art.js';
import { islandMaps } from '../isle/maps/index.js';
import {
  fieldMonsterStrings,
  lootRows,
  mobRows,
  partRows,
  spawnerRows,
} from '../fields/monsters.js';
import { SPOT_NAMES } from '../fields/spots.js';
import { px } from '../tidewick/build.js';
import { OBJECT_SET, readAtlas } from '../tidewick/world.js';
import type { Part, Writer } from '../write.js';

/** The names of the fields, the spots and the monsters, and the portal labels. */
export function fieldStrings(): Record<string, string> {
  const s: Record<string, string> = {
    'opening.map.beach': 'Driftwood Beach',
    'opening.map.meadow': 'Petal Meadow',
    'opening.map.marsh': 'Saltreed Marsh',
    'opening.map.cave': 'Mossy Cave',
    'opening.map.orchard': 'Old Orchard',
    'opening.map.cliffs': 'Gull Cliffs',
    'opening.map.farm': 'Bramble Farm',
    'opening.map.ruins': 'Shrine Ruins',
    'opening.map.cove': "Smugglers' Cove",
    'opening.map.grotto': 'Glowmoss Grotto',
    'opening.map.hollow': "Kichi's Hollow",
    ...fieldMonsterStrings(),
  };
  for (const [key, name] of Object.entries(SPOT_NAMES)) s[`opening.spot.${key}`] = name;
  return s;
}

/**
 * G4, the island fields, rebuilt and grown (opening.md A4, A4b; owner, 15 November): Driftwood
 * Beach, Gull Cliffs, Petal Meadow, Bramble Farm, Saltreed Marsh, Mossy Cave, Old Orchard and
 * the Shrine Ruins, and the three secret places, painted with the LPC Terrains tileset
 * (`isle-terrain`) and the island's object set (`isle-objects`) beside Tidewick's, linked to
 * Tidewick and each other by portals, with the island's monsters (all passive; no PvP yet),
 * their spawners, parts, drop tables and gold. Dying wakes you in Tidewick.
 */
export const islandFields: Part = {
  id: 'island-fields',
  async write(w: Writer) {
    const tiles = await readIsleTiles();
    const tileImage = await w.putImage(tiles.image, 'Island terrain', ['tiles', 'isle']);
    // Raised ground shows grey rock on its sides.
    const rock = tiles.terrains.find((t) => t.name === 'Rock_Gray')?.fill[0] ?? 0;
    await w.save(tilesets, {
      key: ISLE_TILESET,
      name: 'Island terrain',
      image: tileImage.hash,
      image_mime: 'image/png',
      columns: ISLE_COLUMNS,
      rows: ISLE_ROWS,
      cell_px: 32,
      wall_tile: rock,
      terrains: tiles.terrains.filter((t) => t.fill.length > 0 && t.tiles.length > 0),
    });
    const objects = await readIsleObjects();
    const put = await w.putImage(objects.image, 'Island objects', ['objects', 'atlas', 'isle']);
    await w.save(objectSets, {
      key: ISLE_OBJECTS,
      name: ISLE_OBJECTS,
      image: put.hash,
      image_mime: 'image/png',
      width: objects.atlas.width,
      height: objects.atlas.height,
      credits: objects.credits,
      objects: Object.entries(objects.atlas.objects).map(([id, o]) => ({
        id,
        label: typeof o.label === 'string' ? o.label : id,
        kind: o.kind ?? 'prop',
        sprite: o.sprite,
        foot: o.foot,
        shadow: o.shadow ?? null,
        flat: o.flat === true || o.kind === 'flat' || o.kind === 'crop',
        solid: o.kind === 'tree' || o.kind === 'rock',
        glow: o.glow ?? null,
        light: o.light ?? null,
        shaft: o.shaft ?? null,
      })),
    });
    const { atlas } = await readAtlas();
    const atlases = { [ISLE_OBJECTS]: objects.atlas.objects, [OBJECT_SET]: atlas.objects };
    for (const m of islandMaps(tiles.terrains, atlases)) {
      await w.save(maps, {
        id: m.id,
        name: m.name,
        width: m.grid.size.width,
        height: m.grid.size.height,
        spawn_x: m.spawn.x,
        spawn_y: m.spawn.y,
        return_map: MAPS.tidewick,
        atmosphere: m.atmosphere,
        tilesets: ['', ISLE_TILESET],
      });
      for (const row of chunkRows(m.id, m.grid)) await w.save(mapChunks, row);
      for (const [i, [set, object, tx, ty]] of m.objects.entries()) {
        await w.save(mapObjects, {
          id: m.id * 1000 + i + 1,
          map: m.id,
          set,
          object,
          x: px(tx),
          y: px(ty),
        });
      }
    }
    for (const p of FIELD_LINKS) await w.save(portals, { ...p });
    await w.saveAll([...partRows(), ...lootRows(), ...mobRows(), ...spawnerRows()]);
  },
};
