import { factionDefs } from '@mmorpg/module-factions';
import { FACTIONS } from '../ids.js';
import { rows, type Part, type Row } from '../write.js';

/**
 * B8.1, the two sides (opening.md 1.6): Aurenhold in the north (teal, the Lantern) and
 * Solmara in the south (gold, the Sun-lamp). A side's capital is set when its kingdom's maps
 * are built; until then a character of a side returns by its map's own return map. The
 * choice itself is the `faction.choose` event command in the faction questline (FQ-06).
 */
export const SIDES: Row[] = rows(factionDefs, [
  {
    id: FACTIONS.aurenhold,
    name: 'opening.faction.aurenhold',
    color: '#2fa39a',
    emblem: 'lantern',
  },
  {
    id: FACTIONS.solmara,
    name: 'opening.faction.solmara',
    color: '#e0aa2e',
    emblem: 'sun-lamp',
  },
]);

export const factions: Part = {
  id: 'factions',
  write: (w) => w.saveAll(SIDES),
};

/** The sides' names, as game text. */
export const FACTION_NAME_STRINGS: Record<string, string> = {
  'opening.faction.aurenhold': 'Aurenhold',
  'opening.faction.solmara': 'Solmara',
};
