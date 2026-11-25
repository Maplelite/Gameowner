import { SOLMARA } from '../capitals/kingdom.js';
import { SAFFRON_PEOPLE } from '../capitals/people.js';
import { markSide, setCapital, writeMaps, writePeople } from '../capitals/write.js';
import { capitalMaps } from '../capitals/world.js';
import { CAPITAL_NPC_BASE } from '../ids.js';
import { readAtlas } from '../tidewick/world.js';
import type { Part, Writer } from '../write.js';

/**
 * G7, the outside of Port Saffron: the same layout as Candlemere with Solmara’s style, so the
 * ferry has a quay to land on and a Solmara pick has a capital to return to. Its interiors,
 * doors, other people and guards are G8’s (opening.md O16); they are added on top of these rows.
 * The scroll smith (B6.5) is here so a Solmara player has one in their own capital.
 */
export const saffronLanding: Part = {
  id: 'saffron-landing',
  async write(w: Writer) {
    const { atlas } = await readAtlas();
    const k = SOLMARA;
    await writeMaps(w, capitalMaps(k, atlas.objects));
    await markSide(w, k.side, [k.map]);
    await setCapital(w, k.side, k.map);
    // Its scroll smith (B6.5); G8 adds the rest of the people.
    await writePeople(w, CAPITAL_NPC_BASE.solmara, k.map, 'ps', SAFFRON_PEOPLE);
  },
};
