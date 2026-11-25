import {
  EFFECT_LAYERS,
  isMonsterPart,
  MONSTER_LAYERS,
  NPC_ONLY_LAYERS,
  type ValidationContext,
} from '@mmorpg/sdk';
import { creationOptions } from '@mmorpg/module-characters';
import { spriteDefs } from './content.js';

const MONSTER = new Set<string>(MONSTER_LAYERS);
/** Layers only NPC looks and effects wear (a wheelchair, a wound): never a creation choice. */
const NOT_CREATION = new Set<string>([...NPC_ONLY_LAYERS, ...EFFECT_LAYERS]);
/** The generator's child bodies are for NPC looks. */
const NPC_ONLY_BODY = /^lpc\.child\./;

/**
 * Player creation offers monster parts only when a game turns them on (B2.20): the default
 * sprite definition's `creation_monster_parts`. Until then, publish refuses a creation
 * option that puts on a monster part (an orc head, a skeleton body) or puts any part on a
 * monster layer (a tail, wings). Options that only recolour are fine.
 */
export function checkCreationParts(v: ValidationContext): void {
  // NPC-only and effect layers, and the child body, are never creation choices.
  for (const o of v.rows(creationOptions)) {
    const layers = o.layers.length > 0 ? o.layers : [o.category];
    const bad = layers.find((l) => NOT_CREATION.has(l));
    if (bad || (o.part && NPC_ONLY_BODY.test(o.part))) {
      v.error(
        `creation option ${o.key} offers ${bad ? `the ${bad} layer` : `a child body part (${o.part})`}, which is for NPC looks and effects, not players`,
        o.key,
      );
    }
  }
  const def = v.rows(spriteDefs).find((d) => d.key === 'default');
  if (def?.creation_monster_parts) return;
  for (const o of v.rows(creationOptions)) {
    if (!o.part) continue;
    const layers = o.layers.length > 0 ? o.layers : [o.category];
    if (isMonsterPart(o.part) || layers.some((l) => MONSTER.has(l))) {
      v.error(
        `creation option ${o.key} offers a monster part (${o.part}): turn on creation_monster_parts in the default sprite definition to allow it`,
        o.key,
      );
    }
  }
}
