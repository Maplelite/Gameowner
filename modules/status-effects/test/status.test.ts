import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defineModule,
  MapGrid,
  type ContentRow,
  type EntityId,
  type ModuleContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { resourceDefs, statDefs, type CharactersApi } from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import statusEffects, { modifierValue, statusDefs, type StatusEffectsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: StatusEffectsApi;
let fight: CombatApi;
let worldApi: WorldApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { combat: '^0.1.0', 'core-world': '^0.1.0', characters: '^0.1.0' },
    optional: { 'status-effects': '^0.1.0', movement: '^0.1.0' },
  },
  start(c) {
    ctx = c;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    api = c.modules.api<StatusEffectsApi>('status-effects')!;
  },
});

const status = (
  row: Partial<ContentRow<typeof statusDefs>> & {
    key: string;
    category: ContentRow<typeof statusDefs>['category'];
  },
) => statusDefs.schema.parse(row);

const STATUSES = [
  status({
    key: 'stun',
    category: 'crowd_control',
    duration_ms: 2000,
    blocks: ['move', 'attack', 'cast'],
    dispel: 'magic',
  }),
  status({
    key: 'poison',
    category: 'damage_over_time',
    duration_ms: 3000,
    tick_ms: 1000,
    tick_damage: 4,
    stacking: 'stack',
    max_stacks: 3,
    dispel: 'poison',
  }),
  status({
    key: 'haste',
    category: 'buff',
    duration_ms: 5000,
    cancellable: true,
    dispel: 'magic',
    modifiers: [{ stat: 'move_speed', stage: 'percent', value: 50 }],
  }),
  status({
    key: 'regen',
    category: 'heal_over_time',
    duration_ms: 2000,
    tick_ms: 500,
    tick_heal: 3,
  }),
  status({
    key: 'regen_aura',
    category: 'buff',
    duration_ms: 10_000,
    aura_radius: 100,
    aura_status: 'regen',
    aura_targets: 'friendly',
  }),
  status({ key: 'guard', category: 'buff', duration_ms: 3000, stacking: 'replace_stronger' }),
  // Buffs combat reads as stats (B5.1b).
  status({
    key: 'frenzy',
    category: 'buff',
    duration_ms: 5000,
    modifiers: [{ stat: 'attack_speed', stage: 'flat', value: 100 }],
  }),
  status({
    key: 'thorns',
    category: 'buff',
    duration_ms: 5000,
    stacking: 'stack',
    max_stacks: 2,
    modifiers: [{ stat: 'reflect', stage: 'flat', value: 50 }],
  }),
  // A buff of three kinds of bonus, for potency (E19): how a skill's level scales it.
  status({
    key: 'might',
    category: 'buff',
    duration_ms: 10_000,
    modifiers: [
      { stat: 'reflect', stage: 'flat', value: 10 },
      { stat: 'max_hp', stage: 'percent', value: 10 },
      { stat: 'move_speed', stage: 'multiplier', value: 1.2 },
    ],
  }),
  status({
    key: 'might_stack',
    category: 'buff',
    duration_ms: 10_000,
    stacking: 'stack',
    max_stacks: 3,
    modifiers: [{ stat: 'reflect', stage: 'flat', value: 10 }],
  }),
  status({
    key: 'might_strong',
    category: 'buff',
    duration_ms: 10_000,
    stacking: 'replace_stronger',
    modifiers: [{ stat: 'reflect', stage: 'flat', value: 10 }],
  }),
  // Free casts (B5.11b): two statuses in the state, and one that is not.
  status({ key: 'calm', category: 'special', duration_ms: 10_000, states: ['free_cast'] }),
  status({ key: 'calm2', category: 'special', duration_ms: 10_000, states: ['free_cast'] }),
  status({ key: 'dark', category: 'special', duration_ms: 10_000, states: ['stealth'] }),
  // Magic fire damage over time: combat's resistances to magic and to fire meet it (B5.1b).
  status({
    key: 'burn',
    category: 'damage_over_time',
    duration_ms: 1000,
    tick_ms: 1000,
    tick_damage: 10,
    damage_kind: 'magic',
    damage_element: 'fire',
  }),
];

