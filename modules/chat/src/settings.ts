import { z } from '@mmorpg/sdk';

/** A rate limit: lines a second over time, and how many may come at once. */
const rate = (perSecond: number, burst: number, what: string) =>
  z
    .object({
      perSecond: z.number().positive().max(100).describe('Lines a second, over time.'),
      burst: z.number().int().positive().max(100).describe('Lines at once before the limit.'),
    })
    .default({ perSecond, burst })
    .describe(what);

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour such as #ffcc00');

/**
 * How one kind of group channel looks and is reached (Review D4): the group kind a module
 * provides through characters' groups (parties `party`, guilds `guild`, factions
 * `faction`), its colour in the chat box and the slash command that speaks there.
 */
const groupChannel = z.object({
  kind: z.string().regex(/^[a-z][a-z0-9-]*$/),
  command: z.string().regex(/^[a-z][a-z0-9-]*$/),
  color,
});

/** chat settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /** The longest line a player may send, in letters (a client caps its input with it). */
  maxLength: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(120)
    .describe('The longest chat line, in letters.'),
  map: rate(1, 5, 'How fast a player may speak in the map channel.'),
  /** Everyone hears the world channel, so it is the strictest. */
  world: rate(0.1, 2, 'How fast a player may speak in the world channel.'),
  whisper: rate(1, 5, 'How fast a player may whisper.'),
  group: rate(1, 5, 'How fast a player may speak in a party, guild or faction channel.'),
  /** The same line said this many times within `repeatSeconds` is refused (a flood check). */
  repeatLimit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(3)
    .describe('How many times one line may be said within the repeat window.'),
  repeatSeconds: z
    .number()
    .int()
    .min(1)
    .max(3600)
    .default(30)
    .describe('The repeat window, in seconds.'),
  /**
   * Lines refused as too fast within a minute before the player is flagged for staff
   * (`chat.flood`, stored by security). The flag never mutes: a GM decides.
   */
  floodFlag: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(10)
    .describe('Lines refused as too fast in a minute before staff are told.'),
  /** Lines of the map and world channels kept for players who join. */
  historyLines: z
    .number()
    .int()
    .min(0)
    .max(200)
    .default(20)
    .describe('How many recent lines a player who joins a map or the world sees.'),
  historyMinutes: z
    .number()
    .int()
    .min(1)
    .max(1440)
    .default(10)
    .describe('How old, in minutes, a line may be and still be shown to a player who joins.'),
  /** How long a bubble stays over the speaker's head (map channel), in milliseconds. */
  bubbleMs: z
    .number()
    .int()
    .min(1000)
    .max(60_000)
    .default(6000)
    .describe('How long a chat bubble stays over the speaker, in milliseconds.'),
  /** Whispers are kept this many days for reports, then deleted (design 2.26.7). */
  whisperLogDays: z
    .number()
    .int()
    .min(1)
    .max(3650)
    .default(30)
    .describe('How many days whispers are kept for reports.'),
  /** The longest GM mute, in minutes (a year). */
  maxMuteMinutes: z
    .number()
    .int()
    .min(1)
    .max(5_256_000)
    .default(525_600)
    .describe('The longest mute a GM may give, in minutes.'),
  colors: z
    .object({
      map: color.default('#f4f1e8'),
      world: color.default('#ffb35c'),
      whisper: color.default('#e38cff'),
      system: color.default('#ffe45c'),
    })
    .prefault({})
    .describe('The colour of each built-in channel in the chat box.'),
  groupChannels: z
    .array(groupChannel)
    .default([
      { kind: 'party', command: 'p', color: '#7fd6ff' },
      { kind: 'guild', command: 'g', color: '#9be37a' },
      { kind: 'alliance', command: 'a', color: '#6fe3c8' },
      { kind: 'faction', command: 'f', color: '#ff8a7a' },
    ])
    .describe(
      'Group channels: the group kind, the slash command that speaks there and its colour.',
    ),
});

export type ChatSettings = z.output<typeof settingsSchema>;
