import { describe, expect, it } from 'vitest';
import { statusDefs } from '../src/index.js';

describe('status content (B5.4c)', () => {
  it('a version 2 status gets no special states and ends only by its own rules', () => {
    const v2 = statusDefs.migrations![2]!({
      key: 'haste',
      category: 'buff',
      states: null,
      ends_on: null,
    });
    expect(statusDefs.schema.parse(v2)).toMatchObject({ states: [], ends_on: [] });
  });

  it('special states and early ends are checked', () => {
    const ok = statusDefs.schema.safeParse({
      key: 'dark_sight',
      category: 'special',
      states: ['stealth'],
      ends_on: ['hitting'],
    });
    expect(ok.success).toBe(true);
    const bad = statusDefs.schema.safeParse({
      key: 'flying',
      category: 'special',
      states: ['flying'],
    });
    expect(bad.success).toBe(false);
  });
});

describe('status looks (B5.9b)', () => {
  it('a version 3 status gets no look of its own: its category colour, no effect', () => {
    const v3 = statusDefs.migrations![3]!({
      key: 'burn',
      category: 'damage_over_time',
      look: null,
    });
    expect(statusDefs.schema.parse(v3).look).toEqual({ tint: '', effect: '' });
  });

  it('a look is a colour written #rrggbb (or empty) and an effect name', () => {
    const ok = statusDefs.schema.safeParse({
      key: 'burn',
      category: 'damage_over_time',
      look: { tint: '#FF8844', effect: 'burn' },
    });
    expect(ok.success).toBe(true);
    const bad = statusDefs.schema.safeParse({
      key: 'burn',
      category: 'damage_over_time',
      look: { tint: 'orange' },
    });
    expect(bad.success).toBe(false);
  });
});

describe('status look effects (B5.9b)', () => {
  const warnings = (look: { tint?: string; effect?: string }) => {
    const out: string[] = [];
    statusDefs.validate!(
      [statusDefs.schema.parse({ key: 'burn', category: 'damage_over_time', look })],
      { error: () => {}, warning: (m) => void out.push(m), rows: () => [] },
    );
    return out;
  };

  it('a look names looping art the client has, or none', () => {
    expect(warnings({ effect: 'poison' })).toEqual([]);
    expect(warnings({})).toEqual([]);
    expect(warnings({ effect: 'freeze' })).toEqual([
      'look: freeze is not effect art the client has',
    ]);
    expect(warnings({ effect: 'hit' })).toEqual(['look: hit plays once, so it cannot last']);
  });
});
