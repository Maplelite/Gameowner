import { PLAN } from '../tidewick/plan.js';
import { MAPS, NPCS } from '../ids.js';
import { FERRY_SPOTS } from '../capitals/ferry.js';
import { dress, type Person } from '../tidewick/people.js';
import { LINE_STRINGS } from './events.js';

/**
 * The two recruiters (opening.md B2): Dame Elsabet Corran on the north pier and Captain Idris
 * Calde on the south pier. They show from FQ-01 (or from level 10, W4); a talk with either is a
 * script (`events.ts`), so they have no greeting of their own, only the line below as a
 * fallback. The same two stand on their ferry, as the envoys.
 */
export const RECRUITERS: readonly Person[] = [
  {
    id: NPCS.elsabet,
    key: 'elsabet',
    name: 'Dame Elsabet Corran',
    hi: LINE_STRINGS['opening.line.elsabet.hi']!,
    look: dress({
      body: 'female',
      hair: 'hair_long',
      hairColour: 'chestnut',
      torso: 'torso_armour_leather',
      torsoColour: 'teal',
    }),
    marker: 'talk',
    map: MAPS.tidewick,
    at: [...PLAN.people.elsabet.at],
    facing: 'down',
  },
  {
    id: NPCS.idris,
    key: 'idris',
    name: 'Captain Idris Calde',
    hi: LINE_STRINGS['opening.line.idris.hi']!,
    look: dress({
      body: 'male',
      skin: 'body.amber',
      hair: 'hair_curly_short',
      hairColour: 'sandy',
      torso: 'torso_clothes_longsleeve',
      torsoColour: 'red',
    }),
    marker: 'talk',
    map: MAPS.tidewick,
    at: [...PLAN.people.idris.at],
    facing: 'left',
  },
];

/** The envoys' places on their ferries (tiles): beside the player's spot. */
export const ENVOY_AT: [number, number] = [FERRY_SPOTS.envoy.x, FERRY_SPOTS.envoy.y];
