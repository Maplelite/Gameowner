import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

const params = c.array(c.object({ key: c.string, value: c.string }));

/**
 * One friend as the window shows it. `online`, `mapId` and `level` are shown to friends
 * only; `mapId` is 0 while away, and `mapName` is a string key. `group` is '' for the default group.
 */
const friend = c.object({
  id: c.u32,
  name: c.string,
  level: c.u16,
  group: c.string,
  note: c.string,
  online: c.bool,
  mapId: c.u32,
  /** String key of the map's name; '' when unknown (core-world off, or the friend is away). */
  mapName: c.string,
});

/** A player named in a request or the block list: a name and nothing else (no state). */
const person = c.object({ id: c.u32, name: c.string });

export type FriendView = CodecType<typeof friend>;
export type PersonView = CodecType<typeof person>;

/**
 * The player's whole friends window (sent when it enters, and when the list, a request, the
 * block list or a name changes). `capacity` is the places in the list; `asked` are requests
 * waiting for this player's answer, `sent` the ones it made.
 */
export const stateMessage = defineMessage(
  'friends.state',
  c.object({
    capacity: c.u16,
    /** The longest group name and note the server keeps (its settings). */
    groupNameLength: c.u16,
    noteLength: c.u16,
    friends: c.array(friend),
    asked: c.array(person),
    sent: c.array(person),
    blocked: c.array(person),
  }),
  { direction: 'server' },
);

export type FriendsStateView = CodecType<typeof stateMessage.codec>;

/** A friend came in, went away, changed map or level. Only friends hear it. */
export const presenceMessage = defineMessage(
  'friends.presence',
  c.object({ id: c.u32, online: c.bool, mapId: c.u32, mapName: c.string, level: c.u16 }),
  { direction: 'server' },
);

/** News or a refusal for this player: a string key and its parameters. */
export const noticeMessage = defineMessage(
  'friends.notice',
  c.object({ messageKey: c.string, refused: c.bool, params }),
  { direction: 'server' },
);

const pace = { perSecond: 4, burst: 6 };

export const requestMessage = defineMessage('friends.request', c.object({ name: c.string }), {
  direction: 'client',
  rateLimit: pace,
});
export const acceptMessage = defineMessage('friends.accept', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const refuseMessage = defineMessage('friends.refuse', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const cancelMessage = defineMessage('friends.cancel', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const removeMessage = defineMessage('friends.remove', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
export const groupMessage = defineMessage(
  'friends.group',
  c.object({ id: c.u32, group: c.string }),
  { direction: 'client', rateLimit: pace },
);
export const noteMessage = defineMessage('friends.note', c.object({ id: c.u32, note: c.string }), {
  direction: 'client',
  rateLimit: pace,
});
export const blockMessage = defineMessage('friends.block', c.object({ name: c.string }), {
  direction: 'client',
  rateLimit: pace,
});
export const unblockMessage = defineMessage('friends.unblock', c.object({ id: c.u32 }), {
  direction: 'client',
  rateLimit: pace,
});
