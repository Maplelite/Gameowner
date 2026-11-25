import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineModule, MapGrid, type EntityId, type z } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions from '@mmorpg/module-sessions';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import skills, {
  ALWAYS_SHOWN,
  CAST_COLUMNS,
  castValues,
  COLUMN_FIELDS,
  columnNameKey,
  effectColumn,
  skillDefs,
  type CastValues,
  type SkillsApi,
} from '../src/index.js';
import { SKILL_WINDOW_STRINGS } from '../src/strings.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

/**
 * Skill levels say what each level does (E19): the level table's columns are the numbers a
 * cast reads, each with a plain name; at levels 1, 5 and 10 a skill made like the editor's
 * Levels table makes it (with fill-down) deals the damage, hits the monsters, gives the buff
 * (its stat bonus and its length) and heals the amount its table says; skills with no table
 * are as they were.
 */

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);

/** Where each column shows in what castValues returns. */
const READ: Record<(typeof CAST_COLUMNS)[number], (v: CastValues) => number> = {
  damage_percent: (v) => v.damagePercent,
  hits: (v) => v.hits,
  max_targets: (v) => v.maxTargets,
  range: (v) => v.range,
  mp_cost: (v) => v.mp,
  cooldown_ms: (v) => v.cooldownMs,
  windup_ms: (v) => v.windupMs,
  recovery_ms: (v) => v.recoveryMs,
  width: (v) => v.width,
  left: (v) => v.box.left,
  top: (v) => v.box.top,
  right: (v) => v.box.right,
  bottom: (v) => v.box.bottom,
  falloff: (v) => v.falloff,
  pierce: (v) => v.pierce,
  ignore_defense: (v) => v.ignoreDefense,
  mp_percent: (v) => v.mpPercent,
  hp_cost: (v) => v.hp,
  hp_percent: (v) => v.hpPercent,
  ammo_cost: (v) => v.ammo,
  charges: (v) => v.charges,
  recharge_ms: (v) => v.rechargeMs,
  duration_ms: (v) => v.durationMs,
  distance: (v) => v.distance,
  jumps: (v) => v.jumps,
  jump_range: (v) => v.jumpRange,
  jump_falloff: (v) => v.jumpFalloff,
  charge_ms: (v) => v.chargeMs,
  charge_bonus: (v) => v.chargeBonus,
  pulse_ms: (v) => v.pulseMs,
  channel_ms: (v) => v.channelMs,
  transform_ms: (v) => v.transformMs,
  tip_from: (v) => v.tipFrom,
  tip_percent: (v) => v.tipPercent,
  bar_percent: (v) => v.barPercent,
  trigger_chance: (v) => v.triggerChance,
  trigger_cooldown_ms: (v) => v.triggerCooldownMs,
  hp_below: (v) => v.hpBelow,
  revive_percent: (v) => v.revivePercent,
};

/** A row with `value` at a dotted path. */
function withField(path: string, value: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let at = out;
  const parts = path.split('.');
  for (const part of parts.slice(0, -1)) at = (at[part] = {}) as Record<string, unknown>;
  at[parts.at(-1)!] = value;
  return out;
}

/** Ten levels the way the editor's Fill writes them: only cells that change are set. */
const TABLE = [
  // Damage 120 and 10 more a level; 1 monster and 1 more a level up to 6; a buff of 100
  // percent and 10 more a level lasting 30 s and 2 s more a level; heals 20, 30 at level 3,
  // 60 at level 8 (fill-down between).
  { damage_percent: 120, max_targets: 1, buff_percent: 100, buff_ms: 30_000, heal_amount: 20 },
  { damage_percent: 130, max_targets: 2, buff_percent: 110, buff_ms: 32_000 },
  { damage_percent: 140, max_targets: 3, buff_percent: 120, buff_ms: 34_000, heal_amount: 30 },
  { damage_percent: 150, max_targets: 4, buff_percent: 130, buff_ms: 36_000 },
  { damage_percent: 160, max_targets: 5, buff_percent: 140, buff_ms: 38_000 },
  { damage_percent: 170, max_targets: 6, buff_percent: 150, buff_ms: 40_000 },
  { damage_percent: 180, buff_percent: 160, buff_ms: 42_000 },
  { damage_percent: 190, buff_percent: 170, buff_ms: 44_000, heal_amount: 60 },
  { damage_percent: 200, buff_percent: 180, buff_ms: 46_000 },
  { damage_percent: 210, buff_percent: 190, buff_ms: 48_000 },
];

const ATTACK = 71;
const CRY = 72;
const MEND = 73;
const OLD_ATTACK = 74;
const OLD_CRY = 75;

