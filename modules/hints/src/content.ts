import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/**
 * When a hint shows (B9.0): the first time the character enters the world, reaches a map,
 * levels up, picks something up from the ground, or wears something.
 */
export const TRIGGERS = ['enter', 'map', 'level', 'pickup', 'equip'] as const;
export type Trigger = (typeof TRIGGERS)[number];

/**
 * A first-time hint (B9.0): a short text (a string key) a player sees once, the first time
 * its trigger happens. `map` is the map a `map` hint is for; `level` the level a `level`
 * hint waits for (null: the first level-up). Hints of one trigger show in `sort_order`.
 */
export const hintDefs = defineContentType({
  id: 'hints.hint',
  table: 'hints_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    /** String key of the text. */
    text: textKey(),
    /** What shows it (`TRIGGERS`). */
    shows_on: z.enum(TRIGGERS).default('enter'),
    map: ref('core-world.map', z.number().int().positive()).nullable().default(null),
    level: z.number().int().positive().nullable().default(null),
    sort_order: z.number().int().default(0),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.shows_on === 'map' && r.map === null) ctx.error('a map hint needs its map', key);
      if (r.shows_on !== 'map' && r.map !== null) ctx.warning('only a map hint uses map', key);
      if (r.shows_on !== 'level' && r.level !== null) {
        ctx.warning('only a level hint uses level', key);
      }
    }
  },
});

export type HintDef = z.output<typeof hintDefs.schema>;
