import {
  conditionNodeSchema,
  defineContentType,
  PAPERDOLL_LAYERS,
  ref,
  textKey,
  z,
} from '@mmorpg/sdk';

const KEY = /^[a-z][a-z0-9_]*$/;
const key = z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter');
const ms = z.number().int().nonnegative();

/** A stat modifier, as characters applies it (design 5.2.3): set bonuses, collection bonuses. */
const modifier = z.object({
  stat: ref('characters.stat-def', z.string().min(1)),
  stage: z.enum(['flat', 'percent', 'multiplier']).default('flat'),
  value: z.number(),
});

/** An effect registry entry (design 2.19.3): its type and parameters. */
const effect = z.object({
  type: z.string().min(1),
  params: z.record(z.string(), z.unknown()).prefault({}),
});

/**
 * Grades by colour (design 12; owner, gear-random-stats: The World of Magic's stat colours).
 * The sample is Normal, Magic, Rare, Epic and Legendary. The colour tints the item's name and
 * icon (one icon recoloured per grade, owner: icons). Gear that rolls its grade when made
 * picks one by `drop_weight`. The bonus line fields are for B6.5b, which rolls that many
 * extra stat lines from its pools, each at a strength in the percent range: a higher grade
 * gives more and stronger lines.
 */
export const grades = defineContentType({
  id: 'items.grade',
  table: 'items_grades',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'a colour such as #ffcc00')
      .default('#ffffff'),
    /** Higher is better; no two grades share one. The lowest is the default grade. */
    rank: z.number().int().nonnegative().default(0),
    /** How often gear that rolls its grade gets this one, against the other weights. */
    drop_weight: z.number().nonnegative().default(0),
    bonus_lines_min: z.number().int().nonnegative().default(0),
    bonus_lines_max: z.number().int().nonnegative().default(0),
    bonus_percent_min: z.number().int().nonnegative().default(100),
    bonus_percent_max: z.number().int().nonnegative().default(100),
  }),
  validate(rows, ctx) {
    const ranks = new Map<number, string>();
    for (const r of rows) {
      const other = ranks.get(r.rank);
      if (other !== undefined) ctx.error(`rank ${r.rank} is also grade ${other}`, r.key);
      else ranks.set(r.rank, r.key);
      if (r.bonus_lines_min > r.bonus_lines_max) {
        ctx.error('bonus_lines_min is more than bonus_lines_max', r.key);
      }
      if (r.bonus_percent_min > r.bonus_percent_max) {
        ctx.error('bonus_percent_min is more than bonus_percent_max', r.key);
      }
    }
    if (rows.length > 0 && rows.every((r) => r.drop_weight === 0)) {
      ctx.warning('no grade has a drop_weight: gear that rolls its grade always gets the lowest');
    }
  },
});

/**
 * Ammo types (design 2.16): arrows for bows, bolts for crossbows, throwing stars for claws.
 * A game can add more; bullets for guns come off (`enabled` false). A weapon whose ammo type
 * is off, or a game with no ammo types, needs no ammo. Recharging (bullet style, refilled at
 * an NPC for gold) is off by default; inventory spends and refills (B6.3).
 */
export const ammoTypes = defineContentType({
  id: 'items.ammo-type',
  table: 'items_ammo_types',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    icon: z.string().default(''),
    enabled: z.boolean().default(true),
    rechargeable: z.boolean().default(false),
    /** Gold per unit refilled, when rechargeable. */
    recharge_gold: z.number().int().nonnegative().default(0),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (!r.rechargeable && r.recharge_gold > 0) {
        ctx.warning('recharge_gold does nothing unless the ammo is rechargeable', r.key);
      }
    }
  },
});

/**
 * What an item is. Equipment is worn (weapons, armour, rings); costumes are worn for their
 * look only; ammo is spent by weapons; consumables have a use; quest items are bound and go
 * when their quest ends; setup items are chairs and the like.
 */
export const KINDS = [
  'equipment',
  'costume',
  'consumable',
  'ammo',
  'material',
  'quest',
  'setup',
  'misc',
] as const;
export type ItemKind = (typeof KINDS)[number];

/** Where an item may be stored: any storage, the character's own only, or none. */
export const STORAGE = ['any', 'character', 'none'] as const;

/**
 * What a bound item is bound to (B6.3b): the character that got it, or the account, whose
 * characters can pass it between them (shared storage, mail to their own characters) but
 * never trade, mail to anyone else or drop it.
 */
export const BINDINGS = ['character', 'account'] as const;
export type Binding = (typeof BINDINGS)[number];

/**
 * A stat on an item (owner, 29 and 30 October): each item made rolls it once, evenly from
 * base minus variance to base plus variance, never below 0, and keeps it. Variance 0 is a
 * fixed stat.
 */
