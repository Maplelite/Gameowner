import { conditionNodeSchema, defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/** What a step can ask of the player. */
export const OBJECTIVE_KINDS = [
  'talk',
  'kill',
  'collect',
  'region',
  'use',
  'event',
  'escort',
  'buy',
  'sell',
] as const;
export type ObjectiveKind = (typeof OBJECTIVE_KINDS)[number];

/** How often a quest can be done: once, again at once, or again after the daily or weekly reset. */
export const REPEATS = ['once', 'repeatable', 'daily', 'weekly'] as const;
export type Repeat = (typeof REPEATS)[number];

const stack = z.object({
  item: ref('items.item', z.number().int().positive()),
  quantity: z.number().int().positive().max(10_000).default(1),
});

/**
 * Where the pointer arrow aims for an objective that has no NPC to walk to (a kill, a
 * region, an item to find): a spot on a map, in pixels.
 */
const point = z.object({
  map: ref('core-world.map', z.number().int().positive()),
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
});

/**
 * One thing to do. Which fields count depends on `kind`: `talk` needs `npc`, `kill` a `mob`
 * and a `count`, `collect` an `item` and a `count` (counted from the bag, so it follows
 * what the player holds), `region` a `region` (a map region's id, and optionally its `map`), `use` an `item` and a
 * `count`, and `event` a `key` that the commands `quests.advance` name. An `escort` (B7.1b)
 * needs an `npc` with an Escort section and a `point` (the goal, on a map) with its `radius`: the
 * NPC appears beside the player when the step starts, and the objective is done when it reaches
 * the goal alive; if it dies or is left behind the quest fails.
 */
export const objective = z.object({
  kind: z.enum(OBJECTIVE_KINDS),
  /** The line the log shows for it; empty: the log writes it from the kind. */
  text: textKey().default(''),
  npc: ref('npcs.npc', z.number().int().positive()).nullable().default(null),
  mob: ref('mobs.mob', z.number().int().positive()).nullable().default(null),
  item: ref('items.item', z.number().int().positive()).nullable().default(null),
  region: z.string().max(64).default(''),
  /** A `region` objective only counts on this map; null: any map with a region of that id. */
  map: ref('core-world.map', z.number().int().positive()).nullable().default(null),
  key: z.string().max(64).default(''),
  count: z.number().int().positive().max(100_000).default(1),
  /** A `collect` objective's items are taken when the quest is handed in (default). */
  take: z.boolean().default(true),
  point: point.nullable().default(null),
  /** An `escort` objective: how near the goal, in pixels, the NPC must get. */
  radius: z.number().positive().max(2048).default(64),
});
export type ObjectiveRow = z.output<typeof objective>;

/** Steps run in order; the objectives of one step are done together, in any order. */
export const step = z.object({
  text: textKey().default(''),
  objectives: z.array(objective).min(1).max(8),
});
export type StepRow = z.output<typeof step>;

/** What a player must be, hold or have done before the quest is offered. */
export const prerequisites = z.object({
  min_level: z.number().int().nonnegative().default(0),
  /** 0: no top level. */
  max_level: z.number().int().nonnegative().default(0),
  /** Quests that must be done (at least once). */
  quests: z.array(ref('quests.quest', z.number().int().positive())).default([]),
  /** Any of these jobs, or a job that branches from one. */
  jobs: z.array(ref('classes.job', z.number().int().nonnegative())).default([]),
  /** Carried in the bag (it stays; the quest asks for it with a `collect` objective). */
  item: stack.nullable().default(null),
  /** An events switch that must be on (for the player, or the server's). */
  switch: ref('events.switch', z.number().int().positive()).nullable().default(null),
  /** Any other condition of the registry (a faction, a season, a title). */
  when: conditionNodeSchema.nullable().default(null),
});
export type PrerequisitesRow = z.output<typeof prerequisites>;

/**
 * What handing the quest in gives. The items go in the bag, or by mail when it is full;
 * `choices` lists items of which the player takes one; `effects` run after the rest
 * (effect types a module registers: `classes.set-job` changes the job).
 */
export const rewards = z.object({
  exp: z.number().int().nonnegative().max(2_000_000_000).default(0),
  gold: z.number().int().nonnegative().max(2_000_000_000).default(0),
  items: z.array(stack).max(20).default([]),
  choices: z.array(stack).max(10).default([]),
  effects: z
    .array(z.object({ type: z.string().min(1), params: z.unknown().optional() }))
    .max(10)
    .default([]),
});
export type RewardsRow = z.output<typeof rewards>;

/**
 * A quest (design 2.12.4, the design's `quests_defs`, `quests_objectives` and
 * `quests_rewards` in one row): who offers it and takes it back, what must be true to take
 * it, its steps, its rewards and how often it can be done. Texts are string keys.
 */
export const questDefs = defineContentType({
  id: 'quests.quest',
  table: 'quests_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    /** The story and the instruction, shown in the log and when it is offered. */
    summary: textKey().default(''),
    /** The level it is meant for; the log shows it. */
    level: z.number().int().nonnegative().default(0),
    /** A heading in the log: `main`, `side`, `daily`. */
    heading: z.string().max(32).default(''),
    /** The NPC that offers it (its `quests` role); null: only an event or a command starts it. */
    giver: ref('npcs.npc', z.number().int().positive()).nullable().default(null),
    /** The NPC it is handed in to; null: it completes by itself when the last step is done. */
    turn_in: ref('npcs.npc', z.number().int().positive()).nullable().default(null),
    prerequisites: prerequisites.prefault({}),
    /** Items given when the quest starts (a letter to carry). */
    start_items: z.array(stack).max(10).default([]),
    steps: z.array(step).max(20).default([]),
    /** Items taken away when the quest ends, whichever way (done, given up or failed). */
    quest_items: z.array(ref('items.item', z.number().int().positive())).max(20).default([]),
    rewards: rewards.prefault({}),
    repeat: z.enum(REPEATS).default('once'),
    abandonable: z.boolean().default(true),
    /** Kills count for the party members near the killer, not only the killer. */
    party_share: z.boolean().default(false),
  }),
});

export type QuestRow = z.output<typeof questDefs.schema>;
