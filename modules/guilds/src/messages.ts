import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

const params = c.array(c.object({ key: c.string, value: c.string }));

/** A member as the guild window shows it; `job` is the job's name key ('' without classes). */
const member = c.object({
  id: c.u32,
  name: c.string,
  level: c.u16,
  job: c.string,
  rank: c.u8,
  online: c.bool,
});

export type GuildMemberView = CodecType<typeof member>;

/**
 * The player's guild (sent on entering, and when the guild changes): `id` 0 means none, and
 * the founding form's numbers (fee, level, name length) still come. `on` is the switch.
 */
export const stateMessage = defineMessage(
  'guilds.state',
  c.object({
    on: c.bool,
    id: c.u32,
    name: c.string,
    rank: c.u8,
    slots: c.u16,
    inviteRank: c.u8,
    kickRank: c.u8,
    fee: c.u32,
    minLevel: c.u16,
    nameMin: c.u8,
    nameMax: c.u8,
    members: c.array(member),
    /** b77c: the guild's notice, its rank names ('' for the game's), each rank's rights. */
    notice: c.string,
    noticeMax: c.u16,
    rankNames: c.array(c.string),
    rights: c.array(c.u8),
    /** b77e: the places a purchase adds, its price (0 at the most), and the most. */
    slotStep: c.u16,
    slotPrice: c.u32,
    maxSlots: c.u16,
    /** b77h: symbols on, the change's fee and wait, the guild's symbol hash ('' none), the
     * seconds before it may change again, and a GM's block. */
    symbols: c.bool,
    symbolFee: c.u32,
    symbolHours: c.u16,
    symbol: c.string,
    symbolWait: c.u32,
    symbolBlocked: c.bool,
    /** b77f, b77g: guild points, and every skill of the game with the guild's level in it. */
    points: c.u32,
    skills: c.array(
      c.object({
        key: c.string,
        name: c.string,
        description: c.string,
        level: c.u8,
        max: c.u8,
        cost: c.u32,
      }),
    ),
    /** The Guild Center (owner, 18 November): founding happens there (`atCenter`). */
    atCenter: c.bool,
    /** Applications to this guild, for a member who may invite. */
    applications: c.array(
      c.object({ id: c.u32, name: c.string, level: c.u16, job: c.string, note: c.string }),
    ),
  }),
  { direction: 'server' },
);

/** The Guild Center's window (`open` false: closed): the guilds of this player's side. */
export const centerMessage = defineMessage(
  'guilds.center',
  c.object({
    open: c.bool,
    guilds: c.array(
      c.object({
        id: c.u32,
        name: c.string,
        members: c.u16,
        slots: c.u16,
        points: c.u32,
        notice: c.string,
        symbol: c.string,
        master: c.string,
        applied: c.bool,
      }),
    ),
  }),
  { direction: 'server' },
);

export type GuildCenterView = CodecType<typeof centerMessage.codec>;

export const applyMessage = defineMessage(
  'guilds.apply',
  c.object({ guild: c.u32, note: c.string }),
  { direction: 'client', rateLimit: { perSecond: 1, burst: 3 } },
);

export const answerMessage = defineMessage(
  'guilds.answer',
  c.object({ character: c.u32, accept: c.bool }),
  { direction: 'client', rateLimit: { perSecond: 4, burst: 8 } },
);

export const centerCloseMessage = defineMessage('guilds.center-close', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 4, burst: 8 },
});

export type GuildStateView = CodecType<typeof stateMessage.codec>;

/** An invite for this player; `seconds` is how long it waits. */
export const invitedMessage = defineMessage(
  'guilds.invited',
  c.object({ id: c.u32, guild: c.string, from: c.string, seconds: c.u16 }),
  { direction: 'server' },
);

/** An invite ended without an answer here (expired, or the inviter went). */
export const inviteGoneMessage = defineMessage('guilds.invite-gone', c.object({ id: c.u32 }), {
  direction: 'server',
});

/** A refusal, or news when chat is off: a string key and its parameters. */
export const noticeMessage = defineMessage(
  'guilds.notice',
  c.object({ messageKey: c.string, refused: c.bool, params }),
  { direction: 'server' },
);

/** Founding and disbanding are rare and costly: a slower pace than the rest. */
const rare = { perSecond: 1, burst: 3 };
const pace = { perSecond: 4, burst: 6 };

export const createMessage = defineMessage('guilds.create', c.object({ name: c.string }), {
  direction: 'client',
  rateLimit: rare,
});
export const inviteMessage = defineMessage('guilds.invite', c.object({ name: c.string }), {
  direction: 'client',
  rateLimit: pace,
});
export const acceptMessage = defineMessage('guilds.accept', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const declineMessage = defineMessage('guilds.decline', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const leaveMessage = defineMessage('guilds.leave', c.empty, {
  direction: 'client',
  rateLimit: pace,
});
export const kickMessage = defineMessage('guilds.kick', c.object({ character: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const disbandMessage = defineMessage('guilds.disband', c.object({ name: c.string }), {
  direction: 'client',
  rateLimit: rare,
});
export const rankMessage = defineMessage(
  'guilds.rank',
  c.object({ character: c.u32, rank: c.u8 }),
  { direction: 'client', rateLimit: pace },
);
export const masterMessage = defineMessage('guilds.master', c.object({ character: c.u32 }), {
  direction: 'client',
  rateLimit: rare,
});
export const setNoticeMessage = defineMessage('guilds.set-notice', c.object({ text: c.string }), {
  direction: 'client',
  rateLimit: pace,
});
/** The master names the ranks 2 to 5 and sets their rights (rank 1's are always all). */
export const ranksMessage = defineMessage(
  'guilds.ranks',
  c.object({ names: c.array(c.string), rights: c.array(c.u8) }),
  { direction: 'client', rateLimit: pace },
);
export const buySlotsMessage = defineMessage('guilds.buy-slots', c.empty, {
  direction: 'client',
  rateLimit: rare,
});
/** b77h: the guild's new symbol, 16x16 RGBA as base64. */
export const setSymbolMessage = defineMessage('guilds.set-symbol', c.object({ pixels: c.string }), {
  direction: 'client',
  rateLimit: { perSecond: 0.2, burst: 2 },
});
/** A symbol the client has not cached, by hash. */
export const symbolGetMessage = defineMessage('guilds.symbol-get', c.object({ hash: c.string }), {
  direction: 'client',
  rateLimit: { perSecond: 10, burst: 30 },
});
/** A symbol's pixels (base64; '' when no guild has that hash). */
export const symbolMessage = defineMessage(
  'guilds.symbol',
  c.object({ hash: c.string, pixels: c.string }),
  { direction: 'server' },
);
/** b77g: buys the next level of a guild skill. */
export const learnSkillMessage = defineMessage(
  'guilds.learn-skill',
  c.object({ skill: c.string }),
  { direction: 'client', rateLimit: pace },
);
