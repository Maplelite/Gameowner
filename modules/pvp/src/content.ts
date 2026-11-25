import { defineContentType, ref, z, type ContentRow } from '@mmorpg/sdk';

/**
 * A map's PvP rule (B8.2; owner, 24 November): a map is a PvP map or it is not.
 * - safe: nobody attacks anyone (the villages, the tutorial island, and any map without a row).
 * - pvp: any player may attack any other; an attack turns the attacker's name pink, and killing a
 *   player who was not fighting turns it red.
 */
export const ZONE_RULES = ['safe', 'pvp'] as const;
export type ZoneRule = (typeof ZONE_RULES)[number];

/** Each map's PvP rule, under the map's edit lock; a map with no row is safe. */
export const pvpZones = defineContentType({
  id: 'pvp.zone',
  table: 'pvp_zones',
  key: 'map',
  schemaVersion: 3,
  migrations: {
    // Version 1's names: open and guarded were fights with colours, free was a fight without.
    1: (row) => ({
      ...row,
      rule:
        row.rule === 'open' || row.rule === 'guarded'
          ? 'normal'
          : row.rule === 'free'
            ? 'lawless'
            : row.rule,
    }),
    // Version 2's five faction rules become the map flag (owner, 24 November): safe stays safe,
    // every kind of fight becomes pvp, and the side a home belonged to goes.
    2: (row) => ({ map: row.map, rule: row.rule === 'safe' ? 'safe' : 'pvp' }),
  },
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    map: ref('core-world.map', z.number().int().positive().describe('The map this rule is for.')),
    rule: z
      .enum(ZONE_RULES)
      .default('safe')
      .describe(
        'Whether this is a PvP map. safe: nobody attacks anyone (a village, a town, the tutorial). ' +
          'pvp: any player may attack any other; attacking turns a name pink, and killing a player ' +
          'who was not fighting turns it red.',
      ),
  }),
});
export type ZoneRow = ContentRow<typeof pvpZones>;

/**
 * The honor ranks (B8.1b): each rank the honor it needs. A character holds the highest rank its
 * honor reaches and loses it when its honor falls. Each rank gives the badge id `honor.<id>`
 * beside the name; how it looks (a picture from the asset library, a short mark, a colour) is set
 * in Settings, players, Badges, under that id.
 */
export const honorRanks = defineContentType({
  id: 'pvp.honor_rank',
  table: 'pvp_honor_ranks',
  key: 'id',
  schemaVersion: 2,
  migrations: {
    // The faction side is dropped (owner, 24 November): one honor table for every player.
    1: (row) => ({ id: row.id, name: row.name, honor: row.honor }),
  },
  schema: z.object({
    id: z.number().int().positive(),
    name: z.string().max(60).default('').describe("The rank's name."),
    honor: z.number().int().min(0).describe('The honor needed to hold this rank.'),
  }),
});
export type HonorRankRow = ContentRow<typeof honorRanks>;
