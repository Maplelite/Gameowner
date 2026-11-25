import { describe, expect, it } from 'vitest';
import {
  GEAR_ITEM_ROWS,
  GEAR_RECIPE_ROWS,
  gearItems,
  ingredientsOf,
  PIECES,
  statsOf,
} from '../src/parts/gear.js';

describe('the crafted gear', () => {
  it('makes 61 pieces at five tiers, 305 items and 305 recipes, with unique ids and names', () => {
    expect(PIECES).toHaveLength(61);
    expect(GEAR_ITEM_ROWS).toHaveLength(305);
    expect(GEAR_RECIPE_ROWS).toHaveLength(305);
    const items = gearItems();
    expect(new Set(items.map((g) => g.id)).size).toBe(305);
    expect(new Set(items.map((g) => g.key)).size).toBe(305);
  });

  it('follows the scales: a level 100 katana has 100 attack, and its recipe the doc amounts', () => {
    const katana = gearItems().find((g) => g.name === 'Starsteel Katana')!;
    expect(statsOf(katana.piece, 100)).toEqual([{ stat: 'attack', base: 100 }]);
    // 8 ingots × 3, 3 hides × 3, half the main of the tier below, 2 parts × 3.
    expect(ingredientsOf(katana.piece, 4).map((i) => i.quantity)).toEqual([24, 9, 12, 6]);
  });
});
