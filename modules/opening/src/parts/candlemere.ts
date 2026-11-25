import { AURENHOLD } from '../capitals/kingdom.js';
import { CANDLEMERE_PEOPLE, GUARD, GUARD_POSTS } from '../capitals/people.js';
import { markSide, setCapital, writeMaps, writePeople, writePortals } from '../capitals/write.js';
import { capitalMaps, capitalPortals } from '../capitals/world.js';
import { CAPITAL_NPC_BASE } from '../ids.js';
import { readAtlas } from '../tidewick/world.js';
import type { Part, Writer } from '../write.js';

/**
 * G7, Candlemere (opening.md A5, B2): Aurenhold’s capital with the Shard Cathedral on its
 * island, the Lantern Order Keep, five family halls, the Great Forge, the Inn and the Auction
 * and Guild Hall, its people and its guards. Built by the capital layout that Port Saffron
 * shares. The maps are Aurenhold’s land: the other side and a player with no side are refused.
 */
export const candlemere: Part = {
  id: 'candlemere',
  async write(w: Writer) {
    const { atlas } = await readAtlas();
    const k = AURENHOLD;
    await writeMaps(w, capitalMaps(k, atlas.objects));
    await writePortals(w, capitalPortals(k));
    await markSide(w, k.side, [k.map, ...Object.values(k.rooms)]);
    await setCapital(w, k.side, k.map);
    await writePeople(w, CAPITAL_NPC_BASE.aurenhold, k.map, 'cm', CANDLEMERE_PEOPLE, {
      n: GUARD.n,
      key: GUARD.key,
      look: GUARD.look,
      posts: GUARD_POSTS,
    });
  },
};
