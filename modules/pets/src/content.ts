import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

/**
 * A pet species (B7.9): what it looks like and how it walks (a `summons.summon` follower), the
 * stats it gives its owner at 100% (a rarity gives a percent of them), and its skills: a status
 * effect on its owner (a buff) or on the owner's target (a debuff), each with its cooldown. A
 * skill marked `always` every pet of the species has; the rest are rolled, up to its rarity's
 * count (owner: "each set or rolled at random as the editor says").
 */
export const species = defineContentType({
  id: 'pets.species',
  table: 'pets_species',
  key: 'id',
  schemaVersion: 1,
  schema: z.object({
    id: z.number().int().positive(),
    name: textKey().default(''),
    description: textKey().default(''),
    summon: ref('summons.summon', z.number().int().positive()),
    icon: z.string().default(''),
    stats: z.array(z.object({ stat: z.string().min(1), value: z.number() })).default([]),
    skills: z
      .array(
        z.object({
          name: textKey().default(''),
          status: ref('status-effects.status', z.string().min(1)),
          on: z.enum(['owner', 'enemy']).default('owner'),
          cooldown_ms: z.number().int().min(1000).default(30_000),
          /** How near the owner's target must be, in pixels (debuffs). */
          range: z.number().int().positive().default(240),
          always: z.boolean().default(false),
        }),
      )
      .default([]),
  }),
  validate(rows, ctx) {
    for (const r of rows) {
      if (r.skills.length === 0) ctx.warning('a pet with no skills only gives stats', String(r.id));
    }
  },
});

/**
 * An egg (B7.9; owner: "pets come from eggs at chances"): the item, and what it hatches into,
 * species and rarity, each with its weight.
 */
export const eggs = defineContentType({
  id: 'pets.egg',
  table: 'pets_eggs',
  key: 'item',
  schemaVersion: 1,
  schema: z.object({
    item: ref('items.item', z.number().int().positive()),
    hatches: z
      .array(
        z.object({
          species: ref('pets.species', z.number().int().positive()),
          rarity: z.enum(['common', 'rare', 'legendary']).default('common'),
          weight: z.number().positive().default(1),
        }),
      )
      .min(1),
  }),
});

export type Species = z.output<typeof species.schema>;
export type Egg = z.output<typeof eggs.schema>;
