import { z } from '@mmorpg/sdk';

/** pvp settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  enabled: z
    .boolean()
    .default(true)
    .describe(
      "Players can fight each other where a map's PvP rule allows it. Off: no player can attack " +
        'another anywhere, whatever the maps say (the Characters relations setting decides, ' +
        'friendly by default). On, the Characters playerPlayer relation no longer applies between ' +
        "two players on one map: the map's rule decides, and a map with no rule is safe.",
    ),
  contestHours: z
    .number()
    .int()
    .min(1)
    .max(48)
    .default(4)
    .describe(
      'How often a contested map changes hands: the side whose players earned the most EXP there ' +
        'in that time takes control (a tie or no EXP keeps the controller).',
    ),
  contestBonusPercent: z
    .number()
    .int()
    .min(0)
    .max(500)
    .default(10)
    .describe(
      'Extra monster EXP, in percent, for the side that controls a contested map while its ' +
        'players are on it (owner, 18 November: both sides earn EXP there, the owner side more).',
    ),
  bossHonor: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .default(50)
    .describe('Honor each player who helped kill a boss earns, when the boss sets none.'),
  miniBossHonor: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .default(10)
    .describe('Honor each player who helped kill a mini-boss earns, when it sets none.'),
  pvpDeathExpPercent: z
    .number()
    .min(0)
    .max(100)
    .default(0)
    .describe(
      'A death to another player in PvP land costs this percent of the usual death EXP loss ' +
        '(Characters, deathExpLossPercent). 0: no EXP is lost to a player.',
    ),
  redDeathExpPercent: z
    .number()
    .min(0)
    .max(100)
    .default(100)
    .describe(
      'An outlaw penalty: a red name killed by another player loses this percent of the usual ' +
        'death EXP loss instead (100: as a death to a monster).',
    ),
  warnOnEnter: z
    .boolean()
    .default(true)
    .describe('Tell a player in chat when they walk or travel into PvP land, and out of it.'),
  honorPerKill: z
    .number()
    .int()
    .min(0)
    .max(100000)
    .default(10)
    .describe(
      'Honor a kill gives at full share (the victim up to 10 levels lower; less from 11 lower, ' +
        'none from 16 lower).',
    ),
  honorLossPercent: z
    .number()
    .min(0)
    .max(1000)
    .default(100)
    .describe('The victim loses this percent of the honor the killer gains.'),
  redHonorLossPercent: z
    .number()
    .min(0)
    .max(1000)
    .default(200)
    .describe('A red-named victim loses this percent of the honor the killer gains instead.'),
});
export type PvpSettings = z.infer<typeof settingsSchema>;
