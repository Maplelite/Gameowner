/** Why items refused: the string key `items.error.<code>` explains it to the player. */
export type ItemError =
  | 'unknown_item'
  | 'unknown_grade'
  | 'unknown_category'
  | 'not_in_category'
  | 'already_collected'
  | 'not_costume'
  | 'not_owned'
  | 'already_owned';

export class ItemFailure extends Error {
  constructor(
    readonly code: ItemError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}
