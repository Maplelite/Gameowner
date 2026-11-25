import { describe, expect, it } from 'vitest';
import type { ExpressionEngine } from '@mmorpg/sdk';
import { CoreExpressionEngine } from '../../../packages/core/src/registries/expressions.js';
import { Ownership } from '../../../packages/core/src/owner.js';
import { compileStats, STAT_CONTEXT, StatBlock, type StatDef } from '../src/stat-engine.js';

function engine(): ExpressionEngine {
  const e = new CoreExpressionEngine(new Ownership(), () => {}, 1).forOwner('characters');
  e.defineContext({
    name: STAT_CONTEXT,
    returns: 'number',
    variables: { level: 'number' },
    functions: [{ name: 'stat', params: ['key'], returns: 'number' }],
  });
  return e;
}

const stat = (key: string, over: Partial<StatDef> = {}): StatDef => ({
  key,
  kind: 'base',
  value_type: 'integer',
  default_value: 0,
  min: null,
  max: null,
  formula: '',
  ...over,
});

/** A small sample game: STR and an HP base feed max HP; attack reads max HP's inputs. */
const SAMPLE: StatDef[] = [
  // Listed before the stats it reads: the sheet orders derived stats by what they read.
  stat('attack', { kind: 'derived', formula: 'stat(str) * 2 + stat(max_hp) / 50' }),
  stat('max_hp', { kind: 'derived', formula: 'stat(hp_base) + stat(str) * 5 + level * 10' }),
  stat('str', { default_value: 4 }),
  stat('hp_base', { default_value: 50 }),
  stat('crit', { kind: 'rating', value_type: 'decimal', default_value: 5, max: 100 }),
];

function sheet(defs: StatDef[] = SAMPLE) {
  const { sheet, problems } = compileStats(defs, engine());
  expect(problems).toEqual([]);
  return sheet!;
}

describe('stat engine', () => {
  it('computes derived stats in dependency order from base values and the level', () => {
    const s = sheet();
    expect(s.order.indexOf('max_hp')).toBeLessThan(s.order.indexOf('attack'));
    const b = new StatBlock(s, { str: 10 }, 3);
    // max_hp = 50 + 10 * 5 + 3 * 10 = 130; attack = 20 + 130 / 50 = 22.6, rounded down.
    expect(b.all()).toMatchObject({ str: 10, hp_base: 50, max_hp: 130, attack: 22, crit: 5 });
    b.setLevel(4);
    expect(b.value('max_hp')).toBe(140);
  });

  it('keeps a fixed derived stat at its given value, and stats that read it see that value', () => {
    // A monster that writes its max HP (mobs, B5.6): no formula, and attack reads 500.
    const b = new StatBlock(sheet(), { str: 10, max_hp: 500 }, 3, ['max_hp']);
    expect(b.all()).toMatchObject({ max_hp: 500, attack: 30 });
    // Not fixed: the written value is ignored, as for a player.
    expect(new StatBlock(sheet(), { str: 10, max_hp: 500 }, 3).value('max_hp')).toBe(130);
  });

  it('applies modifiers in three stages: flat, summed percent, then multipliers', () => {
    const b = new StatBlock(sheet(), { str: 10 }, 1);
    b.addModifier({ source: 'equip:sword', stat: 'str', stage: 'flat', value: 5 });
    b.addModifier({ source: 'buff:rage', stat: 'str', stage: 'percent', value: 10 });
    b.addModifier({ source: 'buff:might', stat: 'str', stage: 'percent', value: 10 });
    b.addModifier({ source: 'buff:giant', stat: 'str', stage: 'multiplier', value: 2 });
    // (10 + 5) * 1.2 * 2 = 36; max_hp sees the modified STR: 50 + 180 + 10.
    expect(b.value('str')).toBe(36);
    expect(b.value('max_hp')).toBe(240);
    // A modifier on a derived stat applies after its formula.
    b.addModifier({ source: 'passive:vigor', stat: 'max_hp', stage: 'percent', value: 50 });
    expect(b.value('max_hp')).toBe(360);
    expect(b.breakdown('str')).toEqual({
      base: 10,
      modifiers: [
        { source: 'equip:sword', stage: 'flat', value: 5 },
        { source: 'buff:rage', stage: 'percent', value: 10 },
        { source: 'buff:might', stage: 'percent', value: 10 },
        { source: 'buff:giant', stage: 'multiplier', value: 2 },
      ],
      value: 36,
    });
    expect(b.removeBySource('buff:giant')).toBe(1);
    expect(b.value('str')).toBe(18);
  });

  it('drops modifiers when they expire', () => {
    const b = new StatBlock(sheet(), {}, 1);
    b.addModifier({ source: 'buff:luck', stat: 'crit', stage: 'flat', value: 10, expiresAt: 1000 });
    expect(b.value('crit', 999)).toBe(15);
    expect(b.value('crit', 1000)).toBe(5);
  });

  it('clamps each stat as it is computed, so stats that read it see the clamped value', () => {
    const s = sheet([
      stat('str', { default_value: 4, max: 20 }),
      stat('double', { kind: 'derived', formula: 'stat(str) * 2' }),
    ]);
    const b = new StatBlock(s, { str: 50 }, 1);
    expect(b.value('str')).toBe(20);
    expect(b.value('double')).toBe(40);
  });

  it('keeps decimals for decimal stats and rounds integer stats down', () => {
    const b = new StatBlock(sheet(), {}, 1);
    b.addModifier({ source: 'gem', stat: 'crit', stage: 'flat', value: 0.25 });
    expect(b.value('crit')).toBe(5.25);
  });

  it('picks up a new stat from new definitions without losing modifiers', () => {
    const b = new StatBlock(sheet(), { str: 10 }, 1);
    b.addModifier({ source: 'equip:ring', stat: 'str', stage: 'flat', value: 1 });
    b.rebind(
      sheet([
        ...SAMPLE.filter((d) => d.key !== 'max_hp'),
        stat('cha', { default_value: 7 }),
        stat('max_hp', {
          kind: 'derived',
          formula: 'stat(hp_base) + stat(str) * 5 + stat(cha) + level * 10',
        }),
      ]),
    );
    expect(b.value('cha')).toBe(7);
    expect(b.value('max_hp')).toBe(50 + 55 + 7 + 10);
  });

  it('refuses formulas that do not compile, read unknown stats, sit on base stats or loop', () => {
    const problems = compileStats(
      [
        stat('str'),
        stat('a', { kind: 'derived', formula: 'stat(b) + 1' }),
        stat('b', { kind: 'derived', formula: 'stat(a) * 2' }),
        stat('c', { kind: 'derived', formula: 'stat(wisdom)' }),
        stat('d', { kind: 'derived', formula: 'stat(str) +' }),
        stat('e', { kind: 'derived' }),
        stat('f', { formula: '1' }),
      ],
      engine(),
    ).problems;
    const by = (key: string) => problems.filter((p) => p.key === key).map((p) => p.message);
    expect(problems.some((p) => /cycle: (a -> b -> a|b -> a -> b)/.test(p.message))).toBe(true);
    expect(by('c')).toEqual(['formula reads unknown stat wisdom']);
    expect(by('d')[0]).toMatch(/^formula: /);
    expect(by('e')).toEqual(['a derived stat needs a formula']);
    expect(by('f')).toEqual(['a base stat has no formula']);
  });
});