// Hit reactions (B5.1c) are off here; modules/combat/test/reactions.test.ts tests them.
const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

async function start(withStatus: boolean) {
  await resetDatabase();
  const modules = [accounts, characters, world, movement, combat, probe];
  ts = testServer(withStatus ? [...modules.slice(0, 5), statusEffects, probe] : modules);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 20 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  for (const [key, value] of [
    ['move_speed', 150],
    ['max_hp', 100],
    ['attack_speed', 0],
    ['reflect', 0],
  ] as const) {
    await c.saveDraft(
      statDefs,
      statDefs.schema.parse({ key, kind: 'base', default_value: value }),
      a,
    );
  }
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      mastery_percent: 100,
      range: 60,
    }),
    a,
  );
  if (withStatus) for (const s of STATUSES) await c.saveDraft(statusDefs, s, a);
  expect((await c.publish(a)).issues).toEqual([]);
  await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
}

afterEach(async () => {
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;
function monster(x: number, y: number, maxHp = 100): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  fight.add(entity, { kind: 'monster', maxHp, radius: 12 });
  return entity;
}
const hp = (e: EntityId) => fight.health(e)!.hp;

describe('without status-effects', () => {
  beforeEach(() => start(false));

  it('a stunning attack still deals its damage; the stun is skipped and logged', async () => {
    const a = monster(100, 100);
    const b = monster(140, 100);
    ts.server.runTick();
    const stun = [{ type: 'status-effects.apply', params: { status: 'stun' } }];
    const r = fight.attack(a, {
      source: 'stun-strike',
      shape: { kind: 'circle', radius: 60 },
      targets: 'any',
      effects: stun,
    });
    expect(r).toMatchObject({ ok: true, hits: [{ target: b, amount: 10 }] });
    expect(hp(b)).toBe(90);
    await expect.poll(() => ts.logs.some((l) => l.msg === 'effect skipped')).toBe(true);
    // The editor flags it at publish: the effect has no handler.
    expect(ctx.effects.validateEffects(stun)).not.toEqual([]);
    expect(ctx.conditions.has('status-effects.blocked')).toBe(false);
  });
});

describe('status-effects (B5.3)', () => {
  beforeEach(() => start(true));
  // Statuses run on tick time; the test steps it by hand from here.
  const T0 = Date.now() + 60_000;

  it('a stun blocks attacks until it ends; crowd control diminishes; cleanse removes it', () => {
    const a = monster(100, 100);
    api.step(T0);
    expect(api.apply(a, 'stun')).toBe('applied');
    expect(fight.basicAttack(a)).toEqual({ ok: false, reason: 'blocked' });
    expect(
      ctx.conditions.evaluate(
        { condition: 'status-effects.blocked', params: { action: 'move' } },
        a,
      ),
    ).toBe(true);
    api.step(T0 + 2000);
    expect(api.list(a)).toEqual([]);
    expect(fight.basicAttack(a)).toMatchObject({ ok: true });
    // Again within 15 s: half as long, then a quarter, then immune.
    api.apply(a, 'stun');
    expect(api.list(a)[0]!.remainingMs).toBe(1000);
    api.step(T0 + 3000);
    api.apply(a, 'stun');
    expect(api.list(a)[0]!.remainingMs).toBe(500);
    api.step(T0 + 3500);
    expect(api.apply(a, 'stun')).toBe('immune');
    // After the window it lasts in full again, and a cleanse takes it off.
    api.step(T0 + 20_000);
    api.apply(a, 'stun');
    expect(api.list(a)[0]!.remainingMs).toBe(2000);
    expect(api.remove(a, 'harmful', { category: 'magic' })).toBe(1);
    expect(api.blocked(a, 'attack')).toBe(false);
    // Immunities (bosses).
    api.setImmune(a, ['crowd_control']);
    expect(api.apply(a, 'stun')).toBe('immune');
  });

  it('poison stacks to its maximum and ticks through combat; death clears it', () => {
    const a = monster(100, 100);
    api.step(T0);
    for (let i = 0; i < 4; i++) api.apply(a, 'poison');
    expect(api.list(a)).toEqual([{ key: 'poison', stacks: 3, remainingMs: 3000 }]);
    api.step(T0 + 1000);
    expect(hp(a)).toBe(88);
    api.step(T0 + 3000);
    expect(hp(a)).toBe(64);
    expect(api.list(a)).toEqual([]);
    api.apply(a, 'poison');
    fight.damage(a, 100);
    expect(api.list(a)).toEqual([]);
  });

  it('damage over time meets the resistance to its kind and element (B5.1b)', () => {
    // Immune to fire, half magic, weak to fire, and none.
    const tables: Record<string, number>[] = [{ fire: 100 }, { magic: 50 }, { fire: -50 }, {}];
    const burning = tables.map((resistances, i) => {
      const entity = worldApi.spawn(space(), { x: 100 + 40 * i, y: 100 });
      fight.add(entity, { kind: 'monster', maxHp: 100, radius: 12, resistances });
      return entity;
    });
    api.step(T0);
    for (const m of burning) api.apply(m, 'burn');
    api.step(T0 + 1000);
    expect(burning.map(hp)).toEqual([100, 95, 85, 90]);
  });

  it('a buff changes a player stat and their move speed; cancel and dispel take it off', async () => {
    const cookie = await signUp(ts, 'pat@example.com');
    const res = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Pat' }),
    });
    const { character } = (await res.json()) as { character: { id: number } };
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    const mv = ctx.modules.api<MovementApi>('movement')!;
    await chars.stats.load(character.id);
    const pat = worldApi.spawn(space(), { x: 200, y: 200 }, character.id);
    mv.makeMover(pat, { speed: 150 });
    api.step(T0);
    api.apply(pat, 'haste');
    expect(chars.stats.value(character.id, 'move_speed')).toBe(225);
    expect(mv.mover(pat)!.speed).toBe(225);
    expect(api.cancel(pat, 'haste')).toBe(true);
    expect(mv.mover(pat)!.speed).toBe(150);
    api.apply(pat, 'haste');
    expect(api.remove(pat, 'harmful')).toBe(0);
    expect(api.remove(pat, 'beneficial')).toBe(1);
    expect(chars.stats.value(character.id, 'move_speed')).toBe(150);
  });

  it('combat reads buffs as stats: a frenzy speeds up attacks, thorns reflect, until they end (B5.1b)', async () => {
    const cookie = await signUp(ts, 'pat@example.com');
    const res = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Pat' }),
    });
    const { character } = (await res.json()) as { character: { id: number } };
    await ctx.modules.api<CharactersApi>('characters')!.stats.load(character.id);
    const pat = worldApi.spawn(space(), { x: 200, y: 200 }, character.id);
    const imp = monster(240, 200, 1000);
    ts.server.runTick(); // the interest index learns them
    const hitPat = () =>
      fight.attack(imp, {
        source: 'claw',
        shape: { kind: 'circle', radius: 4 },
        origin: { x: 200, y: 200 },
      });
    api.step(T0);
    // Bare hands: 600 ms a swing; the frenzy's attack speed 100 halves it.
    expect(fight.attackTime(pat)).toBe(600);
    api.apply(pat, 'frenzy');
    expect(fight.attackTime(pat)).toBe(300);
    // Thorns reflect half of each hit per stack.
    api.apply(pat, 'thorns');
    expect(hitPat()).toMatchObject({ ok: true, hits: [{ target: pat, amount: 10 }] });
    expect(hp(imp)).toBe(995);
    expect(api.apply(pat, 'thorns')).toBe('stacked');
    hitPat();
    expect(hp(imp)).toBe(985);
    // They end: the stats are back, and combat reads them so at once.
    api.step(T0 + 5000);
    expect(api.list(pat)).toEqual([]);
    expect(fight.attackTime(pat)).toBe(600);
    hitPat();
    expect([hp(pat), hp(imp)]).toEqual([70, 985]);
  });

  it('an aura keeps its status on friends in range; replace_stronger ignores weaker ones', () => {
    const holder = monster(300, 300);
    const near = monster(360, 300);
    const far = monster(600, 300);
    ts.server.runTick(); // the interest index learns them
    api.step(T0);
    fight.damage(near, 20);
    api.apply(holder, 'regen_aura');
    api.step(T0 + 1000); // the aura looks around
    expect(api.has(near, 'regen')).toBe(true);
    expect(api.has(far, 'regen')).toBe(false);
    api.step(T0 + 1500);
    expect(hp(near)).toBe(83);

    expect(api.apply(far, 'guard', { durationMs: 3000 })).toBe('applied');
    expect(api.apply(far, 'guard', { durationMs: 1000 })).toBe('ignored');
    expect(api.apply(far, 'guard', { durationMs: 5000 })).toBe('refreshed');
    expect(api.apply(far, 'nothing')).toBe('unknown');
  });

  it('effects in an attack apply statuses to whoever is hit', async () => {
    const a = monster(100, 100);
    const b = monster(140, 100);
    ts.server.runTick();
    api.step(T0);
    fight.attack(a, {
      source: 'stun-strike',
      shape: { kind: 'circle', radius: 60 },
      targets: 'any',
      effects: [{ type: 'status-effects.apply', params: { status: 'stun', duration_ms: 1500 } }],
    });
    await expect.poll(() => api.list(b)).toEqual([{ key: 'stun', stacks: 1, remainingMs: 1500 }]);
    // remove takes one status off by key, whatever its rules (toggle skills turning off).
    api.apply(b, 'guard');
    await ctx.effects.run([{ type: 'status-effects.remove', params: { status: 'stun' } }], {
      source: a,
      target: b,
    });
    expect(api.list(b).map((s) => s.key)).toEqual(['guard']);
    expect(api.removeKey(b, 'stun')).toBe(false);
  });

  it('a held copy (a toggle skill) only renews, stays apart from other copies, and goes alone', async () => {
    const a = monster(100, 100);
    ts.server.runTick();
    api.step(T0);
    const hold = { holder: 'skill:7', durationMs: 2000 };
    // A stacking status gains no stacks from renewals, and a stun no diminishing returns.
    expect(api.apply(a, 'poison', hold)).toBe('applied');
    api.step(T0 + 1500);
    expect(api.apply(a, 'poison', hold)).toBe('refreshed');
    expect(api.list(a)).toEqual([{ key: 'poison', stacks: 1, remainingMs: 2000 }]);
    for (let i = 0; i < 4; i++) expect(api.apply(a, 'stun', hold)).not.toBe('immune');
    expect(api.list(a).filter((s) => s.key === 'stun')).toHaveLength(1);
    // Someone else's poison is its own copy, and removing the held one leaves it.
    expect(api.apply(a, 'poison', { stacks: 2 })).toBe('applied');
    await ctx.effects.run(
      [{ type: 'status-effects.remove', params: { status: 'poison', holder: 'skill:7' } }],
      { source: a, target: a },
    );
    expect(api.list(a).filter((s) => s.key === 'poison')).toEqual([
      { key: 'poison', stacks: 2, remainingMs: 3000 },
    ]);
    expect(api.removeHeld(a, 'stun', 'skill:8')).toBe(false);
    expect(api.removeHeld(a, 'stun', 'skill:7')).toBe(true);
    expect(api.has(a, 'stun')).toBe(false);
  });
});