const SKILLS = [
  // Rising Blade: what each level hits, from the table.
  skill({
    id: ATTACK,
    max_level: 10,
    targeting: { shape: 'circle', range: 80 },
    levels: TABLE.map(({ damage_percent, max_targets }) => ({
      damage_percent,
      ...(max_targets === undefined ? {} : { max_targets }),
    })),
  }),
  // Battle Cry: a buff on the caster whose amount and length are level columns.
  skill({
    id: CRY,
    category: 'buff',
    max_level: 10,
    targeting: { filter: 'self' },
    effects: [
      {
        type: 'status-effects.apply',
        params: { status: 'might', duration_ms: '@buff_ms', potency: '@buff_percent' },
      },
    ],
    levels: TABLE.map(({ buff_percent, buff_ms }) => ({ buff_percent, buff_ms })),
  }),
  // Mend: a self heal whose amount is a level column, set at levels 1, 3 and 8 only.
  skill({
    id: MEND,
    max_level: 10,
    targeting: { filter: 'self' },
    effects: [{ type: 'combat.heal', params: { amount: '@heal_amount' } }],
    levels: TABLE.map(({ heal_amount }): Record<string, number> =>
      heal_amount === undefined ? {} : { heal_amount },
    ),
  }),
  // Skills with no table: their own numbers at every level.
  skill({
    id: OLD_ATTACK,
    max_level: 10,
    targeting: { shape: 'circle', range: 80, max_targets: 2 },
    damage: { percent: 150 },
  }),
  skill({
    id: OLD_CRY,
    category: 'buff',
    max_level: 10,
    targeting: { filter: 'self' },
    effects: [{ type: 'status-effects.apply', params: { status: 'might' } }],
  }),
];

describe('the level columns (E19)', () => {
  it('every column a cast reads has a plain name, and so has every column the editor makes', () => {
    const named = (key: string) => {
      const k = columnNameKey(key);
      return SKILL_WINDOW_STRINGS[k.key];
    };
    for (const key of CAST_COLUMNS) expect(named(key), key).toBeTruthy();
    for (const kind of ['buff', 'debuff'] as const) {
      for (const n of [1, 2, 7, 12]) {
        for (const part of ['ms', 'percent'] as const) {
          expect(named(effectColumn(kind, n, part)), effectColumn(kind, n, part)).toBeTruthy();
        }
      }
    }
    for (const kind of ['heal', 'shield'] as const) {
      expect(named(effectColumn(kind, 1, 'amount'))).toBeTruthy();
      expect(named(effectColumn(kind, 3, 'amount'))).toBeTruthy();
    }
    expect(effectColumn('buff', 1, 'ms')).toBe('buff_ms');
    expect(effectColumn('buff', 2, 'percent')).toBe('buff2_percent');
    expect(columnNameKey('buff2_ms')).toEqual({
      key: 'skills.column.buff_n_ms',
      params: { n: 2 },
    });
    expect(columnNameKey('max_targets')).toEqual({ key: 'skills.column.max_targets' });
    expect(SKILL_WINDOW_STRINGS['skills.column.max_targets']).toBe('Monsters hit');
    expect(SKILL_WINDOW_STRINGS['skills.column.windup_ms']).toBe('Cast time');
    expect(ALWAYS_SHOWN.every((k) => (CAST_COLUMNS as readonly string[]).includes(k))).toBe(true);
  });

  it('each column changes what the cast reads, over the field the column stands for', () => {
    for (const key of CAST_COLUMNS) {
      // A level sets it: the cast reads the level's value.
      const value = key === 'revive_percent' || key.endsWith('percent') ? 37 : 3;
      const leveled = castValues(skill({ id: 1, levels: [{ [key]: value }] }), 1);
      expect(READ[key](leveled), key).toBe(value);
      // No level sets it: the cast reads the skill's own field (COLUMN_FIELDS).
      const path = COLUMN_FIELDS[key];
      if (path === null) continue;
      const own = key.endsWith('_ms') ? 2000 : 7;
      const plain = castValues(skill({ id: 1, ...withField(path, own) }), 1);
      expect(READ[key](plain), key).toBe(own);
    }
  });

  it('at levels 1, 5 and 10 the table’s numbers, with fill-down; no table, no change', () => {
    const [attack, cry, mend, old] = [SKILLS[0]!, SKILLS[1]!, SKILLS[2]!, SKILLS[3]!];
    const at = (s: typeof attack, level: number) => castValues(s, level);
    expect([1, 5, 10].map((l) => at(attack, l).damagePercent)).toEqual([120, 160, 210]);
    // Six is the top: levels 7 to 10 set no monsters, so they keep level 6's.
    expect([1, 5, 6, 7, 10].map((l) => at(attack, l).maxTargets)).toEqual([1, 5, 6, 6, 6]);
    expect([1, 5, 10].map((l) => at(cry, l).row)).toEqual([
      { buff_percent: 100, buff_ms: 30_000 },
      { buff_percent: 140, buff_ms: 38_000 },
      { buff_percent: 190, buff_ms: 48_000 },
    ]);
    expect([1, 2, 5, 8, 10].map((l) => at(mend, l).row.heal_amount)).toEqual([20, 20, 30, 60, 60]);
    // Past the table's last row a level keeps it: a level 12 reads level 10.
    expect(at(attack, 12).damagePercent).toBe(210);
    for (const level of [1, 5, 10]) {
      expect([at(old, level).damagePercent, at(old, level).maxTargets]).toEqual([150, 2]);
    }
  });
});

