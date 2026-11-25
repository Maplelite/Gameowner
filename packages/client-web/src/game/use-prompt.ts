import type { InventoryClient } from '@mmorpg/module-inventory/client';
import { useCash } from './cash-shop.js';
import { useInventory } from './inventory.js';

/**
 * Uses a bag item (B7.11a): one that asks something first (a new name, a megaphone's line, a
 * chosen look, a dye at the dyer) opens its prompt, which then sends the use with the answer;
 * anything else is used at once.
 */
export function useBagItem(client: InventoryClient, tab: string, slot: number): void {
  const state = useInventory.getState().state;
  const held = state?.items.find((i) => i.place === 'bag' && i.tab === tab && i.slot === slot);
  const prompt = held ? state?.defs.get(held.item)?.prompt : '';
  if (held && prompt) {
    useCash.setState({ asking: { tab, slot, item: held.item, prompt } });
    if (prompt === 'choice') useCash.getState().client?.askChoices(held.item);
    return;
  }
  client.use(tab, slot);
}
