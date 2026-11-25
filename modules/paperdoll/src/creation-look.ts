import { PAPERDOLL_LAYERS } from '@mmorpg/sdk';
import type { LookData, LookLayer } from './messages.js';

/** The part of a creation option the starting look is built from. */
export interface CreationLookOption {
  key: string;
  category: string;
  part: string;
  palette: string;
  layers: string[];
}

const LAYERS = new Set<string>(PAPERDOLL_LAYERS);
/** Weapons come from equipment, not from the starting look (they show only in attacks). */
const WEAPON = new Set<string>(['weapon_main', 'weapon_off']);
const isLayer = (l: string): l is LookLayer => LAYERS.has(l) && !WEAPON.has(l);

/**
 * The starting look from the creation choices (design 5.2.5): each chosen option puts its
 * part on its layers (the layer named like its category when it lists none); options with
 * only a palette then recolour what is on their layers. Options apply in display order.
 * `{body}` in a part id is the chosen body type, so one option serves every body type.
 */
export function creationLook(
  options: readonly CreationLookOption[],
  choices: Record<string, string>,
): LookData {
  const look: LookData = {};
  const chosen = options.filter((o) => choices[o.category] === o.key);
  const layersOf = (o: CreationLookOption) =>
    (o.layers.length > 0 ? o.layers : [o.category]).filter(isLayer);
  const body = choices.body ?? '';
  for (const o of chosen) {
    if (!o.part) continue;
    const part = o.part.replaceAll('{body}', body);
    for (const l of layersOf(o)) look[l] = o.palette ? { part, palette: o.palette } : { part };
  }
  for (const o of chosen) {
    if (o.part || !o.palette) continue;
    for (const l of layersOf(o)) if (look[l]) look[l] = { part: look[l].part, palette: o.palette };
  }
  return look;
}
