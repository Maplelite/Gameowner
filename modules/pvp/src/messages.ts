import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** One line of the kill log as the window shows it: who defeated whom, where and when. */
const kill = c.object({
  killer: c.string,
  victim: c.string,
  /** The player was the killer (else the victim). */
  mine: c.bool,
  /** String key of the map's name; '' when it has none. */
  mapName: c.string,
  /** When (ms since the epoch). */
  at: c.f64,
  /** Honor the player gained (killer) or lost (victim). */
  honor: c.u32,
});

/**
 * The player's PvP window (B8.2, B8.1b): honor, rank and the last kills and deaths. Sent when
 * the character enters and after each of its PvP kills and deaths.
 */
export const pvpStateMessage = defineMessage(
  'pvp.state',
  c.object({
    honor: c.u32,
    /** The rank's name; '' below the first rank. */
    rank: c.string,
    kills: c.array(kill),
  }),
  { direction: 'server' },
);
export type PvpStateView = CodecType<typeof pvpStateMessage.codec>;
export type KillView = PvpStateView['kills'][number];

/** Word shown on screen as well as in chat: the warning on entering PvP land, control news. */
export const pvpNoticeMessage = defineMessage(
  'pvp.notice',
  c.object({ messageKey: c.string, params: c.array(c.object({ key: c.string, value: c.string })) }),
  { direction: 'server' },
);
