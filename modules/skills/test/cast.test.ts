import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  coreEvents,
  defineModule,
  MapGrid,
  standardEvents,
  z,
  type Connection,
  type ConnectionFlag,
  type EntityId,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, {
  CombatService,
  hitMessage,
  weaponTypes,
  type CombatApi,
} from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld, type SessionsApi } from '@mmorpg/module-sessions';
import statusEffects, {
  cancelStatus,
  statusDefs,
  type StatusEffectsApi,
} from '@mmorpg/module-status-effects';
import skills, {
  barMessage,
  cancelCast,
  castEnded,
  castRefused,
  castSkill,
  castStarted,
  cooldownMessage,
  hotbarMessage,
  setHotbarSlot,
  swapHotbarSlots,
  skillDefs,
  toggleMessage,
  type CooldownState,
  type SkillsApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: SkillsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let moves: MovementApi;
let statuses: StatusEffectsApi | undefined;
type Started = { caster: EntityId; skillId: number; level: number; spaceId: string };
type Ended = { caster: EntityId; skillId: number; cancelled: boolean; spaceId: string };
const started: Started[] = [];
const ended: Ended[] = [];
const flags: ConnectionFlag[] = [];
const leftWorld: { characterId: number; reason: string }[] = [];
/** What the probe's `probe.token` cost spends (a stand-in for ammo, design 2.16). */
const tokens = { left: 0 };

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
      movement: '^0.1.0',
      sessions: '^0.1.0',
    },
    optional: { 'status-effects': '^0.1.0' },
  },
  register(c) {
    c.events.on(coreEvents.connectionFlagged, (f) => void flags.push(f));
    c.events.on(standardEvents.skillCastStarted, (e) => void started.push(e));
    c.events.on(standardEvents.skillCastEnded, (e) => void ended.push(e));
    c.events.on(standardEvents.characterLeftWorld, (e) => void leftWorld.push(e));
    c.effects.registerCost({
      type: 'probe.token',
      params: z.object({ count: z.number().int().positive() }),
      check: (_e, p) => (tokens.left >= p.count ? { ok: true } : { ok: false, reason: 'tokens' }),
      commit: (_e, p) => void (tokens.left -= p.count),
      refund: (_e, p) => void (tokens.left += p.count),
    });
  },
  start(c) {
    ctx = c;
    api = c.modules.api<SkillsApi>('skills')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    moves = c.modules.api<MovementApi>('movement')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects');
  },
});

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);
const stun = { type: 'status-effects.apply', params: { status: 'stun' } };

const SKILLS = [
  // Power Strike: instant, 10 MP, 1 s cooldown, 200 percent.
  skill({
    id: 1,
    max_level: 2,
    targeting: { range: 80 },
    levels: [{ damage_percent: 200, mp_cost: 10, cooldown_ms: 1000 }, { damage_percent: 250 }],
  }),
  // Blood price: 5 MP and more HP than a fresh character has.
  skill({ id: 2, cost: { mp: 5, hp: 150 } }),
  // Two skills sharing a cooldown group.
  skill({ id: 3, timing: { group: 'fire', group_ms: 2000 } }),
  skill({ id: 4, timing: { group: 'fire', group_ms: 2000 } }),
  // Two charges, one back every second.
  skill({ id: 5, timing: { charges: 2, recharge_ms: 1000 } }),
  // A channel: a 1 s windup, two active frames, no moving, half the MP back if cancelled first.
  skill({
    id: 6,
    casting: { windup_ms: 1000, active_ms: [0, 500], move_allowed: false, refund_percent: 50 },
    cost: { mp: 10 },
    damage: { percent: 100 },
  }),
  // A toggle that keeps `focus` on and drains 5 MP a second.
  skill({
    id: 7,
    category: 'toggle',
    toggle: { status: 'focus', interval_ms: 1000 },
    levels: [{ mp_cost: 5 }],
  }),
  // A stunning strike.
  skill({ id: 8, damage: { percent: 100 }, effects: [stun] }),
  // A self heal whose amount is a level column.
  skill({
    id: 9,
    max_level: 2,
    targeting: { filter: 'self' },
    effects: [{ type: 'combat.heal', params: { amount: '@heal' } }],
    levels: [{ heal: 15 }, { heal: 25 }],
  }),
  // A bolt: a projectile.
  skill({ id: 10, spawn: { kind: 'projectile', speed: 600 }, targeting: { range: 300 } }),
  // Never learned by the test character.
  skill({ id: 12 }),
  // Quick: cut short by another skill after 200 ms; damage before the release cancels it.
  skill({
    id: 14,
    casting: { windup_ms: 500, cancel_ms: 200, recovery_ms: 300, interrupted_by_damage: true },
  }),
  skill({ id: 15, category: 'passive' }),
  // Mend: heals allies through combat; ally skills deal no damage unless told to.
  skill({
    id: 16,
    targeting: { filter: 'ally', shape: 'circle', range: 100, max_targets: 3 },
    effects: [{ type: 'combat.heal', params: { amount: 10 } }],
  }),
  // Swift slash: hits at once, then 600 ms of recovery before another skill.
  skill({ id: 17, casting: { recovery_ms: 600 } }),
  // Steady: a 500 ms windup that moving and damage do not stop, and a 2 s cooldown.
  skill({ id: 18, casting: { windup_ms: 500 }, timing: { cooldown_ms: 2000 } }),
  // Life tap: 20 HP and 10 percent of the MP maximum.
  skill({ id: 19, cost: { hp: 20, mp_percent: 10 } }),
  // Rage strike: paid from a class resource.
  skill({ id: 20, cost: { mp: 10, resource: 'rage' } }),
  // Token shot: a registry cost, checked first, spent at the start, back if cancelled early.
  skill({
    id: 21,
    casting: { windup_ms: 500 },
    cost: { extra: [{ type: 'probe.token', params: { count: 1 } }] },
  }),
  // Needs a sword.
  skill({ id: 22, casting: { weapons: ['sword'] } }),
  // Its windup follows the weapon's attack speed.
  skill({ id: 23, casting: { windup_ms: 1000, attack_speed_scales: true } }),
  // A long cooldown, so the client test does not race the clock.
  skill({ id: 24, timing: { cooldown_ms: 60_000 } }),
  // A box in front, longer at level 2 (design 2.18 left, top, right, bottom).
  skill({
    id: 25,
    max_level: 2,
    targeting: { shape: 'box', box: { left: -10, top: -20, right: 20, bottom: 20 } },
    levels: [{}, { right: 120 }],
  }),
  // Two charges at level 1, three at level 2.
  skill({
    id: 26,
    max_level: 2,
    levels: [{ charges: 2, recharge_ms: 5000 }, { charges: 3 }],
  }),
  // A heavy slam: a long recovery, for the client test.
  skill({ id: 27, casting: { recovery_ms: 60_000 } }),
  // Drain (B5.1b): ignores half the defense and steals life on its own hits; all at level 2.
  skill({
    id: 28,
    max_level: 2,
    damage: { ignore_defense: 50, bonuses: [{ stat: 'lifesteal', value: '@drain' }] },
    levels: [{ drain: 50 }, { ignore_defense: 100, drain: 100 }],
  }),
];
const LEARNED = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26];

// Hit reactions (B5.1c) are off here; modules/combat/test/reactions.test.ts tests them.
const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

