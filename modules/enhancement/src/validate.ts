import type { ValidationContext } from '@mmorpg/sdk';
import { statDefs } from '@mmorpg/module-characters';
import { itemDefs } from '@mmorpg/module-items';
import { scrolls, slotTables, supports } from './content.js';
import { slotsOf } from './odds.js';

/**
 * Publish checks across enhancement's content and the items and stats it names: a scroll's
 * item and stat exist (and the stat is flagged scrollable), a scroll fits some gear that has
 * slots, and gear that has slots but that no scroll fits is pointed out (design 2.17.4).
 */
export function checkReferences(v: ValidationContext): void {
  const items = new Map(v.rows(itemDefs).map((i) => [i.id, i]));
  const stats = new Map(v.rows(statDefs).map((s) => [s.key, s]));
  const rows = v.rows(scrolls);
  const tables = v.rows(slotTables);
  for (const s of rows) {
    const item = items.get(s.item);
    if (!item) v.error(`item ${s.item} does not exist`, s.key, scrolls.id);
    else if (item.kind === 'equipment' || item.kind === 'costume') {
      v.error('a scroll is not wearable: use a consumable or a misc item', s.key, scrolls.id);
    }
    const stat = stats.get(s.stat);
    if (!stat) v.error(`stat ${s.stat} does not exist`, s.key, scrolls.id);
    else if (!stat.scrollable) {
      v.error(
        `stat ${s.stat} is not scrollable: tick scrollable in its stat definition`,
        s.key,
        scrolls.id,
      );
    }
    if (v.rows(itemDefs).length > 0) {
      const fitting = [...items.values()].filter(
        (i) =>
          i.kind === 'equipment' &&
          s.fits.includes(i.equip_type) &&
          slotsOf(tables, i.equip_type, i.tier) > 0,
      );
      if (fitting.length === 0) {
        v.warning('no gear with scroll slots is a kind this scroll fits', s.key, scrolls.id);
      }
    }
  }
  const keys = new Set(rows.map((s) => s.key));
  for (const s of v.rows(supports)) {
    const item = items.get(s.item);
    if (!item) v.error(`item ${s.item} does not exist`, s.key, supports.id);
    else if (item.kind === 'equipment' || item.kind === 'costume') {
      v.error(
        'a support item is not wearable: use a consumable or a misc item',
        s.key,
        supports.id,
      );
    }
    for (const k of s.scrolls) {
      if (!keys.has(k)) v.error(`scroll ${k} does not exist`, s.key, supports.id);
    }
    if (rows.some((r) => r.item === s.item)) {
      v.error(`item ${s.item} is also a scroll`, s.key, supports.id);
    }
  }
  if (rows.length > 0) {
    for (const item of items.values()) {
      if (item.kind !== 'equipment') continue;
      if (slotsOf(tables, item.equip_type, item.tier) === 0) continue;
      if (!rows.some((r) => r.fits.includes(item.equip_type))) {
        v.warning(
          `no scroll fits ${item.equip_type}, so its scroll slots cannot be used`,
          String(item.id),
          itemDefs.id,
        );
      }
    }
  }
}
