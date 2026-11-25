import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/**
 * A side (design 2.13.1): its name, colour, emblem and capital. The engine supports any
 * number of sides; the sample game has two. The id is what a character stores.
 */
export const factionDefs = defineContentType({
  id: 'factions.faction',
  table: 'factions_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    /** String key of the side's name, shown on the name tag. */
    name: textKey().default(''),
    /** The name tag's colour, `#rrggbb`. */
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'a colour such as #3fb8a8')
      .default('#ffffff'),
    /** The key of the emblem art (a credited pack's picture); empty for none. */
    emblem: z.string().default(''),
    /** The capital: return scrolls and respawn go to this map's spawn point (owner, W6). */
    capital_map: ref('core-world.map', z.number().int().positive()).nullable().default(null),
  }),
});

export type FactionRow = z.output<typeof factionDefs.schema>;

/** The side number of land that belongs to every side (the Ashfen). */
export const SHARED = 0;

/**
 * A map or a portal marked by side (owner: a kingdom's maps refuse the other side, shared
 * land takes both). `side` is a side's id, or 0 for shared land. A marked place refuses
 * anyone who does not fit: another side's players, and players with no side yet. A place
 * with no mark is open to all (the island).
 */
export const factionMarks = defineContentType({
  id: 'factions.mark',
  table: 'factions_marks',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    kind: z.enum(['map', 'portal']),
    /** The map's or the portal's id. */
    target: z.number().int().positive(),
    /** A side's id, or 0 for shared land. */
    side: z.number().int().nonnegative().default(SHARED),
  }),
});

export type FactionMark = z.output<typeof factionMarks.schema>;