const statLine = z.object({
  stat: ref('characters.stat-def', z.string().min(1)),
  base: z.number().nonnegative(),
  variance: z.number().nonnegative().default(0),
});

/** A part on a paperdoll layer; an empty part empties the layer (a helmet over hair). */
const lookPart = z.object({
  layer: z.enum(PAPERDOLL_LAYERS),
  part: z.string().default(''),
  palette: z.string().default(''),
});

/**
 * Item definitions (design 12). Ids are numbers, as the standard item events carry them.
 * Instances (in bags, with their rolled stats) are inventory's (B6.2): items rolls them.
 *
 * - **Requirements** (owner, equip-stat-requirements: MapleStory): a level, jobs (a job and
 *   the jobs that branch from it) and stat minimums, plus any condition. inventory checks
 *   them at equip and use through the condition registry (`requirementOf`).
 * - **Weapons** name a weapon type (Review D29), combat content with its own damage formula,
 *   hands and ammo: a weapon spends its weapon type's ammo (design 2.16).
 * - **Ammo** names its ammo type in `ammo_type`; `ammo_attack` adds to the attack it is
 *   spent on, and `level` is the level to use it.
 * - **Flags**: bound on pickup or on equip, tradable, auction-listable, stackable
 *   (`max_stack` above 1) and where it may be stored.
 * - **Services** (B6.3b): `expires_after_s` (seconds from getting it) or `expires_at` (a
 *   date) make an item go on time; `one_of_a_kind` means a character holds only one;
 *   `bind_to` says whether bound means to the character or to the account.
 * - **Costumes** carry no stats at all (owner, costume-stats: MapleStory, looks only).
 */
