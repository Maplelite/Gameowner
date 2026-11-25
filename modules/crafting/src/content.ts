import { conditionNodeSchema, defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/** What a profession is: crafters make things from recipes, gatherers work nodes on maps. */
export const PROFESSION_KINDS = ['crafting', 'gathering'] as const;

/** A map position in pixels. */
const px = z.number().int().nonnegative();

/**
 * Professions (design 2.14). A character has a level in each, from 1 up to `max_level`. Uses
 * (a craft or a gather, each worth the recipe's or node's `xp`) fill the level bar: going
 * from level n to n + 1 takes n x `xp_per_level` points, or the entry of `xp_table` when it has one. A crafting profession owns recipes;
 * a gathering profession owns nodes.
 */
export const professions = defineContentType({
  id: 'crafting.profession',
  table: 'crafting_professions',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    /** An icon in the asset library; empty for none. */
    icon: z.string().default(''),
    kind: z.enum(PROFESSION_KINDS).default('crafting'),
    max_level: z.number().int().min(1).max(100).default(10),
    xp_per_level: z.number().int().min(1).max(100_000).default(10),
    /**
     * The points to go from level n to n + 1 as a list (entry n - 1 is that cost), for a
     * curve of the designer's own. A level past the list's end, or an empty list, costs
     * n x `xp_per_level`.
     */
    xp_table: z.array(z.number().int().min(1).max(1_000_000)).max(100).default([]),
  }),
});

/** The points it takes to go from `level` to the next in a profession. */
export function pointsFor(p: { xp_per_level: number; xp_table: number[] }, level: number): number {
  return p.xp_table[level - 1] ?? level * p.xp_per_level;
}

/** One ingredient: an item and how many. */
export const ingredient = z.object({
  item: ref('items.item', z.number().int().positive()),
  quantity: z.number().int().positive().max(1000).default(1),
});

/**
 * A recipe (design 2.14, `crafting_recipes` with its materials): the product, the
 * ingredients and gold it takes, the profession level and any other condition (a level, a
 * job) it asks for, how long a craft takes, the chance it works and, when it fails, the share
 * of the ingredients that is lost. Gear products roll their stats as any item is made.
 */
export const recipes = defineContentType({
  id: 'crafting.recipe',
  table: 'crafting_recipes',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    /** What the list shows; empty: the product's name. */
    name: textKey().default(''),
    profession: ref('crafting.profession', z.number().int().positive()),
    /** The profession level needed. */
    level: z.number().int().min(1).max(100).default(1),
    product: ref('items.item', z.number().int().positive()),
    quantity: z.number().int().positive().max(10_000).default(1),
    /** Empty: gear rolls its grade like a drop; else every one made has this grade. */
    grade: ref('items.grade', z.string()).default(''),
    ingredients: z.array(ingredient).max(12).default([]),
    gold: z.number().int().nonnegative().max(2_000_000_000).default(0),
    /** Any other condition (a character level, a job, a faction rank). */
    conditions: conditionNodeSchema.nullable().default(null),
    /** What a player who fails the conditions reads. */
    locked_text: textKey().default(''),
    /** How long a craft takes, in milliseconds; 0 is at once. */
    craft_ms: z.number().int().min(0).max(600_000).default(0),
    /** The chance a craft works, in percent. */
    success_percent: z.number().int().min(1).max(100).default(100),
    /** On a failure, the share of each ingredient lost (rounded up); the gold is spent. */
    loss_percent: z.number().int().min(0).max(100).default(50),
    /** Profession points a craft is worth (a failure earns none). */
    xp: z.number().int().min(0).max(10_000).default(1),
    sort: z.number().int().default(0),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.ingredients.length === 0) ctx.warning('it needs no ingredients', key);
      const seen = new Set<number>();
      for (const i of r.ingredients) {
        if (seen.has(i.item)) ctx.error(`ingredients: item ${i.item} is listed twice`, key);
        seen.add(i.item);
        if (i.item === r.product) ctx.error('an ingredient is the product itself', key);
      }
      if (r.conditions && !r.locked_text) {
        ctx.warning('it has conditions but no locked_text: a player sees no reason', key);
      }
    }
  },
});

