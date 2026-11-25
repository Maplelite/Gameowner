import { z } from '@mmorpg/sdk';

/** summons settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * Summon decisions per second (as monsters', design 2.24.2): each summon on its own tick
   * of the cycle. Walking, attacks and taunts run every tick.
   */
  aiHz: z
    .number()
    .min(1)
    .max(20)
    .default(5)
    .describe('How many times a second each summon decides what to do.'),
  /** Past a cap, a new summon replaces the owner's oldest of that group. */
  ownerCap: z
    .number()
    .int()
    .positive()
    .max(50)
    .default(5)
    .describe('How many summons one owner may have at once, of every kind.'),
  turretCap: z
    .number()
    .int()
    .positive()
    .max(50)
    .default(3)
    .describe('How many turrets one owner may have at once.'),
  followerCap: z
    .number()
    .int()
    .positive()
    .max(50)
    .default(2)
    .describe('How many followers one owner may have at once.'),
  decoyCap: z
    .number()
    .int()
    .positive()
    .max(50)
    .default(1)
    .describe('How many decoys one owner may have at once.'),
  /** Keeps a crowded map (a battlefield) inside the tick: past it no summon is made. */
  mapCap: z
    .number()
    .int()
    .nonnegative()
    .default(200)
    .describe('How many summons one map may hold at once; 0 for no limit.'),
  /** A follower that gets no nearer where it walks for this long is put next to its owner. */
  stuckMs: z
    .number()
    .int()
    .positive()
    .default(1500)
    .describe('Milliseconds a follower may be blocked before it is put next to its owner.'),
});

export type SummonsSettings = z.output<typeof settingsSchema>;
