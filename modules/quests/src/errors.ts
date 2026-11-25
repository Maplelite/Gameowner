/** Why a quest request is refused (the string key is `quests.error.<code>`). */
export type QuestError =
  | 'unknown'
  | 'locked'
  | 'already_active'
  | 'already_done'
  | 'not_active'
  | 'not_ready'
  | 'not_here'
  | 'too_many'
  | 'bag_full'
  | 'missing_items'
  | 'choose'
  | 'cannot_abandon'
  | 'not_event_step'
  | 'busy';

export class QuestFailure extends Error {
  constructor(
    readonly code: QuestError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }
  get key(): string {
    return `quests.error.${this.code}`;
  }
}

export const ERROR_STRINGS: Record<string, string> = {
  'quests.error.unknown': 'That quest does not exist.',
  'quests.error.locked': 'You cannot take that quest yet.',
  'quests.error.already_active': 'You are already doing that quest.',
  'quests.error.already_done': 'You have done that quest.',
  'quests.error.not_active': 'You are not doing that quest.',
  'quests.error.not_ready': 'That quest is not finished yet.',
  'quests.error.not_here': 'The one who gives that quest is not here.',
  'quests.error.too_many': 'You cannot do more than {max} quests at once.',
  'quests.error.bag_full': 'Your bag is full. Make room first.',
  'quests.error.missing_items': 'You no longer have what the quest asks for.',
  'quests.error.choose': 'Choose one of the rewards first.',
  'quests.error.cannot_abandon': 'You cannot give up that quest.',
  'quests.error.not_event_step': 'That quest is not waiting for that.',
  'quests.error.busy': 'Wait a moment and try again.',
};
