import { describe, expect, it } from 'vitest';
import {
  MATERIAL_ROWS,
  PROCESSING_ROWS,
  PROFESSION_ROWS,
  materialItems,
  materialStrings,
  rawId,
  refinedId,
  threadId,
} from '../src/parts/materials.js';

/** The crafting materials imported from the Project's crafting plans (owner, 19 November). */
describe('the crafting materials', () => {
  it('has every material once: 80 raw, 80 refined, 10 threads, 29 parts, 25 catalysts', () => {
    const items = materialItems();
    expect(items).toHaveLength(80 + 80 + 10 + 29 + 25);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    expect(MATERIAL_ROWS).toHaveLength(items.length);
  });

  it('names them as the design does, priced as section 10 says', () => {
    const byId = new Map(materialItems().map((i) => [i.id, i]));
    expect(byId.get(rawId('ore', 4))).toMatchObject({ name: 'Steel Ore', value: 80 });
    expect(byId.get(refinedId('ore', 4))).toMatchObject({ name: 'Steel Ingot', value: 1120 });
    expect(byId.get(refinedId('hide', 10))!.name).toBe('Starhide');
    expect(byId.get(rawId('gem', 2))).toMatchObject({ name: 'Rough Amethyst', value: 1200 });
    expect(byId.get(threadId(4))!.name).toBe('Felt Thread');
  });

  it('processes 10 raw into 1 refined for 50 × tier² gold, threads and gems their own way', () => {
    const recipes = PROCESSING_ROWS.map(([, r]) => r);
    expect(recipes).toHaveLength(90);
    const ingot = recipes.find((r) => r.product === refinedId('ore', 3))!;
    expect(ingot).toMatchObject({ gold: 450, xp: 0, level: 1, quantity: 1 });
    expect(ingot.ingredients).toEqual([{ item: rawId('ore', 3), quantity: 10 }]);
    const gem = recipes.find((r) => r.product === refinedId('gem', 5))!;
    expect(gem).toMatchObject({
      gold: 5000,
      ingredients: [{ item: rawId('gem', 5), quantity: 5 }],
    });
    const thread = recipes.find((r) => r.product === threadId(2))!;
    expect(thread).toMatchObject({ quantity: 3, gold: 80 });
    // Every ingredient and product is a material item.
    const ids = new Set(MATERIAL_ROWS.map(([, r]) => r.id));
    for (const r of recipes) {
      expect(ids.has(r.product)).toBe(true);
      for (const i of r.ingredients as { item: number }[]) expect(ids.has(i.item)).toBe(true);
    }
  });

  it('has eight professions to level 20 and text for every name it uses', () => {
    expect(PROFESSION_ROWS).toHaveLength(8);
    for (const [, p] of PROFESSION_ROWS) expect((p.xp_table as number[]).length).toBe(19);
    const text = materialStrings();
    for (const [, r] of [...MATERIAL_ROWS, ...PROFESSION_ROWS, ...PROCESSING_ROWS]) {
      expect(text[r.name as string], String(r.name)).toBeTruthy();
    }
  });
});
