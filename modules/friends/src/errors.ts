/** Why a friends action was refused; the string key is `friends.error.<code>`. */
export const FRIEND_ERRORS = [
  'not_found',
  'self',
  'already_friends',
  'already_requested',
  'no_request',
  'you_full',
  'their_full',
  'too_many_requests',
  'too_many_sent',
  'ask_later',
  'you_blocked',
  'blocked',
  'not_a_friend',
  'too_many_groups',
  'block_full',
  'bad_amount',
  'list_at_max',
  'failed',
] as const;

export type FriendError = (typeof FRIEND_ERRORS)[number];

export class FriendFailure extends Error {
  constructor(
    readonly code: FriendError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }

  get key(): string {
    return `friends.error.${this.code}`;
  }
}

export const ERROR_STRINGS: Record<string, string> = {
  'friends.error.not_found': 'There is no player called {name}.',
  'friends.error.self': 'That is you.',
  'friends.error.already_friends': '{name} is your friend already.',
  'friends.error.already_requested': 'You asked {name} already.',
  'friends.error.no_request': 'That request has ended.',
  'friends.error.you_full': 'Your friend list is full.',
  'friends.error.their_full': "{name}'s friend list is full.",
  'friends.error.too_many_requests': '{name} has too many requests waiting.',
  'friends.error.too_many_sent': 'You have too many requests waiting for an answer.',
  'friends.error.ask_later': 'Wait a little before you ask {name} again.',
  'friends.error.you_blocked': 'You blocked {name}. Unblock them first.',
  'friends.error.blocked': '{name} cannot be asked.',
  'friends.error.not_a_friend': 'That player is not your friend.',
  'friends.error.too_many_groups': 'You have too many groups.',
  'friends.error.block_full': 'Your block list is full.',
  'friends.error.bad_amount': 'That is not a number of places.',
  'friends.error.list_at_max': 'Your friend list cannot grow any more.',
  'friends.error.failed': 'That did not work. Try again.',
};
