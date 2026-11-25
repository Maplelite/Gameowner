import { itemDefs } from '@mmorpg/module-items';
import { questDefs } from '@mmorpg/module-quests';
import { MS } from '../story/ids.js';
import { commonEvents, eventPages, mapEvents, switchDefs } from '@mmorpg/module-events';
import { mailTemplates } from '@mmorpg/module-mail';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { ENVOY_AT, RECRUITERS } from '../line/people.js';
import { FQ, LINE } from '../line/ids.js';
import {
  LINE_ITEMS,
  lineCommonRows,
  lineMapEventRows,
  SWITCH_ROWS,
  welcomeTemplates,
} from '../line/events.js';
import { lineQuestRows } from '../line/quests.js';
import { markSide, writeMaps } from '../capitals/write.js';
import { ferryMaps } from '../capitals/world.js';
import { FACTIONS, MAPS } from '../ids.js';
import { px } from '../tidewick/build.js';
import { readAtlas } from '../tidewick/world.js';
import { rows, type Part, type Writer } from '../write.js';

/**
 * Who sees the recruiters: from FQ-01, from Block 0's "Two Ships" (MS-12, the main story of 19
 * November), or at level 10 (the chain can be skipped, W4).
 */
const SHOWN = {
  any: [
    { condition: 'quests.state', params: { quest: FQ(1), state: 'going' } },
    { condition: 'quests.state', params: { quest: FQ(1), state: 'complete' } },
    { condition: 'quests.state', params: { quest: MS(12), state: 'going' } },
    { condition: 'quests.state', params: { quest: MS(12), state: 'complete' } },
    { condition: 'characters.level', params: { min: 10 } },
  ],
};

/**
 * G7, the faction line (opening.md B5, B15; owner W4): the quests FQ-01 to FQ-07, the
 * recruiters on the piers, the scripts E3, E4, E6 and E7, the gangway that runs E6, the watch
 * at the lighthouse, the two ferries and the welcome letters. The choice itself is
 * `faction.choose` in E6.
 */
export const factionLine: Part = {
  id: 'faction-line',
  async write(w: Writer) {
    const has = (m: string) => w.ctx.modules.has(m);
    await w.saveAll(
      rows(
        itemDefs,
        LINE_ITEMS.map((i) => ({
          id: i.id,
          name: `opening.item.${i.key}`,
          description: `opening.item.${i.key}.about`,
          kind: 'quest',
          max_stack: i.id === LINE.items.sunLamp ? 4 : 1,
          value: 1,
          sellable: 'no',
          bound_on_pickup: true,
          tradable: false,
          auctionable: false,
        })),
      ),
    );
    await w.saveAll(rows(switchDefs, SWITCH_ROWS));
    for (const q of lineQuestRows()) await w.save(questDefs, q);
    for (const t of welcomeTemplates()) await w.save(mailTemplates, t);

    // The ferries, and the sides’ land on them.
    const { atlas } = await readAtlas();
    await writeMaps(w, ferryMaps(atlas.objects));
    await markSide(w, FACTIONS.aurenhold, [MAPS.ferryAurenhold]);
    await markSide(w, FACTIONS.solmara, [MAPS.ferrySolmara]);

    // The scripts: E6 needs factions (the choice), and the rest are written where their
    // modules are loaded.
    if (has('events') && has('factions')) {
      await w.saveAll(rows(commonEvents, lineCommonRows(has)));
      const { events, pages } = lineMapEventRows(has);
      for (const e of events) await w.save(mapEvents, e);
      for (const p of pages) await w.save(eventPages, p);
    }

    // The two recruiters on the piers (a script runs their talk), and on their ferries.
    const talk: Record<number, number> = {
      [RECRUITERS[0]!.id]: LINE.common.elsabet,
      [RECRUITERS[1]!.id]: LINE.common.idris,
    };
    for (const p of RECRUITERS) {
      await w.save(npcDefs, {
        id: p.id,
        name: `opening.npc.${p.key}`,
        sprite: p.look,
        greeting: `opening.npc.${p.key}.hi`,
        // The quests role names them as givers; their script runs in place of the window.
        roles: has('quests') ? [{ role: 'quests', params: {} }] : [],
        marker: 'talk',
      });
      await w.save(placements, {
        id: p.id,
        npc: p.id,
        map: p.map,
        x: px(p.at[0]),
        y: px(p.at[1]),
        facing: p.facing,
        show_if: has('quests') ? SHOWN : null,
        common_event: has('events') && has('quests') && has('factions') ? talk[p.id]! : null,
      });
    }
    const ferries = [MAPS.ferryAurenhold, MAPS.ferrySolmara];
    for (const [i, p] of RECRUITERS.entries()) {
      await w.save(placements, {
        id: 1192 + i,
        npc: p.id,
        map: ferries[i]!,
        x: px(ENVOY_AT[0]),
        y: px(ENVOY_AT[1]),
        facing: 'left',
      });
    }
  },
};
