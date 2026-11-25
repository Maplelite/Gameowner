import { type Look, type PixelHeroesLibrary } from '@mmorpg/render-core';
import type { DemoLooks } from './crowd.js';

/** Picks from a list by index, or undefined for an empty list. */
const pick = <T>(list: readonly T[], i: number): T | undefined => list[i % list.length];

const keyOf = (id: string): string => id.slice(id.lastIndexOf('.') + 1);

/**
 * Demo looks from the Pixel Heroes rig: a race for the body and head each, then hair, an
 * outfit, and a hat or a weapon now and then. The pack draws its parts in their own colours,
 * so there are no palettes to choose.
 *
 * Every walker swings `slash`: the rig's weapons include bows and staves, but the crowd only
 * fights in the `?fight` demo, and the game's own attack animations come from the server.
 */
export function heroDemoLooks(library: PixelHeroesLibrary): DemoLooks {
  const race = library.partsFor('body').map(keyOf);
  const hair = library.partsFor('hair_front').map(keyOf);
  const torso = library.partsFor('torso').map(keyOf);
  const hat = library.partsFor('hat').map(keyOf);
  const weapon = library.partsFor('weapon_main').map(keyOf);
  const cape = library.partsFor('cape_back').map(keyOf);

  const look = (n: number, outfit = 0): Look => {
    const o = n + outfit;
    const body = pick(race, n >> 1) ?? 'Human';
    const result: Look = {
      body: { part: `heroes.body.${body}` },
      head: { part: `heroes.head.${body}` },
      hair_front: { part: `heroes.hair_front.${pick(hair, n)}` },
      torso: { part: `heroes.torso.${pick(torso, o)}` },
    };
    if (o % 3 === 0) result.hat = { part: `heroes.hat.${pick(hat, o + 1)}` };
    if (o % 5 === 2) result.cape_back = { part: `heroes.cape_back.${pick(cape, o)}` };
    if (o % 2 === 0) result.weapon_main = { part: `heroes.weapon_main.${pick(weapon, n)}` };
    return result;
  };

  // Asked for every walker every frame, so each answer is kept.
  const attacks = new Map<string, string>();
  const attack = (n: number, outfit = 0): string => {
    const key = `${n}:${outfit}`;
    let found = attacks.get(key);
    if (found === undefined) {
      found = 'slash';
      attacks.set(key, found);
    }
    return found;
  };

  return { look, attack };
}
