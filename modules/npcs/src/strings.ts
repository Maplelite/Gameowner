/** Why a talk or a role choice was refused, as string keys `npcs.error.<code>`. */
export const NPC_ERRORS = [
  'not_here',
  'too_far',
  'dead',
  'not_talking',
  'no_role',
  'fallen',
  'silent',
] as const;
export type NpcError = (typeof NPC_ERRORS)[number];

/** The English of what npcs shows, registered by the server so a game can translate it. */
export const NPCS_STRINGS: Record<string, string> = {
  'npcs.error.not_here': 'Nobody is there to talk to.',
  'npcs.error.too_far': 'Come closer to talk.',
  'npcs.error.dead': 'The dead cannot talk.',
  'npcs.error.not_talking': 'Talk to them first.',
  'npcs.error.no_role': 'They do not offer that.',
  'npcs.error.fallen': 'They cannot talk now.',
  'npcs.error.silent': 'It does not talk.',
  // The dialogue box (client-web) and the context button.
  'npcs.ui.talk': 'Talk to {name}',
  'npcs.ui.next': 'Next',
  'npcs.ui.back': 'Back',
  'npcs.ui.close': 'Close',
  'npcs.ui.stranger': 'Stranger',
  // The editor's choices for how a placed NPC moves and what it does while it stands.
  'npcs.movement.stand': 'Stand still',
  'npcs.movement.wander': 'Wander in an area',
  'npcs.movement.path': 'Walk a path',
  'npcs.path_mode.loop': 'Loop',
  'npcs.path_mode.back_and_forth': 'Back and forth',
  'npcs.idle.stand': 'Stand still',
  'npcs.idle.idle': 'Idle',
  'npcs.idle.combat_idle': 'Combat stance',
  // The escort's choices in the editor.
  'npcs.escort.follow': 'Follows the player',
  'npcs.escort.path': 'Walks a path',
};
