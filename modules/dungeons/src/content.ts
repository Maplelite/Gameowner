import { conditionNodeSchema, defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/** How an entry limit counts and how often it resets (owner: only cleared runs count weekly). */
export const LIMIT_PERIODS = ['none', 'day', 'week'] as const;
export const LIMIT_COUNTS = ['entries', 'clears'] as const;

const stack = z.object({
  item: ref('items.item', z.number().int().positive()),
  quantity: z.number().int().positive().max(9999).default(1),
});

/** The chest every player of a cleared run opens once. */
export const chest = z.object({
  gold: z.number().int().nonnegative().max(2_000_000_000).default(0),
  exp: z.number().int().nonnegative().max(2_000_000_000).default(0),
  items: z.array(stack).max(20).default([]),
  /** Effects of the registry, run for each player after the rest (a token, a title). */
  effects: z
    .array(z.object({ type: z.string().min(1), params: z.unknown().optional() }))
    .max(10)
    .default([]),
});
export type ChestRow = z.output<typeof chest>;

/**
 * How often a character may enter (design 2.23: "daily or weekly entry limit"). `entries`
 * counts every run the character started or joined in the period; `clears` only runs that
 * were cleared (owner, dungeons-entry-and-boss-lives: "the weekly limit counts only cleared
 * runs"). The period starts at the reset clock's last daily or weekly reset.
 */
export const entryLimit = z.object({
  period: z.enum(LIMIT_PERIODS).default('none'),
  count: z.number().int().positive().max(1000).default(1),
  counts: z.enum(LIMIT_COUNTS).default('entries'),
});
export type EntryLimitRow = z.output<typeof entryLimit>;

/**
 * A dungeon (design 2.23): an instance map a core-world portal leads into. Entering makes a
 * copy of the map for the entering party, or for the player alone, and a party member who
 * enters later joins the party's copy. The run ends when its boss dies (or an event clears
 * it), when the time is up, or when nobody has been inside for `grace_s`.
 */
export const dungeonDefs = defineContentType({
  id: 'dungeons.dungeon',
  table: 'dungeons_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    /** The template map (an instance map): a portal that targets it is the dungeon's door. */
    map: ref('core-world.map', z.number().int().positive()),
    /** Levels allowed to enter; 0 for no limit on that side. */
    min_level: z.number().int().nonnegative().default(0),
    max_level: z.number().int().nonnegative().default(0),
    /** A party is needed (parties on): a lone player is refused. */
    party_required: z.boolean().default(false),
    /** A party of at least this many may start a run; at most `max_party` are in a run. */
    min_party: z.number().int().min(1).max(30).default(1),
    max_party: z.number().int().min(1).max(30).default(4),
    /** Any condition of the registry (a quest done, a season); null for none. */
    entry_if: conditionNodeSchema.nullable().default(null),
    /** Seconds on the clock from the start; 0 for none. */
    time_limit_s: z.number().int().nonnegative().default(3600),
    entry_limit: entryLimit.prefault({}),
    /**
     * Seconds a member may be out of the copy (a dropped signal, a walk to town) and still
     * come back to it, and seconds the copy stays open with nobody inside.
     */
    grace_s: z.number().int().nonnegative().default(300),
    /** Seconds the copy stays open after a clear, to loot and leave; then everyone is sent out. */
    linger_s: z.number().int().nonnegative().default(60),
    /** The boss: the run is cleared when this monster dies in the copy; 0 for an event to clear it. */
    boss: ref('mobs.mob', z.number().int().nonnegative()).default(0),
    /**
     * Where a run sends players when it ends and where a player saved in a closed copy wakes:
     * a field map and point. With no map, the template map's `return_map` spawn.
     */
    exit_map: ref('core-world.map', z.number().int().nonnegative()).default(0),
    exit_x: z.number().nonnegative().default(0),
    exit_y: z.number().nonnegative().default(0),
    rewards: chest.prefault({}),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.min_party > r.max_party) ctx.error('min_party is above max_party', key);
      if (r.max_level > 0 && r.min_level > r.max_level)
        ctx.error('min_level is above max_level', key);
      if (r.party_required && r.min_party < 2) {
        ctx.warning('a party is required but min_party is 1: a party of one counts', key);
      }
    }
    const maps = new Map<number, number>();
    for (const r of rows) {
      const other = maps.get(r.map);
      if (other !== undefined) ctx.error(`map ${r.map} is already dungeon ${other}`, String(r.id));
      maps.set(r.map, r.id);
    }
  },
});

export type DungeonRow = z.output<typeof dungeonDefs.schema>;
