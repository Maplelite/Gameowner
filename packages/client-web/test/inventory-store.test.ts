import { describe, expect, it } from 'vitest';
import type { InventoryClient } from '@mmorpg/module-inventory/client';
import { useInventory } from '../src/game/inventory.js';

/** A connection's inventory client with an empty bag. */
const fake = () =>
  ({ current: { tabs: [] }, onChange: () => () => {} }) as unknown as InventoryClient;

describe('inventory store', () => {
  it('forgets the "how many to drop" prompt when the connection changes', () => {
    const inventory = useInventory.getState();
    inventory.use(fake());
    inventory.askDrop({ tab: 'use', slot: 3, max: 5 });
    expect(useInventory.getState().dropping).toEqual({ tab: 'use', slot: 3, max: 5 });

    // Leaving play, then joining with another character: the old prompt must not drop
    // whatever the new character holds in that slot.
    inventory.use(undefined);
    expect(useInventory.getState().dropping).toBeUndefined();
    inventory.askDrop({ tab: 'use', slot: 3, max: 5 });
    inventory.use(fake());
    expect(useInventory.getState().dropping).toBeUndefined();
  });

  it('keeps the prompt while the same connection stays in use', () => {
    const client = fake();
    const inventory = useInventory.getState();
    inventory.use(client);
    inventory.askDrop({ tab: 'use', slot: 1, max: 2 });
    inventory.use(client);
    expect(useInventory.getState().dropping).toEqual({ tab: 'use', slot: 1, max: 2 });
  });
});
