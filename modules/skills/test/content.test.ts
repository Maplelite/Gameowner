import { describe, expect, it } from 'vitest';
import type { ValidationContext, z } from '@mmorpg/sdk';
import { bindEffects, castValues, needsTarget, passiveModifiers, skillDefs } from '../src/index.js';

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);

describe('cast data (B5.4b)', () => {
  it('level columns override the cast fields, filling down', () => {
    const strike = skill({
      id: 1,
      max_level: 3,
      targeting: { range: 80 },
      levels: [{ damage_percent: 200, mp_cost: 10, cooldown_ms: 1000 }, { damage_percent: 250 }],
    });
    expect(castValues(strike, 1)).toMatchObject({ damagePercent: 200, mp: 10, cooldownMs: 1000 });
    expect(castValues(strike, 2)).toMatchObject({ damagePercent: 250, mp: 10, range: 80 });
    expect(castValues(strike, 3)).toMatchObject({ damagePercent: 250 });
    const blood = skill({ id: 2, cost: { mp: 5, hp: 150 } });
    expect(castValues(blood, 1)).toMatchObject({ damagePercent: 100, mp: 5, hp: 150, hits: 1 });
  });

  it('@column params take the level value; a missing column stays as written', () => {
    const effects = [
      { type: 'combat.heal', params: { amount: '@heal', percent: '@nothing', note: 'x' } },
    ];
    expect(bindEffects(effects, { heal: 15 })).toEqual([
      { type: 'combat.heal', params: { amount: 15, percent: '@nothing', note: 'x' } },
    ]);
  });

  it('schema version 1 rows get the cast defaults', () => {
    const v1 = skillDefs.migrations![1]!({ id: 3, casting: null, cost: null, effects: null });
    const row = skillDefs.schema.parse(v1);
    expect(row.casting).toMatchObject({ windup_ms: 0, active_ms: [0], move_allowed: true });
    expect(row.cost).toMatchObject({ mp: 0, resource: 'mp' });
    expect(row.effects).toEqual([]);
  });
});

describe('master levels (B5.4d)', () => {
  const upgrade = (row: Record<string, unknown>) =>
    skillDefs.schema.parse(skillDefs.migrations![3]!(row));
  const problems = (rows: z.input<typeof skillDefs.schema>[]) => {
    const out: string[] = [];
    const ctx = { error: (m: string) => void out.push(m), warning: () => {} };
    skillDefs.validate!(rows.map(skill), ctx as unknown as ValidationContext);
    return out;
  };

  it('a version 3 row keeps its numbers: its master levels become levels above a cap', () => {
    // Max 10 with 20 levels only a book opened: max 30, and points stop at 10.
    expect(upgrade({ id: 1, max_level: 10, master_level: 20, book: false })).toMatchObject({
      max_level: 30,
      master_level: 10,
    });
    // No master levels: no cap.
    expect(upgrade({ id: 2, max_level: 3, master_level: 0 })).toMatchObject({
      max_level: 3,
      master_level: null,
    });
    // A book skill's book taught its master levels too: they are all its book's, no cap.
    expect(upgrade({ id: 4, max_level: 1, master_level: 1, book: true })).toMatchObject({
      max_level: 2,
      master_level: null,
      book: true,
    });
    // A version 1 row goes through every migration.
    const v1 = skillDefs.migrations![1]!({ id: 3, max_level: 2, master_level: 1, book: false });
    expect(upgrade(skillDefs.migrations![2]!(v1))).toMatchObject({
      max_level: 3,
      master_level: 2,
      presentation: { screen_shake: 0 },
    });
  });

  it('a version 3 sheet row with only some of the master level fields is refused, not guessed', () => {
    const migrate = skillDefs.migrations![3]!;
    // Neither field (a sheet that leaves both out): nothing to change, so a draft keeps both.
    expect(migrate({ id: 1, name: 'skill.a' })).toEqual({ id: 1, name: 'skill.a' });
    // One without the other, or master levels without book: the new numbers would be made up.
    for (const row of [
      { id: 1, master_level: 20 },
      { id: 1, max_level: 10 },
      { id: 1, max_level: 10, master_level: 20 },
    ]) {
      expect(() => migrate(row)).toThrow(/max_level and master_level together/);
    }
    // book matters only with master levels.
    expect(migrate({ id: 1, max_level: 10, master_level: 0 })).toEqual({
      id: 1,
      max_level: 10,
      master_level: null,
    });
  });

  it('the starting cap is at most the maximum, and the level table no longer', () => {
    expect(skill({ id: 1 }).master_level).toBeNull();
    expect(problems([{ id: 1, max_level: 30, master_level: 10 }])).toEqual([]);
    expect(problems([{ id: 1, max_level: 30, master_level: 0 }])).toEqual([]);
    expect(problems([{ id: 1, max_level: 30, master_level: 31 }])).toEqual([
      'master_level (the starting cap, 31) is above max_level (30)',
    ]);
    expect(
      problems([{ id: 1, max_level: 2, master_level: 1, levels: [{ a: 1 }, { a: 2 }, { a: 3 }] }]),
    ).toEqual(['the level table has more rows than the skill has levels']);
  });
});

