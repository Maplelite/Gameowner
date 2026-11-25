import type { FactionsApi } from '@mmorpg/module-factions';
import { questDefs } from '@mmorpg/module-quests';
import type { Part } from '../write.js';
import { mainQuestRows } from '../story/main.js';

/** The main story, blocks 1 to 14 (story/main.ts). */
export const mainStory: Part = {
  id: 'main-story',
  write: async (w) => {
    for (const q of mainQuestRows()) await w.save(questDefs, q);
  },
  // Block 0 ends at level 7 with the kingdom choice (main-story-questline.md): a side is
  // chosen from level 7, not 10. Written once, when the part is first added.
  async settings(ctx) {
    await ctx.modules.api<FactionsApi>('factions')?.seedSettings({ minLevel: 7 });
  },
};
