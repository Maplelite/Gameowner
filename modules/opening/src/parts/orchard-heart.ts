import { portals } from '@mmorpg/module-core-world';
import { dungeonDefs } from '@mmorpg/module-dungeons';
import { eventPages, mapEvents } from '@mmorpg/module-events';
import { itemDefs } from '@mmorpg/module-items';
import { mapRules, spawners } from '@mmorpg/module-mobs';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { DUNGEONS, ITEMS, MAPS, MOBS, NPCS } from '../ids.js';
import { OLD_SIDE } from '../story/ids.js';
import { px } from '../tidewick/build.js';
import { readAtlas } from '../tidewick/world.js';
import { foeRows, heartLootRows, heartSkillRows, heartStatusRows } from '../trials/foes.js';
import { heartLinks, instanceMaps } from '../trials/maps.js';
import { trialEvents } from '../trials/scripts.js';
import { writeInstanceMap } from '../trials/write.js';
import { rows, type Part, type Writer } from '../write.js';

/**
 * O11, the Orchard Heart (opening.md A4, A9, A10): the instance behind the door in the Hollow,
 * a 24 x 24 clearing round a vast grey tree. Solo or party, 20 minutes, no weekly limit.
 * Hollowbough (level 10, about 5,200 HP) fights in three phases: the sweep and the root snare;
 * at 60 percent grey dust and four ash slimes (four more at 40); at 25 percent he withers and
 * sweeps again and again. When he falls the fog turns green and the trees bear fruit (each
 * player gets this in their own copy), Kichi sneezes, and a sleeping Hollowbough stands in the
 * Hollow for good once MS-13 is done. This part also writes the trial foes the next part uses.
 */
export const orchardHeart: Part = {
  id: 'orchard-heart',
  async write(w: Writer) {
    const { atlas } = await readAtlas();
    const heart = instanceMaps(atlas.objects).find((m) => m.id === MAPS.orchardHeart)!;
    await writeInstanceMap(w, heart);
    for (const l of heartLinks().filter(
      (p) => p.map === MAPS.orchardHeart || p.map === MAPS.orchard,
    )) {
      await w.save(portals, { ...l });
    }
    await w.save(itemDefs, {
      id: ITEMS.hollowHeartwood,
      name: 'opening.item.hollow_heartwood',
      description: 'opening.item.hollow_heartwood.about',
      kind: 'quest',
      max_stack: 10,
      value: 1,
      sellable: 'no',
      bound_on_pickup: true,
      tradable: false,
      auctionable: false,
    });
    await w.saveAll([...heartStatusRows(), ...heartSkillRows(), ...heartLootRows(), ...foeRows()]);
    // Hollowbough stands in the middle of the clearing; he is not respawned within a run.
    await w.saveAll(
      rows(spawners, [
        {
          id: MOBS.hollowbough + 100,
          map: MAPS.orchardHeart,
          mob: MOBS.hollowbough,
          x: px(heart.points.boss![0] - 1),
          y: px(heart.points.boss![1] - 1),
          width: px(2),
          height: px(2),
          count: 1,
          respawn_ms: 3_600_000,
          marker: false,
        },
      ]),
    );
    await w.saveAll(rows(mapRules, [{ map: MAPS.orchardHeart, aggro: 'monster' }]));
    await w.save(dungeonDefs, {
      id: DUNGEONS.orchardHeart,
      name: 'opening.dungeon.heart',
      map: MAPS.orchardHeart,
      min_level: 9,
      max_level: 0,
      party_required: false,
      min_party: 1,
      max_party: 6,
      time_limit_s: 1200,
      grace_s: 60,
      linger_s: 60,
      boss: MOBS.hollowbough,
      exit_map: MAPS.orchard,
      exit_x: px(74.5),
      exit_y: px(17.5),
      rewards: { gold: 200 },
    });
    // The ending and the clearing's trees.
    const has = (m: string) => w.ctx.modules.has(m);
    if (['events', 'dungeons', 'mobs'].every(has)) {
      const { events, pages } = trialEvents();
      const mine = (id: number) => id >= 7341 && id < 7360;
      for (const e of events.filter((e) => mine(e.id as number))) await w.save(mapEvents, e);
      for (const p of pages.filter((p) => mine(p.event as number))) await w.save(eventPages, p);
    }
    // The sleeping Hollowbough in the Hollow, once MS-13 is done.
    await w.save(npcDefs, {
      id: NPCS.sleepingHollowbough,
      name: 'opening.npc.sleeping_hollowbough',
      sprite: 'sheet:treant-hollowbough',
      greeting: 'opening.npc.sleeping_hollowbough.hi',
      radius: 24,
    });
    await w.save(placements, {
      id: NPCS.sleepingHollowbough,
      npc: NPCS.sleepingHollowbough,
      map: MAPS.orchard,
      x: px(74.5),
      y: px(12.8),
      facing: 'down',
      show_if: w.ctx.modules.has('quests')
        ? { condition: 'quests.state', params: { quest: OLD_SIDE(13), state: 'complete' } }
        : null,
    });
  },
};
