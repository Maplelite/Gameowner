import { describe, expect, it } from 'vitest';
import { CAST_COLUMNS, castValues, skillDefs } from '@mmorpg/module-skills';
import {
  bindSlots,
  castBase,
  clearColumn,
  effectSlots,
  fillColumn,
  fillValues,
  fitLevels,
  fromShown,
  levelRow,
  setCell,
  toShown,
  valueAt,
  type SkillLike,
  type StatusLike,
} from '../src/skills/levels.js';

/**
 * The Skills tab's Levels table (E19): cells and fill-down, the Fill helper, the skill's own
 * numbers under an empty level 1 (the same as the server's castValues), and the columns a
 * skill's buffs and heals read once a level sets them.
 */

const parse = (row: Record<string, unknown>) => skillDefs.schema.parse({ id: 1, ...row });
const asLike = (row: ReturnType<typeof parse>) => row as unknown as SkillLike;

const STATUSES: Record<string, StatusLike> = {
  rage: { category: 'buff', duration_ms: 30_000, modifiers: [{ stat: 'str', value: 10 }] },
  ward: { category: 'buff', duration_ms: 8000, modifiers: [{ stat: 'defense', value: 5 }] },
  bleed: { category: 'damage_over_time', duration_ms: 6000, modifiers: [] },
};
const statusOf = (key: string) => STATUSES[key];

describe('the level table’s cells (E19)', () => {
  it('a set cell holds its level; an empty one keeps the level above; empty rows at the end go', () => {
    let levels = setCell([], 3, 'damage_percent', 150);
    expect(levels).toEqual([{}, {}, { damage_percent: 150 }]);
    levels = setCell(levels, 1, 'damage_percent', 110);
    expect([1, 2, 3, 4].map((l) => valueAt(levels, 'damage_percent', l, 100))).toEqual([
      110, 110, 150, 150,
    ]);
    // Before level 1 sets one, the skill's own number shows.
    expect(valueAt([], 'damage_percent', 5, 100)).toBe(100);
    levels = setCell(levels, 3, 'damage_percent', undefined);
    expect(levels).toEqual([{ damage_percent: 110 }]);
    expect(clearColumn(levels, 'damage_percent')).toEqual([]);
    // No more rows than levels when saved.
    expect(fitLevels([{ hits: 1 }, { hits: 2 }, { hits: 3 }], 2)).toEqual([
      { hits: 1 },
      { hits: 2 },
    ]);
    expect(fitLevels([{ hits: 1 }, {}, {}], 10)).toEqual([{ hits: 1 }]);
  });

  it('times are typed in seconds and kept in milliseconds', () => {
    expect(fromShown('cooldown_ms', 1.5)).toBe(1500);
    expect(fromShown('cooldown_ms', 0.3333)).toBe(333);
    expect(toShown('buff_ms', 32_000)).toBe(32);
    expect(fromShown('damage_percent', 12.5)).toBe(12.5);
  });
});

describe('Fill (E19)', () => {
  it('adds a number a level up to a top, and writes only the cells that change', () => {
    const targets = fillValues('max_targets', { start: 1, change: 1, how: 'add', stop: 6 }, 10);
    expect(targets).toEqual([1, 2, 3, 4, 5, 6, 6, 6, 6, 6]);
    const damage = fillValues('damage_percent', { start: 120, change: 10, how: 'add' }, 10);
    expect(damage).toEqual([120, 130, 140, 150, 160, 170, 180, 190, 200, 210]);
    let levels = fillColumn([], 'max_targets', targets);
    levels = fillColumn(levels, 'damage_percent', damage);
    expect(levels).toHaveLength(10);
    // Levels 7 to 10 keep 6 monsters by fill-down: their rows do not repeat it.
    expect(levels.slice(6).every((r) => r.max_targets === undefined)).toBe(true);
    expect([1, 5, 6, 10].map((l) => levelRow(levels, l).max_targets)).toEqual([1, 5, 6, 6]);
    // Filling again replaces the column.
    levels = fillColumn(levels, 'max_targets', [3, 3, 3]);
    expect(levels[0]).toEqual({ damage_percent: 120, max_targets: 3 });
    expect(levels.slice(1).every((r) => r.max_targets === undefined)).toBe(true);
  });

  it('a percent of the level above, a falling change that stops at a bottom, and rounding per column', () => {
    expect(fillValues('range', { start: 100, change: 10, how: 'percent' }, 4)).toEqual([
      100, 110, 121, 133.1,
    ]);
    // Whole numbers for monsters hit; milliseconds whole.
    expect(fillValues('hits', { start: 1, change: 50, how: 'percent' }, 4)).toEqual([1, 2, 2, 3]);
    expect(
      fillValues('cooldown_ms', { start: 5000, change: -750, how: 'add', stop: 2500 }, 6),
    ).toEqual([5000, 4250, 3500, 2750, 2500, 2500]);
  });
});

