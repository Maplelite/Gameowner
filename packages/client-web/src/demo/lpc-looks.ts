import type { Look, LpcLibrary } from '@mmorpg/render-core';
import type { DemoLooks } from './crowd.js';
import starter from './lpc-starter.json' with { type: 'json' };

/**
 * The parts the demo crowd and the stand-in looks wear, as they were when the library had
 * 103 hand-picked items: part id and material by body type and layer, and the attack each
 * weapon swings with. They are listed here, not asked of the library, so a look is ready at
 * once, needs only the parts files of the layers it wears, and stays the same however many
 * parts the library holds (B2.16b).
 */
type Entry = [id: string, material: string | null];
const PARTS = starter as unknown as Record<string, Record<string, Entry[]>> & {
  attacks: Record<string, string>;
};

const SKINS = ['body.light', 'body.amber', 'body.olive', 'body.taupe', 'body.bronze', 'body.brown'];
const HAIR = ['hair.blonde', 'hair.chestnut', 'hair.black', 'hair.ginger', 'hair.platinum'];
const CLOTH = [
  'cloth.blue',
  'cloth.red',
  'cloth.forest',
  'cloth.purple',
  'cloth.tan',
  'cloth.white',
];
const METAL = ['metal.steel', 'metal.iron', 'metal.gold', 'metal.bronze'];
/** Picks from a list by index, or undefined for an empty list. */
const pick = <T>(list: readonly T[], i: number): T | undefined => list[i % list.length];

/**
 * Demo looks from imported LPC parts: male and female bodies, every hairstyle, cloth and
 * armour, and a dagger, staff or bow, each with the animation it attacks with.
 */
export function lpcDemoLooks(library: LpcLibrary): DemoLooks {
  const palettes = new Set(Object.keys(library.manifest.palettes));
  const has = (ids: string[]) => ids.filter((id) => palettes.has(id));
  const skins = has(SKINS);
  const hair = has(HAIR);
  const cloth = has(CLOTH);
  const metal = has(METAL);
  const partsFor = (slot: string, body: string): string[] =>
    (PARTS[body]?.[slot] ?? []).map(([id]) => id);
  const materials = new Map(
    Object.values(PARTS.male!)
      .concat(Object.values(PARTS.female!))
      .flat()
      .map(([id, material]) => [id, material]),
  );

  const recolour = (part: string | undefined, n: number): Look[keyof Look] => {
    if (!part) return undefined;
    const material = materials.get(part);
    const options = material === 'metal' ? metal : material === 'hair' ? hair : cloth;
    return { part, palette: material ? pick(options, n) : undefined };
  };

  const look = (n: number, outfit = 0): Look => {
    const body = n % 2 === 0 ? 'male' : 'female';
    const o = n + outfit;
    const skin = pick(skins, n >> 1);
    const torso = partsFor('torso', body);
    const result: Look = {
      body: { part: `lpc.${body}.body`, palette: skin },
      head: { part: `lpc.${body}.heads_human_${body}`, palette: skin },
      hair_front: recolour(pick(partsFor('hair_front', body), n >> 1), n),
      torso: recolour(pick(torso, o), o + 1),
      legs: recolour(pick(partsFor('legs', body), o), o + 3),
      feet: recolour(pick(partsFor('feet', body), o), o + 2),
      belt: recolour(pick(partsFor('belt', body), o), o),
      weapon_main: recolour(pick(partsFor('weapon_main', body), n), n),
    };
    if (o % 3 === 0) result.hat = recolour(pick(partsFor('hat', body), o), o + 4);
    if (o % 4 === 1) result.cape_back = recolour(pick(partsFor('cape_back', body), o), o);
    if (o % 5 === 2) result.shield = recolour(pick(partsFor('shield', body), o), o);
    for (const k of Object.keys(result) as (keyof Look)[]) if (!result[k]) delete result[k];
    return result;
  };

  // Each weapon swings with the animation it has art for.
  // Asked for every walker every frame, so each answer is kept.
  const attacks = new Map<string, string>();
  const attack = (n: number, outfit = 0): string => {
    const key = `${n}:${outfit}`;
    let found = attacks.get(key);
    if (found === undefined) {
      const weapon = look(n, outfit).weapon_main?.part;
      found = (weapon && PARTS.attacks[weapon]) || 'slash';
      attacks.set(key, found);
    }
    return found;
  };

  return { look, attack };
}
