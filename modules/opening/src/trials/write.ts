import { chunkRows, mapChunks, mapObjects, maps, regions } from '@mmorpg/module-core-world';
import { MAPS } from '../ids.js';
import { px } from '../tidewick/build.js';
import { OBJECT_SET } from '../tidewick/world.js';
import type { Writer } from '../write.js';
import type { InstanceMap } from './maps.js';

/**
 * Writes an instance map: the map row (kind `instance`, dying wakes you at Tidewick's shrine
 * like everywhere on the island), its chunks, objects and the named regions the events count in.
 */
/** `home`: where dying or leaving wakes the player (Tidewick for the island's, a capital for a trial). */
export async function writeInstanceMap(
  w: Writer,
  m: InstanceMap,
  home: number = MAPS.tidewick,
): Promise<void> {
  await w.save(maps, {
    id: m.id,
    name: m.name,
    kind: 'instance',
    width: m.grid.size.width,
    height: m.grid.size.height,
    spawn_x: m.spawn.x,
    spawn_y: m.spawn.y,
    return_map: home,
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
  for (const r of m.regions) {
    await w.save(regions, { id: r.id, map: m.id, name: r.name, kind: 'trial', data: {} });
  }
}
