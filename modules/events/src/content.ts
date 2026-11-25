import { conditionNodeSchema, defineContentType, parseMobLook, ref, textKey, z } from '@mmorpg/sdk';
import { PRIORITIES, TRIGGERS } from './kinds.js';

/** The four self switches of an event (design 2.11.1): chests, doors, one-time scenes. */
export const SELF_SWITCHES = ['A', 'B', 'C', 'D'] as const;
export type SelfSwitch = (typeof SELF_SWITCHES)[number];

export { PRIORITIES, TRIGGERS, type Priority, type Trigger } from './kinds.js';

/** Who a switch's or variable's value belongs to (design 2.11.2). */
export const SCOPES = ['player', 'global'] as const;
export type Scope = (typeof SCOPES)[number];

const px = z.number().nonnegative();

/**
 * One command of a list: a command name and its parameters. events' own commands
 * (`events.*`) and those other modules register with it run on the interpreter; any other
 * name is a kernel command marked for scripts (design 2.11.4, Review D10). Checked at publish
 * against the command's parameter schema.
 */
export const commandSchema = z.object({
  command: z.string().min(1).max(128),
  params: z.record(z.string(), z.unknown()).prefault({}),
  /**
   * How deep it sits in branches, loops and choices (RPG Maker's indent): the commands of a
   * branch have one more than the command that opens it. Missing: 0.
   */
  indent: z.number().int().min(0).max(32).optional(),
});

export type Command = z.output<typeof commandSchema>;

const commandList = z.array(commandSchema).max(1000).default([]);

/** A string key looks like `events.text.7.1`: dotted, lowercase, no spaces. Plain text does not. */
const KEY = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/;

/**
 * The string keys a command list names in its dialogue (B6.9b): the pages, choices, question
 * and speaker name of the message commands, where a designer wrote a key and not plain text.
 * The Text panel lists them and publish checks they have text.
 */
export function commandTextKeys(commands: readonly Command[]): string[] {
  const out: string[] = [];
  const take = (v: unknown) => {
    if (typeof v === 'string' && KEY.test(v)) out.push(v);
  };
  for (const c of commands) {
    if (!c.command.startsWith('events.')) continue;
    for (const field of ['pages', 'choices'] as const) {
      const v = c.params[field];
      if (Array.isArray(v)) v.forEach(take);
    }
    take(c.params.text);
    take(c.params.name);
  }
  return [...new Set(out)];
}

/**
 * An event placed on a map (design 2.11.1, the design's `events_map_events`): where it
 * stands, how big its square is, its name for the context button, and who its self switches
 * belong to. What it looks like and does is on its pages (`events.page`).
 */
export const mapEvents = defineContentType({
  id: 'events.event',
  table: 'events_map_events',
  key: 'id',
  schemaVersion: 1,
  lease: (r) => `map:${r.map}`,
  schema: z.object({
    id: z.number().int().positive(),
    /** Shown on the context button ("Check Chest"); empty for a plain "Check". */
    name: textKey().default(''),
    map: ref('core-world.map', z.number().int().positive()),
    /** The middle of its square, in map pixels (an object's foot is drawn here). */
    x: px.default(0),
    y: px.default(0),
    /**
     * Its square on the ground, in pixels: a solid page blocks it, a touch page starts when a
     * player steps into it (or against it, when solid), and the action key reaches it from
     * `range` pixels outside it.
     */
    size: z.number().positive().max(512).default(32),
    /**
     * Who its self switches A to D belong to: each player (a chest each player opens once)
     * or everyone (a gate opened for the whole server).
     */
    self_scope: z.enum(SCOPES).default('player'),
  }),
});

export type MapEventRow = z.output<typeof mapEvents.schema>;

/**
 * What a page needs to be active (RPG Maker's page conditions). Everything set must hold;
 * nothing set always holds.
 */
const conditionsSchema = z
  .object({
    /** A switch that must be on. */
    switch: ref('events.switch', z.number().int().positive()).nullable().default(null),
    /** A second switch that must be on too. */
    switch2: ref('events.switch', z.number().int().positive()).nullable().default(null),
    /** A variable that must be at least `variable_min`. */
    variable: ref('events.variable', z.number().int().positive()).nullable().default(null),
    variable_min: z.number().int().default(0),
    /** One of the event's own switches that must be on. */
    self_switch: z.enum(SELF_SWITCHES).nullable().default(null),
    /** An item the player must carry (inventory's `inventory.has`). */
    item: ref('items.item', z.number().int().positive()).nullable().default(null),
    /**
     * Any condition other modules register (design 2.12.5: quests add quest state), checked
     * for the player.
     */
    when: conditionNodeSchema.nullable().default(null),
  })
  .prefault({});