export const itemDefs = defineContentType({
  id: 'items.item',
  table: 'items_defs',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    description: textKey().default(''),
    /** An icon in the asset library (the 496-icon set and packs in its style). */
    icon: z.string().default(''),
    kind: z.enum(KINDS).default('misc'),
    /** An inventory tab (inventory's tab definitions); empty for the kind's usual tab. */
    tab: z.string().default(''),
    /** What gear it is (weapon, shield, hat, ring...): each equipment slot lists the types it takes. Equipment needs one. */
    equip_type: z.string().default(''),
    /** Gear tier, about one per 10 levels: scroll slots and gains go by it (B6.5). */
    tier: z.number().int().nonnegative().default(0),
    /** The grade every one gets; empty: gear rolls one by drop weight, the rest get the lowest. */
    grade: ref('items.grade', z.string()).default(''),
    /** Level needed to equip or use it. */
    level: z.number().int().nonnegative().default(0),
    jobs: z.array(ref('classes.job', z.number().int().nonnegative())).default([]),
    /** Stats needed to equip it, counting gear and buffs (60 STR). */
    stat_minimums: z
      .array(z.object({ stat: ref('characters.stat-def', z.string().min(1)), min: z.number() }))
      .default([]),
    /** Any other condition to equip or use it (a finished quest). */
    requirement: conditionNodeSchema.nullable().default(null),
    stats: z.array(statLine).default([]),
    weapon_type: ref('combat.weapon-type', z.string()).default(''),
    /** Ammo only: the type it is. */
    ammo_type: ref('items.ammo-type', z.string()).default(''),
    ammo_attack: z.number().nonnegative().default(0),
    /** 1: one per slot. Arrows and bolts stack to 2000, throwing stars 500 to 1200. */
    max_stack: z.number().int().positive().default(1),
    bound_on_pickup: z.boolean().default(false),
    bound_on_equip: z.boolean().default(false),
    /** What binding means for this item: the character, or the whole account. */
    bind_to: z.enum(BINDINGS).default('character'),
    /** Seconds after the character gets it that it goes; 0: it does not expire this way. */
    expires_after_s: z.number().int().nonnegative().default(0),
    /** A date and time (ISO, such as 2027-01-31T23:59:00Z) when every one of it goes; empty: none. */
    expires_at: z.string().default(''),
    /** A character holds at most one: bag, worn and storage together. */
    one_of_a_kind: z.boolean().default(false),
    tradable: z.boolean().default(true),
    auctionable: z.boolean().default(true),
    storage: z.enum(STORAGE).default('any'),
    /** What it is worth in gold: shops pay a share of it (B6.7). 0: worth nothing. */
    value: z.number().int().nonnegative().default(0),
    /**
     * Whether a shop buys it: `auto` refuses quest items and untradable ones, `yes` allows
     * any, `no` refuses any (B6.7).
     */
    sellable: z.enum(['auto', 'yes', 'no']).default('auto'),
    use: ref('items.use', z.string()).default(''),
    /**
     * A label or chat ring (B6.13; owner, 8 November: "label/chat rings like maplestory"), worn in
     * its costume slot: a label ring frames and colours the wearer's name tag, a chat ring their
     * chat bubbles, for everyone. `frame` is a picture key from the asset library (credited art);
     * `color` the name or bubble colour.
     */
    ring: z
      .object({
        kind: z.enum(['none', 'label', 'chat']).default('none'),
        color: z
          .string()
          .regex(/^(#[0-9a-fA-F]{6})?$/, 'a colour like #ffd86b, or empty')
          .default(''),
        frame: z.string().max(200).default(''),
      })
      .prefault({}),
    /** What wearing it draws (equipment through inventory, costumes through items). */
    look: z.array(lookPart).default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      const key = String(r.id);
      const worn = r.kind === 'equipment' || r.kind === 'costume';
      const seen = new Set<string>();
      for (const s of r.stats) {
        if (seen.has(s.stat)) ctx.error(`stats: ${s.stat} is listed twice`, key);
        seen.add(s.stat);
        if (s.variance > s.base) {
          ctx.warning(
            `stats: ${s.stat} varies by more than its base, so it rolls from 0 to ${s.base + s.variance} (never below 0)`,
            key,
          );
        }
      }
      if (r.kind === 'costume') {
        // Owner, costume-stats: costumes change how you look and nothing else.
        if (r.stats.length > 0 || r.stat_minimums.length > 0) {
          ctx.error('a costume carries no stats (looks only)', key);
        }
        if (r.weapon_type || r.ammo_type || r.ammo_attack > 0 || r.use) {
          ctx.error('a costume is a look only: no weapon type, ammo or use', key);
        }
        // A ring's look is the tag or the bubble it colours (B6.13), not a body layer.
        if (r.look.length === 0 && r.ring.kind === 'none') ctx.error('a costume needs a look', key);
      } else if (r.stats.length > 0 && r.kind !== 'equipment') {
        ctx.warning('only equipment applies its stats', key);
      }
      if (worn && r.max_stack > 1) {
        ctx.error('worn items do not stack: each one rolls and keeps its own stats', key);
      } else if (r.max_stack > 1 && r.stats.some((s) => s.variance > 0)) {
        ctx.error('a stack cannot hold rolled stats', key);
      }
      if (r.weapon_type && !worn) ctx.error('only equipment is a weapon', key);
      if (r.kind === 'equipment' && !r.equip_type) {
        ctx.error('equipment needs an equip_type: no slot takes it without one', key);
      }
      if (r.kind === 'ammo') {
        if (!r.ammo_type) ctx.error('ammo needs an ammo_type', key);
        if (r.max_stack === 1) ctx.warning('ammo usually stacks (arrows to 2000)', key);
      } else if (r.kind !== 'costume') {
        if (r.ammo_attack > 0) ctx.error('only ammo has ammo_attack', key);
        if (r.ammo_type) {
          ctx.error("only ammo names an ammo type: a weapon spends its weapon type's", key);
        }
      }
      if (r.kind === 'quest' && (!r.bound_on_pickup || r.tradable || r.auctionable)) {
        ctx.error('a quest item is bound on pickup and neither tradable nor auction-listable', key);
      }
      if (r.auctionable && !r.tradable) ctx.error('auction-listable needs tradable', key);
      if (r.bound_on_pickup && r.tradable) {
        ctx.error('an item bound on pickup cannot be tradable', key);
      }
      if (r.bound_on_equip && !worn) ctx.error('only worn items bind on equip', key);
      if (r.bind_to === 'account' && !r.bound_on_pickup && !r.bound_on_equip) {
        ctx.warning('bind_to does nothing unless the item is bound on pickup or on equip', key);
      }
      if (r.expires_at && Number.isNaN(Date.parse(r.expires_at))) {
        ctx.error('expires_at is not a date and time (such as 2027-01-31T23:59:00Z)', key);
      }
      if (r.expires_at && r.expires_after_s > 0) {
        ctx.error('an item expires after a time or at a date, not both', key);
      }
      if (r.one_of_a_kind && r.max_stack > 1) {
        ctx.error('a one-of-a-kind item cannot stack: a character holds only one', key);
      }
      if (r.look.length > 0 && !worn) ctx.warning('only worn items show a look', key);
      const layers = new Set<string>();
      for (const l of r.look) {
        if (layers.has(l.layer)) ctx.error(`look: layer ${l.layer} is listed twice`, key);
        layers.add(l.layer);
      }
    }
  },
});

