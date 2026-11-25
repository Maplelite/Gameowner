import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';

const KEY = /^[a-z][a-z0-9_]*$/;
const key = z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter');
/** A chance in percent, from 0 to 100; fractions are allowed (0.5 is half of one percent). */
const percent = z.number().min(0).max(100);

/**
 * Scroll families (design 2.17.1, owner gear-upgrade-system: MapleStory scrolls). One row is
 * one scroll item: the stat it adds, the gear kinds (`equip_type`) it fits, its odds and what
 * failing costs. A family is the rows that share a `family` word and a stat (the 100%, 60%,
 * 30% and 10% scrolls of one stat). The odds go by the gear's level, the number of scrolls
 * that worked on it, so a high piece gets harder to push: `success` is the chance at level 0
 * and loses `success_step` points for each level; `destroy` is the chance a failure destroys
 * the item and gains `destroy_step` points for each level. A scroll with 100 success never
 * fails; a risk scroll has a destroy chance. What a scroll adds depends on the gear's tier
 * (`gains`: the gain of the highest tier at or below the gear's). The odds never leave the
 * server: a player's window asks for a preview and is sent the numbers for that one item.
 */
export const scrolls = defineContentType({
  id: 'enhancement.scroll',
  table: 'enhancement_scroll_defs',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    /** The word the family goes by in the editor (lesser, intermediate and so on share it). */
    family: z.string().default(''),
    /** The scroll item (items): what the player holds and spends. */
    item: ref('items.item', z.number().int().positive()),
    /** The stat it raises: one flagged `scrollable` in the stat definitions. */
    stat: ref('characters.stat-def', z.string().min(1)),
    /** Gear kinds it fits (the items' `equip_type`: weapon, hat, ring...). */
    fits: z.array(z.string().min(1)).default([]),
    success: percent.default(100),
    success_step: percent.default(0),
    /** What a failure does to the slot: use it up, or keep it. */
    on_fail: z.enum(['lose_slot', 'keep']).default('lose_slot'),
    /** The chance a failure destroys the gear: the risk scroll's. */
    destroy: percent.default(0),
    destroy_step: percent.default(0),
    /** Gain by gear tier: the entry of the highest tier at or below the gear's. */
    gains: z
      .array(z.object({ tier: z.number().int().nonnegative(), gain: z.number().positive() }))
      .default([]),
    /** The highest level (scrolls that worked) the gear may have for this scroll; 0: no limit. */
    max_level: z.number().int().nonnegative().default(0),
  }),
  validate(rows, ctx) {
    const items = new Map<number, string>();
    for (const r of rows) {
      const other = items.get(r.item);
      if (other !== undefined) ctx.error(`item ${r.item} is also scroll ${other}`, r.key);
      else items.set(r.item, r.key);
      if (r.fits.length === 0) ctx.error('a scroll must fit some gear kind', r.key);
      if (new Set(r.fits).size !== r.fits.length) ctx.error('a gear kind is listed twice', r.key);
      if (r.gains.length === 0) ctx.error('a scroll needs a gain for at least one tier', r.key);
      const tiers = new Set<number>();
      for (const g of r.gains) {
        if (tiers.has(g.tier)) ctx.error(`two gains for tier ${g.tier}`, r.key);
        tiers.add(g.tier);
      }
      if (r.success === 0 && r.success_step === 0) ctx.warning('this scroll never works', r.key);
      if (r.success >= 100 && r.success_step === 0 && (r.destroy > 0 || r.on_fail === 'keep')) {
        ctx.warning('this scroll never fails, so destroy and on_fail do nothing', r.key);
      }
      if (r.destroy_step > 0 && r.destroy === 0 && r.success >= 100 && r.success_step === 0) {
        ctx.warning('this scroll never fails, so destroy_step does nothing', r.key);
      }
    }
  },
});

/**
 * Scroll slots (design 2.17.1, `enhancement_item_slots`): how many scrolls a piece of gear
 * takes, by gear kind and tier. One row lists the gear kinds that share a table; `by_tier` is
 * the slot count of the highest tier at or below the gear's. Gear whose kind has no row, or
 * whose tier is below every entry, has no slots and cannot be scrolled (the starter gear).
 */
export const slotTables = defineContentType({
  id: 'enhancement.slots',
  table: 'enhancement_item_slots',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    equip_types: z.array(z.string().min(1)).default([]),
    by_tier: z
      .array(
        z.object({ tier: z.number().int().nonnegative(), slots: z.number().int().min(0).max(50) }),
      )
      .default([]),
  }),
  validate(rows, ctx) {
    const owner = new Map<string, string>();
    for (const r of rows) {
      if (r.equip_types.length === 0) ctx.error('a slot table must name a gear kind', r.key);
      for (const t of r.equip_types) {
        const other = owner.get(t);
        if (other !== undefined) ctx.error(`gear kind ${t} is also in slot table ${other}`, r.key);
        else owner.set(t, r.key);
      }
      if (r.by_tier.length === 0) ctx.error('a slot table needs at least one tier', r.key);
      const tiers = new Set<number>();
      for (const e of r.by_tier) {
        if (tiers.has(e.tier)) ctx.error(`two entries for tier ${e.tier}`, r.key);
        tiers.add(e.tier);
      }
    }
  },
});

/**
 * Support items (design 2.17.3). Used together with a scroll: `protect` makes a failure not
 * use a slot, `luck` adds `amount` points to the success chance (never above 100), `safeguard`
 * stops a failure from destroying the gear. Used alone on a piece of gear: `restore` gives
 * back one used slot with a `amount` percent chance (never above the gear's own slot count)
 * and `reset` takes every scroll off and gives all slots back. A support item is always used
 * up by the attempt. `scrolls` limits a support to those scrolls (empty: all).
 */
export const SUPPORT_KINDS = ['protect', 'luck', 'safeguard', 'restore', 'reset'] as const;
export type SupportKind = (typeof SUPPORT_KINDS)[number];

export const supports = defineContentType({
  id: 'enhancement.support',
  table: 'enhancement_support_defs',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    item: ref('items.item', z.number().int().positive()),
    kind: z.enum(SUPPORT_KINDS),
    /** Luck: points added to success. Restore: the chance it works. Others: not used. */
    amount: percent.default(0),
    scrolls: z.array(ref('enhancement.scroll', z.string())).default([]),
  }),
  validate(rows, ctx) {
    const items = new Map<number, string>();
    for (const r of rows) {
      const other = items.get(r.item);
      if (other !== undefined) ctx.error(`item ${r.item} is also support ${other}`, r.key);
      else items.set(r.item, r.key);
      if ((r.kind === 'luck' || r.kind === 'restore') && r.amount === 0) {
        ctx.error(`a ${r.kind} item needs an amount above 0`, r.key);
      }
      if ((r.kind === 'protect' || r.kind === 'safeguard' || r.kind === 'reset') && r.amount > 0) {
        ctx.warning(`amount does nothing for a ${r.kind} item`, r.key);
      }
      if ((r.kind === 'restore' || r.kind === 'reset') && r.scrolls.length > 0) {
        ctx.warning(`${r.kind} is used alone, so it needs no scrolls`, r.key);
      }
    }
  },
});

export type ScrollDef = z.output<typeof scrolls.schema>;
export type SlotTable = z.output<typeof slotTables.schema>;
export type SupportDef = z.output<typeof supports.schema>;
