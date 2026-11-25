import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/**
 * Name rules (design 5.2.5). One optional `length` row and one optional `pattern` row;
 * any number of `reserved` words (a name may not be one) and `blocked` words (a name may
 * not contain one). Words compare without case.
 */
export const nameRules = defineContentType({
  id: 'characters.name-rule',
  table: 'characters_name_rules',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().min(1),
    kind: z.enum(['length', 'pattern', 'reserved', 'prefix', 'blocked']),
    /** The pattern (a regular expression the whole name must match) or the word. */
    text: z.string().default(''),
    min: z.number().int().positive().nullable().default(null),
    max: z.number().int().positive().nullable().default(null),
  }),
  validate(rows, ctx) {
    for (const kind of ['length', 'pattern'] as const) {
      const found = rows.filter((r) => r.kind === kind);
      if (found.length > 1) ctx.error(`only one ${kind} rule is allowed`, found[1]!.key);
    }
    for (const r of rows) {
      if (r.kind === 'length' && r.min !== null && r.max !== null && r.min > r.max) {
        ctx.error('min is greater than max', r.key);
      }
      if (r.kind === 'pattern') {
        try {
          new RegExp(r.text, 'u');
        } catch (err) {
          ctx.error(`invalid pattern: ${(err as Error).message}`, r.key);
        }
      }
      if ((r.kind === 'reserved' || r.kind === 'blocked') && r.text.trim() === '') {
        ctx.error(`a ${r.kind} rule needs a word`, r.key);
      }
    }
  },
});

/**
 * Appearance choices at creation (design 5.2.5). Options in the `body` category are the
 * body types; other options can be limited to some body types. A character picks one
 * option per category that has options. paperdoll builds the starting look from the
 * chosen options' parts and palettes.
 */
export const creationOptions = defineContentType({
  id: 'characters.creation-option',
  table: 'characters_creation_options',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().min(1),
    category: z.string().min(1),
    part: z.string().default(''),
    palette: z.string().default(''),
    /**
     * paperdoll layers the option dresses; empty means the layer named like the category.
     * An option with a palette and no part recolours what other options put on them (a
     * skin tone on body and head).
     */
    layers: z.array(z.string()).default([]),
    /**
     * Offered on the creation screen. Off: only a look ticket (a styler, a Race Change) or the
     * salon gives it (cash-shop design: creation offers a few, the stylers the rest).
     */
    at_creation: z.boolean().default(true),
    /**
     * Looks this one fits (option keys, any category): it is offered only with one of them
     * chosen, as a skin colour with the races it suits (owner, 20 November); empty: any.
     */
    needs: z.array(z.string()).default([]),
    /** Body types (keys of `body` options) this option is offered for; empty means all. */
    body_types: z.array(ref('characters.creation-option', z.string())).default([]),
    /** String key shown in the creation screen. */
    label: textKey().default(''),
    sort_order: z.number().int().default(0),
  }),
  validate(rows, ctx) {
    const bodies = new Set(rows.filter((r) => r.category === 'body').map((r) => r.key));
    for (const r of rows) {
      if (r.category === 'body' && r.body_types.length > 0) {
        ctx.error('body options are the body types and cannot be limited to one', r.key);
      }
      for (const b of r.body_types) {
        if (!bodies.has(b)) ctx.error(`unknown body type ${b}`, r.key);
      }
    }
  },
});

/**
 * What a new character starts with (design 5.2.5). The kit named in the module settings
 * is used; inventory grants the items when it sees character.created, and wears those
 * marked `equip` (B9.0: a new player starts with the weapon in hand).
 */
export const startingKits = defineContentType({
  id: 'characters.starting-kit',
  table: 'characters_starting_kit',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key: z.string().min(1),
    map_id: ref('core-world.map', z.number().int().nonnegative()),
    x: z.number().int(),
    y: z.number().int(),
    gold: z.number().int().nonnegative().default(0),
    items: z
      .array(
        z.object({
          item: ref('items.item', z.string().min(1)),
          quantity: z.number().int().positive(),
          /** Worn at once (a weapon, gear); unset, it goes in the bag like the rest. */
          equip: z.boolean().optional(),
          /**
           * A creation option key: with it set, the item is worn only when the player picked
           * that option (a weapon chosen on the creation screen), whatever `equip` says.
           */
          when: z.string().optional(),
          /**
           * A creation option key: with it set, the item is given only when the player
           * picked that option (a bow's arrows come with the bow), and not at all otherwise.
           */
          only_with: z.string().optional(),
        }),
      )
      .default([]),
  }),
});

export type CreationOption = z.output<typeof creationOptions.schema>;
export type StartingKit = z.output<typeof startingKits.schema>;
