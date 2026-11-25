import { describe, expect, it } from 'vitest';
import { checkName, compileNameRules, DEFAULT_RULES, SEED_NAME_RULES } from '../src/names.js';

describe('character names', () => {
  it('accepts Latin letters and digits by default (owner, character-names)', () => {
    expect(checkName(DEFAULT_RULES, 'Ana99')).toBeNull();
    expect(checkName(DEFAULT_RULES, '  Ana  ')).toBeNull();
    // Full-width letters fold to the Latin ones under NFKC.
    expect(checkName(DEFAULT_RULES, 'Ａｎａ')).toBeNull();
    expect(checkName(DEFAULT_RULES, 'Zoë')).toBe('characters');
    expect(checkName(DEFAULT_RULES, '小明明')).toBe('characters');
    expect(checkName(DEFAULT_RULES, 'Ana_99')).toBe('characters');
    expect(checkName(DEFAULT_RULES, 'Аna')).toBe('characters'); // a Cyrillic А
  });

  it('counts characters, not UTF-16 units', () => {
    const rules = compileNameRules([
      { kind: 'length', text: '', min: 3, max: 4 },
      { kind: 'pattern', text: '^[\\p{L}\\p{N}]+$', min: null, max: null },
    ]);
    expect(checkName(rules, '𝒜𝒷𝒸')).toBeNull(); // folds to Abc under NFKC
    expect(checkName(rules, '你好吗')).toBeNull();
    expect(checkName(rules, '你好')).toBe('too_short');
  });

  it('checks length before the pattern, then reserved and blocked words without case', () => {
    const rules = compileNameRules([
      { kind: 'pattern', text: '^[A-Z][a-z]+$', min: null, max: null },
      { kind: 'reserved', text: 'Admin', min: null, max: null },
      { kind: 'blocked', text: 'Gm', min: null, max: null },
    ]);
    expect(checkName(rules, 'x'.repeat(40))).toBe('too_long');
    expect(checkName(rules, 'ana')).toBe('characters');
    expect(checkName(rules, 'Admin')).toBe('reserved');
    expect(checkName(rules, 'Pigment')).toBe('blocked');
    expect(checkName(rules, 'Anika')).toBeNull();
  });

  it('sees through digits standing in for letters', () => {
    const rules = compileNameRules(SEED_NAME_RULES);
    expect(checkName(rules, '4dm1n')).toBe('blocked');
    expect(checkName(rules, 'St4ffy')).toBe('blocked');
    expect(checkName(rules, 'M0D')).toBe('reserved');
    expect(checkName(rules, 'Ana1999')).toBeNull();
  });

  it('starts a new game with 3 to 12 Latin letters and digits and the staff words', () => {
    const rules = compileNameRules(SEED_NAME_RULES);
    expect([rules.min, rules.max, rules.pattern.source]).toEqual([3, 12, '^[A-Za-z0-9]+$']);
    expect(checkName(rules, 'GM')).toBe('too_short');
    expect(checkName(rules, 'gm')).toBe('too_short');
    // A name may not start with the GM tag, nor hold a staff word anywhere.
    for (const name of ['Gm1', 'GMVera', 'GMSupport', 'gmAnika']) {
      expect(checkName(rules, name), name).toBe('reserved');
    }
    expect(checkName(rules, 'Support1')).toBe('blocked');
    expect(checkName(rules, 'TheDevTeam')).toBe('blocked');
    expect(checkName(rules, 'Owner')).toBe('reserved');
    // Short staff words stand alone only, so common names that start with them are fine.
    for (const name of ['Devon', 'Model', 'Sigma', 'Ragman']) {
      expect(checkName(rules, name), name).toBeNull();
    }
    expect(checkName(rules, 'TheGameMaster')).toBe('too_long');
    expect(checkName(rules, 'GameMaster1')).toBe('blocked');
  });
});