export type PageConditions = z.output<typeof conditionsSchema>;

/**
 * One page of an event (design 2.11.1, the design's `events_pages`): its conditions, look,
 * collision, priority, trigger and command list. The active page is the highest-numbered
 * one whose conditions hold, for each player apart: a chest opened by one player stays shut
 * for another.
 */
export const eventPages = defineContentType({
  id: 'events.page',
  table: 'events_pages',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    event: ref('events.event', z.number().int().positive()),
    /** Its number: the highest-numbered page whose conditions hold is active. */
    page: z.number().int().min(1).max(99).default(1),
    conditions: conditionsSchema,
    /**
     * What it looks like: `object:<set>/<object>` for an object of an object set (an LPC
     * chest, a door), a sprite written as an NPC's (`sheet:<name>` or paper-doll layers), or
     * empty for nothing at all (a hidden trigger).
     */
    look: z.string().default(''),
    /** Blocks the players it is active for, as a wall does. */
    solid: z.boolean().default(false),
    priority: z.enum(PRIORITIES).default('same'),
    trigger: z.enum(TRIGGERS).default('action'),
    /**
     * Autorun and parallel pages: run once for the map (everyone's switches only), or for
     * each player on it for whom the page is active.
     */
    runs_for: z.enum(['map', 'player']).default('player'),
    /** How far outside its square the action key reaches, in pixels; 0 for the game's `actRange`. */
    range: px.max(2048).default(0),
    commands: commandList,
  }),
  textKeys: (r) => commandTextKeys(r.commands),
});

export type PageRow = z.output<typeof eventPages.schema>;

/**
 * A command list not tied to a map (design 2.11.1, the design's `events_common`): an NPC
 * names one to run when talked to; B6.9 calls them from other lists and starts them on a
 * switch.
 */
export const commonEvents = defineContentType({
  id: 'events.common',
  table: 'events_common',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    /** For the editor's lists. */
    name: z.string().default(''),
    commands: commandList,
  }),
  textKeys: (r) => commandTextKeys(r.commands),
});

export type CommonEventRow = z.output<typeof commonEvents.schema>;

/** A named on/off flag (design 2.11.2, the design's `events_switch_defs`); off to start. */
export const switchDefs = defineContentType({
  id: 'events.switch',
  table: 'events_switch_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: z.string().default(''),
    /** Each player's own (a quest flag), or one for the whole server (a festival). */
    scope: z.enum(SCOPES).default('player'),
  }),
});

export type SwitchDefRow = z.output<typeof switchDefs.schema>;

/** A named whole number (design 2.11.2, the design's `events_variable_defs`). */
export const variableDefs = defineContentType({
  id: 'events.variable',
  table: 'events_variable_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: z.string().default(''),
    scope: z.enum(SCOPES).default('player'),
    /** Its value until something sets it. */
    initial: z.number().int().default(0),
  }),
});

export type VariableDefRow = z.output<typeof variableDefs.schema>;

/** A page's look, read: an object of an object set, a sprite (an NPC's format) or nothing. */
export type EventLook =
  | { kind: 'none' }
  | { kind: 'object'; set: string; object: string }
  | { kind: 'sprite'; sprite: string };

const OBJECT = /^object:([a-z0-9][a-z0-9_-]*)\/([a-z0-9][a-z0-9_-]*)$/;

/** Reads a page's `look`; a mistake comes back as a short English sentence. */
export function parseLook(text: string): { look: EventLook } | { error: string } {
  const t = text.trim();
  if (t === '') return { look: { kind: 'none' } };
  if (t.startsWith('object:')) {
    const m = OBJECT.exec(t);
    if (!m) return { error: 'an object is object:<set>/<object>' };
    return { look: { kind: 'object', set: m[1]!, object: m[2]! } };
  }
  const sprite = parseMobLook(t);
  if ('error' in sprite) return sprite;
  return { look: { kind: 'sprite', sprite: t } };
}
