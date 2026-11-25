import type { ValidationContext } from '@mmorpg/sdk';
import { itemDefs, tokens, useDefs } from '@mmorpg/module-items';
import { slotDefs, tabDefs } from './content.js';

/**
 * Publish checks across inventory's content and items': the tab an item names exists, and
 * every wearable item fits some equipment slot (else it can never be worn).
 */
export function checkReferences(v: ValidationContext): void {
  const tabs = new Set(v.rows(tabDefs).map((t) => t.key));
  const slots = v.rows(slotDefs);
  // A use that gives tokens names a token the game has.
  const tokenKeys = new Set(v.rows(tokens).map((t) => t.key));
  for (const use of v.rows(useDefs)) {
    for (const e of use.effects) {
      const token = (e.params as { token?: unknown }).token;
      if (e.type === 'inventory.token' && typeof token === 'string' && !tokenKeys.has(token)) {
        v.error(`effects: ${token} is not a token`, use.key, useDefs.id);
      }
    }
  }
  for (const item of v.rows(itemDefs)) {
    const key = String(item.id);
    if (item.tab && !tabs.has(item.tab)) {
      v.error(`tab: ${item.tab} is not a bag tab`, key, itemDefs.id);
    }
    if (item.kind !== 'equipment' && item.kind !== 'costume') continue;
    const fits = slots.some(
      (s) =>
        s.kind === item.kind && (s.accepts.length === 0 || s.accepts.includes(item.equip_type)),
    );
    if (!fits && slots.length > 0) {
      v.warning(
        `no ${item.kind === 'costume' ? 'costume' : 'equipment'} slot takes equip_type "${item.equip_type}": it cannot be worn`,
        key,
        itemDefs.id,
      );
    }
  }
}