describe('the free_cast state (B5.11b)', () => {
  beforeEach(() => start(true));
  const T0 = Date.now() + 60_000;

  it('is a valid state of a status row', () => {
    expect(
      statusDefs.schema.parse({ key: 'lull', category: 'special', states: ['free_cast'] }).states,
    ).toEqual(['free_cast']);
    expect(() =>
      statusDefs.schema.parse({ key: 'lull', category: 'special', states: ['nonsense'] }),
    ).toThrow();
  });

  it('status-effects.end-state removes one status in that state, the oldest, and leaves the others', async () => {
    const a = monster(100, 100);
    ts.server.runTick();
    api.step(T0);
    api.apply(a, 'dark');
    api.apply(a, 'calm');
    api.step(T0 + 100);
    api.apply(a, 'calm2');
    expect(
      ctx.conditions.evaluate(
        { condition: 'status-effects.state', params: { state: 'free_cast' } },
        a,
      ),
    ).toBe(true);
    const end = () =>
      ctx.effects.run([{ type: 'status-effects.end-state', params: { state: 'free_cast' } }], {
        source: a,
        target: a,
      });
    await end();
    expect(api.has(a, 'calm')).toBe(false);
    expect(api.has(a, 'calm2')).toBe(true);
    expect(api.has(a, 'dark')).toBe(true);
    await end();
    expect(api.has(a, 'calm2')).toBe(false);
    expect(api.inState(a, 'free_cast')).toBe(false);
    // Nothing in the state: nothing happens, and other states stay.
    await end();
    expect(api.has(a, 'dark')).toBe(true);
    expect(api.endState(a, 'free_cast')).toBe(false);
    expect(api.endState(a, 'stealth')).toBe(true);
  });
});

