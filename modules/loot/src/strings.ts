import { ERROR_STRINGS } from './errors.js';

/** The English of what loot shows, registered by the server so a game can translate it. */
export const LOOT_STRINGS: Record<string, string> = {
  ...ERROR_STRINGS,
  'loot.gold': 'Gold',
  'loot.ui.pickup_key': 'Pick up',
  'loot.ui.pickup': 'Pick up {name}',
  'loot.ui.gold': '{amount} gold',
  'loot.ui.gained_exp': '+{amount} EXP',
  'loot.ui.gained_gold': '+{amount} gold',
  'loot.ui.gained_item': 'You picked up {name}',
  'loot.ui.gained_items': 'You picked up {name} ({quantity})',
};
