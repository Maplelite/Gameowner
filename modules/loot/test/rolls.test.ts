import { describe, expect, it } from 'vitest';
import {
  between,
  levelGapPercent,
  lootTables,
  rollTables,
  splitByDamage,
  tablesFor,
  type LootTable,
} from '../src/index.js';

const table = (row: Record<string, unknown>): LootTable => lootTables.schema.parse(row);
const byKey = (...rows: LootTable[]) => new Map(rows.map((r) => [r.key, r]));

describe('rolls (no server)', () => {
  it('rolls each table once: the named one, its includes (a loop stops), then shared ones', () => {
    const all = byKey(
      table({ key: 'a', includes: ['b'] }),
      table({ key: 'b', includes: ['a', 'c'] }),
      table({ key: 'c' }),
      table({ key: 'z-slimes', shared: true, families: ['slime'] }),
      table({ key: 'm-band', shared: true, min_level: 5, max_level: 9 }),
      table({ key: 'everyone', shared: true }),
    );
    const keys = (kill: { table: string; family: string; level: number }) =>
      tablesFor(all, kill).map((t) => t.key);
    expect(keys({ table: 'a', family: 'slime', level: 5 })).toEqual([
      'a',
      'b',
      'c',
      'everyone',
      'm-band',
      'z-slimes',
    ]);
    expect(keys({ table: 'missing', family: 'bat', level: 10 })).toEqual(['everyone']);
    expect(keys({ table: '', family: '', level: 4 })).toEqual(['everyone']);
  });

  it('rolls chances, amounts and gold with the rates', () => {
    const t = table({
      key: 't',
      entries: [
        { item: 1, chance: 30, min: 2, max: 4 },
        { item: 2, chance: 100, min_level: 10 },
      ],
      gold_chance: 50,
      gold_min: 10,
      gold_max: 20,
    });
    // 0.25 passes 30 percent and 50 percent; the amounts land a quarter of the way.
    expect(rollTables([t], 1, { drop: 1, gold: 1 }, () => 0.25)).toEqual({
      drops: [{ item: 1, quantity: 2, grade: '' }],
      gold: 12,
    });
    // 0.4 misses 30 percent unless the drop rate is 2; gold 1.5x rounds.
    expect(rollTables([t], 1, { drop: 1, gold: 1 }, () => 0.4).drops).toEqual([]);
    expect(rollTables([t], 12, { drop: 2, gold: 1.5 }, () => 0.4)).toEqual({
      drops: [
        { item: 1, quantity: 3, grade: '' },
        { item: 2, quantity: 1, grade: '' },
      ],
      gold: 21,
    });
    expect(between(5, 5, () => 0.99)).toBe(5);
    expect(between(1, 3, () => 0.999)).toBe(3);
  });

  it('splits EXP by damage and cuts it by the level gap', () => {
    expect(
      splitByDamage(
        90,
        [
          { characterId: 1, damage: 20 },
          { characterId: 2, damage: 40 },
        ],
        90,
      ),
    ).toEqual([
      { characterId: 1, amount: 20 },
      { characterId: 2, amount: 40 },
    ]);
    expect(splitByDamage(90, [{ characterId: 1, damage: 5 }], 0)).toEqual([]);
    const rule = { enabled: true, free: 5, percentPerLevel: 10, floorPercent: 10 };
    expect(levelGapPercent(10, 15, rule)).toBe(100);
    expect(levelGapPercent(10, 4, rule)).toBe(90);
    expect(levelGapPercent(50, 1, rule)).toBe(10);
    expect(levelGapPercent(50, 1, { ...rule, enabled: false })).toBe(100);
  });
});