/**
 * A kind of gathering node (herbs, ores). Gathering needs the `profession` (a gathering one)
 * at `level`, takes `gather_ms`, gives between `min_amount` and `max_amount` of the item and
 * leaves the node empty for `respawn_seconds`. One player works a node at a time.
 */
export const nodes = defineContentType({
  id: 'crafting.node',
  table: 'crafting_nodes',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    profession: ref('crafting.profession', z.number().int().positive()),
    /** The profession level needed. */
    level: z.number().int().min(1).max(100).default(1),
    item: ref('items.item', z.number().int().positive()),
    min_amount: z.number().int().positive().max(1000).default(1),
    max_amount: z.number().int().positive().max(1000).default(1),
    gather_ms: z.number().int().min(0).max(600_000).default(1500),
    respawn_seconds: z.number().int().min(1).max(604_800).default(60),
    /** Profession points a gather is worth. */
    xp: z.number().int().min(0).max(10_000).default(1),
    /** Any other condition to gather here (a quest done). */
    conditions: conditionNodeSchema.nullable().default(null),
    locked_text: textKey().default(''),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.max_amount < r.min_amount) ctx.error('max_amount is below min_amount', String(r.id));
    }
  },
});

/**
 * Where a node stands (like an NPC's placement): its map, its spot in map pixels and how
 * near a player must come to gather it (the context button shows within the radius).
 */
export const placements = defineContentType({
  id: 'crafting.placement',
  table: 'crafting_placements',
  key: 'id',
  schemaVersion: 1,
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    id: z.number().int().positive(),
    node: ref('crafting.node', z.number().int().positive()),
    map: ref('core-world.map', z.number().int().positive()),
    x: px.default(0),
    y: px.default(0),
    radius: z.number().int().min(8).max(512).default(40),
  }),
});

/** One thing a disassembly may give: an item, how many and the chance, in percent. */
export const disassemblyResult = z.object({
  item: ref('items.item', z.number().int().positive()),
  min: z.number().int().positive().max(1000).default(1),
  max: z.number().int().positive().max(1000).default(1),
  chance: z.number().int().min(1).max(100).default(100),
});

/**
 * A disassembly table (design 2.14): breaking down gear gives back what the table says. It
 * names one item, or any gear of a grade in a level range (an empty grade is any); a table
 * for one item beats a general one, and a grade beats none. Each result is rolled on its own.
 */
export const disassembly = defineContentType({
  id: 'crafting.disassembly',
  table: 'crafting_disassembly',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    /** One item this table is for; 0: it is for gear by grade and level. */
    item: ref('items.item', z.number().int().nonnegative()).default(0),
    grade: ref('items.grade', z.string()).default(''),
    min_level: z.number().int().nonnegative().default(0),
    max_level: z.number().int().nonnegative().default(999),
    /** The fee in gold. */
    gold: z.number().int().nonnegative().max(2_000_000_000).default(0),
    results: z.array(disassemblyResult).max(12).default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      if (r.results.length === 0) ctx.warning('it gives nothing back', key);
      if (r.max_level < r.min_level) ctx.error('max_level is below min_level', key);
      for (const g of r.results) {
        if (g.max < g.min) ctx.error(`results: item ${g.item} has max below min`, key);
      }
    }
  },
});

export type ProfessionRow = z.output<typeof professions.schema>;
export type RecipeRow = z.output<typeof recipes.schema>;
export type NodeRow = z.output<typeof nodes.schema>;
export type PlacementRow = z.output<typeof placements.schema>;
export type DisassemblyRow = z.output<typeof disassembly.schema>;
