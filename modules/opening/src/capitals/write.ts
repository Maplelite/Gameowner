import { chunkRows, mapChunks, mapObjects, maps, portals } from '@mmorpg/module-core-world';
import { factionDefs, factionMarks } from '@mmorpg/module-factions';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { px } from '../tidewick/build.js';
import { OBJECT_SET } from '../tidewick/world.js';
import type { TownPortal } from '../tidewick/world.js';
import type { Writer } from '../write.js';
import type { CapitalPerson } from './people.js';
import type { CapitalMap } from './world.js';

/** Writes maps with their chunks and objects (the object set is Tidewick's part's). */
export async function writeMaps(w: Writer, list: readonly CapitalMap[]): Promise<void> {
  for (const m of list) {
    await w.save(maps, {
      id: m.id,
      name: m.name,
      width: m.grid.size.width,
      height: m.grid.size.height,
      spawn_x: m.spawn.x,
      spawn_y: m.spawn.y,
      return_map: m.returnMap,
      atmosphere: m.atmosphere,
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
  }
}

export async function writePortals(w: Writer, list: readonly TownPortal[]): Promise<void> {
  for (const p of list) await w.save(portals, p);
}

/** Marks maps as one side's land: another side's players, and players with no side, are refused. */
export async function markSide(w: Writer, side: number, mapIds: readonly number[]): Promise<void> {
  for (const id of mapIds) await w.save(factionMarks, { id, kind: 'map', target: id, side });
}

/**
 * Names a map as a side's capital (return scrolls and respawn go there). A side that has one
 * already is left alone; so is a world without that side.
 */
export async function setCapital(w: Writer, side: number, map: number): Promise<void> {
  if (w.dry || !w.has(factionDefs)) return;
  const drafts = (await w.ctx.content.drafts(factionDefs)) as {
    row: { id: number; capital_map: number | null };
  }[];
  const row = drafts.find((d) => d.row.id === side)?.row;
  if (!row || row.capital_map !== null) return;
  await w.ctx.content.saveDraft(factionDefs, { ...row, capital_map: map } as never, {
    author: 'seed',
  });
}

/** A capital's people: one NPC each, then the guard's eight posts. */
export async function writePeople(
  w: Writer,
  base: number,
  map: number,
  prefix: string,
  people: readonly CapitalPerson[],
  guard?: {
    n: number;
    key: string;
    look: string;
    posts: readonly { at: [number, number]; facing: CapitalPerson['facing'] }[];
  },
): Promise<void> {
  for (const p of people) {
    await w.save(npcDefs, {
      id: base + p.n,
      name: `opening.npc.${prefix}.${p.key}`,
      sprite: p.look,
      greeting: `opening.npc.${prefix}.${p.key}.hi`,
      roles: (p.roles ?? []).map((r) => ({ role: r.role, params: r.params ?? {} })),
      marker: 'none',
    });
    await w.save(placements, {
      id: base + p.n,
      npc: base + p.n,
      map,
      x: px(p.at[0]),
      y: px(p.at[1]),
      facing: p.facing,
      wander_radius: p.wander ?? 0,
      movement: p.wander ? 'wander' : 'stand',
      common_event: p.common ?? null,
    });
  }
  if (!guard) return;
  await w.save(npcDefs, {
    id: base + guard.n,
    name: `opening.npc.${prefix}.${guard.key}`,
    sprite: guard.look,
    greeting: `opening.npc.${prefix}.${guard.key}.hi`,
    roles: [],
    marker: 'none',
  });
  for (const [i, post] of guard.posts.entries()) {
    await w.save(placements, {
      id: base + guard.n + i,
      npc: base + guard.n,
      map,
      x: px(post.at[0]),
      y: px(post.at[1]),
      facing: post.facing,
      wander_radius: 0,
      movement: 'stand',
    });
  }
}