describe('potency: a status that grows with the skill level that put it on (E19)', () => {
  beforeEach(() => start(true));
  const T0 = Date.now() + 60_000;

  /** A character standing on map 1 with its stats loaded. */
  async function hero(): Promise<{ id: number; entity: EntityId; stat(key: string): number }> {
    const cookie = await signUp(ts, 'pat@example.com');
    const res = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Pat' }),
    });
    const { character } = (await res.json()) as { character: { id: number } };
    const chars = ctx.modules.api<CharactersApi>('characters')!;
    await chars.stats.load(character.id);
    const entity = worldApi.spawn(space(), { x: 200, y: 200 }, character.id);
    return { id: character.id, entity, stat: (key) => chars.stats.value(character.id, key) };
  }

  it('scales every stat bonus of this copy; none, or 100, is the status’s own numbers', async () => {
    const pat = await hero();
    api.step(T0);
    const bonuses = () => [pat.stat('reflect'), pat.stat('max_hp'), pat.stat('move_speed')];
    // No potency: +10 reflect, +10% max HP, x1.2 move speed, as before E19.
    expect(api.apply(pat.entity, 'might')).toBe('applied');
    expect(bonuses()).toEqual([10, 110, 180]);
    expect(api.apply(pat.entity, 'might', { potency: 100 })).toBe('refreshed');
    expect(bonuses()).toEqual([10, 110, 180]);
    // 150: half again of each (a multiplier's part above 1: x1.3).
    expect(api.apply(pat.entity, 'might', { potency: 150 })).toBe('refreshed');
    const [reflect, maxHp, speed] = bonuses();
    expect([reflect, maxHp]).toEqual([15, 115]);
    expect(speed).toBeCloseTo(195, 6);
    // A refresh takes the last copy's potency, lower too, never both at once.
    api.apply(pat.entity, 'might', { potency: 50 });
    expect(bonuses()).toEqual([5, 105, 165]);
    api.apply(pat.entity, 'might', { potency: 0 });
    expect(bonuses()).toEqual([0, 100, 150]);
    // It ends: nothing is left.
    api.apply(pat.entity, 'might', { potency: 200 });
    expect(pat.stat('reflect')).toBe(20);
    api.step(T0 + 10_000);
    expect(bonuses()).toEqual([0, 100, 150]);
  });

  it('stacks add the scaled bonus; replace_stronger keeps the stronger potency, then the longer', async () => {
    const pat = await hero();
    api.step(T0);
    api.apply(pat.entity, 'might_stack', { potency: 150 });
    api.apply(pat.entity, 'might_stack', { potency: 150 });
    expect(api.list(pat.entity)).toEqual([{ key: 'might_stack', stacks: 2, remainingMs: 10_000 }]);
    expect(pat.stat('reflect')).toBe(30);
    api.removeKey(pat.entity, 'might_stack');
    expect(pat.stat('reflect')).toBe(0);

    expect(api.apply(pat.entity, 'might_strong', { potency: 120, durationMs: 4000 })).toBe(
      'applied',
    );
    expect(pat.stat('reflect')).toBe(12);
    // A higher potency wins even with less time; a lower one is ignored even with more.
    expect(api.apply(pat.entity, 'might_strong', { potency: 190, durationMs: 1000 })).toBe(
      'refreshed',
    );
    expect(pat.stat('reflect')).toBe(19);
    expect(api.apply(pat.entity, 'might_strong', { potency: 120, durationMs: 9000 })).toBe(
      'ignored',
    );
    expect(pat.stat('reflect')).toBe(19);
    // The same potency: the longer time left wins, as before.
    expect(api.apply(pat.entity, 'might_strong', { potency: 190, durationMs: 500 })).toBe(
      'ignored',
    );
    expect(api.apply(pat.entity, 'might_strong', { potency: 190, durationMs: 3000 })).toBe(
      'refreshed',
    );
    expect(api.list(pat.entity)).toEqual([{ key: 'might_strong', stacks: 1, remainingMs: 3000 }]);
  });

  it('a held copy (a toggle) takes a new potency when it is renewed', async () => {
    const pat = await hero();
    api.step(T0);
    const hold = { holder: 'skill:9', durationMs: 2000 };
    api.apply(pat.entity, 'might', { ...hold, potency: 100 });
    expect(pat.stat('reflect')).toBe(10);
    expect(api.apply(pat.entity, 'might', { ...hold, potency: 130 })).toBe('refreshed');
    expect(pat.stat('reflect')).toBe(13);
    expect(api.removeHeld(pat.entity, 'might', 'skill:9')).toBe(true);
    expect(pat.stat('reflect')).toBe(0);
  });

  it('the apply effect takes potency and duration_ms as params, which are checked', async () => {
    const pat = await hero();
    api.step(T0);
    const apply = (params: Record<string, unknown>) => [
      { type: 'status-effects.apply', params: { status: 'might', ...params } },
    ];
    await ctx.effects.run(apply({ potency: 250, duration_ms: 4000 }), {
      source: pat.entity,
      target: pat.entity,
    });
    expect(api.list(pat.entity)).toEqual([{ key: 'might', stacks: 1, remainingMs: 4000 }]);
    expect(pat.stat('reflect')).toBe(25);
    expect(ctx.effects.validateEffects(apply({ potency: 250 }))).toEqual([]);
    expect(ctx.effects.validateEffects(apply({ potency: -5 }))).not.toEqual([]);
    expect(ctx.effects.validateEffects(apply({ duration_ms: 0 }))).not.toEqual([]);
  });

  it('modifierValue: flat and percent times the potency and stacks; a multiplier’s part above 1', () => {
    expect(modifierValue('flat', 10, 100, 1)).toBe(10);
    expect(modifierValue('flat', 10, 190, 2)).toBe(38);
    expect(modifierValue('percent', 8, 50, 1)).toBe(4);
    expect(modifierValue('multiplier', 1.5, 100, 2)).toBe(2.25);
    expect(modifierValue('multiplier', 1.5, 200, 1)).toBe(2);
    expect(modifierValue('multiplier', 0.8, 50, 1)).toBeCloseTo(0.9, 9);
  });
});
