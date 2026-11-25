import { z } from '@mmorpg/sdk';

/** mobs settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * Monster decisions per second (design 2.24.2): 5 by default, each monster on its own
   * tick of the cycle so they do not all decide at once. Walking and attacks run every tick.
   */
  aiHz: z
    .number()
    .min(1)
    .max(20)
    .default(5)
    .describe('How many times a second each monster decides what to do.'),
  /** How long a dead monster stays on the map before it goes, in milliseconds. */
  corpseMs: z
    .number()
    .int()
    .nonnegative()
    .default(1000)
    .describe('How long a dead monster stays on the map, in milliseconds.'),
  /**
   * A monster that does not move on for this long, or goes round for four times as long
   * without getting nearer its goal, is stuck: it tries the other way round once, then
   * gives up (a chase ends, a walk home puts it home).
   */
  stuckMs: z
    .number()
    .int()
    .positive()
    .default(3000)
    .describe(
      'Milliseconds a monster may stand blocked before it is stuck (four times that going round).',
    ),
  /**
   * A target a monster gave up chasing because it could not reach it (a box, a plateau) is
   * passed by for this long while it stays where it stood; hitting the monster still counts.
   */
  unreachableMs: z
    .number()
    .int()
    .nonnegative()
    .default(30_000)
    .describe(
      'Milliseconds a monster ignores a player it could not reach, while that player stays put.',
    ),
  /** A monster walking home that is not there after this long is put there. */
  returnMs: z
    .number()
    .int()
    .positive()
    .default(10_000)
    .describe('Milliseconds a monster may walk home before it is put there.'),
  /** How long a fleeing monster runs before it turns to fight again. */
  fleeMs: z
    .number()
    .int()
    .positive()
    .default(3000)
    .describe('Milliseconds a fleeing monster runs before it fights again.'),
  /** How often a boss's HP bar is sent (B8.4), and how near a player must be to see it. */
  bossBarMs: z
    .number()
    .int()
    .positive()
    .default(250)
    .describe('Milliseconds between a boss HP bar update to the players near it.'),
  bossBarRange: z
    .number()
    .positive()
    .default(960)
    .describe('Pixels: players within this distance of a boss in a fight see its HP bar.'),
  /** Random points tried for each monster a spawner places. */
  spawnTries: z
    .number()
    .int()
    .positive()
    .max(64)
    .default(16)
    .describe('Random points tried to place each monster a spawner makes.'),
});

export type MobsSettings = z.output<typeof settingsSchema>;
