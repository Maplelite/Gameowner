import { titleDefs } from '@mmorpg/module-titles';
import { SQ } from '../story/ids.js';
import { rows, type Part, type Row } from '../write.js';

/**
 * KichiTale's titles (C5, owner, 18 November): the first place on each board (checked daily,
 * lost on dropping out), two level milestones, and the island's "Cat's Friend" for SQ-I12
 * (opening.md, waiting on OG9 until now). The owner has more planned; each is a row in the
 * editor's titles.
 */
export const TITLE_ROWS: Row[] = rows(titleDefs, [
  { id: 1, name: 'the Ascendant', color: '#ffd24a', rule: 'board', board: 'level', top: 1 },
  { id: 2, name: 'the Beloved', color: '#ff8fb8', rule: 'board', board: 'fame', top: 1 },
  { id: 3, name: 'the Honored', color: '#7fd4ff', rule: 'board', board: 'honor', top: 1 },
  { id: 4, name: 'the Feared', color: '#ff5a5a', rule: 'board', board: 'pk', top: 1 },
  { id: 5, name: 'the Loremaster', color: '#b9a3ff', rule: 'board', board: 'quests', top: 1 },
  { id: 6, name: 'Master Artisan', color: '#ffb35a', rule: 'board', board: 'professions', top: 1 },
  { id: 20, name: 'Adventurer', rule: 'level', value: 10 },
  { id: 21, name: 'Veteran', rule: 'level', value: 30 },
  { id: 40, name: "Cat's Friend", color: '#9be7a3', rule: 'quest', value: SQ(12) },
]);

export const titles: Part = {
  id: 'titles',
  write: (w) => w.saveAll(TITLE_ROWS),
};
