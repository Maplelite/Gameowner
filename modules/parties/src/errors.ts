/** Why a party action was refused; the string key is `parties.error.<code>`. */
export const PARTY_ERRORS = [
  'not_found',
  'self',
  'offline',
  'blocked',
  'in_party',
  'already_invited',
  'not_leader',
  'full',
  'invite_gone',
  'inviter_away',
  'no_party',
  'not_member',
  'not_online',
  'bad_rule',
  'wrong_faction',
  'failed',
] as const;

export type PartyError = (typeof PARTY_ERRORS)[number];

export class PartyFailure extends Error {
  constructor(
    readonly code: PartyError | `${string}.${string}`,
    readonly params: Record<string, string | number> = {},
  ) {
    super(code);
  }

  get key(): string {
    return this.code.includes('.') ? this.code : `parties.error.${this.code}`;
  }
}

export const ERROR_STRINGS: Record<string, string> = {
  'parties.error.not_found': 'There is no player called {name}.',
  'parties.error.self': 'You cannot invite yourself.',
  'parties.error.offline': '{name} is not in the game.',
  'parties.error.blocked': '{name} cannot be invited.',
  'parties.error.in_party': '{name} is in a party already.',
  'parties.error.already_invited': '{name} has an invite from you already.',
  'parties.error.not_leader': 'Only the leader can do that.',
  'parties.error.full': 'The party is full.',
  'parties.error.invite_gone': 'That invite has ended.',
  'parties.error.inviter_away': '{name} has left the game.',
  'parties.error.no_party': 'You are not in a party.',
  'parties.error.not_member': 'That player is not in your party.',
  'parties.error.not_online': 'That player is not in the game.',
  'parties.error.bad_rule': 'That loot rule does not exist.',
  'parties.error.failed': 'That did not work. Try again.',
  'parties.error.wrong_faction': 'You can only party with your own side.',
};
