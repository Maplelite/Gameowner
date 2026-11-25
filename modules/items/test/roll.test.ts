import { describe, expect, it } from 'vitest';
import { grades, lowestGrade, pickGrade, rollStat, rollStats } from '../src/index.js';

/** A random source that walks evenly through [0, 1): the i-th of n draws is (i + 0.5) / n. */
function evenly(n: number): () => number {
  let i = 0;
  return () => (i++ % n) / n + 0.5 / n;
}

const grade = (row: Record<string, unknown>) => grades.schema.parse(row);

describe('stat rolls (B6.1, owner: base and variance, rolled per item)', () => {
  it('attack 17 with variance 5 rolls 12 to 22, every value equally likely', () => {
    const attack = { stat: 'attack', base: 17, variance: 5 };
    // The lowest and highest draws give the ends of the range, never past them.
    expect(rollStat(attack, () => 0)).toBe(12);
    expect(rollStat(attack, () => 0.999_999_9)).toBe(22);
    expect(rollStat(attack, () => 1)).toBe(22);
    // 11 values, each from an equal share of the draws.
    const counts = new Map<number, number>();
    const random = evenly(11 * 1000);
    for (let i = 0; i < 11 * 1000; i++) {
      const v = rollStat(attack, random);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    expect([...counts.keys()].sort((a, b) => a - b)).toEqual([
      12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
    ]);
    expect(new Set(counts.values())).toEqual(new Set([1000]));
  });

  it('stays in 12 to 22 and reaches both ends with a real random source', () => {
    const attack = { stat: 'attack', base: 17, variance: 5 };
    const counts = new Map<number, number>();
    for (let i = 0; i < 110_000; i++) {
      const v = rollStat(attack, Math.random);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    expect(Math.min(...counts.keys())).toBe(12);
    expect(Math.max(...counts.keys())).toBe(22);
    expect(counts.size).toBe(11);
    // About 10,000 each: far from a bell curve, whose ends would get a few hundred.
    for (const n of counts.values()) expect(n).toBeGreaterThan(9_000);
  });

  it('variance 0 is a fixed stat', () => {
    for (const r of [0, 0.5, 0.999]) {
      expect(rollStat({ stat: 'def', base: 17, variance: 0 }, () => r)).toBe(17);
    }
  });

  it('never rolls below 0, and 0 is no likelier than another value', () => {
    // 3 with variance 5 would be -2 to 8: it rolls 0 to 8, each of the 9 values once.
    const line = { stat: 'luck', base: 3, variance: 5 };
    const random = evenly(9);
    const seen = Array.from({ length: 9 }, () => rollStat(line, random)).sort((a, b) => a - b);
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rollStat({ stat: 'luck', base: 0, variance: 0 }, Math.random)).toBe(0);
  });

  it('a decimal stat rolls in hundredths', () => {
    const line = { stat: 'crit', base: 1.5, variance: 0.25 };
    expect(rollStat(line, () => 0, true)).toBe(1.25);
    expect(rollStat(line, () => 0.999_999, true)).toBe(1.75);
    const v = rollStat(line, () => 0.5, true);
    expect(Math.round(v * 100)).toBe(v * 100);
    // The same line as a whole-number stat rounds its ends.
    expect(rollStat(line, () => 0)).toBe(1);
  });

  it('rolls each stat of an item once', () => {
    const random = evenly(2);
    expect(
      rollStats(
        [
          { stat: 'attack', base: 17, variance: 5 },
          { stat: 'crit', base: 2, variance: 1 },
        ],
        random,
        new Set(['crit']),
      ),
    ).toEqual([
      { stat: 'attack', value: 14 },
      { stat: 'crit', value: 2.5 },
    ]);
  });
});

describe('grades (B6.1)', () => {
  const sample = [
    grade({ key: 'rare', rank: 2, drop_weight: 10 }),
    grade({ key: 'normal', rank: 0, drop_weight: 70 }),
    grade({ key: 'magic', rank: 1, drop_weight: 20 }),
    grade({ key: 'unique', rank: 3, drop_weight: 0 }),
  ];

  it('picks a grade by drop weight, lowest rank first', () => {
    expect(pickGrade(sample, () => 0)?.key).toBe('normal');
    expect(pickGrade(sample, () => 0.69)?.key).toBe('normal');
    expect(pickGrade(sample, () => 0.7)?.key).toBe('magic');
    expect(pickGrade(sample, () => 0.95)?.key).toBe('rare');
    expect(pickGrade(sample, () => 0.999_999)?.key).toBe('rare');
    const counts = new Map<string, number>();
    const random = evenly(1000);
    for (let i = 0; i < 1000; i++) {
      const g = pickGrade(sample, random)!.key;
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    expect(Object.fromEntries(counts)).toEqual({ normal: 700, magic: 200, rare: 100 });
  });

  it('with no weights or no grades, the lowest one', () => {
    const none = sample.map((g) => ({ ...g, drop_weight: 0 }));
    expect(pickGrade(none, () => 0.5)?.key).toBe('normal');
    expect(lowestGrade(sample)?.key).toBe('normal');
    expect(pickGrade([], () => 0.5)).toBeUndefined();
  });
});
