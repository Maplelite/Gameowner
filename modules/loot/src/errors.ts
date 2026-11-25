/** Why loot refused: the string key `loot.error.<code>` explains it to the player. */
export type LootError = 'gone' | 'too_far' | 'not_yours' | 'not_here' | 'dead' | 'failed';

export class LootFailure extends Error {
  constructor(
    readonly code: LootError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

/** The English for every refusal, registered by the server. */
export const ERROR_STRINGS: Record<`loot.error.${LootError}`, string> = {
  'loot.error.gone': 'That is not there any more.',
  'loot.error.too_far': 'Stand nearer to pick that up.',
  'loot.error.not_yours': 'That is not yours to take yet.',
  'loot.error.not_here': 'That is on another map.',
  'loot.error.dead': 'You cannot pick things up while you are down.',
  'loot.error.failed': 'That could not be picked up. Try again.',
};
