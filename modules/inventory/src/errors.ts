/** Why inventory refused: the string key `inventory.error.<code>` explains it to the player. */
export type InventoryError =
  | 'unknown_item'
  | 'unknown_tab'
  | 'unknown_slot'
  | 'empty'
  | 'wrong_tab'
  | 'bag_full'
  | 'not_enough'
  | 'bad_quantity'
  | 'not_wearable'
  | 'wrong_slot'
  | 'requirements'
  | 'bound'
  | 'no_drop'
  | 'not_storable'
  | 'storage_full'
  | 'storage_closed'
  | 'not_enough_gold'
  | 'tab_maxed'
  | 'storage_maxed'
  | 'no_ammo'
  | 'busy'
  | 'no_character'
  | 'not_usable'
  | 'none_left'
  | 'not_in_world'
  | 'dead'
  | 'blocked'
  | 'conditions'
  | 'cooldown'
  | 'no_effect'
  | 'effect'
  | 'expired'
  | 'unique_held'
  | 'unknown_token'
  | 'not_enough_tokens';

export class InventoryFailure extends Error {
  constructor(
    readonly code: InventoryError,
    readonly params: Record<string, string | number> = {},
    /**
     * The string key that explains it, when another module's says it better: an item's
     * effect refused with its own reason (a mastery book: `skills.error.master_level_reached`).
     */
    readonly key?: string,
  ) {
    super(code);
  }
}

/** The English for every refusal, registered by the server and used by the client too. */
export const ERROR_STRINGS: Record<`inventory.error.${InventoryError}`, string> = {
  'inventory.error.unknown_item': 'That item does not exist.',
  'inventory.error.unknown_tab': 'That bag tab does not exist.',
  'inventory.error.unknown_slot': 'That slot does not exist.',
  'inventory.error.empty': 'There is nothing in that slot.',
  'inventory.error.wrong_tab': 'That item goes in another tab.',
  'inventory.error.bag_full': 'Your bag is full.',
  'inventory.error.not_enough': 'You do not have enough of that item.',
  'inventory.error.bad_quantity': 'That amount is not possible.',
  'inventory.error.not_wearable': 'That item cannot be worn.',
  'inventory.error.wrong_slot': 'That item does not go in that slot.',
  'inventory.error.requirements': 'You do not meet the requirements for that item.',
  'inventory.error.bound': 'That item is bound to you.',
  'inventory.error.no_drop': 'Items cannot be dropped here.',
  'inventory.error.not_storable': 'That item cannot be stored.',
  'inventory.error.storage_full': 'Your storage is full.',
  'inventory.error.storage_closed': 'Talk to a storage keeper first.',
  'inventory.error.not_enough_gold': 'That needs {amount} gold.',
  'inventory.error.tab_maxed': 'That tab cannot grow any more.',
  'inventory.error.storage_maxed': 'Your storage cannot grow any more.',
  'inventory.error.no_ammo': 'You are out of ammo.',
  'inventory.error.busy': 'Your bag is busy. Try again.',
  'inventory.error.no_character': 'That character does not exist.',
  'inventory.error.not_usable': 'That item cannot be used.',
  'inventory.error.none_left': 'You have none of that item left.',
  'inventory.error.not_in_world': 'Enter the world to use that.',
  'inventory.error.dead': 'You cannot use items while dead.',
  'inventory.error.blocked': 'You cannot use items right now.',
  'inventory.error.conditions': 'You cannot use that here or now.',
  'inventory.error.cooldown': 'You can use that again in {seconds} s.',
  'inventory.error.no_effect':
    'That item cannot be used here: what it does ({effect}) is missing. You keep it.',
  'inventory.error.effect': 'That cannot be used right now. You keep it.',
  'inventory.error.expired': 'That item has expired.',
  'inventory.error.unique_held': 'You can only have one of those.',
  'inventory.error.unknown_token': 'That currency does not exist.',
  'inventory.error.not_enough_tokens': 'You do not have enough of that currency.',
};
