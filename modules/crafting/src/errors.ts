/** Why crafting refused, as string keys `crafting.error.<code>`. */
export type CraftError =
  | 'not_open'
  | 'too_far'
  | 'no_recipe'
  | 'level_too_low'
  | 'locked'
  | 'missing'
  | 'not_enough_gold'
  | 'busy'
  | 'cancelled'
  | 'no_node'
  | 'empty_node'
  | 'node_busy'
  | 'wrong_profession'
  | 'empty_slot'
  | 'not_gear'
  | 'no_table'
  | 'not_in_world'
  | 'dead'
  | 'blocked'
  | 'interrupted'
  | 'refused';

export class CraftFailure extends Error {
  constructor(
    readonly code: CraftError,
    readonly params: Record<string, string | number> = {},
    /** The string key that explains it, when another module's says it better (a full bag). */
    readonly key?: string,
  ) {
    super(code);
  }
}

/** The English of every refusal. */
export const ERROR_STRINGS: Record<`crafting.error.${CraftError}`, string> = {
  'crafting.error.not_open': 'The crafting window is not open.',
  'crafting.error.too_far': 'You are too far from the crafter.',
  'crafting.error.no_recipe': 'You cannot make that here.',
  'crafting.error.level_too_low': 'You need the profession at level {level}.',
  'crafting.error.locked': 'You cannot make that yet.',
  'crafting.error.missing': 'You are missing ingredients.',
  'crafting.error.not_enough_gold': 'You need {amount} gold.',
  'crafting.error.busy': 'You are already working on something.',
  'crafting.error.cancelled': 'You stopped before it was done.',
  'crafting.error.no_node': 'There is nothing to gather there.',
  'crafting.error.empty_node': 'There is nothing left here. Come back later.',
  'crafting.error.node_busy': 'Someone else is working here.',
  'crafting.error.wrong_profession': 'You cannot gather that.',
  'crafting.error.empty_slot': 'There is nothing in that slot.',
  'crafting.error.not_gear': 'Only gear can be taken apart.',
  'crafting.error.no_table': 'Nothing can be made from that.',
  'crafting.error.not_in_world': 'You are not in the world.',
  'crafting.error.dead': 'The dead cannot work.',
  'crafting.error.blocked': 'You cannot do that right now.',
  'crafting.error.interrupted': 'You were hit and lost your grip.',
  'crafting.error.refused': 'That did not work.',
};
