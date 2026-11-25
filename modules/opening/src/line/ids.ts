/**
 * The faction line's ids (G7, opening.md B5 and B15): the quests FQ-01 to FQ-07 are 211 to
 * 217, the scripts and events take 7400 on (G5 has 7001 to 7106, G6 7201 to 7353).
 */

import { MAPS } from '../ids.js';
import { PLAN } from '../tidewick/plan.js';

/** The quest id of a faction quest: FQ-01 is 211, FQ-07 is 217. */
export const FQ = (n: number): number => 210 + n;

export const LINE = {
  switches: { leftIsland: 2 },
  /** Map events: the gangway at Tidewick's ferry pier, the watch at the lighthouse, the two ferries. */
  events: { gangway: 7401, watch: 7402, ferryAurenhold: 7403, ferrySolmara: 7404 },
  /** Common events: the two recruiters (E3 and E4 inside), the choice (E6) and the pages' pieces. */
  common: { elsabet: 7411, idris: 7412, twoRoads: 7413 },
  /** Items of the line (3021 on; G5 has 3018 and 3019, G6 3020). */
  items: {
    sunLamp: 3021,
    lanternPin: 3022,
    lampwrightBadge: 3023,
  },
  /** The patron's welcome letter, mailed on landing. */
  mail: { aurenhold: 'opening.welcome.aurenhold', solmara: 'opening.welcome.solmara' },
} as const;

/** Where the watch is kept: the lighthouse lamp in the Star-gazer's Loft (pixels). */
export const WATCH_AT = { map: MAPS.loft, x: 9.5 * 32, y: 3.4 * 32 } as const;

/** The gangway at the end of Tidewick's ferry pier (pixels). */
export const GANGWAY_AT = {
  map: MAPS.tidewick,
  x: PLAN.gangway[0] * 32,
  y: PLAN.gangway[1] * 32,
} as const;
