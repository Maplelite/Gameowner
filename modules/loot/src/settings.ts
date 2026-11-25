import { z } from '@mmorpg/sdk';

const seconds = z.number().nonnegative().max(3600);
const rate = z.number().nonnegative().max(100);

/** loot settings, per game in core_module_settings. */
export const settingsSchema = z.object({
  /**
   * Owner, loot-ownership-pickup: whoever did the most damage, or their party, owns a
   * kill's drops for a few seconds, then anyone can take them.
   */
  ownerSeconds: seconds
    .default(5)
    .describe('Seconds only the top damage dealer (or their party) may pick up the drops.'),
  /** An item a player drops from the bag: theirs alone for this long (MapleStory: 0). */
  droppedOwnerSeconds: seconds
    .default(0)
    .describe('Seconds an item a player drops stays theirs alone.'),
  groundSeconds: seconds
    .min(1)
    .default(120)
    .describe('Seconds an item stays on the ground before it is gone.'),
  pickupRange: z
    .number()
    .positive()
    .max(512)
    .default(48)
    .describe('How near, in pixels, a player must stand to pick something up.'),
  spread: z
    .number()
    .nonnegative()
    .max(128)
    .default(20)
    .describe('Pixels between the drops of one kill.'),
  maxPerMap: z
    .number()
    .int()
    .positive()
    .max(10_000)
    .default(500)
    .describe('The most items on one map; past it the oldest goes.'),
  /** Design 7: server multipliers for events and testing. EXP's is characters' expRate. */
  dropRate: rate.default(1).describe('Server drop rate: every drop chance is multiplied by it.'),
  goldRate: rate.default(1).describe('Server gold rate: every gold drop is multiplied by it.'),
  /**
   * B5.7b: EXP from a monster far from the player's level shrinks: full within `free`
   * levels either way, then `percentPerLevel` less for each level past that, never below
   * `floorPercent`.
   */
  levelGap: z
    .object({
      enabled: z.boolean().default(true).describe('Whether the level gap cuts EXP.'),
      free: z
        .number()
        .int()
        .nonnegative()
        .max(1000)
        .default(5)
        .describe('Levels apart, either way, that still give full EXP.'),
      percentPerLevel: z
        .number()
        .nonnegative()
        .max(100)
        .default(10)
        .describe('Percent of the EXP lost for each level past that.'),
      floorPercent: z
        .number()
        .min(0)
        .max(100)
        .default(10)
        .describe('The least EXP, in percent, however far apart.'),
    })
    .prefault({}),
});

export type LootSettings = z.output<typeof settingsSchema>;
