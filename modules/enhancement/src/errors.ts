/** Why enhancement refused, as string keys `enhancement.error.<code>`. */
export type EnhancementError =
  | 'disabled'
  | 'empty'
  | 'not_a_scroll'
  | 'not_gear'
  | 'worn_off'
  | 'wrong_gear'
  | 'no_slots'
  | 'max_level'
  | 'bad_support'
  | 'duplicate_support'
  | 'support_not_for_scroll'
  | 'support_alone'
  | 'needs_scroll'
  | 'nothing_to_restore'
  | 'nothing_to_reset'
  | 'closed'
  | 'failed'
  | 'in_trade'
  | 'no_character';

export class EnhancementFailure extends Error {
  constructor(
    readonly code: EnhancementError,
    readonly params: Record<string, string | number> = {},
    /** The string key that explains it, when another module's says it better. */
    readonly key?: string,
  ) {
    super(code);
  }
}

/** The English of every refusal. */
export const ERROR_STRINGS: Record<`enhancement.error.${EnhancementError}`, string> = {
  'enhancement.error.disabled': 'Scrolls are turned off right now.',
  'enhancement.error.empty': 'There is nothing there any more.',
  'enhancement.error.not_a_scroll': 'That is not a scroll.',
  'enhancement.error.not_gear': 'Scrolls work on weapons and armour only.',
  'enhancement.error.worn_off': 'Take that off first. Scrolls work on gear in your bag only.',
  'enhancement.error.wrong_gear': 'That scroll does not fit this kind of gear.',
  'enhancement.error.no_slots': 'This gear has no scroll slots left.',
  'enhancement.error.max_level': 'This gear cannot take another of these scrolls (level {max}).',
  'enhancement.error.bad_support': 'That cannot be used with a scroll.',
  'enhancement.error.duplicate_support': 'Use only one of each kind of helper.',
  'enhancement.error.support_not_for_scroll': 'That helper does not work with this scroll.',
  'enhancement.error.support_alone': 'That is used on gear on its own, not with a scroll.',
  'enhancement.error.needs_scroll': 'Use that together with a scroll.',
  'enhancement.error.nothing_to_restore': 'This gear has all its slots.',
  'enhancement.error.nothing_to_reset': 'This gear has no scrolls on it.',
  'enhancement.error.closed': 'Talk to a scroll smith first.',
  'enhancement.error.failed': 'That did not work. Nothing was spent. Try again.',
  'enhancement.error.in_trade': 'That item is in your trade. Take it out of the trade first.',
  'enhancement.error.no_character': 'You are not in the world.',
};