async function start(withStatus: boolean) {
  await resetDatabase();
  started.length = 0;
  ended.length = 0;
  flags.length = 0;
  leftWorld.length = 0;
  tokens.left = 0;
  const modules = [accounts, characters, world, movement, sessions, combat];
  ts = testServer([...modules, ...(withStatus ? [statusEffects] : []), skills, probe]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 20, height: 20 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['move_speed', 150],
    ['max_hp', 100],
    ['max_mp', 50],
    ['max_rage', 30],
    ['attack_speed', 0],
    ['defense', 0],
    ['lifesteal', 0],
  ] as const) {
    await c.saveDraft(
      statDefs,
      statDefs.schema.parse({ key, kind: 'base', default_value: value }),
      a,
    );
  }
  for (const key of ['hp', 'mp', 'rage']) {
    await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key, max_stat: `max_${key}` }), a);
  }
  // Twice as fast as the skills' `baseAttackMs` (600).
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      mastery_percent: 100,
      range: 60,
      attack_ms: 300,
    }),
    a,
  );
  if (withStatus) {
    await c.saveDraft(
      statusDefs,
      statusDefs.schema.parse({
        key: 'stun',
        category: 'crowd_control',
        duration_ms: 2000,
        blocks: ['move', 'attack', 'cast'],
      }),
      a,
    );
    // It stacks: a toggle's renewals must not pile it up.
    await c.saveDraft(
      statusDefs,
      statusDefs.schema.parse({
        key: 'focus',
        category: 'buff',
        duration_ms: 5000,
        stacking: 'stack',
        max_stacks: 5,
      }),
      a,
    );
    // Attack speed, which combat reads (B5.1b).
    await c.saveDraft(
      statusDefs,
      statusDefs.schema.parse({
        key: 'frenzy',
        category: 'buff',
        duration_ms: 10_000,
        modifiers: [{ stat: 'attack_speed', stage: 'flat', value: 100 }],
      }),
      a,
    );
    // A buff the player may take off themselves.
    await c.saveDraft(
      statusDefs,
      statusDefs.schema.parse({
        key: 'ward',
        category: 'buff',
        duration_ms: 10_000,
        cancellable: true,
      }),
      a,
    );
  }
  for (const s of SKILLS) await c.saveDraft(skillDefs, s, a);
  const published = await c.publish(a);
  await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
  return published;
}

afterEach(async () => {
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

/** A training dummy on map 1. */
function dummy(x: number, y: number, maxHp = 100): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  fight.add(entity, { kind: 'monster', maxHp, radius: 12 });
  return entity;
}

/** A character with every test skill learned, standing on map 1. */
async function player(email: string, x = 100, y = 100) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const id = character.id;
  await api.grant(id, 0, 50);
  for (const s of LEARNED) await api.learn(id, s);
  await chars.stats.load(id);
  const entity = worldApi.spawn(space(), { x, y }, id);
  return { id, entity, cookie };
}

/** A connection-shaped object for driving movement input without a socket. */
function fakeConnection(): Connection {
  return {
    id: `fake-${Math.random()}`,
    session: { id: 's', accountId: null, characterId: null, roles: [], worldId: 1, channelId: 1 },
    remoteAddress: 'test',
    send: () => {},
    close: () => {},
    flag: () => {},
    reportViolation: () => {},
    view: null,
    data: new Map(),
  };
}

const mp = (id: number) => chars.stats.resource(id, 'mp').value;
const hp = (e: EntityId) => fight.health(e)!.hp;
// Casts and statuses run on tick time; the tests step it by hand from T0, set per test so
// a real tick (Date.now()) never runs ahead of it.
let T0 = 0;
const at = (ms: number) => {
  statuses?.step(T0 + ms);
  api.casting.step(T0 + ms);
};
const RIGHT = 0;

beforeEach(() => {
  T0 = Date.now() + 60_000;
});