/**
 * How an item is used (design 2.20.4, `items_use_defs`): who may use it, a cooldown group,
 * whether it is used up, and the effects it runs in order, from the effect registry:
 * restore HP or MP, a buff, teach a skill (`skills.teach`), raise a master level
 * (`skills.raise-master-level`, with the book's target, chance and needed skill level). The
 * use request, cooldowns and consumption are inventory's (B6.3); effects read the user from
 * `data.characterId`. An effect that refuses (a book that cannot raise) keeps the item.
 */
export const useDefs = defineContentType({
  id: 'items.use',
  table: 'items_use_defs',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    /** Who may use it, and when (a level, not in combat); unset: anyone. */
    conditions: conditionNodeSchema.nullable().default(null),
    /** Items in one group share their cooldown (every HP potion); empty: the item's own. */
    cooldown_group: z.string().default(''),
    cooldown_ms: ms.default(0),
    consumed: z.boolean().default(true),
    effects: z.array(effect).default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.effects.length === 0) ctx.error('a use needs at least one effect', r.key);
      // The dead use only what asks for them (inventory, B6.3): a revive item names combat.dead.
      if (
        r.effects.some((e) => e.type === 'characters.revive') &&
        !JSON.stringify(r.conditions ?? null).includes('"combat.dead"')
      ) {
        ctx.warning(
          'a revive works only on the dead: add the condition combat.dead, so the dead can use it and the living cannot use it up for nothing',
          r.key,
        );
      }
    }
  },
});

/**
 * Set bonuses (design 12): wearing that many pieces of a set gives each bonus whose
 * `pieces` it reaches, as stat modifiers (source `set:<key>`), so a 3-piece bonus adds to
 * the 2-piece one.
 */
export const itemSets = defineContentType({
  id: 'items.set',
  table: 'items_sets',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    pieces: z.array(ref('items.item', z.number().int().positive())).default([]),
    bonuses: z
      .array(
        z.object({
          pieces: z.number().int().positive(),
          modifiers: z.array(modifier).default([]),
        }),
      )
      .default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (new Set(r.pieces).size !== r.pieces.length) ctx.error('a piece is listed twice', r.key);
      if (r.pieces.length < 2) ctx.error('a set needs 2 or more pieces', r.key);
      if (r.bonuses.length === 0) ctx.error('a set needs a bonus', r.key);
      const counts = new Set<number>();
      for (const b of r.bonuses) {
        if (b.pieces < 2 || b.pieces > r.pieces.length) {
          ctx.error(`a bonus for ${b.pieces} pieces: from 2 to ${r.pieces.length}`, r.key);
        }
        if (counts.has(b.pieces)) ctx.error(`two bonuses for ${b.pieces} pieces`, r.key);
        counts.add(b.pieces);
        if (b.modifiers.length === 0) ctx.error(`the ${b.pieces}-piece bonus is empty`, r.key);
      }
    }
  },
});

/**
 * Collection list categories (design 12; owner, collection-uses-items: used up, as in The
 * World of Magic): the player hands in every item of a category, each used up, and gets its
 * small permanent bonuses (source `collection:<key>`). Costumes handed in go to the shared
 * wardrobe as well. The list is per character or per account (setting `collectionScope`).
 */
export const collections = defineContentType({
  id: 'items.collection',
  table: 'items_collections',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    icon: z.string().default(''),
    sort_order: z.number().int().default(0),
    items: z.array(ref('items.item', z.number().int().positive())).default([]),
    bonuses: z.array(modifier).default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.items.length === 0) ctx.error('a category needs items', r.key);
      if (new Set(r.items).size !== r.items.length) ctx.error('an item is listed twice', r.key);
    }
  },
});

/**
 * Tokens (B6.3b), the currencies other than gold: honor, guild points, event coins. Each
 * has a cap a character cannot go over (0: no cap). A character's balance is inventory's;
 * where a token comes from is up to the game's rewards, items and events, and `source` says
 * it to the player and the designer in plain words.
 */
export const tokens = defineContentType({
  id: 'items.token',
  table: 'items_tokens',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    description: textKey().default(''),
    icon: z.string().default(''),
    /** The most a character can hold; 0: no cap. */
    cap: z.number().int().nonnegative().default(0),
    /** Where it comes from, in the player's words (a string key). */
    source: textKey().default(''),
    sort_order: z.number().int().default(0),
  }),
});

export type TokenDef = z.output<typeof tokens.schema>;
export type GradeDef = z.output<typeof grades.schema>;
export type AmmoTypeDef = z.output<typeof ammoTypes.schema>;
export type ItemDef = z.output<typeof itemDefs.schema>;
export type UseDef = z.output<typeof useDefs.schema>;
export type SetDef = z.output<typeof itemSets.schema>;
export type CollectionDef = z.output<typeof collections.schema>;
export type StatLine = z.output<typeof statLine>;