let ts: TestServer;
let api: SkillsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let statuses: StatusEffectsApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      skills: '^0.1.0',
      combat: '^0.1.0',
      characters: '^0.1.0',
      'core-world': '^0.1.0',
      'status-effects': '^0.1.0',
    },
  },
  start(c) {
    api = c.modules.api<SkillsApi>('skills')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
  },
});

async function start() {
  await resetDatabase();
  ts = testServer([
    accounts,
    characters,
    world,
    movement,
    sessions,
    combat,
    statusEffects,
    skills,
    probe,
  ]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  const grid = new MapGrid({ width: 30, height: 20, tileSize: 32 });
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 30, height: 20 }), a);
  for (const row of chunkRows(1, grid)) await c.saveDraft(mapChunks, row, a);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['move_speed', 150],
    ['max_hp', 1000],
    ['max_mp', 50],
    ['attack_speed', 0],
    ['defense', 0],
    ['str', 5],
  ] as const) {
    await c.saveDraft(
      statDefs,
      statDefs.schema.parse({ key, kind: 'base', default_value: value }),
      a,
    );
  }
  for (const key of ['hp', 'mp']) {
    await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key, max_stat: `max_${key}` }), a);
  }
  // Ten damage a hit at 100 percent, every time.
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      mastery_percent: 100,
    }),
    a,
  );
  // Might: +10 strength and +10% max HP for 10 s, its own numbers.
  await c.saveDraft(
    statusDefs,
    statusDefs.schema.parse({
      key: 'might',
      category: 'buff',
      duration_ms: 10_000,
      modifiers: [
        { stat: 'str', stage: 'flat', value: 10 },
        { stat: 'max_hp', stage: 'percent', value: 10 },
      ],
    }),
    a,
  );
  for (const s of SKILLS) await c.saveDraft(skillDefs, s, a);
  const published = await c.publish(a);
  await ts.server.settings.set('combat', {
    knockback: 0,
    flinchMs: 0,
    blinkMs: 0,
    reviveBlinkMs: 0,
    critRate: 0,
  });
  return published;
}

