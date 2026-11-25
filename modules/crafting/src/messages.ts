import { c, defineMessage, type CodecType } from '@mmorpg/sdk';

/** What the window needs to draw an item: its name (a string key), icon and the first look part. */
const itemView = c.object({
  id: c.u32,
  name: c.string,
  icon: c.string,
  part: c.string,
  kind: c.string,
  level: c.u16,
});

const professionView = c.object({
  id: c.u32,
  /** A string key. */
  name: c.string,
  icon: c.string,
  /** 0 crafting, 1 gathering. */
  kind: c.u8,
  level: c.u16,
  maxLevel: c.u16,
  /** Points toward the next level and the points it takes (0 at the top level). */
  xp: c.u32,
  next: c.u32,
});

/** Why a recipe cannot be made now, as an index into BLOCKS. */
export const BLOCKS = ['none', 'level', 'locked'] as const;

const recipeView = c.object({
  id: c.u32,
  /** A string key; empty: the product's name. */
  name: c.string,
  profession: c.u32,
  level: c.u16,
  product: c.u32,
  quantity: c.u32,
  grade: c.string,
  /** Each ingredient with how many the player holds. */
  ingredients: c.array(c.object({ item: c.u32, need: c.u32, have: c.u32 })),
  gold: c.f64,
  craftMs: c.u32,
  success: c.u8,
  /** Index in BLOCKS. */
  block: c.u8,
  lockedText: c.string,
});

/**
 * A piece of gear in the bag as the Take apart tab shows it: where it lies, whether a table
 * covers it, the fee and what the table may give back, and whether breaking it asks twice
 * (upgrades, or a grade at or above the `confirmFromRank` setting).
 */
const gearView = c.object({
  tab: c.string,
  slot: c.u16,
  item: c.u32,
  grade: c.string,
  upgrades: c.u16,
  hasTable: c.bool,
  gold: c.f64,
  risky: c.bool,
  results: c.array(c.object({ item: c.u32, min: c.u32, max: c.u32, chance: c.u8 })),
});

export type CraftItemView = CodecType<typeof itemView>;
export type CraftProfessionView = CodecType<typeof professionView>;
export type CraftRecipeView = CodecType<typeof recipeView>;
export type CraftGearView = CodecType<typeof gearView>;

/**
 * The crafting window, sent when it opens and again after every craft and disassembly (and
 * when it closes, with `open` false): the professions with this player's levels, the
 * recipes of the crafter's profession (every crafting one for a crafter with none) with
 * what the player holds of each ingredient, whether the crafter takes gear apart, and gold.
 */
export const windowMessage = defineMessage(
  'crafting.window',
  c.object({
    open: c.bool,
    /** The crafter's profession; 0: all of them. */
    profession: c.u32,
    gold: c.f64,
    disassemble: c.bool,
    professions: c.array(professionView),
    recipes: c.array(recipeView),
    defs: c.array(itemView),
    /** The gear in the bag with its table's fee and results (empty when nothing is taken apart). */
    gear: c.array(gearView),
  }),
  { direction: 'server' },
);

/**
 * The player's level in every profession, sent on entering the world and after every gain,
 * for the HUD: gatherers see theirs without a crafter's window.
 */
export const levelsMessage = defineMessage(
  'crafting.levels',
  c.object({ professions: c.array(professionView) }),
  { direction: 'server' },
);

/** What was done, as an index into DONE_KINDS. */
export const DONE_KINDS = ['crafted', 'failed', 'gathered', 'disassembled', 'repeated'] as const;
export type DoneKind = (typeof DONE_KINDS)[number];

export const doneMessage = defineMessage(
  'crafting.done',
  c.object({
    request: c.string,
    /** Index in DONE_KINDS. */
    kind: c.u8,
    /** The recipe, the node or the gear's item. */
    subject: c.u32,
    /** What came of it. */
    results: c.array(c.object({ item: c.u32, quantity: c.u32 })),
    gold: c.f64,
    /** The profession that gained, and its new level when it went up (else 0). */
    profession: c.u32,
    levelUp: c.u16,
  }),
  { direction: 'server' },
);

/** A request the server refused: its id, a string key (`crafting.error.*`) and the parameters. */
export const refusedMessage = defineMessage(
  'crafting.refused',
  c.object({
    request: c.string,
    messageKey: c.string,
    params: c.array(c.object({ key: c.string, value: c.string })),
  }),
  { direction: 'server' },
);

/**
 * Work that takes time (a craft with a timer, a gather): what, for how long and since when
 * on the server's clock in milliseconds from the start. `active` false: it ended or stopped.
 */
export const progressMessage = defineMessage(
  'crafting.progress',
  c.object({
    active: c.bool,
    /** 0 craft, 1 gather. */
    kind: c.u8,
    subject: c.u32,
    durationMs: c.u32,
  }),
  { direction: 'server' },
);

/** The gathering nodes on the player's map and whether each has something to give now. */
export const nodesMessage = defineMessage(
  'crafting.nodes',
  c.object({
    nodes: c.array(
      c.object({
        /** The placement. */
        id: c.u32,
        node: c.u32,
        /** A string key. */
        name: c.string,
        x: c.f64,
        y: c.f64,
        radius: c.f64,
        /** The item it gives, for its icon. */
        item: c.u32,
        icon: c.string,
        profession: c.u32,
        level: c.u16,
        ready: c.bool,
      }),
    ),
  }),
  { direction: 'server' },
);

const OPS = { direction: 'client' as const, rateLimit: { perSecond: 10, burst: 20 } };

// Every request carries a request id: the same id twice applies once.
export const craftMessage = defineMessage(
  'crafting.craft',
  c.object({ request: c.string, recipe: c.u32 }),
  OPS,
);

/** Gathers the node placement `placement` the player stands by. */
export const gatherMessage = defineMessage(
  'crafting.gather',
  c.object({ request: c.string, placement: c.u32 }),
  OPS,
);

/** Takes apart the gear at (tab, slot) of the bag. */
export const disassembleMessage = defineMessage(
  'crafting.disassemble',
  c.object({ request: c.string, tab: c.string, slot: c.u16 }),
  OPS,
);

/** Stops the craft or gather in progress. */
export const cancelMessage = defineMessage('crafting.cancel', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 4, burst: 8 },
});

export const refreshMessage = defineMessage('crafting.refresh', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});

export const closeMessage = defineMessage('crafting.close', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 2, burst: 4 },
});
