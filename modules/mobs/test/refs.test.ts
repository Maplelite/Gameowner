import { describe, expect, it } from 'vitest';
import { refsOf, refTargets } from '@mmorpg/sdk';
import { startingKits } from '@mmorpg/module-characters';
import { mobDefs } from '../src/content.js';

// Where-used (B4.2b) finds the rows that name a row only through `ref()` marks, so a field
// that names another row and is not marked is missing from Used by and the delete warning.
describe('reference marks for where-used', () => {
  it("names the monster's loot table, and nothing when it has none", () => {
    expect(refTargets(mobDefs.schema)).toContain('loot.table');
    const mob = mobDefs.schema.parse({ id: 1, loot_table: 'slime' });
    expect(refsOf(mobDefs.schema, mob)).toContainEqual({
      contentType: 'loot.table',
      key: 'slime',
      path: 'loot_table',
    });
    const bare = mobDefs.schema.parse({ id: 2 });
    expect(refsOf(mobDefs.schema, bare).filter((r) => r.contentType === 'loot.table')).toEqual([]);
  });

  it('names each item the starting kit gives', () => {
    expect(refTargets(startingKits.schema)).toContain('items.item');
    const kit = startingKits.schema.parse({
      key: 'default',
      map_id: 1,
      x: 0,
      y: 0,
      items: [
        { item: '12', quantity: 1 },
        { item: '7', quantity: 3, equip: true },
      ],
    });
    const items = refsOf(startingKits.schema, kit).filter((r) => r.contentType === 'items.item');
    expect(items).toEqual([
      { contentType: 'items.item', key: '12', path: 'items.0.item' },
      { contentType: 'items.item', key: '7', path: 'items.1.item' },
    ]);
  });
});
