import { defineContentType, ref, textKey, z } from '@mmorpg/sdk';
import { KINDS } from '@mmorpg/module-items';

const KEY = /^[a-z][a-z0-9_]*$/;
const key = z.string().regex(KEY, 'lowercase letters, digits and _, starting with a letter');

/**
 * Bag tabs (design 2.20.1, `inventory_tab_defs`). The sample has equipment, consumable,
 * misc, and setup and cosmetic. Each tab starts with `start_slots`, grows by
 * `expand_step` with each expansion item (owner, storage-sharing), up to `max_slots`. An
 * item goes in the tab it names (`tab` on the item), else in the first tab that lists its
 * kind. A slot holds one stack; the stack size is the item's `max_stack`.
 */
export const tabDefs = defineContentType({
  id: 'inventory.tab',
  table: 'inventory_tab_defs',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    sort_order: z.number().int().default(0),
    start_slots: z.number().int().positive().max(1000).default(24),
    expand_step: z.number().int().nonnegative().max(1000).default(4),
    max_slots: z.number().int().positive().max(1000).default(96),
    /** Item kinds that go here when the item names no tab. */
    kinds: z.array(z.enum(KINDS)).default([]),
  }),
  validate(rows, ctx) {
    const kinds = new Map<string, string>();
    for (const r of rows) {
      if (r.start_slots > r.max_slots) ctx.error('start_slots is more than max_slots', r.key);
      for (const k of r.kinds) {
        const other = kinds.get(k);
        if (other !== undefined) ctx.warning(`${k} items already go in tab ${other}`, r.key);
        else kinds.set(k, r.key);
      }
    }
    if (rows.length > 0) {
      const missing = KINDS.filter((k) => !kinds.has(k));
      if (missing.length > 0) {
        ctx.warning(`no tab lists ${missing.join(', ')}: those items go in the first tab`);
      }
    }
  },
});

/** Which other slots an item of these equip types blocks (a two-handed weapon: the shield). */
const block = z.object({
  equip_types: z.array(z.string().min(1)).default([]),
  slots: z.array(ref('inventory.slot', z.string().min(1))).default([]),
});

/**
 * Equipment slots (design 2.20.1 and 12, `inventory_slot_defs`): key, name, whether it
 * holds equipment or a costume, the equip types it takes (`equip_type` on the item; empty
 * takes any of its kind), and which other slots an item in it blocks. The sample: weapon,
 * shield, hat, top, bottom, gloves, boots, cape, belt, necklace, two rings and an earring,
 * plus costume layers. Costumes are looks only (owner, costume-stats): no stats go on.
 */
export const slotDefs = defineContentType({
  id: 'inventory.slot',
  table: 'inventory_slot_defs',
  key: 'key',
  schemaVersion: 1,
  schema: z.object({
    key,
    name: textKey().default(''),
    sort_order: z.number().int().default(0),
    kind: z.enum(['equipment', 'costume']).default('equipment'),
    accepts: z.array(z.string().min(1)).default([]),
    blocks: z.array(block).default([]),
  }),
  validate(rows, ctx) {
    const keys = new Set(rows.map((r) => r.key));
    for (const r of rows) {
      for (const b of r.blocks) {
        if (b.equip_types.length === 0) ctx.error('a block needs equip_types', r.key);
        for (const s of b.slots) {
          if (s === r.key) ctx.error('a slot cannot block itself', r.key);
          else if (!keys.has(s)) ctx.error(`blocks: slot ${s} does not exist`, r.key);
        }
      }
    }
  },
});

export type TabDef = z.output<typeof tabDefs.schema>;
export type SlotDef = z.output<typeof slotDefs.schema>;
