import { itemDefs } from '@mmorpg/module-items';
import { questDefs } from '@mmorpg/module-quests';
import {
  commonEvents,
  eventPages,
  mapEvents,
  switchDefs,
  variableDefs,
} from '@mmorpg/module-events';
import { mailTemplates } from '@mmorpg/module-mail';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { ITEMS } from '../ids.js';
import {
  commonEventRows,
  kichiPlacements,
  mapEventRows,
  postcardTemplate,
  SWITCH_ROWS,
  VARIABLE_ROWS,
} from '../story/events.js';
import { questRows } from '../story/quests.js';
import {
  hollowKichiPlacement,
  sideEventRows,
  sideItemRows,
  sideQuestRows,
  tillyRows,
} from '../story/side.js';
import { KICHI } from '../tidewick/people.js';
import { rows, type Part, type Writer } from '../write.js';

/** The story's items: the postcard (a quest item, kept until MS-09 ends) and Kichi's Bell. */
const STORY_ITEMS = [
  { id: ITEMS.paperPostcard, key: 'paper_postcard', value: 1 },
  { id: ITEMS.kichiBell, key: 'kichi_bell', value: 1 },
];

/**
 * G5, the island story (opening.md B3, B4, B15, B16): the quests MS-01 to MS-14, the event
 * scripts E1, E2 and E5, Kichi's walk (K1 to K5, K7 and K9), the postcard mail and the switches
 * and variables they use. Kichi's K6 and the teachers' and quest givers' roles are set in
 * `tidewick.ts` and `tidewick/people.ts`, where Tidewick's people are written. It also writes the
 * side quests SQ-I1 to SQ-I12 and the island's secrets (opening.md A4b, B12: story/side.ts).
 */
export const islandStory: Part = {
  id: 'island-story',
  async write(w: Writer) {
    await w.saveAll(
      rows(
        itemDefs,
        STORY_ITEMS.map((i) => ({
          id: i.id,
          name: `opening.item.${i.key}`,
          description: `opening.item.${i.key}.about`,
          kind: 'quest',
          max_stack: 1,
          value: i.value,
          sellable: 'no',
          bound_on_pickup: true,
          tradable: false,
          auctionable: false,
        })),
      ),
    );
    await w.save(mailTemplates, postcardTemplate());
    await w.saveAll(rows(switchDefs, SWITCH_ROWS));
    await w.saveAll(rows(variableDefs, VARIABLE_ROWS));
    for (const q of questRows()) await w.save(questDefs, q);
    // A script or condition names a module's command or state: only what is loaded is written.
    const has = (module: string) => w.ctx.modules.has(module);
    await w.saveAll(rows(commonEvents, commonEventRows(has)));
    const { events, pages } = mapEventRows(has);
    for (const e of events) await w.save(mapEvents, e);
    for (const p of pages) await w.save(eventPages, p);
    if (has('events')) for (const k of kichiPlacements(has)) await w.save(placements, k);
    // The side quests SQ-I1 to SQ-I12, Tilly (SQ-I4's escort) and the island's secrets (A4b).
    await w.saveAll(rows(itemDefs, sideItemRows()));
    const tilly = tillyRows();
    await w.save(npcDefs, tilly.npc);
    if (has('quests')) {
      await w.save(placements, tilly.placement);
      await w.save(placements, hollowKichiPlacement(KICHI.id));
      for (const q of sideQuestRows()) await w.save(questDefs, q);
      if (has('events') && has('inventory')) {
        const side = sideEventRows();
        for (const e of side.events) await w.save(mapEvents, e);
        for (const p of side.pages) await w.save(eventPages, p);
      }
    }
  },
};
