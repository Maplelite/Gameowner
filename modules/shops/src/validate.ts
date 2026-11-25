import type { ValidationContext, ConditionRegistry } from '@mmorpg/sdk';
import { grades, itemDefs } from '@mmorpg/module-items';
import { npcDefs } from '@mmorpg/module-npcs';
import { entries, shops } from './content.js';

/**
 * Publish checks (design 2.12.3): every entry names a shop, an item, a grade and a payment
 * item that exist, conditions are known, and, while npcs is on, every shop role names a shop.
 */
export function checkReferences(
  v: ValidationContext,
  conditions: ConditionRegistry,
  npcs: boolean,
): void {
  const shopRows = new Map(v.rows(shops).map((s) => [s.id, s]));
  const items = new Map(v.rows(itemDefs).map((i) => [i.id, i]));
  const gradeKeys = new Set(v.rows(grades).map((g) => g.key));
  const used = new Set<number>();
  for (const s of shopRows.values()) {
    if (!s.conditions) continue;
    for (const issue of conditions.validate(s.conditions)) {
      v.error(`conditions: ${issue.message}`, String(s.id), shops.id);
    }
  }
  for (const e of v.rows(entries)) {
    const key = String(e.id);
    used.add(e.shop);
    if (!shopRows.has(e.shop)) v.error(`shop ${e.shop} does not exist`, key, entries.id);
    const item = items.get(e.item);
    if (!item) v.error(`item ${e.item} does not exist`, key, entries.id);
    else if (item.kind === 'quest') {
      v.warning('a quest item is for sale: quests hand them out', key, entries.id);
    }
    if (e.currency === 'item' && e.currency_item > 0 && !items.has(e.currency_item)) {
      v.error(`currency_item ${e.currency_item} does not exist`, key, entries.id);
    }
    if (e.grade && !gradeKeys.has(e.grade)) {
      v.error(`grade ${e.grade} does not exist`, key, entries.id);
    }
    if (e.conditions) {
      for (const issue of conditions.validate(e.conditions)) {
        v.error(`conditions: ${issue.message}`, key, entries.id);
      }
    }
    if (e.conditions && !e.locked_text) {
      v.warning('it has conditions but no locked_text: a player sees no reason', key, entries.id);
    }
  }
  for (const s of shopRows.values()) {
    if (!used.has(s.id)) v.warning('it has no entries', String(s.id), shops.id);
  }
  if (!npcs) return;
  for (const n of v.rows(npcDefs)) {
    for (const r of n.roles) {
      if (r.role !== 'shop') continue;
      const id = Number(r.params.shop);
      if (!shopRows.has(id)) {
        v.error(`roles: shop ${r.params.shop ?? ''} does not exist`, String(n.id), npcDefs.id);
      }
    }
  }
}
