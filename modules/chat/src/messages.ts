import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** A string key's parameters, as text. */
const params = c.array(c.object({ key: c.string, value: c.string }));

/**
 * One chat line (B7.3). `id` names it for a report (B7.4b), `from` is the speaker's
 * character (0 for a system notice) and `name` its name. A map line carries the speaker's
 * `entity`, for the bubble over its head; a whisper carries the other side's name in `to`
 * (the sender sees its own whisper back with `to` set). A system line's `text` is a string
 * key with `params` (`key`); a player's is what they typed, filtered. `emote` is a `/me`.
 * `at` is the server's time in milliseconds.
 */
const line = c.object({
  id: c.u32,
  channel: c.string,
  from: c.u32,
  name: c.string,
  entity: c.u32,
  to: c.string,
  text: c.string,
  key: c.bool,
  params,
  emote: c.bool,
  /** The speaker's chat ring colour for the bubble (B6.13), '' for the plain bubble. */
  bubble: c.string,
  at: c.f64,
});

export type ChatLine = CodecType<typeof line>;

export const lineMessage = defineMessage('chat.line', line, { direction: 'server' });

/**
 * Recent lines of the map and world channels for a player who joins (entering the world, or
 * another map), oldest first. A client that has a line already (a rejoin) keeps one.
 */
export const historyMessage = defineMessage('chat.history', c.object({ lines: c.array(line) }), {
  direction: 'server',
});

/**
 * The channels this player has (sent on entering and when a group comes or goes): each
 * one's id, its label (a string key, or the group kind when no string names it), colour,
 * slash command and whether the player may speak there; the longest line and how long a
 * bubble stays.
 */
export const channelsMessage = defineMessage(
  'chat.channels',
  c.object({
    channels: c.array(
      c.object({
        id: c.string,
        label: c.string,
        color: c.string,
        command: c.string,
        speak: c.bool,
      }),
    ),
    maxLength: c.u16,
    bubbleMs: c.u32,
  }),
  { direction: 'server' },
);

export type ChannelsView = CodecType<typeof channelsMessage.codec>;
export type ChannelView = ChannelsView['channels'][number];

/** A line was refused, with the string key that says why and its parameters. */
export const refusedMessage = defineMessage(
  'chat.refused',
  c.object({ messageKey: c.string, params }),
  { direction: 'server' },
);

/**
 * The player says something: a channel's id and the text typed (a line starting with `/` is
 * a slash command, whatever the channel). `to` names the player a whisper is for.
 */
export const sayMessage = defineMessage(
  'chat.say',
  c.object({ channel: c.string, to: c.string, text: c.string }),
  { direction: 'client', rateLimit: { perSecond: 3, burst: 6 } },
);