describe('skill kinds (B5.4c)', () => {
  it('a version 4 row gets no kinds; level columns set every kind number', () => {
    const v4 = skillDefs.migrations![4]!({ id: 5, passive: null, trigger: null, transform: null });
    const row = skillDefs.schema.parse(v4);
    expect(row.trigger).toMatchObject({ on: 'none', chance: 100, when: null, effects: [] });
    expect([row.movement.kind, row.chain.jumps, row.charge.max_ms, row.channel.pulse_ms]).toEqual([
      'none',
      0,
      0,
      0,
    ]);
    expect(row.transform).toMatchObject({ status: '', replaces: [], locked: false });
    expect(row.passive.modifiers).toEqual([]);
    const kinds = skill({
      id: 6,
      max_level: 2,
      levels: [
        {
          distance: 80,
          jumps: 2,
          jump_range: 90,
          jump_falloff: 20,
          charge_ms: 900,
          charge_bonus: 150,
          pulse_ms: 200,
          channel_ms: 2000,
          transform_ms: 7000,
          trigger_chance: 40,
          trigger_cooldown_ms: 300,
          hp_below: 25,
        },
        { distance: 9999, jumps: 3 },
      ],
    });
    expect(castValues(kinds, 1)).toMatchObject({
      distance: 80,
      jumps: 2,
      jumpRange: 90,
      jumpFalloff: 20,
      chargeMs: 900,
      chargeBonus: 150,
      pulseMs: 200,
      channelMs: 2000,
      transformMs: 7000,
      triggerChance: 40,
      triggerCooldownMs: 300,
      hpBelow: 25,
    });
    // A move goes 512 px at most; the rest fills down.
    expect(castValues(kinds, 2)).toMatchObject({ distance: 512, jumps: 3, jumpRange: 90 });
  });

  it("a passive's modifiers take their level's values", () => {
    const iron = skill({
      id: 7,
      category: 'passive',
      max_level: 2,
      passive: {
        modifiers: [
          { stat: 'max_hp', value: '@hp' },
          { stat: 'defense', stage: 'percent', value: 5 },
        ],
      },
      levels: [{ hp: 10 }, { hp: 30 }],
    });
    expect(passiveModifiers(iron, 2)).toEqual([
      { stat: 'max_hp', stage: 'flat', value: 30 },
      { stat: 'defense', stage: 'percent', value: 5 },
    ]);
  });
});

describe('needs a target (B5.5b)', () => {
  it('is on for a skill at enemies, off for ground, dash, teleport, self, ally, party and any skills, and an explicit value wins', () => {
    expect(needsTarget(skill({ id: 1 }))).toBe(true);
    expect(needsTarget(skill({ id: 2, spawn: { kind: 'projectile', speed: 400 } }))).toBe(true);
    expect(needsTarget(skill({ id: 3, spawn: { kind: 'zone', offset: 60 } }))).toBe(false);
    expect(needsTarget(skill({ id: 4, movement: { kind: 'dash', distance: 60 } }))).toBe(false);
    expect(needsTarget(skill({ id: 5, movement: { kind: 'teleport', distance: 90 } }))).toBe(false);
    for (const filter of ['self', 'ally', 'party', 'any'] as const) {
      expect(needsTarget(skill({ id: 6, targeting: { filter } }))).toBe(false);
    }
    expect(needsTarget(skill({ id: 7, targeting: { needs_target: false } }))).toBe(false);
    // The switch means something only for a skill at enemies: a self skill never needs one.
    expect(needsTarget(skill({ id: 8, targeting: { filter: 'self', needs_target: true } }))).toBe(
      false,
    );
    expect(needsTarget(skill({ id: 9, targeting: { needs_target: true } }))).toBe(true);
    // A toggle and a transformation only put a status on the caster.
    expect(
      needsTarget(skill({ id: 10, category: 'toggle', toggle: { status: 'aura' } } as never)),
    ).toBe(false);
    expect(needsTarget(skill({ id: 11, transform: { status: 'bear' } } as never))).toBe(false);
  });

  it('can_target_self is on unless the row switches it off', () => {
    expect(skill({ id: 1, targeting: { filter: 'ally' } }).targeting.can_target_self).toBe(true);
    expect(
      skill({ id: 2, targeting: { filter: 'ally', can_target_self: false } }).targeting
        .can_target_self,
    ).toBe(false);
  });
});