describe('the skill’s own numbers under an empty level 1 (E19)', () => {
  const rows = [
    parse({}),
    parse({ targeting: { filter: 'ally', range: 140, max_targets: 3 } }),
    parse({
      damage: { percent: 220, hits: 3, ignore_defense: 20 },
      cost: { mp: 12, hp: 4 },
      timing: { cooldown_ms: 4000, charges: 2, recharge_ms: 3000 },
      casting: { windup_ms: 300, recovery_ms: 200 },
      targeting: { shape: 'box', box: { left: -5, top: -15, right: 90, bottom: 15 } },
      spawn: { duration_ms: 2500 },
      revive: { hp_percent: 0 },
    }),
  ];

  it('is the number the server casts with: writing it in level 1 changes nothing', () => {
    for (const row of rows) {
      const plain = castValues(row, 1);
      for (const key of CAST_COLUMNS) {
        const filled = castValues(parse({ ...row, levels: [{ [key]: castBase(row, key) }] }), 1);
        expect({ ...filled, row: {} }, key).toEqual({ ...plain, row: {} });
      }
    }
  });
});

describe('the columns of buffs and heals (E19)', () => {
  const skill = (effects: SkillLike['effects'], levels: SkillLike['levels'] = []) =>
    ({ max_level: 10, levels, effects }) as SkillLike;
  const apply = (status: string, params: Record<string, unknown> = {}) => ({
    type: 'status-effects.apply',
    params: { status, ...params },
  });

  it('names a buff’s length and amount, a second buff’s, a debuff’s and a heal’s', () => {
    const slots = effectSlots(
      skill([
        apply('rage'),
        apply('ward'),
        apply('bleed'),
        { type: 'combat.heal', params: { amount: 15 } },
        { type: 'combat.shield', params: {} },
      ]),
      statusOf,
    );
    expect(slots.map((s) => [s.effect, s.param, s.column, s.base])).toEqual([
      [0, 'duration_ms', 'buff_ms', 30_000],
      [0, 'potency', 'buff_percent', 100],
      [1, 'duration_ms', 'buff2_ms', 8000],
      [1, 'potency', 'buff2_percent', 100],
      // A damage over time has no stat bonus to scale: only its length.
      [2, 'duration_ms', 'debuff_ms', 6000],
      [3, 'amount', 'heal_amount', 15],
      [4, 'amount', 'shield_amount', 0],
    ]);
  });

  it('keeps a column a param already names, and skips a name something else uses', () => {
    const slots = effectSlots(
      skill([
        apply('rage', { duration_ms: '@rage_ms' }),
        apply('ward', { potency: '@buff_percent' }),
        { type: 'combat.heal', params: { amount: '@heal' } },
      ]),
      statusOf,
    );
    expect(slots.map((s) => [s.column, s.bound])).toEqual([
      ['rage_ms', true],
      // buff_percent is ward's: rage's amount is the second buff's.
      ['buff2_percent', false],
      ['buff_ms', false],
      ['buff_percent', true],
      ['heal', true],
    ]);
  });

  it('a column a level sets is read by its param (level 1 gets the grey number); none, and it goes back', () => {
    const row = skill(
      [apply('rage'), { type: 'combat.heal', params: { amount: 15 } }],
      [{}, { buff_ms: 32_000 }, { heal_amount: 30 }],
    );
    const bound = bindSlots(row, effectSlots(row, statusOf));
    expect(bound.effects).toEqual([
      apply('rage', { duration_ms: '@buff_ms' }),
      { type: 'combat.heal', params: { amount: '@heal_amount' } },
    ]);
    // Level 1 shows the status's own 30 s and the heal's 15 in grey: that is what is saved.
    expect(bound.levels[0]).toEqual({ buff_ms: 30_000, heal_amount: 15 });
    // The amount (potency) has no column set: it is not bound.
    expect(bound.effects[0]!.params.potency).toBeUndefined();
    // Cleared again: the length is the status's own and the heal its base again.
    const cleared = { ...bound, levels: [] };
    const back = bindSlots(cleared, effectSlots(cleared, statusOf));
    expect(back.effects).toEqual([apply('rage'), { type: 'combat.heal', params: { amount: 0 } }]);
  });

  it('what the editor saves the server casts: a buff that grows and a heal at levels 1, 5 and 10', () => {
    let levels = fillColumn(
      [],
      'buff_percent',
      fillValues('buff_percent', { start: 100, change: 10, how: 'add' }, 10),
    );
    levels = fillColumn(
      levels,
      'buff_ms',
      fillValues('buff_ms', { start: 30_000, change: 2000, how: 'add' }, 10),
    );
    levels = setCell(levels, 5, 'heal_amount', 40);
    const row = parse({
      max_level: 10,
      targeting: { filter: 'self' },
      effects: [apply('rage'), { type: 'combat.heal', params: { amount: 20 } }],
      levels,
    });
    const bound = bindSlots(asLike(row), effectSlots(asLike(row), statusOf));
    const saved = parse({ ...bound, levels: fitLevels(bound.levels, bound.max_level) });
    const at = (level: number) => {
      const v = castValues(saved, level);
      const [buff, heal] = saved.effects;
      const read = (p: unknown) => (typeof p === 'string' ? v.row[p.slice(1)] : p);
      return [
        read(buff!.params.potency),
        read(buff!.params.duration_ms),
        read(heal!.params.amount),
      ];
    };
    expect(at(1)).toEqual([100, 30_000, 20]);
    expect(at(5)).toEqual([140, 38_000, 40]);
    expect(at(10)).toEqual([190, 48_000, 40]);
  });
});
