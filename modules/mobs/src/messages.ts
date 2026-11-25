import { c, defineMessage } from '@mmorpg/sdk';

/** A monster's rank, as `mobs.info` sends it: a mini-boss has a distinct look (design 10.3). */
export const MOB_RANKS = ['normal', 'mini_boss', 'boss'] as const;
export type MobRank = (typeof MOB_RANKS)[number];

/**
 * Which monster an entity is (B5.9b), to each client the first time the entity comes into
 * its view (and again after it left view and came back): the `mobs.mob` id, its name (a
 * string key), level, look (its `sprite` text: `sheet:<name>` or paper-doll layers), rank
 * (an index into `MOB_RANKS`), size in pixels, and its HP when first seen. Later HP comes
 * with combat's hits.
 */
export const mobInfo = defineMessage(
  'mobs.info',
  c.object({
    entity: c.u32,
    mob: c.u32,
    name: c.string,
    level: c.u16,
    look: c.string,
    rank: c.u8,
    radius: c.f32,
    hp: c.u32,
    maxHp: c.u32,
  }),
  { direction: 'server' },
);

/**
 * A boss's HP bar for a player near it (B8.4): sent when the fight is on and the player is
 * within `bossBarRange`, again as HP, the phase or the enrage clock change, and with `shown`
 * false when the player left range or the fight ended. `name` is a string key; `enrageMs` is
 * the time left before the enrage (-1: none or already enraged).
 */
export const bossBar = defineMessage(
  'mobs.boss-bar',
  c.object({
    entity: c.u32,
    name: c.string,
    hp: c.u32,
    maxHp: c.u32,
    /** The phase now and how many there are, counted from 1. */
    phase: c.u8,
    phases: c.u8,
    enrageMs: c.i32,
    enraged: c.bool,
    shown: c.bool,
  }),
  { direction: 'server' },
);

/** What a boss shouts (a string key), to the players near it: shown over it and in the HUD. */
export const bossShout = defineMessage(
  'mobs.shout',
  c.object({ entity: c.u32, name: c.string, text: c.string }),
  { direction: 'server' },
);

/**
 * A server-wide announcement (field bosses): `text` is a string key that may use `{boss}`,
 * which is the string key `name` made into text, and `{map}`, a map name key in `map`.
 */
export const announce = defineMessage(
  'mobs.announce',
  c.object({ text: c.string, name: c.string, map: c.string }),
  { direction: 'server' },
);
