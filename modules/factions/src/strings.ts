import { ERROR_STRINGS } from './errors.js';

/** The English of what factions shows, registered by the server so a game can translate it. */
export const FACTION_STRINGS: Record<string, string> = {
  ...ERROR_STRINGS,
  // Portal refusals: core-world sends the key an entry rule returns.
  'factions.side_barred': 'That land belongs to another side.',
  'factions.side_needed': 'Choose a side before you go there.',
  'factions.chosen': 'You joined {faction}.',
  'factions.gift': 'Your side is the smaller one, so you get a welcome gift: {gold} gold.',
};
