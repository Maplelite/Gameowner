/** Why mail refused, as string keys `mail.error.<code>`. */
export type MailError =
  | 'disabled'
  | 'unverified'
  | 'not_open'
  | 'no_mail'
  | 'unknown_name'
  | 'to_self'
  | 'refused'
  | 'mailbox_full'
  | 'too_many_items'
  | 'bad_item'
  | 'empty'
  | 'bad_quantity'
  | 'bad_gold'
  | 'not_enough_gold'
  | 'no_subject'
  | 'subject_long'
  | 'body_long'
  | 'filtered'
  | 'already_claimed'
  | 'nothing_to_claim'
  | 'unclaimed'
  | 'no_character'
  | 'too_fast';

export class MailFailure extends Error {
  constructor(
    readonly code: MailError,
    readonly params: Record<string, string | number> = {},
    /** The string key that explains it, when another module's says it better (a full bag). */
    readonly key?: string,
  ) {
    super(code);
  }
}

/** The English of every refusal. */
export const ERROR_STRINGS: Record<`mail.error.${MailError}`, string> = {
  'mail.error.disabled': 'Mail between players is turned off.',
  'mail.error.unverified': 'Confirm your email first. Check your inbox for the link.',
  'mail.error.not_open': 'Open a mailbox first.',
  'mail.error.no_mail': 'That mail is not here any more.',
  'mail.error.unknown_name': 'There is no character with that name.',
  'mail.error.to_self': 'You cannot mail the character you are playing.',
  'mail.error.refused': 'You cannot send mail to that character.',
  'mail.error.mailbox_full': 'That mailbox is full.',
  'mail.error.too_many_items': 'You can attach at most {max} items.',
  'mail.error.bad_item': 'That item cannot be mailed.',
  'mail.error.empty': 'There is nothing in that slot.',
  'mail.error.bad_quantity': 'That amount is not possible.',
  'mail.error.bad_gold': 'That amount of gold is not possible.',
  'mail.error.not_enough_gold': 'You need {amount} gold.',
  'mail.error.no_subject': 'Write a subject.',
  'mail.error.subject_long': 'The subject can have at most {max} letters.',
  'mail.error.body_long': 'The message can have at most {max} letters.',
  'mail.error.filtered': 'That text is not allowed.',
  'mail.error.already_claimed': 'That mail was taken already.',
  'mail.error.nothing_to_claim': 'There is nothing to take.',
  'mail.error.unclaimed': 'Take the gold and items first.',
  'mail.error.no_character': 'You are not in the world.',
  'mail.error.too_fast': 'Not so fast.',
};
