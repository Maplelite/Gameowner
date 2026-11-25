import { chunkRows, mapChunks, mapObjects, maps, portals } from '@mmorpg/module-core-world';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { build } from '../fields/maps.js';
import { MAPS, NPCS } from '../ids.js';
import { MS } from '../story/ids.js';
import { px, T } from '../tidewick/build.js';
import { TIDEWICK_GATES } from '../tidewick/gates.js';
import { OBJECT_SET, readAtlas } from '../tidewick/world.js';
import { lookOf } from '../world/build.js';
import type { Part, Writer } from '../write.js';
import { layoutOf } from './world.js';

/**
 * The shore where newcomers wake (owner, 20 November: "We need a small beach safe zone map
 * connected to only the village players actually wake up on"; "Dont detail, I will"): a small
 * stretch of sand with the sea to the south, no monsters, one way up to Tidewick's shore gate,
 * and a guide who points the way north and says what a portal is. The general shape only: the
 * owner builds it out in the editor.
 */

export const SHORE_SIZE = { width: 28, height: 18 };
/** Where a newcomer wakes, and where the way up to Tidewick is. */
export const SHORE_SPAWN = { x: px(14.5), y: px(9.5) };
const UP = { x: 14.5, y: 1.4 };
const ARRIVE = { x: 14.5, y: 4.4 };
const GUIDE = { x: 17.5, y: 8.6 };
/** Kichi on a crate beside the newcomer (the scene's last line: a cat sits on a crate). */
const KICHI_CRATE = { x: 12.5, y: 9.4 };

/** The shore's portals: 2190 on, clear of the fields' 2000 to 2099 and the Heart's 2100 on. */
const PORTAL = 2190;

export function shoreStrings(): Record<string, string> {
  return {
    'opening.map.shore': 'Tidewick Shore',
    'opening.npc.shore_guide': 'Beachcomber',
    'opening.npc.shore_guide.hi':
      "You're new here? Don't worry, everyone washes up confused. Head north to Tidewick, the village up the path.\nSee that glowing spot at the top of the beach? That's a portal. Walk onto it and it takes you to the next place. Every map has them at its edges and doors.",
  };
}

export const shore: Part = {
  id: 'shore',
  async write(w: Writer) {
    const { atlas } = await readAtlas();
    const base = layoutOf(MAPS.shore, 'opening.map.shore', 'coast', SHORE_SIZE, [], true);
    const built = build(
      {
        ...base,
        // Sand everywhere, the sea along the south edge, a path up to the village.
        ground: () => T.sand,
        blobs: [[SHORE_SIZE.width / 2, SHORE_SIZE.height, SHORE_SIZE.width / 2 + 2, 4, T.water]],
        lanes: [
          [
            [UP.x, UP.y + 1],
            [SHORE_SPAWN.x / 32, SHORE_SPAWN.y / 32],
          ],
        ],
        scatter: base.scatter.map((s) => ({ ...s, count: 1 })),
        spawn: [Math.floor(SHORE_SPAWN.x / 32), Math.floor(SHORE_SPAWN.y / 32)],
      },
      atlas.objects,
    );
    await w.save(maps, {
      id: MAPS.shore,
      name: 'opening.map.shore',
      kind: 'field',
      width: SHORE_SIZE.width,
      height: SHORE_SIZE.height,
      spawn_x: SHORE_SPAWN.x,
      spawn_y: SHORE_SPAWN.y,
      atmosphere: {},
      sort: MAPS.shore,
    });
    for (const row of chunkRows(MAPS.shore, built.grid)) await w.save(mapChunks, row);
    for (const [i, [object, tx, ty]] of built.objects.entries())
      await w.save(mapObjects, {
        id: MAPS.shore * 1000 + i + 1,
        map: MAPS.shore,
        set: OBJECT_SET,
        object,
        x: px(tx),
        y: px(ty),
      });
    // A safe zone: no monsters are placed here.
    const gate = TIDEWICK_GATES.shore;
    await w.save(portals, {
      id: PORTAL,
      map: MAPS.shore,
      x: px(UP.x),
      y: px(UP.y),
      target_map: MAPS.tidewick,
      target_x: px(gate.arrive[0]),
      target_y: px(gate.arrive[1]),
      label: 'opening.map.tidewick',
    });
    await w.save(portals, {
      id: PORTAL + 1,
      map: MAPS.tidewick,
      x: px(gate.at[0]),
      y: px(gate.at[1]),
      target_map: MAPS.shore,
      target_x: px(ARRIVE.x),
      target_y: px(ARRIVE.y),
      label: 'opening.map.shore',
    });
    if (w.ctx.modules.has('npcs')) {
      await w.save(npcDefs, {
        id: NPCS.shoreGuide,
        name: 'opening.npc.shore_guide',
        sprite: lookOf(NPCS.shoreGuide),
        greeting: 'opening.npc.shore_guide.hi',
      });
      await w.save(placements, {
        id: NPCS.shoreGuide,
        npc: NPCS.shoreGuide,
        map: MAPS.shore,
        x: px(GUIDE.x),
        y: px(GUIDE.y),
        facing: 'left',
      });
      // Kichi waits on the shore on her crate while the newcomer is still washed ashore (MS-01
      // going), then goes ahead to Tidewick, where her walk is.
      await w.save(placements, {
        id: NPCS.shoreKichi,
        npc: NPCS.kichi,
        map: MAPS.shore,
        x: px(KICHI_CRATE.x),
        y: px(KICHI_CRATE.y),
        facing: 'right',
        show_if: w.ctx.modules.has('quests')
          ? { condition: 'quests.state', params: { quest: MS(1), state: 'going' } }
          : null,
      });
    }
  },
};
