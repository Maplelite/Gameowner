import { defineContentType, ref, z, type ContentRow } from '@mmorpg/sdk';

/**
 * A map's PvP zone (B8.2; the owner's rules of 16 November, docs/issues-own-game.md item 9):
 * - safe: nobody attacks anyone (the tutorial island, and any map without a rule).
 * - home: a side's own ground (its cities, villages, kingdoms, the first maps by its first city):
 *   its players attack the other side, with no colour change, and the other side cannot attack.
 * - normal: either side attacks the other, with the pink and red name rules.
 * - contested: either side attacks the other; the side that earned the most EXP there in the last
 *   4 hours controls it, its names never change colour there, and the other side's follow the rules.
 * - lawless: either side attacks the other, with no colour change.
 * Your own side is never attacked outside a duel, a guild war or the siege map.
 */
export const ZONE_RULES = ['safe', 'home', 'normal', 'contested', 'lawless'] as const;
export type ZoneRule = (typeof ZONE_RULES)[number];

/** Each map's PvP zone, under the map's edit lock; a map with no row is safe. */
export const pvpZones = defineContentType({
  id: 'pvp.zone',
  table: 'pvp_zones',
  key: 'map',
  schemaVersion: 2,
  migrations: {
    // Version 1's names: open and guarded are normal zones; free for all is lawless (now the
    // other side only, owner 16 November).
    1: (row) => ({
      ...row,
      rule:
        row.rule === 'open' || row.rule === 'guarded'
          ? 'normal'
          : row.rule === 'free'
            ? 'lawless'
            : row.rule,
    }),
  },
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    map: ref('core-world.map', z.number().int().positive().describe('The map this rule is for.')),
    rule: z
      .enum(ZONE_RULES)
      .default('safe')
      .describe(
        'Who may fight here. safe: nobody. home: the home of one side (its cities and first maps): ' +
          'its players attack the other side, who cannot attack back, and no name changes colour. ' +
          'normal: either side attacks the other; attacking turns a name pink, and killing someone ' +
          'who was not fighting turns it red. contested: either side attacks the other; the side ' +
          'that earned the most EXP here in the last 4 hours controls it, and its names never ' +
          'change colour here. lawless: either side attacks the other, and no name changes colour.',
      ),
    side: ref('factions.faction', z.number().int().positive())
      .nullable()
      .default(null)
      .describe('For home: the side whose home this map is.'),
  }),
});
export type ZoneRow = ContentRow<typeof pvpZones>;

/**
 * The honor ranks (B8.1b; owner, 8 November: "Can be turned on/off and each badge is editable
 * per faction"): each rank the honor it needs, for one side or for every side (no faction). A
 * character holds the highest rank its honor reaches and loses it when its honor falls. Each
 * rank gives the badge id `honor.<id>` beside the name; how it looks (a picture from the asset
 * library, a short mark, a colour) is set in Settings, players, Badges, under that id.
 */
export const honorRanks = defineContentType({
  id: 'pvp.honor_rank',
  table: 'pvp_honor_ranks',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    faction: ref('factions.faction', z.number().int().positive())
      .nullable()
      .default(null)
      .describe('The side this rank is for; empty for every side.'),
    name: z.string().max(60).default('').describe("The rank's name."),
    honor: z.number().int().min(0).describe('The honor needed to hold this rank.'),
  }),
});
export type HonorRankRow = ContentRow<typeof honorRanks>;