describe('casting with status-effects (B5.4b)', () => {
  beforeEach(async () => {
    const { issues } = await start(true);
    expect(issues).toEqual([]);
    at(0);
  });

  it('a skill casts, costs MP, cools down and hits through combat', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(mp(id)).toBe(40);
    expect(hp(target)).toBe(80);
    expect(started).toEqual([{ caster: entity, skillId: 1, level: 1, spaceId: space() }]);
    expect(ended).toEqual([{ caster: entity, skillId: 1, cancelled: false, spaceId: space() }]);

    // On cooldown: refused, nothing spent, nothing hit.
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({
      ok: false,
      reason: 'cooldown',
      params: { ms: 1000 },
    });
    at(999);
    expect(await api.cast(id, 1, { facing: RIGHT })).toMatchObject({ reason: 'cooldown' });
    expect([mp(id), hp(target), started.length]).toEqual([40, 80, 1]);
    at(1000);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect([mp(id), hp(target)]).toEqual([30, 60]);
    // Hit detection is combat's: facing away, the cast happens and hits nothing.
    at(2000);
    expect(await api.cast(id, 1, { facing: Math.PI })).toEqual({ ok: true });
    expect([mp(id), hp(target)]).toEqual([20, 60]);

    // Unknown, unlearned and passive skills are refused.
    expect(await api.cast(id, 999)).toMatchObject({ reason: 'unknown_skill' });
    expect(await api.cast(id, 12)).toMatchObject({ reason: 'not_learned' });
    expect(await api.cast(id, 15)).toMatchObject({ reason: 'passive' });
  });

  it('costs: too little of anything refuses the cast and spends nothing; HP and other resources are paid', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(chars.stats.spend(id, 'mp', 45)).toBe(true);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({
      ok: false,
      reason: 'resource',
      params: { resource: 'mp' },
    });
    // MP is enough for skill 2, HP is not: its MP is not spent either.
    expect(await api.cast(id, 2, { facing: RIGHT })).toEqual({ ok: false, reason: 'hp' });
    expect([mp(id), hp(entity), hp(target)]).toEqual([5, 100, 100]);
    expect(started).toEqual([]);
    // No cooldown started: with MP back it casts at once.
    expect(api.casting.readyIn(entity, 1)).toBe(0);
    chars.stats.restore(id, 'mp', 50);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(mp(id)).toBe(40);

    // HP through combat, and a percent of the MP maximum (50).
    expect(await api.cast(id, 19, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(entity), mp(id)]).toEqual([80, 35]);
    // Another resource: rage, not MP.
    const rage = () => chars.stats.resource(id, 'rage').value;
    const full = rage();
    expect(await api.cast(id, 20, { facing: RIGHT })).toEqual({ ok: true });
    expect([rage(), mp(id)]).toEqual([full - 10, 35]);
    chars.stats.spend(id, 'rage', rage() - 5);
    expect(await api.cast(id, 20, { facing: RIGHT })).toEqual({
      ok: false,
      reason: 'resource',
      params: { resource: 'rage' },
    });
    expect(rage()).toBe(5);
  });

  it('registry costs are checked first, spent at the start and given back when cancelled early; weapons and attack speed count', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 21, { facing: RIGHT })).toEqual({
      ok: false,
      reason: 'cost',
      params: { reason: 'tokens' },
    });
    tokens.left = 2;
    expect(await api.cast(id, 21, { facing: RIGHT })).toEqual({ ok: true });
    expect(tokens.left).toBe(1);
    // Cancelled in the windup: the token comes back.
    expect(api.casting.cancel(entity)).toBe(true);
    expect(tokens.left).toBe(2);
    // Released: it stays spent.
    expect(await api.cast(id, 21, { facing: RIGHT })).toEqual({ ok: true });
    at(500);
    expect([tokens.left, hp(target)]).toEqual([1, 90]);

    // Bare hands are not a sword.
    expect(await api.cast(id, 22, { facing: RIGHT })).toEqual({ ok: false, reason: 'weapon' });
    // Bare hands swing every 300 ms, twice the base speed: a 1000 ms windup takes 500.
    expect(await api.cast(id, 23, { facing: RIGHT })).toEqual({ ok: true });
    at(999);
    expect(hp(target)).toBe(90);
    at(1000);
    expect(hp(target)).toBe(80);
  });

  it('an attack speed buff makes skills that follow attack speed cast faster (B5.1b)', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    at(0);
    // Bare hands swing every 300 ms; the frenzy's attack speed 100 halves that to 150 in
    // combat, a quarter of the base 600: the 1000 ms windup takes 250.
    expect(statuses!.apply(entity, 'frenzy')).toBe('applied');
    expect(fight.attackTime(entity)).toBe(150);
    expect(await api.cast(id, 23, { facing: RIGHT })).toEqual({ ok: true });
    at(249);
    expect(hp(target)).toBe(100);
    at(250);
    expect(hp(target)).toBe(90);
  });

  it('a skill ignores a share of defense and steals life on its own hits; level columns set both (B5.1b)', async () => {
    const { id, entity } = await player('pat@example.com');
    const knight = worldApi.spawn(space(), { x: 150, y: 100 });
    fight.add(knight, { kind: 'monster', maxHp: 1000, radius: 12, stats: { defense: 300 } });
    ts.server.runTick();
    fight.damage(entity, 50);
    await api.learn(id, 28);
    // 10 damage against 300 defense, half of it ignored: 10 * 100 / 250 = 4; half comes back.
    expect(await api.cast(id, 28, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(knight), hp(entity)]).toEqual([996, 52]);
    // Power Strike has no bonuses: 20 * 100 / 400 = 5, and nothing comes back.
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(knight), hp(entity)]).toEqual([991, 52]);
    // Level 2: all the defense ignored, all the damage back.
    await api.learn(id, 28);
    expect(await api.cast(id, 28, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(knight), hp(entity)]).toEqual([981, 62]);
  });

  it('a shared cooldown group locks every skill in it; cooldowns start when the cast starts', async () => {
    const { id, entity } = await player('pat@example.com');
    ts.server.runTick();
    expect(await api.cast(id, 3)).toEqual({ ok: true });
    expect(await api.cast(id, 4)).toEqual({ ok: false, reason: 'cooldown', params: { ms: 2000 } });
    at(1999);
    expect(api.casting.readyIn(entity, 4)).toBe(1);
    at(2000);
    expect(await api.cast(id, 4)).toEqual({ ok: true });
    expect(await api.cast(id, 3)).toMatchObject({ reason: 'cooldown' });

    // Skill 18 winds up for 500 ms; its cooldown already runs, and stays when it is cancelled.
    expect(await api.cast(id, 18)).toEqual({ ok: true });
    at(2100);
    expect(api.casting.readyIn(entity, 18)).toBe(1900);
    expect(api.casting.cancel(entity)).toBe(true);
    expect(await api.cast(id, 18)).toEqual({ ok: false, reason: 'cooldown', params: { ms: 1900 } });
  });

  it('charges are used one a cast and come back one at a time, whatever level is asked about', async () => {
    const { id, entity } = await player('pat@example.com');
    ts.server.runTick();
    expect(await api.cast(id, 5)).toEqual({ ok: true });
    expect(await api.cast(id, 5)).toEqual({ ok: true });
    expect(api.casting.charges(entity, 5)).toBe(0);
    expect(await api.cast(id, 5)).toEqual({ ok: false, reason: 'cooldown', params: { ms: 1000 } });
    at(1000);
    expect(api.casting.charges(entity, 5)).toBe(1);
    expect(await api.cast(id, 5)).toEqual({ ok: true });
    expect(await api.cast(id, 5)).toMatchObject({ params: { ms: 1000 } });
    at(3000);
    expect(api.casting.charges(entity, 5)).toBe(2);

    // Skill 26 has two charges at level 1 and three at level 2. Reading it at level 1 changes
    // nothing; after learning level 2 the third charge recharges like the others.
    expect(api.casting.charges(entity, 26, 1)).toBe(2);
    await api.learn(id, 26);
    for (let i = 0; i < 3; i++) expect(await api.cast(id, 26)).toEqual({ ok: true });
    expect(api.casting.charges(entity, 26)).toBe(0);
    expect(await api.cast(id, 26)).toEqual({ ok: false, reason: 'cooldown', params: { ms: 5000 } });
    at(8000);
    expect(api.casting.charges(entity, 26, 2)).toBe(1);
    expect(api.casting.charges(entity, 26, 1)).toBe(1);
    at(13_000);
    expect(api.casting.charges(entity, 26, 2)).toBe(2);
    at(18_000);
    expect(api.casting.charges(entity, 26, 2)).toBe(3);
  });

  it('a stun blocks casting and cancels a cast in its windup', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(statuses!.apply(entity, 'stun')).toBe('applied');
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: false, reason: 'blocked' });
    expect(mp(id)).toBe(50);
    at(2000);

    // Stunned in the windup: cancelled, half the MP back, nothing hit.
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    expect(mp(id)).toBe(40);
    expect(api.casting.casting(entity)).toEqual({ skill: 6, level: 1, released: false });
    at(2500);
    statuses!.apply(entity, 'stun');
    at(2550);
    expect(api.casting.casting(entity)).toBeUndefined();
    expect(ended.at(-1)).toEqual({ caster: entity, skillId: 6, cancelled: true, spaceId: space() });
    expect(mp(id)).toBe(45);
    at(4000);
    expect(hp(target)).toBe(100);
  });

  it('a cast attacks through combat at each active frame after the windup', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    at(999);
    expect(hp(target)).toBe(100);
    // Another cast waits: no cancel window.
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: false, reason: 'busy' });
    at(1000);
    expect(hp(target)).toBe(90);
    expect(api.casting.casting(entity)).toEqual({ skill: 6, level: 1, released: true });
    at(1499);
    expect(hp(target)).toBe(90);
    at(1500);
    expect(hp(target)).toBe(80);
    expect(api.casting.casting(entity)).toBeUndefined();
    expect(ended).toEqual([{ caster: entity, skillId: 6, cancelled: false, spaceId: space() }]);
    expect(mp(id)).toBe(40);

    // Lag compensation is for a hit at the click: frames after a windup look at targets now.
    const attack = vi.spyOn(CombatService.prototype, 'attack');
    expect(await api.cast(id, 1, { facing: RIGHT, rewindMs: 150 })).toEqual({ ok: true });
    expect(await api.cast(id, 6, { facing: RIGHT, rewindMs: 150 })).toEqual({ ok: true });
    at(2500);
    expect(attack.mock.calls.map(([, spec]) => [spec.source, spec.rewindMs])).toEqual([
      ['1', 150],
      ['6', 0],
    ]);
    attack.mockRestore();
  });

  it('moving cancels a cast that does not allow it, with no refund after the release; input sent before the cast does not', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    at(1000);
    expect(hp(target)).toBe(90);
    moves.teleport(entity, 110, 100);
    at(1100);
    expect(ended.at(-1)).toMatchObject({ skillId: 6, cancelled: true });
    at(1500);
    expect([hp(target), mp(id)]).toEqual([90, 40]);

    // Moving in the windup: refunded by half.
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    at(1550);
    moves.teleport(entity, 100, 100);
    at(1600);
    expect(ended.at(-1)).toMatchObject({ skillId: 6, cancelled: true });
    expect(mp(id)).toBe(35);

    // A skill that allows moving keeps going.
    expect(await api.cast(id, 18, { facing: RIGHT })).toEqual({ ok: true });
    at(1700);
    moves.teleport(entity, 110, 100);
    at(1800);
    expect(api.casting.casting(entity)).toMatchObject({ skill: 18 });
    at(2100);
    expect([api.casting.casting(entity), ended.at(-1)!.cancelled]).toEqual([undefined, false]);
    expect(hp(target)).toBe(80);

    // The player walked right and let go to cast: that last input is applied on the next
    // tick, before the cast is checked, and does not cancel it. Input after the cast does.
    moves.makeMover(entity, { speed: 150 });
    const conn = fakeConnection();
    moves.attach(conn, entity);
    const walk = (seq: number) =>
      moves.receive(conn, [
        { seq, moveX: 1, moveY: 0, dtMs: 50, facing: 3, actions: 0, jump: 0, up: 0, down: 0 },
      ]);
    walk(1);
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    ts.server.runTick();
    expect(worldApi.position(entity)!.x).toBeCloseTo(117.5, 5);
    expect(api.casting.casting(entity)).toMatchObject({ skill: 6 });
    walk(2);
    ts.server.runTick();
    expect(api.casting.casting(entity)).toBeUndefined();
    expect(ended.at(-1)).toMatchObject({ skillId: 6, cancelled: true });
  });

  it('a small push moves a caster without cancelling its cast; a large knockback cancels any cast (B5.1c, design 9.3)', async () => {
    // Pushes on, as games have them (24 a hit, large from 64); no blink, so the caster can be
    // pushed again.
    await ts.server.settings.set('combat', { critRate: 0, blinkMs: 0 });
    const { id, entity } = await player('pat@example.com');
    dummy(150, 100);
    const imp = dummy(60, 100);
    ts.server.runTick();
    const where = () => {
      const p = worldApi.position(entity)!;
      return { x: p.x, y: p.y };
    };
    /** A hit from the imp on the caster; a tick after it, so the next finds it where it is. */
    const push = (knockback?: number) => {
      const result = fight.attack(imp, {
        source: 'test',
        shape: { kind: 'circle', radius: 4 },
        origin: where(),
        ...(knockback === undefined ? {} : { knockback }),
      });
      ts.server.runTick();
      return result;
    };

    // A channel that does not allow moving, and that damage does not stop: the hit pushes
    // the caster 24 east, and the channel goes on from where it stands.
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    at(100);
    expect(push()).toMatchObject({ ok: true, hits: [{ target: entity, amount: 10 }] });
    expect(where().x).toBeCloseTo(124, 5);
    at(200);
    expect(api.casting.casting(entity)).toMatchObject({ skill: 6 });
    // Moving on its own from there still cancels it.
    moves.teleport(entity, 130, 100);
    at(300);
    expect(ended.at(-1)).toMatchObject({ skillId: 6, cancelled: true });

    // A cast that allows moving: a push under 64 lets it go on, one of 64 cancels it.
    expect(await api.cast(id, 18, { facing: RIGHT })).toEqual({ ok: true });
    at(400);
    expect(push(63)).toMatchObject({ hits: [{ target: entity, amount: 10 }] });
    expect(where()).toEqual({ x: expect.closeTo(193, 5), y: 100 });
    at(500);
    expect(api.casting.casting(entity)).toMatchObject({ skill: 18 });
    expect(push(64)).toMatchObject({ hits: [{ target: entity, amount: 10 }] });
    expect(where()).toEqual({ x: expect.closeTo(257, 5), y: 100 });
    at(600);
    expect(api.casting.casting(entity)).toBeUndefined();
    expect(ended.at(-1)).toMatchObject({ skillId: 18, cancelled: true });

    // A channel that does not allow moving is cancelled by a large knockback too.
    at(3000);
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    at(3100);
    push(100);
    at(3200);
    expect(ended.at(-1)).toMatchObject({ skillId: 6, cancelled: true });
  });

  it('a cancel after the release keeps the caster busy until the cast would have let it go', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    // Skill 17 hits at once, then recovers for 600 ms.
    expect(await api.cast(id, 17, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(90);
    expect(await api.cast(id, 17, { facing: RIGHT })).toEqual({ ok: false, reason: 'busy' });
    // Cancelling the recovery does not make the next cast come sooner.
    expect(api.casting.cancel(entity)).toBe(true);
    expect(await api.cast(id, 17, { facing: RIGHT })).toEqual({ ok: false, reason: 'busy' });
    at(599);
    expect(await api.cast(id, 17, { facing: RIGHT })).toEqual({ ok: false, reason: 'busy' });
    at(600);
    expect(await api.cast(id, 17, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(80);

    // The player can cancel their own cast; frames that ran are kept, later ones do not run.
    at(1200);
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    at(2200);
    expect(hp(target)).toBe(70);
    expect(api.casting.cancel(entity)).toBe(true);
    expect([ended.at(-1)!.cancelled, mp(id)]).toEqual([true, 40]);
    // Busy until the cast's end (2700): it has no cancel window.
    expect(await api.cast(id, 17, { facing: RIGHT })).toEqual({ ok: false, reason: 'busy' });
    at(2700);
    expect(hp(target)).toBe(70);
    expect(await api.cast(id, 17, { facing: RIGHT })).toEqual({ ok: true });
  });

  it('the cancel window lets another skill cut a cast short; damage interrupts what says so, before the release', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    at(100);
    expect(await api.cast(id, 1, { facing: RIGHT })).toMatchObject({ reason: 'busy' });
    at(200);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(ended.map((e) => [e.skillId, e.cancelled])).toEqual([
      [14, true],
      [1, false],
    ]);
    expect(hp(target)).toBe(80);
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    fight.damage(entity, 5);
    expect(ended.at(-1)).toMatchObject({ skillId: 14, cancelled: true });
    expect(api.casting.casting(entity)).toBeUndefined();

    // After its release, skill 14 recovers; damage then does not cancel it.
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    at(700);
    expect(hp(target)).toBe(70);
    fight.damage(entity, 5);
    expect(api.casting.casting(entity)).toMatchObject({ skill: 14, released: true });
    at(1000);
    expect(ended.at(-1)).toMatchObject({ skillId: 14, cancelled: false });
    // Skill 18 does not stop for damage at all.
    expect(await api.cast(id, 18, { facing: RIGHT })).toEqual({ ok: true });
    fight.damage(entity, 5);
    expect(api.casting.casting(entity)).toMatchObject({ skill: 18, released: false });
    at(1500);
    expect([ended.at(-1)!.skillId, ended.at(-1)!.cancelled, hp(target)]).toEqual([18, false, 60]);
  });

  it('death cancels a cast; the dead cannot cast', async () => {
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    fight.damage(entity, 1000);
    expect(fight.health(entity)!.dead).toBe(true);
    expect(ended).toEqual([{ caster: entity, skillId: 6, cancelled: true, spaceId: space() }]);
    at(2000);
    expect(hp(target)).toBe(100);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: false, reason: 'dead' });
  });

  it('a map change and leaving the world end the cast and the toggles; cooldowns stay with the character', async () => {
    const { id, entity } = await player('pat@example.com');
    ts.server.runTick();
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    const elsewhere = worldApi.createInstance(1);
    worldApi.moveTo(entity, elsewhere.id, { x: 100, y: 100 });
    expect(ended.at(-1)).toEqual({ caster: entity, skillId: 6, cancelled: true, spaceId: space() });
    worldApi.moveTo(entity, space(), { x: 100, y: 100 });

    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: true });
    expect(statuses!.has(entity, 'focus')).toBe(true);
    expect(await api.cast(id, 18, { facing: RIGHT })).toEqual({ ok: true });
    worldApi.remove(entity);
    ctx.events.emit(standardEvents.characterLeftWorld, { characterId: id, reason: 'test' });
    expect(ended.at(-1)).toMatchObject({ skillId: 18, cancelled: true });
    expect(ended.filter((e) => e.skillId === 7)).toHaveLength(1);
    expect(api.casting.toggledOn(entity)).toEqual([]);
    expect(api.knownLevels(id)).toBeUndefined();
    // Leaving while the learned levels load: they are not kept.
    const loading = api.levels(id);
    api.forget(id);
    expect((await loading).get(1)).toBe(1);
    expect(api.knownLevels(id)).toBeUndefined();

    // Back in the world as a new entity: skill 1 is still cooling down.
    at(500);
    const again = worldApi.spawn(space(), { x: 100, y: 100 }, id);
    expect(api.casting.readyIn(again, 1)).toBe(500);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({
      ok: false,
      reason: 'cooldown',
      params: { ms: 500 },
    });
  });

  it('a toggle keeps its status and drains MP until turned off, out of MP or dead', async () => {
    const { id, entity } = await player('pat@example.com');
    ts.server.runTick();
    const focus = () => statuses!.list(entity).filter((s) => s.key === 'focus');
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: true });
    expect(mp(id)).toBe(45);
    expect(focus()).toEqual([{ key: 'focus', stacks: 1, remainingMs: 2000 }]);
    expect(api.casting.isOn(entity, 7)).toBe(true);
    // Each interval pays again and renews the status, which would end after 2 s alone.
    at(1000);
    expect(mp(id)).toBe(40);
    at(2000);
    at(3000);
    at(3500);
    expect(mp(id)).toBe(30);
    // A stacking status gains no stacks from the renewals.
    expect(focus()).toEqual([{ key: 'focus', stacks: 1, remainingMs: 1500 }]);
    // Someone else's focus is its own copy; turning the toggle off leaves it.
    expect(statuses!.apply(entity, 'focus', { stacks: 2 })).toBe('applied');
    // Off: free, the toggle's status goes, the drain stops.
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: false });
    expect(focus()).toEqual([{ key: 'focus', stacks: 2, remainingMs: 5000 }]);
    at(5000);
    expect(mp(id)).toBe(30);
    expect(started.filter((e) => e.skillId === 7)).toHaveLength(1);
    expect(ended.filter((e) => e.skillId === 7)).toHaveLength(1);
    // The other copy ends in its own time.
    at(9000);
    expect(focus()).toEqual([]);

    // It goes off when the MP runs out.
    chars.stats.spend(id, 'mp', 23);
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: true });
    expect(mp(id)).toBe(2);
    at(10_000);
    expect(api.casting.isOn(entity, 7)).toBe(false);
    expect(focus()).toEqual([]);
    expect(mp(id)).toBe(2);

    // And on death.
    chars.stats.restore(id, 'mp', 50);
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: true });
    fight.damage(entity, 1000);
    expect(api.casting.isOn(entity, 7)).toBe(false);
  });

  it('an SP reset (B3.3b) turns off toggles and ends casts of skills no longer learned', async () => {
    const { id, entity } = await player('pat@example.com');
    ts.server.runTick();
    await api.levels(id);
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: true });
    expect(api.casting.isOn(entity, 7)).toBe(true);
    // A channel in its windup: its two frames have not run yet.
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 6, { facing: RIGHT })).toEqual({ ok: true });
    at(500);
    expect(api.casting.casting(entity)).toMatchObject({ skill: 6, released: false });
    const r = await api.resetSp(id);
    expect(r.refunded).toBe(LEARNED.length);
    expect(api.casting.isOn(entity, 7)).toBe(false);
    expect(statuses!.list(entity).filter((s) => s.key === 'focus')).toEqual([]);
    expect(await api.cast(id, 7)).toMatchObject({ ok: false, reason: 'not_learned' });
    // The cast ended, cancelled, and its frames never hit.
    expect(api.casting.casting(entity)).toBeUndefined();
    expect(ended.at(-1)).toMatchObject({ caster: entity, skillId: 6, cancelled: true });
    at(2500);
    expect(hp(target)).toBe(100);
  });

  it('self skills run their effects on the caster through combat; @columns follow the level', async () => {
    const { id, entity } = await player('pat@example.com');
    ts.server.runTick();
    fight.damage(entity, 50);
    expect(await api.cast(id, 9)).toEqual({ ok: true });
    await expect.poll(() => hp(entity)).toBe(65);
    await api.learn(id, 9);
    expect(await api.cast(id, 9)).toEqual({ ok: true });
    await expect.poll(() => hp(entity)).toBe(90);
  });

  it('projectiles fly and hit through combat', async () => {
    const { id } = await player('pat@example.com');
    const target = dummy(250, 100);
    ts.server.runTick();
    expect(await api.cast(id, 10, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(100);
    await until(
      () => {
        ts.server.runTick();
        return hp(target) === 90;
      },
      3000,
      'the bolt hits',
    );
  });

  it('monsters cast with castAs: no MP, no learned row, their own cooldowns', async () => {
    const { entity: pat } = await player('pat@example.com', 340, 300);
    const wolf = dummy(300, 300);
    const friend = dummy(320, 330);
    fight.damage(friend, 40);
    ts.server.runTick();
    expect(api.castAs(wolf, 1, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(pat)).toBe(80);
    expect(started.at(-1)).toEqual({ caster: wolf, skillId: 1, level: 1, spaceId: space() });
    expect(api.castAs(wolf, 1, 1, { facing: RIGHT })).toMatchObject({ reason: 'cooldown' });
    // A skill pool with its own cooldowns (mobs) skips skills'.
    expect(api.castAs(wolf, 1, 1, { facing: RIGHT, ignoreCooldown: true })).toEqual({ ok: true });
    expect(hp(pat)).toBe(60);
    // An ally heal deals no damage (friendly fire is off): monsters are friends of monsters.
    expect(api.castAs(wolf, 16, 1)).toEqual({ ok: true });
    await expect.poll(() => hp(friend)).toBe(70);
    expect(hp(pat)).toBe(60);
    // A box: 20 px ahead at level 1 misses the player 40 px away; 120 px at level 2 hits.
    expect(api.castAs(wolf, 25, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(pat)).toBe(60);
    expect(api.castAs(wolf, 25, 2, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(pat)).toBe(50);
  });

  it('the hotbar is set and read back by its owner only; a purge removes it', async () => {
    const { id, cookie } = await player('pat@example.com');
    const put = (body: unknown, as = cookie) =>
      fetch(ts.server.url(`/api/skills/${id}/hotbar`), {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: as },
        body: JSON.stringify(body),
      });
    expect(await (await put({ slot: 0, kind: 'skill', ref: 1 })).json()).toEqual({
      slots: [{ slot: 0, kind: 'skill', ref: 1 }],
    });
    expect((await put({ slot: 3, kind: 'item', ref: 2000 })).status).toBe(200);
    expect((await put({ slot: 1, kind: 'skill', ref: 999 })).status).toBe(404);
    const unlearned = await put({ slot: 1, kind: 'skill', ref: 12 });
    const body = (await unlearned.json()) as { messageKey: string };
    expect([unlearned.status, body.messageKey]).toEqual([409, 'skills.error.not_learned']);
    // Three bars of five on a touch screen (B5.9k): slots 0 to 14.
    expect((await put({ slot: 14, kind: 'skill', ref: 1 })).status).toBe(200);
    expect((await put({ slot: 14, kind: 'empty' })).status).toBe(200);
    expect((await put({ slot: 15, kind: 'skill', ref: 1 })).status).toBe(400);
    // An id no skill or item can have is refused, not a database error.
    const huge = await put({ slot: 4, kind: 'item', ref: 3_000_000_000 });
    expect([huge.status, ((await huge.json()) as { error: string }).error]).toEqual([
      400,
      'bad_ref',
    ]);
    const read = await fetch(ts.server.url(`/api/skills/${id}/hotbar`), { headers: { cookie } });
    expect(await read.json()).toEqual({
      slots: [
        { slot: 0, kind: 'skill', ref: 1 },
        { slot: 3, kind: 'item', ref: 2000 },
      ],
    });
    expect(await (await put({ slot: 0, kind: 'empty' })).json()).toEqual({
      slots: [{ slot: 3, kind: 'item', ref: 2000 }],
    });
    // Someone else's character is not found, to read or to change.
    const other = await signUp(ts, 'sam@example.com');
    const theirs = await fetch(ts.server.url(`/api/skills/${id}/hotbar`), {
      headers: { cookie: other },
    });
    expect(theirs.status).toBe(404);
    expect((await put({ slot: 5, kind: 'skill', ref: 1 }, other)).status).toBe(404);
    expect(await api.hotbar(id)).toEqual([{ slot: 3, kind: 'item', ref: 2000 }]);
    await api.purge(id);
    expect(await api.hotbar(id)).toEqual([]);
  });
});

describe('casting without status-effects (B5.4b)', () => {
  it('casting still works; a stun entry is flagged at publish, skipped and logged', async () => {
    const { ok, issues } = await start(false);
    expect(ok).toBe(true);
    expect(issues.every((i) => i.severity === 'warning')).toBe(true);
    expect(issues.map((i) => i.key)).toEqual(expect.arrayContaining(['8', '7']));
    at(0);
    expect(ctx.conditions.has('status-effects.blocked')).toBe(false);
    const { id, entity } = await player('pat@example.com');
    const target = dummy(150, 100);
    ts.server.runTick();
    expect(await api.cast(id, 8, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(90);
    await expect.poll(() => ts.logs.some((l) => l.msg === 'effect skipped')).toBe(true);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(70);
    // A toggle still goes on, drains and goes off.
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: true });
    at(1000);
    expect(mp(id)).toBe(30);
    expect(await api.cast(id, 7)).toEqual({ ok: true, on: false });
    expect(api.casting.isOn(entity, 7)).toBe(false);
  });

  it('bad cast data blocks the publish', async () => {
    await start(false);
    const bad = [
      skill({ id: 20, effects: [{ type: 'combat.heal', params: { amount: '@missing' } }] }),
      skill({ id: 30, category: 'toggle' }),
      skill({ id: 31, casting: { active_ms: [] } }),
      skill({ id: 32, timing: { charges: 2 } }),
      skill({ id: 33, targeting: { filter: 'party' }, damage: { percent: 50 } }),
      skill({ id: 34, targeting: { shape: 'box' }, levels: [{ left: 50, right: 10 }] }),
      skill({ id: 35, damage: { bonuses: [{ stat: 'lifesteal', value: '@drain' }] } }),
    ];
    for (const row of bad) await ts.server.content.saveDraft(skillDefs, row, { author: 'test' });
    const { ok, issues } = await ts.server.content.publish({ author: 'test' });
    expect(ok).toBe(false);
    const errors = issues.filter((i) => i.severity === 'error').map((i) => [i.key, i.message]);
    expect(errors).toEqual(
      expect.arrayContaining([
        ['20', 'effect 1, level 1: @missing is not a column of the level table'],
        ['30', 'a toggle needs toggle.status'],
        ['31', 'casting.active_ms needs at least one active frame'],
        ['32', 'level 1: charges need recharge_ms'],
        [
          '33',
          'level 1: party skills deal no damage (friendly fire is off): set damage.percent to 0',
        ],
        ['34', 'level 1: the box needs left below right and top below bottom'],
        ['35', 'damage bonus lifesteal, level 1: @drain is not a column of the level table'],
      ]),
    );
  });
});

describe('casting from a client (B5.4b)', () => {
  it('casts, cooldowns, cast start and end to players nearby, refusals, cancels, the hotbar and a reconnect travel as messages', async () => {
    await start(true);
    await ts.server.settings.set('skills', { nearbyRadius: 200 });
    const target = dummy(150, 100);

    /** A signed-in player with a character in the world, and what its client hears. */
    const join = async (email: string, learn: number[]) => {
      const cookie = await signUp(ts, email);
      const post = (path: string, body: unknown) =>
        fetch(ts.server.url(path), {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify(body),
        }).then((r) => r.json() as Promise<Record<string, never>>);
      const { character } = (await post('/api/characters', {
        name: email.split('@')[0],
      })) as unknown as { character: { id: number } };
      await api.grant(character.id, 0, 10);
      for (const s of learn) await api.learn(character.id, s);
      if (learn.includes(7)) await api.setHotbar(character.id, 2, { kind: 'skill', ref: 7 });
      const connect = async () => {
        const { ticket } = (await post('/api/accounts/ticket', {})) as unknown as {
          ticket: string;
        };
        const client = new GameClient();
        const seen = {
          entered: undefined as { entity: number } | undefined,
          hits: [] as { target: number; amount: number }[],
          starts: [] as { caster: number; skill: number; aimed: boolean; facing: number }[],
          ends: [] as { caster: number; skill: number; cancelled: boolean }[],
          cooldowns: [] as CooldownState[],
          refused: [] as {
            skill: number;
            messageKey: string;
            params: { key: string; value: string }[];
            ms: number;
          }[],
          toggles: [] as { skill: number; on: boolean }[],
          hotbars: [] as { slots: { slot: number; kind: number; ref: number }[] }[],
          bars: [] as { skill: number; level: number; cost: number; category: string }[][],
        };
        client.on(enteredWorld, (m) => (seen.entered = m));
        client.on(hitMessage, (m) => void seen.hits.push(m));
        client.on(castStarted, (m) => void seen.starts.push(m));
        client.on(castEnded, (m) => void seen.ends.push(m));
        client.on(cooldownMessage, (m) => void seen.cooldowns.push(m));
        client.on(castRefused, (m) => void seen.refused.push(m));
        client.on(toggleMessage, (m) => void seen.toggles.push(m));
        client.on(hotbarMessage, (m) => void seen.hotbars.push(m));
        client.on(barMessage, (m) => void seen.bars.push(m.skills));
        client.register(enterWorld, castSkill, cancelCast, setHotbarSlot, swapHotbarSlots);
        await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
        client.send(enterWorld, { characterId: character.id });
        client.flush();
        await tick(() => seen.entered !== undefined && seen.hotbars.length > 0, 'entered');
        const send = <T>(message: MessageDef<T>, body: T) => {
          client.send(message, body);
          client.flush();
        };
        return { client, seen, entity: seen.entered!.entity, send };
      };
      return { id: character.id, connect };
    };
    const tick = (cond: () => boolean, what: string) =>
      until(
        () => {
          ts.server.runTick();
          return cond();
        },
        3000,
        what,
      );

    const pat = await join('pat@example.com', [1, 3, 5, 6, 7, 24, 27]);
    const a = await pat.connect();
    // The message says how long the bar is (`hotbarSlots`), for the phone's skill pages.
    expect(a.seen.hotbars[0]).toEqual({ slots: [{ slot: 2, kind: 1, ref: 7 }], size: 15 });
    // With each hotbar comes what the skill bar shows of its skills (B5.9): the toggle's
    // level, its MP a cast, and its category (a toggle does not repeat while held).
    await tick(() => a.seen.bars.length > 0, 'the skill bar');
    expect(a.seen.bars[0]).toEqual([
      expect.objectContaining({ skill: 7, level: 1, cost: 5, category: 'toggle', hold: 0 }),
    ]);
    // Sam stands next to Pat; Kim is far away.
    const b = await (await join('sam@example.com', [])).connect();
    const c = await (await join('kim@example.com', [])).connect();
    moves.teleport(c.entity, 500, 500);
    /** Each client's messages so far have arrived once its hotbar answer comes back. */
    const sync = async (x: typeof a) => {
      const n = x.seen.hotbars.length;
      x.send(setHotbarSlot, { slot: 0, kind: 3, ref: 0 });
      await tick(() => x.seen.hotbars.length > n, 'sync');
    };

    a.send(castSkill, { skill: 1, tick: 0, facing: 3 });
    await tick(() => a.seen.hits.length === 1 && a.seen.ends.length === 1, 'the hit');
    expect(a.seen.hits[0]).toMatchObject({ target, amount: 20 });
    expect(a.seen.starts).toEqual([
      expect.objectContaining({ caster: a.entity, skill: 1, aimed: true, facing: 0 }),
    ]);
    expect(a.seen.ends).toEqual([{ caster: a.entity, skill: 1, cancelled: false }]);
    expect(a.seen.cooldowns).toEqual([
      { skill: 1, readyMs: 1000, charges: 0, rechargeMs: 0, group: '', groupMs: 0 },
    ]);
    expect(chars.stats.resource(pat.id, 'mp').value).toBe(40);
    // Sam, nearby, sees the cast start and end; Kim, far away, does not.
    await sync(b);
    await sync(c);
    expect(b.seen.starts).toEqual([expect.objectContaining({ caster: a.entity, skill: 1 })]);
    expect(b.seen.ends).toEqual([{ caster: a.entity, skill: 1, cancelled: false }]);
    expect([c.seen.starts, c.seen.ends]).toEqual([[], []]);
    // Only the caster hears of its cooldowns.
    expect(b.seen.cooldowns).toEqual([]);

    // Charges and shared groups in the cooldown message.
    a.client.send(castSkill, { skill: 5, tick: 0, facing: 3 });
    a.send(castSkill, { skill: 3, tick: 0, facing: 3 });
    await tick(() => a.seen.cooldowns.length === 3, 'cooldowns');
    expect(a.seen.cooldowns.slice(1)).toEqual([
      { skill: 5, readyMs: 0, charges: 1, rechargeMs: 1000, group: '', groupMs: 0 },
      { skill: 3, readyMs: 2000, charges: 0, rechargeMs: 0, group: 'fire', groupMs: 2000 },
    ]);

    // Refusals carry their string key and its parameters.
    a.client.send(castSkill, { skill: 24, tick: 0, facing: 3 });
    a.client.send(castSkill, { skill: 24, tick: 0, facing: 3 });
    a.send(castSkill, { skill: 12, tick: 0, facing: 3 });
    await tick(() => a.seen.refused.length === 2, 'refusals');
    expect(a.seen.refused[0]).toMatchObject({ skill: 24, messageKey: 'skills.error.cooldown' });
    expect(a.seen.refused[0]!.ms).toBeGreaterThan(50_000);
    expect(a.seen.refused[1]).toEqual({
      skill: 12,
      messageKey: 'skills.error.not_learned',
      params: [],
      ms: 0,
    });
    chars.stats.spend(pat.id, 'mp', chars.stats.resource(pat.id, 'mp').value);
    a.send(castSkill, { skill: 6, tick: 0, facing: 3 });
    await tick(() => a.seen.refused.length === 3, 'no MP');
    expect(a.seen.refused[2]).toEqual({
      skill: 6,
      messageKey: 'skills.error.resource',
      params: [{ key: 'resource', value: 'mp' }],
      ms: 0,
    });
    chars.stats.restore(pat.id, 'mp', 50);

    a.send(castSkill, { skill: 7, tick: 0, facing: 3 });
    await tick(() => a.seen.toggles.length === 1, 'the toggle');
    expect(a.seen.toggles).toEqual([{ skill: 7, on: true }]);

    // Cancelling a recovery does not let the next cast in sooner.
    const hits = a.seen.hits.length;
    a.send(castSkill, { skill: 27, tick: 0, facing: 3 });
    await tick(() => a.seen.hits.length > hits, 'the slam');
    a.client.send(cancelCast, undefined);
    a.send(castSkill, { skill: 27, tick: 0, facing: 3 });
    await tick(() => a.seen.refused.length === 4, 'busy');
    expect(a.seen.refused[3]).toMatchObject({ skill: 27, messageKey: 'skills.error.busy' });
    expect(a.seen.hits).toHaveLength(hits + 1);

    a.client.send(setHotbarSlot, { slot: 0, kind: 1, ref: 1 });
    a.client.send(setHotbarSlot, { slot: 1, kind: 1, ref: 12 });
    a.send(setHotbarSlot, { slot: 1, kind: 2, ref: 3_000_000_000 });
    await tick(() => a.seen.hotbars.length === 4, 'hotbar');
    expect(a.seen.hotbars[1]).toEqual({
      slots: [
        { slot: 0, kind: 1, ref: 1 },
        { slot: 2, kind: 1, ref: 7 },
      ],
      size: 15,
    });
    // Skill 12 is not learned and no item has that id: the hotbar comes back unchanged.
    expect(a.seen.hotbars[2]).toEqual(a.seen.hotbars[1]);
    expect(a.seen.hotbars[3]).toEqual(a.seen.hotbars[1]);
    await tick(() => a.seen.bars.length === 4, 'the skill bar again');
    expect(a.seen.bars[1]).toEqual([
      expect.objectContaining({
        skill: 1,
        level: 1,
        cost: 10,
        cooldownMs: 1000,
        category: 'active',
      }),
      expect.objectContaining({ skill: 7 }),
    ]);
    // The skill bar's drag (B5.9): one message moves both slots; and back again.
    a.send(swapHotbarSlots, { a: 0, b: 2 });
    await tick(() => a.seen.hotbars.length === 5, 'swapped');
    expect(a.seen.hotbars[4]).toEqual({
      slots: [
        { slot: 0, kind: 1, ref: 7 },
        { slot: 2, kind: 1, ref: 1 },
      ],
      size: 15,
    });
    a.send(swapHotbarSlots, { a: 2, b: 0 });
    await tick(() => a.seen.hotbars.length === 6, 'swapped back');
    expect(a.seen.hotbars[5]).toEqual(a.seen.hotbars[1]);

    // Pat drops out in combat and comes back before the combat logout ends: the new client
    // gets the hotbar, the cooldowns still running and the toggle that is on.
    chars.stats.restore(pat.id, 'mp', 50);
    a.client.close();
    const sessionsApi = ctx.modules.api<SessionsApi>('sessions')!;
    await until(() => sessionsApi.presence(pat.id)?.connected === false, 3000, 'dropped');
    const back = await pat.connect();
    expect(back.entity).toBe(a.entity);
    await tick(() => back.seen.toggles.length === 1, 'state again');
    expect(back.seen.hotbars[0]).toEqual(a.seen.hotbars[1]);
    expect(back.seen.toggles).toEqual([{ skill: 7, on: true }]);
    expect(back.seen.cooldowns.find((m) => m.skill === 24)?.readyMs).toBeGreaterThan(50_000);
    back.client.close();
    b.client.close();
    c.client.close();
  });
});

describe('a modified client (B3.1b)', () => {
  it('cannot skip a cooldown, a shared group or a charge, nor by leaving the world, and a long streak is flagged', async () => {
    await start(true);
    await ts.server.settings.set('skills', { earlyCastLog: 10 });
    const cookie = await signUp(ts, 'eve@example.com');
    const post = (path: string, body: unknown) =>
      fetch(ts.server.url(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      }).then((r) => r.json() as Promise<Record<string, unknown>>);
    const { character } = (await post('/api/characters', { name: 'eve' })) as {
      character: { id: number };
    };
    const id = character.id;
    await api.grant(id, 0, 10);
    for (const s of [1, 3, 4, 5, 24]) await api.learn(id, s);
    const tick = (cond: () => boolean, what: string) =>
      until(
        () => {
          ts.server.runTick();
          return cond();
        },
        3000,
        what,
      );
    const join = async () => {
      const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
      const client = new GameClient();
      const refused: { skill: number; messageKey: string; ms: number }[] = [];
      let entered = false;
      client.on(enteredWorld, () => (entered = true));
      client.on(castRefused, (m) => void refused.push(m));
      client.register(enterWorld, castSkill);
      await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
      client.send(enterWorld, { characterId: id });
      client.flush();
      await tick(() => entered, 'entered');
      return { client, refused };
    };
    const a = await join();
    const startedOf = (skill: number) => started.filter((e) => e.skillId === skill).length;
    const mpBefore = mp(id);

    // Twelve Power Strikes (1 s cooldown, 10 MP) in one frame, with ticks and a facing no
    // real client sends: one casts, eleven are refused, and MP is paid once.
    for (const t of [1, 0, 0xffffffff, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      a.client.send(castSkill, { skill: 1, tick: t, facing: 255 });
    }
    a.client.flush();
    await tick(() => a.refused.length === 11, 'refusals');
    expect(startedOf(1)).toBe(1);
    expect(mp(id)).toBe(mpBefore - 10);
    expect(new Set(a.refused.map((r) => r.messageKey))).toEqual(new Set(['skills.error.cooldown']));
    expect(a.refused.every((r) => r.ms > 0)).toBe(true);
    // Ten refusals in a row: flagged for staff, not disconnected.
    expect(flags).toEqual([
      expect.objectContaining({
        kind: 'skills.early-casts',
        characterId: id,
        detail: { count: 10, skill: 1, characterId: id },
      }),
    ]);

    // Two charges cast twice; a shared group blocks its partner; a long cooldown starts.
    for (let i = 0; i < 4; i++) a.client.send(castSkill, { skill: 5, tick: 0, facing: 3 });
    a.client.send(castSkill, { skill: 3, tick: 0, facing: 3 });
    a.client.send(castSkill, { skill: 4, tick: 0, facing: 3 });
    a.client.send(castSkill, { skill: 24, tick: 0, facing: 3 });
    a.client.flush();
    await tick(() => a.refused.length === 14, 'more refusals');
    expect([startedOf(5), startedOf(3), startedOf(4), startedOf(24)]).toEqual([2, 1, 0, 1]);
    expect(a.refused.slice(11).map((r) => r.skill)).toEqual([5, 5, 4]);

    // Leaving the world and coming back does not reset a cooldown. (A cast is an attack,
    // so the character is in combat; with no combat logout it leaves at once.) It has left
    // when character.left-world comes, after the save; an entry before that is refused.
    const sessionsApi = ctx.modules.api<SessionsApi>('sessions')!;
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 0 });
    a.client.close();
    await until(() => leftWorld.length > 0, 3000, 'left');
    expect(leftWorld).toEqual([{ characterId: id, reason: 'disconnect' }]);
    expect(sessionsApi.presence(id)).toBeUndefined();
    const b = await join();
    b.client.send(castSkill, { skill: 24, tick: 0, facing: 3 });
    b.client.flush();
    await tick(() => b.refused.length === 1, 'still cooling down');
    expect(b.refused[0]).toMatchObject({ skill: 24, messageKey: 'skills.error.cooldown' });
    expect(b.refused[0]!.ms).toBeGreaterThan(50_000);
    expect(startedOf(24)).toBe(1);
    b.client.close();
  });

  it('cannot cancel a status that is not cancellable', async () => {
    await start(true);
    const cookie = await signUp(ts, 'eve@example.com');
    const res = await fetch(ts.server.url('/api/characters'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'eve' }),
    });
    const { character } = (await res.json()) as { character: { id: number } };
    const ticketRes = await fetch(ts.server.url('/api/accounts/ticket'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: '{}',
    });
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const client = new GameClient();
    let entity: EntityId | undefined;
    client.on(enteredWorld, (m) => (entity = m.entity as EntityId));
    client.register(enterWorld, cancelStatus);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    client.send(enterWorld, { characterId: character.id });
    client.flush();
    const tick = (cond: () => boolean, what: string) =>
      until(
        () => {
          ts.server.runTick();
          return cond();
        },
        3000,
        what,
      );
    await tick(() => entity !== undefined, 'entered');
    expect(statuses!.apply(entity!, 'stun')).toBe('applied');
    expect(statuses!.apply(entity!, 'ward')).toBe('applied');
    // A modified client asks to end its own stun, and its cancellable buff.
    client.send(cancelStatus, { key: 'stun' });
    client.send(cancelStatus, { key: 'ward' });
    client.flush();
    await tick(() => !statuses!.has(entity!, 'ward'), 'the buff taken off');
    expect(statuses!.has(entity!, 'stun')).toBe(true);
    client.close();
  });
});
