import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

const params = c.array(c.object({ key: c.string, value: c.string }));

/**
 * One member as the party window shows it. `hp` is the percent of maximum HP (0 to 100).
 * `entity` is the member's body in its map (0 while away), for icons over its head and for
 * targeting; `mapId` is 0 while away.
 */
const member = c.object({
  id: c.u32,
  name: c.string,
  level: c.u16,
  job: c.u32,
  mapId: c.u32,
  hp: c.u8,
  online: c.bool,
  leader: c.bool,
  entity: c.u32,
});

export type PartyMemberView = CodecType<typeof member>;

/**
 * The player's party (sent when it changes, and when a member's HP, level or map does):
 * `id` 0 means none. `lootRule` is one of the rules; `max` the size cap.
 */
export const stateMessage = defineMessage(
  'parties.state',
  c.object({
    id: c.u32,
    lootRule: c.string,
    max: c.u8,
    members: c.array(member),
  }),
  { direction: 'server' },
);

export type PartyStateView = CodecType<typeof stateMessage.codec>;

/** An invite for this player; `seconds` is how long it waits. */
export const invitedMessage = defineMessage(
  'parties.invited',
  c.object({ id: c.u32, from: c.string, seconds: c.u16 }),
  { direction: 'server' },
);

/** An invite ended without an answer here (expired, or the inviter went). */
export const inviteGoneMessage = defineMessage('parties.invite-gone', c.object({ id: c.u32 }), {
  direction: 'server',
});

/** News or a refusal for this player: a string key and its parameters. */
export const noticeMessage = defineMessage(
  'parties.notice',
  c.object({ messageKey: c.string, refused: c.bool, params }),
  { direction: 'server' },
);

const pace = { perSecond: 4, burst: 6 };

export const inviteMessage = defineMessage('parties.invite', c.object({ name: c.string }), {
  direction: 'client',
  rateLimit: pace,
});
export const acceptMessage = defineMessage('parties.accept', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const declineMessage = defineMessage('parties.decline', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const leaveMessage = defineMessage('parties.leave', c.empty, {
  direction: 'client',
  rateLimit: pace,
});
export const kickMessage = defineMessage('parties.kick', c.object({ character: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const leadMessage = defineMessage('parties.lead', c.object({ character: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const disbandMessage = defineMessage('parties.disband', c.empty, {
  direction: 'client',
  rateLimit: pace,
});
export const lootRuleMessage = defineMessage('parties.loot-rule', c.object({ rule: c.string }), {
  direction: 'client',
  rateLimit: pace,
});
