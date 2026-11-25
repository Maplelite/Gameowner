/** Why a guild action was refused; the string key is `guilds.error.<code>`. */
export const GUILD_ERRORS = [
  'off',
  'test_play',
  'in_guild',
  'level',
  'name_invalid',
  'name_taken',
  'fee',
  'no_guild',
  'not_found',
  'self',
  'not_allowed',
  'offline',
  'wrong_faction',
  'blocked',
  'full',
  'already_invited',
  'invite_gone',
  'inviter_away',
  'master_leaves',
  'not_member',
  'outranks',
  'confirm_name',
  'bad_rank',
  'rank_name_invalid',
  'notice_long',
  'notice_blocked',
  'max_slots',
  'no_skill',
  'skill_max',
  'points',
  'symbol_invalid',
  'symbol_soon',
  'symbol_blocked',
  'symbol_fee',
  'symbols_off',
  'slot_fee',
  'center',
  'applied',
  'too_many_applications',
  'no_application',
  'failed',
] as const;

export type GuildError = (typeof GUILD_ERRORS)[number];

export class GuildFailure extends Error {
  constructor(
    readonly code: GuildError,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }

  get key(): string {
    return `guilds.error.${this.code}`;
  }
}

export const ERROR_STRINGS: Record<string, string> = {
  'guilds.error.off': 'Guilds are off in this game.',
  'guilds.error.test_play': 'A test play cannot found or join a guild.',
  'guilds.error.in_guild': '{name} is in a guild already.',
  'guilds.error.level': 'You need level {level} to found a guild.',
  'guilds.error.name_invalid':
    'A guild name is {min} to {max} letters and digits, with one space between words.',
  'guilds.error.name_taken': 'A guild is already called {name}.',
  'guilds.error.fee': 'Founding a guild costs {amount} gold.',
  'guilds.error.no_guild': 'You are not in a guild.',
  'guilds.error.center': 'Found or join a guild at a Guild Center.',
  'guilds.error.applied': 'You applied to {guild} already.',
  'guilds.error.too_many_applications': 'You have {max} applications waiting already.',
  'guilds.error.no_application': 'That application is gone.',
  'guilds.error.not_found': 'There is no player called {name}.',
  'guilds.error.self': 'You cannot invite yourself.',
  'guilds.error.not_allowed': 'Your rank cannot do that.',
  'guilds.error.offline': '{name} is not in the game.',
  'guilds.error.wrong_faction': '{name} is on the other side.',
  'guilds.error.blocked': '{name} cannot be invited.',
  'guilds.error.full': 'The guild is full.',
  'guilds.error.already_invited': '{name} has an invite from your guild already.',
  'guilds.error.invite_gone': 'That invite has ended.',
  'guilds.error.inviter_away': '{name} has left the game.',
  'guilds.error.master_leaves':
    'A master leaves only when alone. Hand the guild to a member first, or disband it.',
  'guilds.error.not_member': 'That player is not in your guild.',
  'guilds.error.outranks': '{name} is not of a lower rank than you.',
  'guilds.error.confirm_name': "Type the guild's name to disband it.",
  'guilds.error.bad_rank': 'Choose a rank below your own, from 2 to 5.',
  'guilds.error.rank_name_invalid':
    'A rank name is 1 to 16 letters and digits, with one space between words.',
  'guilds.error.notice_long': 'The notice is at most {max} letters.',
  'guilds.error.notice_blocked': 'The notice has words this game does not allow.',
  'guilds.error.symbol_invalid': 'A symbol is 16 by 16 pixels, each fully clear or fully drawn.',
  'guilds.error.symbol_soon': 'The symbol can change again in {hours} hours.',
  'guilds.error.symbol_blocked': 'This guild may not change its symbol.',
  'guilds.error.symbol_fee': 'Changing the symbol costs {amount} gold.',
  'guilds.error.symbols_off': 'Guild symbols are off in this game.',
  'guilds.error.no_skill': 'There is no such guild skill.',
  'guilds.error.skill_max': 'That skill is at its highest level.',
  'guilds.error.points': 'That needs {amount} guild points.',
  'guilds.error.max_slots': 'The guild has the most places it can have ({max}).',
  'guilds.error.slot_fee': 'More places cost {amount} gold.',
  'guilds.error.failed': 'That did not work. Try again.',
};
