/** Why using an event was refused, as string keys `events.error.<code>`. */
export const EVENT_ERRORS = ['not_here', 'too_far', 'busy', 'dead', 'failed'] as const;
export type EventError = (typeof EVENT_ERRORS)[number];

/** The English of what events shows, registered by the server so a game can translate it. */
export const EVENTS_STRINGS: Record<string, string> = {
  'events.error.not_here': 'There is nothing there to use.',
  'events.error.too_far': 'Come closer.',
  'events.error.busy': 'Finish what you are doing first.',
  'events.error.dead': 'The dead cannot do that.',
  'events.error.failed': 'That did not work.',
  // The context button (client-web).
  'events.ui.check': 'Check {name}',
  'events.ui.check_plain': 'Check',
  // The number box of a dialogue (client-web).
  'events.ui.ok': 'OK',
};