beforeEach(async () => {
  const { issues } = await start();
  expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;
const RIGHT = 0;
let clock = Date.now() + 60_000;
/** Moves skill and status time on, so the next cast is off cooldown. */
const later = () => {
  clock += 1000;
  vi.spyOn(Date, 'now').mockReturnValue(clock);
  api.casting.step(clock);
  statuses.step(clock);
};

/** A character on map 1 with every test skill learned once. */
async function player(email: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const id = character.id;
  await api.grant(id, 0, 60);
  for (const s of SKILLS) await api.learn(id, s.id);
  await chars.stats.load(id);
  const entity = worldApi.spawn(space(), { x: 100, y: 100 }, id);
  await api.levels(id);
  return { id, entity };
}

/** Raises every test skill of a character to `level`. */
async function raiseTo(id: number, level: number) {
  for (const s of SKILLS) {
    while (((await api.levels(id)).get(s.id) ?? 0) < level) await api.learn(id, s.id);
  }
}

/** Eight monsters in a tight ring right of the player, nearer than anything else. */
function pack(): EntityId[] {
  return Array.from({ length: 8 }, (_, i) => {
    const angle = (i / 8) * Math.PI * 2;
    const entity = worldApi.spawn(space(), {
      x: 100 + 30 + Math.cos(angle) * 14,
      y: 100 + Math.sin(angle) * 14,
    });
    fight.add(entity, { kind: 'monster', maxHp: 10_000, radius: 12 });
    return entity;
  });
}

/** What one cast did to a fresh pack: how many it hit and the damage each took. */
async function strike(id: number, skillId: number): Promise<{ hit: number; damage: number[] }> {
  const monsters = pack();
  ts.server.runTick();
  later();
  expect(await api.cast(id, skillId, { facing: RIGHT })).toEqual({ ok: true });
  const lost = monsters.map((m) => 10_000 - fight.health(m)!.hp).filter((d) => d > 0);
  for (const m of monsters) {
    fight.remove(m);
    worldApi.remove(m);
  }
  return { hit: lost.length, damage: [...new Set(lost)] };
}

describe('skill levels in play (E19)', () => {
  it('damage and monsters hit follow the table at levels 1, 5 and 10; a skill with no table does not change', async () => {
    const { id } = await player('blade@example.com');
    // Level 1: 120 percent of 10 on one monster.
    expect(await strike(id, ATTACK)).toEqual({ hit: 1, damage: [12] });
    expect(await strike(id, OLD_ATTACK)).toEqual({ hit: 2, damage: [15] });
    await raiseTo(id, 5);
    expect(await strike(id, ATTACK)).toEqual({ hit: 5, damage: [16] });
    await raiseTo(id, 10);
    // Level 10: 210 percent, and six monsters of the eight (level 6's six, filled down).
    expect(await strike(id, ATTACK)).toEqual({ hit: 6, damage: [21] });
    expect(await strike(id, OLD_ATTACK)).toEqual({ hit: 2, damage: [15] });
  });

  it('a buff’s stat bonus and length follow the table at levels 1, 5 and 10; a buff with no columns keeps its own', async () => {
    const { id, entity } = await player('cry@example.com');
    const str = () => chars.stats.value(id, 'str');
    const maxHp = () => chars.stats.value(id, 'max_hp');
    const might = () => statuses.list(entity).find((s) => s.key === 'might');
    expect(str()).toBe(5);
    const cast = async (skillId: number) => {
      statuses.removeKey(entity, 'might');
      later();
      expect(await api.cast(id, skillId, { facing: RIGHT })).toEqual({ ok: true });
      await vi.waitFor(() => expect(might()).toBeDefined());
      return { str: str(), maxHp: maxHp(), ms: might()!.remainingMs };
    };
    // Level 1: +10 strength (100 percent) and +10% max HP, for 30 s.
    expect(await cast(CRY)).toEqual({ str: 15, maxHp: 1100, ms: 30_000 });
    expect(await cast(OLD_CRY)).toEqual({ str: 15, maxHp: 1100, ms: 10_000 });
    await raiseTo(id, 5);
    // Level 5: 140 percent (+14, +14%) for 38 s.
    expect(await cast(CRY)).toEqual({ str: 19, maxHp: 1140, ms: 38_000 });
    await raiseTo(id, 10);
    // Level 10: 190 percent (+19, +19%) for 48 s; casting it again at a level replaces it.
    expect(await cast(CRY)).toEqual({ str: 24, maxHp: 1190, ms: 48_000 });
    later();
    expect(might()!.remainingMs).toBe(47_000);
    expect(await api.cast(id, CRY, { facing: RIGHT })).toEqual({ ok: true });
    await vi.waitFor(() => expect(might()!.remainingMs).toBe(48_000));
    expect(str()).toBe(24);
    // With no columns the buff is the status's own at level 10 too.
    expect(await cast(OLD_CRY)).toEqual({ str: 15, maxHp: 1100, ms: 10_000 });
    // It ends: the bonus goes.
    statuses.step(clock + 10_000);
    expect([str(), maxHp()]).toEqual([5, 1000]);
  });

  it('a heal’s amount follows the table at levels 1, 5 and 10, filled down between the levels it sets', async () => {
    const { id, entity } = await player('mend@example.com');
    ts.server.runTick();
    const healed = async () => {
      fight.damage(entity, 500, { kind: 'true' });
      const low = fight.health(entity)!.hp;
      later();
      expect(await api.cast(id, MEND, { facing: RIGHT })).toEqual({ ok: true });
      await vi.waitFor(() => expect(fight.health(entity)!.hp).toBeGreaterThan(low));
      const amount = fight.health(entity)!.hp - low;
      fight.heal(entity, 10_000, null);
      return amount;
    };
    expect(await healed()).toBe(20);
    await raiseTo(id, 5);
    expect(await healed()).toBe(30);
    await raiseTo(id, 10);
    expect(await healed()).toBe(60);
  });

  it('publish refuses a buff column the table does not have at level 1, and a negative amount', async () => {
    const dry = (row: z.input<typeof skillDefs.schema>) =>
      ts.server.content
        .validate({ with: [{ def: skillDefs, row: skill(row) }] })
        .then((issues) => issues.filter((i) => i.severity === 'error').map((i) => i.message));
    const cry = (levels: Record<string, number>[]) => ({
      id: 76,
      max_level: 3,
      targeting: { filter: 'self' as const },
      effects: [
        {
          type: 'status-effects.apply',
          params: { status: 'might', potency: '@buff_percent' },
        },
      ],
      levels,
    });
    expect(await dry(cry([{ buff_percent: 100 }, {}, { buff_percent: 150 }]))).toEqual([]);
    expect(await dry(cry([{}, { buff_percent: 150 }]))).toEqual([
      'effect 1, level 1: @buff_percent is not a column of the level table',
    ]);
    expect(await dry(cry([{ buff_percent: 100 }, { buff_percent: -10 }]))).toEqual([
      expect.stringContaining('effect 1, level 2'),
    ]);
  });
});
