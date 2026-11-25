/** Why a shop refused, as string keys `shops.error.<code>`. */
export type ShopError =
  | 'not_open'
  | 'too_far'
  | 'shop_locked'
  | 'no_shop'
  | 'no_entry'
  | 'locked'
  | 'out_of_stock'
  | 'bad_quantity'
  | 'not_enough_gold'
  | 'not_enough_tokens'
  | 'not_sellable'
  | 'no_value'
  | 'no_sales'
  | 'empty'
  | 'gone'
  | 'too_fast'
  | 'not_in_world'
  | 'refused';

export class ShopFailure extends Error {
  constructor(
    readonly code: ShopError,
    readonly params: Record<string, string | number> = {},
    /** The string key that explains it, when another module's says it better (a full bag). */
    readonly key?: string,
  ) {
    super(code);
  }
}

/** The English of every refusal. */
export const ERROR_STRINGS: Record<`shops.error.${ShopError}`, string> = {
  'shops.error.not_open': 'That shop is not open.',
  'shops.error.too_far': 'You are too far from the shopkeeper.',
  'shops.error.shop_locked': 'This shop is not for you.',
  'shops.error.no_shop': 'That shop does not exist.',
  'shops.error.no_entry': 'That is not for sale here.',
  'shops.error.locked': 'You cannot buy that yet.',
  'shops.error.out_of_stock': 'That is sold out.',
  'shops.error.bad_quantity': 'That amount is not possible.',
  'shops.error.not_enough_gold': 'You need {amount} gold.',
  'shops.error.not_enough_tokens': 'You do not have enough of the item that pays for it.',
  'shops.error.not_sellable': 'The shop does not want that.',
  'shops.error.no_value': 'That is worth nothing to the shop.',
  'shops.error.no_sales': 'This shop does not buy things.',
  'shops.error.empty': 'There is nothing in that slot.',
  'shops.error.gone': 'That is no longer here to buy back.',
  'shops.error.too_fast': 'Not so fast.',
  'shops.error.not_in_world': 'You are not in the world.',
  'shops.error.refused': 'That did not work.',
};
