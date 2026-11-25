/** Why a choice was refused; the string key is `factions.error.<code>`. */
export const FACTION_ERRORS = [
  'unknown_faction',
  'already_chosen',
  'level_too_low',
  'not_found',
] as const;

export type FactionError = (typeof FACTION_ERRORS)[number];

export class FactionFailure extends Error {
  constructor(
    readonly code: FactionError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }

  get key(): string {
    return `factions.error.${this.code}`;
  }
}

export const ERROR_STRINGS: Record<string, string> = {
  'factions.error.unknown_faction': 'There is no such side.',
  'factions.error.already_chosen': 'You belong to a side already. It cannot be changed here.',
  'factions.error.level_too_low': 'You need level {level} to choose a side.',
  'factions.error.not_found': 'There is no such character.',
  'factions.error.other_side': 'You can only send mail to your own side.',
};
