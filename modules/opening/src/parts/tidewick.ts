import { ISLE_TILESET } from '../isle/art.js';
import {
  chunkRows,
  mapChunks,
  mapObjects,
  maps,
  objectSets,
  portals,
} from '@mmorpg/module-core-world';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { NPCS } from '../ids.js';
import { KICHI, PEOPLE } from '../tidewick/people.js';
import {
  OBJECT_SET,
  readAtlas,
  readTownArt,
  tidewickMaps,
  tidewickPortals,
} from '../tidewick/world.js';
import { MAPS } from '../ids.js';
import { K6_SHOW_IF } from '../story/events.js';
import { QUEST_NPCS, TEACHER_EVENTS } from '../story/npcs.js';
import { px } from '../tidewick/build.js';
import type { Part, Writer } from '../write.js';

export { TIDEWICK_SPAWN } from '../tidewick/town.js';

/** Strings of Tidewick's people: `opening.npc.<key>` is the name, `.hi` what they say. */
export function peopleStrings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of PEOPLE) {
    out[`opening.npc.${p.key}`] = p.name;
    out[`opening.npc.${p.key}.hi`] = p.hi;
  }
  out['opening.npc.kichi'] = KICHI.name;
  out['opening.npc.kichi.hi'] = KICHI.hi;
  return out;
}

/**
 * G3, Tidewick (opening.md A4, B1, B2): the town and its eight rooms with their doors, the
 * LPC objects they stand, and the people. Anyone who dies wakes at the shrine; the town is
 * the map behind the login screen.
 */
export const tidewick: Part = {
  id: 'tidewick',
  async write(w: Writer) {
    const { atlas, image, credits } = await readAtlas();
    const put = await w.putImage(image, 'Tidewick objects', ['objects', 'atlas']);
    await w.save(objectSets, {
      key: OBJECT_SET,
      name: OBJECT_SET,
      image: put.hash,
      image_mime: 'image/png',
      width: atlas.width,
      height: atlas.height,
      credits,
      objects: Object.entries(atlas.objects).map(([id, o]) => ({
        id,
        label: typeof o.label === 'string' ? o.label : id,
        kind: o.kind ?? 'prop',
        sprite: o.sprite,
        foot: o.foot,
        shadow: o.shadow ?? null,
        flat: o.flat === true,
        solid: o.kind === 'tree' || o.kind === 'rock',
        glow: o.glow ?? null,
        light: o.light ?? null,
        shaft: o.shaft ?? null,
      })),
    });

    for (const m of tidewickMaps(await readTownArt())) {
      await w.save(maps, {
        id: m.id,
        name: m.name,
        width: m.grid.size.width,
        height: m.grid.size.height,
        spawn_x: m.spawn.x,
        spawn_y: m.spawn.y,
        return_map: MAPS.tidewick,
        atmosphere: m.atmosphere,
        // The town is painted with the island's terrains (set 1); the rooms use the starter set.
        ...(m.id === MAPS.tidewick && { tilesets: ['', ISLE_TILESET] }),
      });
      for (const row of chunkRows(m.id, m.grid)) await w.save(mapChunks, row);
      for (const [i, [object, tx, ty]] of m.objects.entries()) {
        await w.save(mapObjects, {
          id: m.id * 1000 + i + 1,
          map: m.id,
          set: OBJECT_SET,
          object,
          x: px(tx),
          y: px(ty),
        });
      }
      for (const [i, [set, object, tx, ty]] of m.dressing.entries()) {
        await w.save(mapObjects, {
          id: m.id * 1000 + m.objects.length + i + 1,
          map: m.id,
          set,
          object,
          x: px(tx),
          y: px(ty),
        });
      }
    }
    for (const p of tidewickPortals()) await w.save(portals, p);

    // The people.
    for (const p of PEOPLE) {
      await w.save(npcDefs, {
        id: p.id,
        name: `opening.npc.${p.key}`,
        sprite: p.look,
        greeting: `opening.npc.${p.key}.hi`,
        roles: [...(p.roles ?? []), ...(QUEST_NPCS.includes(p.id) ? [{ role: 'quests' }] : [])].map(
          (r) => ({ role: r.role, params: r.params ?? {} }),
        ),
        marker: p.marker ?? 'none',
      });
      await w.save(placements, {
        id: p.id,
        npc: p.id,
        map: p.map,
        x: px(p.at[0]),
        y: px(p.at[1]),
        facing: p.facing,
        wander_radius: p.wander ?? 0,
        movement: p.wander ? 'wander' : 'stand',
        // A teacher runs its tip (E2) in place of a greeting (G5).
        common_event: TEACHER_EVENTS[p.id] ?? null,
      });
    }
    // Kichi at the harbour crates (K6): she naps there once MS-01 is done (G5). Her other spots
    // are in parts/island-story.ts.
    await w.save(npcDefs, {
      id: KICHI.id,
      name: 'opening.npc.kichi',
      sprite: KICHI.look,
      greeting: 'opening.npc.kichi.hi',
      radius: 10,
      // She offers SQ-I12 in her Hollow once she has spoken (MS-14).
      roles: w.ctx.modules.has('quests') ? [{ role: 'quests', params: {} }] : [],
    });
    await w.save(placements, {
      id: NPCS.kichi,
      npc: KICHI.id,
      map: KICHI.map,
      x: px(KICHI.at[0]),
      y: px(KICHI.at[1]),
      facing: 'down',
      // Only with quests (its condition is the quest's state).
      show_if: w.ctx.modules.has('quests') ? K6_SHOW_IF : null,
    });
  },
};
