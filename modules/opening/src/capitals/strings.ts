import { CANDLEMERE_PEOPLE, GUARD, SAFFRON_PEOPLE } from './people.js';

/** The capitals’ game text (plain, short English), by string key (G7). */
export function capitalStrings(): Record<string, string> {
  const out: Record<string, string> = {
    'opening.map.candlemere': 'Candlemere',
    'opening.map.port-saffron': 'Port Saffron',
    'opening.map.cathedral': 'Shard Cathedral',
    'opening.map.keep': 'Lantern Order Keep',
    'opening.map.shieldhall': 'Shieldhall',
    'opening.map.library': 'Starlit Library',
    'opening.map.bow-lodge': 'Bow Lodge',
    'opening.map.quiet-house': 'Quiet House',
    'opening.map.chapel': 'Shard Chapel',
    'opening.map.forge': 'The Great Forge',
    'opening.map.inn': 'Inn and Storage',
    'opening.map.auction': 'Auction and Guild Hall',
  };
  for (const p of [...CANDLEMERE_PEOPLE, GUARD]) {
    out[`opening.npc.cm.${p.key}`] = p.name;
    out[`opening.npc.cm.${p.key}.hi`] = p.hi;
  }
  for (const p of SAFFRON_PEOPLE) {
    out[`opening.npc.ps.${p.key}`] = p.name;
    out[`opening.npc.ps.${p.key}.hi`] = p.hi;
  }
  return out;
}
