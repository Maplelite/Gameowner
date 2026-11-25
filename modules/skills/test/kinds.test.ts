import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  COLLISION_CELL_PX,
  defineModule,
  MapGrid,
  standardEvents,
  type z,
  type EntityId,
  type MessageDef,
  type ModuleContext,
  type PlatformerMap,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, { hitMessage, weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import p2d from '@mmorpg/module-p2d';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import skills, {
  castReleased,
  castSkill,
  hotbarMessage,
  releaseCast,
  skillDefs,
  triggeredMessage,
  type SkillsApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * Skill kinds (B5.4c): one skill of each kind is made as content (`skills.skill` rows,
 * published) and works here through the real cast pipeline and the real event path.
 */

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
const killed: { target: EntityId; killer: EntityId | null }[] = [];
const left: number[] = [];
/** The weapon type characters hold (a stand-in for items). */
const held = { weapon: undefined as string | undefined };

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
    c.events.on(standardEvents.skillCastStarted, (e) => void started.push(e));
    c.events.on(standardEvents.skillCastEnded, (e) => void ended.push(e));
    c.events.on(
      standardEvents.entityKilled,
      (e) => void killed.push({ target: e.target, killer: e.killer }),
    );
    c.events.on(standardEvents.characterLeftWorld, (e) => void left.push(e.characterId));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<SkillsApi>('skills')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    moves = c.modules.api<MovementApi>('movement')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects');
    chars.equipment.register('probe.weapon', () => held.weapon);
  },
});

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);
const status = (row: z.input<typeof statusDefs.schema>) => statusDefs.schema.parse(row);
const apply = (key: string) => ({ type: 'status-effects.apply', params: { status: key } });
/** Every hit of a 360-degree arc: a circle around the caster. */
const around = (range: number) => ({ shape: 'arc' as const, range, width: 360 });

const SKILLS = [
  // The main attack (owner, combat-fight-rhythm): no cooldown, 4 MP each time.
  skill({ id: 1, cost: { mp: 4 }, casting: { recovery_ms: 300 }, targeting: { range: 80 } }),
  // Passive: more max HP each level.
  skill({
    id: 2,
    category: 'passive',
    max_level: 3,
    passive: { modifiers: [{ stat: 'max_hp', value: '@hp' }] },
    levels: [{ hp: 20 }, { hp: 40 }, { hp: 60 }],
  }),
  // Passive weapon mastery: only with a sword.
  skill({
    id: 3,
    category: 'passive',
    casting: { weapons: ['sword'] },
    passive: { modifiers: [{ stat: 'mastery', value: 50 }] },
  }),
  // On hit: poisons the one hit. Sure with a 1 s internal cooldown at level 1; half the
  // time and no cooldown at level 2.
  skill({
    id: 4,
    category: 'passive',
    max_level: 2,
    trigger: { on: 'hit', target: 'other', effects: [apply('poison')] },
    levels: [
      { trigger_chance: 100, trigger_cooldown_ms: 1000 },
      { trigger_chance: 50, trigger_cooldown_ms: 0 },
    ],
  }),
  // On kill: heals the killer.
  skill({
    id: 5,
    category: 'passive',
    trigger: {
      on: 'kill',
      effects: [{ type: 'combat.heal', params: { amount: '@heal' } }],
    },
    levels: [{ heal: 30 }],
  }),
  // At low HP: a shield when HP falls below 30 percent, at most every 5 s.
  skill({
    id: 6,
    category: 'passive',
    trigger: {
      on: 'low_hp',
      hp_below: 30,
      cooldown_ms: 5000,
      effects: [{ type: 'combat.shield', params: { amount: 25 } }],
    },
  }),
  // Dash: a warrior's charge, 120 px, hitting all along the way.
  skill({
    id: 7,
    movement: { kind: 'dash', distance: 120 },
    targeting: { shape: 'rectangle', range: 20, width: 40, max_targets: 5 },
    damage: { percent: 150 },
  }),
  // Teleport: 150 px along the facing.
  skill({
    id: 8,
    movement: { kind: 'teleport', distance: 150 },
    targeting: { filter: 'self' },
  }),
  // Blink behind the nearest enemy within 200 px and strike it.
  skill({
    id: 9,
    cost: { mp: 5 },
    movement: { kind: 'teleport', behind_target: true },
    targeting: { shape: 'circle', range: 200 },
  }),
  // Pull: a harpoon that pulls what it hits 80 px.
  skill({
    id: 10,
    targeting: { shape: 'line', range: 400, width: 20 },
    effects: [{ type: 'combat.pull', params: { distance: '@pull' } }],
    levels: [{ pull: 80 }],
  }),
  // Taunt: no damage, the caster first on every threat table around, and kept first for 2 s
  // by a taunted status (crowd control: resistance, diminishing returns, immunity).
  skill({
    id: 11,
    targeting: { shape: 'circle', range: 150, max_targets: 5 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.taunt', params: {} }, apply('taunted')],
  }),
  // Chain lightning: two jumps of 100 px, 25 percent weaker each.
  skill({
    id: 12,
    targeting: { range: 100 },
    damage: { kind: 'magic' },
    chain: { jumps: 2, range: 100, falloff: 25 },
  }),
  // Charged shot: a hold of up to 1 s for up to 200 more percent; at least 200 ms.
  skill({
    id: 13,
    cost: { mp: 5 },
    casting: { windup_ms: 200, refund_percent: 100 },
    targeting: { shape: 'line', range: 300, width: 20 },
    charge: { max_ms: 1000, bonus_percent: 200 },
  }),
  // Channelled beam: a pulse every 250 ms for 1 s after a 200 ms windup, 3 MP a pulse.
  skill({
    id: 14,
    cost: { mp: 3 },
    casting: { windup_ms: 200, move_allowed: false },
    targeting: { shape: 'line', range: 200, width: 20 },
    channel: { pulse_ms: 250, max_ms: 1000 },
  }),
  // Transformation: rage for 5 s, the main attack becomes a rage slash, nothing else.
  skill({
    id: 15,
    category: 'buff',
    targeting: { filter: 'self' },
    transform: {
      status: 'rage',
      duration_ms: 5000,
      replaces: [{ skill: 1, with: 16 }],
      locked: true,
    },
  }),
  skill({ id: 16, targeting: { range: 80 }, damage: { percent: 300 } }),
  // Counter stance: for 3 s, a hit on the caster is answered with a riposte.
  skill({
    id: 17,
    category: 'buff',
    targeting: { filter: 'self' },
    effects: [apply('stance')],
    trigger: {
      on: 'hurt',
      when: { condition: 'status-effects.has', params: { status: 'stance' } },
      target: 'other',
      skill: 18,
      cooldown_ms: 500,
    },
  }),
  skill({ id: 18, targeting: around(120), damage: { percent: 200 } }),
  // Counters on a block and on a dodge.
  skill({ id: 19, category: 'passive', trigger: { on: 'block', target: 'other', skill: 18 } }),
  skill({ id: 25, category: 'passive', trigger: { on: 'dodge', target: 'other', skill: 18 } }),
  // Stealth: unseen by enemies until the holder hits something.
  skill({ id: 20, targeting: { filter: 'self' }, effects: [apply('dark_sight')] }),
  // Invincible for 3 s, or until the player takes it off.
  skill({ id: 21, targeting: { filter: 'self' }, effects: [apply('iron_will')] }),
  // Passive: faster walking.
  skill({
    id: 26,
    category: 'passive',
    passive: { modifiers: [{ stat: 'move_speed', value: 30 }] },
  }),
  // An echo: each hit casts a bolt at the one hit. A loop if a bolt could echo again.
  skill({ id: 23, category: 'passive', trigger: { on: 'hit', target: 'other', skill: 24 } }),
  skill({ id: 24, targeting: around(100), damage: { percent: 50 } }),
  // On a critical: a shield of 7 on the holder.
  skill({
    id: 44,
    category: 'passive',
    trigger: {
      on: 'critical',
      target: 'self',
      effects: [{ type: 'combat.shield', params: { amount: 7 } }],
    },
  }),
  // On hit with a sword only: a shield of 3 on the holder.
  skill({
    id: 45,
    category: 'passive',
    casting: { weapons: ['sword'] },
    trigger: {
      on: 'hit',
      target: 'self',
      effects: [{ type: 'combat.shield', params: { amount: 3 } }],
    },
  }),
  // On kill: a heal of 1 and a shield of 2 on the holder, and a bolt at the nearest enemy,
  // which may kill again: a chain only the trigger depth limit stops.
  skill({
    id: 46,
    category: 'passive',
    trigger: {
      on: 'kill',
      target: 'self',
      skill: 24,
      effects: [
        { type: 'combat.heal', params: { amount: 1 } },
        { type: 'combat.shield', params: { amount: 2 } },
      ],
    },
  }),
  // A toggle that drains 2 MP a second.
  skill({
    id: 47,
    category: 'toggle',
    cost: { mp: 2 },
    targeting: { filter: 'self' },
    toggle: { status: 'stance', interval_ms: 1000 },
  }),
  // A channel that damage stops: a pulse every 250 ms for 1 s, at once.
  skill({
    id: 48,
    casting: { interrupted_by_damage: true, recovery_ms: 100 },
    targeting: { shape: 'line', range: 200, width: 20 },
    channel: { pulse_ms: 250, max_ms: 1000 },
  }),
  // A self buff others can give too (independent copies).
  skill({ id: 49, targeting: { filter: 'self' }, effects: [apply('bless')] }),
  // At low HP: a heal that would undo a killing hit, if it could.
  skill({
    id: 50,
    category: 'passive',
    trigger: {
      on: 'low_hp',
      hp_below: 50,
      effects: [{ type: 'combat.heal', params: { amount: 30 } }],
    },
  }),
];

const STATUSES = [
  status({
    key: 'poison',
    category: 'damage_over_time',
    duration_ms: 3000,
    tick_ms: 1000,
    tick_damage: 5,
    dispel: 'poison',
  }),
  status({ key: 'stun', category: 'crowd_control', duration_ms: 2000, blocks: ['move', 'cast'] }),
  status({ key: 'sleep', category: 'special', duration_ms: 10_000, ends_on: ['hit'] }),
  status({
    key: 'stance',
    category: 'buff',
    duration_ms: 3000,
    modifiers: [{ stat: 'knockback_resist', stage: 'flat', value: 100 }],
  }),
  status({
    key: 'dark_sight',
    category: 'special',
    duration_ms: 10_000,
    states: ['stealth'],
    ends_on: ['hitting'],
  }),
  status({
    key: 'iron_will',
    category: 'special',
    duration_ms: 3000,
    states: ['invincible'],
    cancellable: true,
  }),
  status({
    key: 'taunted',
    category: 'crowd_control',
    duration_ms: 2000,
    states: ['taunted'],
  }),
  status({ key: 'bless', category: 'buff', duration_ms: 10_000, stacking: 'independent' }),
  status({
    key: 'rage',
    category: 'buff',
    duration_ms: 5000,
    cancellable: true,
    dispel: 'magic',
    modifiers: [{ stat: 'defense', stage: 'flat', value: 10 }],
  }),
];

// Hit reactions (B5.1c) are off, unless a test is about a push.
const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };
/** A wall of collision cells from top to bottom at x 400 to 416. */
const WALL_X = 400;
/** A plateau 64 high from x 640 east: its edge is a cliff. */
const CLIFF_X = 640;
const CLIFF_MAP_WIDTH = 30 * 32;
const CLIFF_MAP_HEIGHT = 20 * 32;
/**
 * The lane the cliff test stands on. Movement walks the platformer by default and a map
 * with no footholds of its own falls back to the starter level, so a cliff painted only in
 * the top-down grid is not a cliff to a body. Ground to 640, the plateau east of it, and
 * the cliff face itself.
 */
const CLIFF_LANE: PlatformerMap = {
  width: CLIFF_MAP_WIDTH,
  height: CLIFF_MAP_HEIGHT,
  footholds: [
    { id: 1, x1: 0, z1: 0, x2: CLIFF_X, z2: 0, oneWay: false },
    { id: 2, x1: CLIFF_X, z1: 64, x2: CLIFF_MAP_WIDTH, z2: 64, oneWay: false },
    { id: 3, x1: CLIFF_X, z1: 0, x2: CLIFF_X, z2: 64, oneWay: false },
  ],
  ropes: [],
};

async function start(withStatus: boolean) {
  await resetDatabase();
  started.length = 0;
  ended.length = 0;
  held.weapon = undefined;
  killed.length = 0;
  left.length = 0;
  const modules = [accounts, characters, world, p2d, movement, sessions, combat];
  ts = testServer([...modules, ...(withStatus ? [statusEffects] : []), skills, probe]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  const grid = new MapGrid({ width: 30, height: 20, tileSize: 32 });
  for (let cy = 0; cy < grid.cellHeight; cy++) {
    grid.setSolidCell(WALL_X / COLLISION_CELL_PX, cy, true);
  }
  for (let y = 0; y < 20; y++) for (let x = CLIFF_X / 32; x < 30; x++) grid.setHeight(x, y, 64);
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 30, height: 20 }), a);
  for (const row of chunkRows(1, grid)) await c.saveDraft(mapChunks, row, a);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['move_speed', 150],
    ['max_hp', 100],
    ['max_mp', 50],
    ['attack_speed', 0],
    ['defense', 0],
    ['mastery', 0],
    ['avoid', 0],
    ['block_rate', 0],
    ['knockback_resist', 0],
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
  // Bare hands hit exactly 10; a sword 10 to 20 (mastery 50).
  for (const row of [
    { key: 'bare_hands', hands: 0, damage_max: '10', mastery_percent: 100, attack_ms: 300 },
    { key: 'sword', hands: 1, damage_max: '20', mastery_percent: 50, attack_ms: 300 },
  ]) {
    await c.saveDraft(weaponTypes, weaponTypes.schema.parse(row), a);
  }
  if (withStatus) for (const s of STATUSES) await c.saveDraft(statusDefs, s, a);
  for (const s of SKILLS) await c.saveDraft(skillDefs, s, a);
  const published = await c.publish(a);
  await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
  return published;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

/** A training dummy on map 1. */
function dummy(x: number, y: number, maxHp = 100, stats: Record<string, number> = {}): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  fight.add(entity, { kind: 'monster', maxHp, radius: 12, stats });
  return entity;
}

/** A character that learned `learn` (in order), standing on map 1, as entering the world leaves it. */
async function player(email: string, learn: number[], x = 100, y = 100) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const id = character.id;
  await api.grant(id, 0, 50);
  for (const s of learn) await api.learn(id, s);
  await chars.stats.load(id);
  const entity = worldApi.spawn(space(), { x, y }, id);
  await api.levels(id);
  api.applyPassives(id);
  return { id, entity, cookie };
}

const mp = (id: number) => chars.stats.resource(id, 'mp').value;
const hp = (e: EntityId) => fight.health(e)!.hp;
const where = (e: EntityId) => {
  const p = worldApi.position(e)!;
  return { x: p.x, y: p.y };
};
/** A monster's plain swing at whatever is within `radius` of it. */
const swing = (monster: EntityId, radius = 100) =>
  fight.attack(monster, { source: 'test', shape: { kind: 'circle', radius } });
let T0 = 0;
let clock = 0;
const at = (ms: number) => {
  clock = ms;
  statuses?.step(T0 + ms);
  api.casting.step(T0 + ms);
};
/**
 * A real tick, so the interest index learns where things are now, then back to the test's
 * time (a real tick steps statuses to the wall clock).
 */
const settle = () => {
  ts.server.runTick();
  at(clock);
};
const RIGHT = 0;
const LEFT = Math.PI;

beforeEach(() => {
  T0 = Date.now() + 60_000;
  clock = 0;
});

describe('skill kinds (B5.4c)', () => {
  beforeEach(async () => {
    const { issues } = await start(true);
    expect(issues).toEqual([]);
    at(0);
  });

  it('the main attack has no cooldown and costs MP each time: held down, it goes again as its recovery ends (owner: combat-fight-rhythm)', async () => {
    const { id } = await player('pat@example.com', [1]);
    const target = dummy(150, 100, 1000);
    settle();
    // Held down: the client asks every frame; the server lets one through per recovery.
    let landed = 0;
    for (let ms = 0; ms < 3000; ms += 50) {
      at(ms);
      if ((await api.cast(id, 1, { facing: RIGHT })).ok) landed++;
    }
    expect(landed).toBe(10);
    expect([mp(id), hp(target)]).toEqual([10, 900]);
    expect(await api.cast(id, 1, { facing: RIGHT })).toMatchObject({ reason: 'busy' });
    at(3000);
    await api.cast(id, 1, { facing: RIGHT });
    at(3300);
    await api.cast(id, 1, { facing: RIGHT });
    // Out of MP: a potion (no wait between potions, owner) and on it goes.
    at(3600);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({
      ok: false,
      reason: 'resource',
      params: { resource: 'mp' },
    });
    chars.stats.restore(id, 'mp', 50);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(870);
  });

  it('passives apply at the learned level, end with an SP reset, come back on entering the world; a weapon mastery holds only with its weapon', async () => {
    const { id, entity } = await player('pat@example.com', [2, 3]);
    const maxHp = () => chars.stats.value(id, 'max_hp');
    expect(maxHp()).toBe(120);
    expect(chars.stats.value(id, 'mastery')).toBe(0);
    // Raising the level raises the bonus; it never piles up.
    await api.learn(id, 2);
    expect(maxHp()).toBe(140);
    // Entering the world again (a takeover) puts them back once: wait for the handler's own
    // apply, then the bonus is still one level's worth.
    const added = vi.spyOn(chars.stats, 'addModifier');
    const applied = () => added.mock.calls.filter(([, m]) => m.source === 'skill:2').length;
    ctx.events.emit(standardEvents.characterEnteredWorld, { characterId: id, connectionId: 'x' });
    await expect.poll(applied).toBe(1);
    expect(maxHp()).toBe(140);
    added.mockRestore();
    // A new content version changes the numbers: they apply at once.
    const row = SKILLS.find((r) => r.id === 2)!;
    await ts.server.content.saveDraft(
      skillDefs,
      { ...row, levels: [{ hp: 25 }, { hp: 50 }, { hp: 75 }] },
      { author: 'test' },
    );
    expect((await ts.server.content.publish({ author: 'test' })).ok).toBe(true);
    await expect.poll(() => maxHp()).toBe(150);
    // The SP reset scroll: the passive ends; points buy it back.
    await api.resetSp(id);
    expect(maxHp()).toBe(100);
    await api.learn(id, 2);
    expect(maxHp()).toBe(125);

    // Weapon mastery: it holds only with a sword.
    await api.learn(id, 3);
    const mastery = () => chars.stats.value(id, 'mastery');
    expect(mastery()).toBe(0);
    const equip = (weapon: string | undefined) => {
      held.weapon = weapon;
      const event = weapon ? standardEvents.itemEquipped : standardEvents.itemUnequipped;
      ctx.events.emit(event, { characterId: id, itemId: 1, instanceId: 1, slot: 'weapon' });
    };
    equip('sword');
    expect(mastery()).toBe(50);
    // With it the sword's lowest roll (mastery 50, so 10 of 20) is its highest: always 20.
    const target = dummy(150, 100, 1000);
    settle();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');
    const swings: number[] = [];
    for (let i = 1; i <= 3; i++) {
      clock.mockReturnValue(now + i * 1000);
      const r = fight.basicAttack(entity, { facing: RIGHT });
      if (r.ok) swings.push(...r.hits.map((h) => h.amount));
    }
    expect(swings).toEqual([20, 20, 20]);
    expect(hp(target)).toBe(940);
    // Off and on again with the weapon; gone with an SP reset.
    equip(undefined);
    expect(mastery()).toBe(0);
    equip('sword');
    expect(mastery()).toBe(50);
    await api.resetSp(id);
    expect(mastery()).toBe(0);
    // Casting a passive is still refused.
    expect(await api.cast(id, 2)).toMatchObject({ reason: 'passive' });
  });

  it('an SP reset lowers a passive to the level a book taught', async () => {
    const { id } = await player('pat@example.com', []);
    const maxHp = () => chars.stats.value(id, 'max_hp');
    // A book teaches level 1 for free; points buy levels 2 and 3.
    await api.learn(id, 2, { fromBook: true });
    await api.learn(id, 2);
    await api.learn(id, 2);
    expect(maxHp()).toBe(160);
    await api.resetSp(id);
    // The book's level stays, so the passive applies at level 1.
    expect(api.knownLevels(id)?.get(2)).toBe(1);
    expect(maxHp()).toBe(120);
  });

  it('max HP from passives is on before the character spawns: HP above the base maximum survives logging out and back in', async () => {
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 0 });
    const cookie = await signUp(ts, 'pat@example.com');
    const post = (path: string, body: unknown) =>
      fetch(ts.server.url(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      }).then((r) => r.json() as Promise<Record<string, unknown>>);
    const { character } = (await post('/api/characters', { name: 'pat' })) as {
      character: { id: number };
    };
    const id = character.id;
    await api.grant(id, 0, 10);
    for (let i = 0; i < 3; i++) await api.learn(id, 2);
    // Logged out: what learning loaded goes, as at a real logout.
    await chars.stats.unload(id);
    const enter = async () => {
      const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
      const client = new GameClient();
      let entity = 0;
      client.on(enteredWorld, (m) => (entity = m.entity));
      client.register(enterWorld);
      await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
      client.send(enterWorld, { characterId: id });
      client.flush();
      await until(
        () => {
          ts.server.runTick();
          return entity !== 0;
        },
        3000,
        'entered',
      );
      return { client, entity };
    };
    // Never hurt: full, at the passive's maximum.
    const first = await enter();
    expect(fight.health(first.entity)).toMatchObject({ hp: 160, max: 160 });
    fight.damage(first.entity, 10);
    expect(hp(first.entity)).toBe(150);
    first.client.close();
    await until(() => left.includes(id), 3000, 'left');
    // Back with the HP it left with, above the base maximum of 100.
    const second = await enter();
    expect(fight.health(second.entity)).toMatchObject({ hp: 150, max: 160 });
    second.client.close();
  });

  it('an on-hit proc rolls its chance and waits its internal cooldown', async () => {
    const { id } = await player('pat@example.com', [1, 4]);
    const target = dummy(150, 100, 1000);
    settle();
    const poisoned = () => statuses!.has(target, 'poison');
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(poisoned()).toBe(true);
    statuses!.removeKey(target, 'poison');
    // Inside its internal cooldown (1 s) the next hit does not poison.
    at(300);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(poisoned()).toBe(false);
    at(1000);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(poisoned()).toBe(true);
    statuses!.removeKey(target, 'poison');
    // Level 2: a 50 percent chance and no cooldown; the server rolls.
    await api.learn(id, 4);
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.6);
    at(2000);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(poisoned()).toBe(false);
    roll.mockReturnValue(0.4);
    at(2300);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(poisoned()).toBe(true);
    statuses!.removeKey(target, 'poison');
    at(2600);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(poisoned()).toBe(true);
  });

  it('a proc never fires from its own triggered hits, nor from damage that is not a hit (no loops)', async () => {
    const { id, entity } = await player('pat@example.com', [1, 23]);
    const target = dummy(150, 100, 1000);
    settle();
    const hits: { amount: number; hit: boolean; triggered: boolean }[] = [];
    ctx.events.on(standardEvents.entityDamaged, (e) => {
      if (e.target === target) {
        hits.push({ amount: e.amount, hit: !!e.hit, triggered: !!e.triggered });
      }
    });
    // A slash (10) echoes once (a bolt of 5, marked triggered), and the bolt does not echo.
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hits).toEqual(
      expect.arrayContaining([
        { amount: 10, hit: true, triggered: false },
        { amount: 5, hit: true, triggered: true },
      ]),
    );
    expect(hits).toHaveLength(2);
    // The bolt is no cast: no cast events, cooldown or MP.
    expect(started.map((s) => s.skillId)).toEqual([1]);
    expect(mp(id)).toBe(46);
    // Poison the player applied ticks (not a hit): nothing echoes.
    statuses!.apply(target, 'poison', { source: entity });
    at(1000);
    expect(hits).toHaveLength(3);
    expect(hits[2]).toEqual({ amount: 5, hit: false, triggered: false });
    at(1300);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hits).toHaveLength(5);
    expect(hp(target)).toBe(1000 - 10 - 5 - 5 - 10 - 5);
  });

  it('an on-kill trigger heals the killer once a kill, also when its poison makes the kill, and never for a hit that does not kill', async () => {
    const { id, entity } = await player('pat@example.com', [1, 5]);
    settle();
    fight.damage(entity, 80);
    // A hit that does not kill heals nothing.
    const sturdy = dummy(150, 100, 1000);
    settle();
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(sturdy)).toBe(990);
    expect(hp(entity)).toBe(20);
    fight.remove(sturdy);
    worldApi.remove(sturdy);
    // A kill heals 30, once.
    const weak = dummy(150, 100, 10);
    settle();
    at(300);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.health(weak)!.dead).toBe(true);
    await expect.poll(() => hp(entity)).toBe(50);
    expect(killed.filter((k) => k.target === weak)).toEqual([{ target: weak, killer: entity }]);
    // Damage over time from the player that kills counts as the player's kill.
    const sick = dummy(250, 300, 10);
    statuses!.apply(sick, 'poison', { source: entity });
    at(1300);
    expect(hp(sick)).toBe(5);
    expect(hp(entity)).toBe(50);
    at(2300);
    expect(fight.health(sick)!.dead).toBe(true);
    await expect.poll(() => hp(entity)).toBe(80);
  });

  it('an on-hit proc on a killing hit kills once: one entity.killed, one kill trigger', async () => {
    const { id, entity } = await player('pat@example.com', [1, 5, 23]);
    settle();
    fight.damage(entity, 80);
    // The slash (10) kills it; its echo finds nobody living.
    const weak = dummy(150, 100, 10);
    settle();
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(killed.filter((k) => k.target === weak)).toEqual([{ target: weak, killer: entity }]);
    await expect.poll(() => hp(entity)).toBe(50);
    // The slash leaves 5; the echo (5) finishes it: still one death, the echo's.
    const tough = dummy(150, 100, 15);
    settle();
    at(300);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.health(tough)!.dead).toBe(true);
    expect(killed.filter((k) => k.target === tough)).toEqual([{ target: tough, killer: entity }]);
    await expect.poll(() => hp(entity)).toBe(80);
    expect(hp(entity)).toBe(80);
  });

  it('a hit that kills is final: no counter strikes back from the dead and no low-HP heal undoes it', async () => {
    const tank = await player('tank@example.com', [17]);
    const mage = await player('mage@example.com', [50], 100, 400);
    const wolf = dummy(150, 100, 1000);
    settle();
    expect(await api.cast(tank.id, 17)).toEqual({ ok: true });
    // Not lethal: the counter answers.
    expect(swing(wolf)).toMatchObject({ hits: [{ target: tank.entity, amount: 10 }] });
    expect(hp(wolf)).toBe(980);
    // A killing blow: the holder dies and answers nothing.
    at(1000);
    fight.damage(tank.entity, 80);
    expect(swing(wolf)).toMatchObject({
      hits: [{ target: tank.entity, amount: 10, killed: true }],
    });
    expect(fight.health(tank.entity)).toMatchObject({ hp: 0, dead: true });
    expect(hp(wolf)).toBe(980);
    expect(killed.filter((k) => k.target === tank.entity)).toHaveLength(1);

    // Not lethal: the low-HP heal fires as HP falls past 50 percent.
    fight.damage(mage.entity, 55);
    expect(hp(mage.entity)).toBe(75);
    fight.damage(mage.entity, 20);
    expect(hp(mage.entity)).toBe(55);
    // Lethal, past the line all the same: no heal brings it back.
    fight.damage(mage.entity, 60);
    expect(fight.health(mage.entity)).toMatchObject({ hp: 0, dead: true });
    expect(killed.filter((k) => k.target === mage.entity)).toHaveLength(1);
  });

  it('a low-HP trigger fires once each time HP falls past its line, then waits its cooldown', async () => {
    const { entity } = await player('pat@example.com', [6]);
    settle();
    const shield = () => fight.health(entity)!.shield;
    fight.damage(entity, 50);
    expect(shield()).toBe(0);
    // 50 to 25: past 30 percent.
    fight.damage(entity, 25);
    await expect.poll(shield).toBe(25);
    // Already below: no new shield.
    fight.damage(entity, 30);
    expect([hp(entity), shield()]).toEqual([20, 0]);
    // Up and down again inside the 5 s cooldown: nothing.
    fight.heal(entity, 60);
    fight.damage(entity, 60);
    expect([hp(entity), shield()]).toEqual([20, 0]);
    at(5000);
    // Past the cooldown, already below the line: still nothing.
    fight.damage(entity, 5);
    expect([hp(entity), shield()]).toEqual([15, 0]);
    // Crossing it again fires.
    fight.heal(entity, 60);
    fight.damage(entity, 60);
    await expect.poll(shield).toBe(25);
  });

  it('a proc on a critical fires only on a critical, and a proc with weapons only with those weapons', async () => {
    const { id, entity } = await player('pat@example.com', [1, 44, 45]);
    const target = dummy(150, 100, 1000);
    settle();
    const shield = () => fight.health(entity)!.shield;
    // No critical, bare hands: neither.
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(shield()).toBe(0);
    // Every hit a critical: the critical proc.
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 100 });
    at(300);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(shield()).toBe(7);
    // With a sword, no critical: the sword's proc.
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
    held.weapon = 'sword';
    at(600);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(shield()).toBe(10);
    expect(hp(target)).toBeLessThan(1000);
  });

  it("triggers set each other off at most 4 deep, and all of a trigger's effects run inside that depth", async () => {
    const { id, entity } = await player('pat@example.com', [1, 46]);
    // The slash kills the nearest; each kill's bolt (5) kills the next nearest.
    const first = dummy(130, 100, 10);
    const rest = [
      [100, 160],
      [100, 40],
      [40, 100],
      [60, 160],
      [60, 40],
      [150, 170],
    ].map(([x, y]) => dummy(x!, y!, 5));
    settle();
    // What the holder's shield is as each trigger casts its bolt, after its effects.
    const shields: number[] = [];
    const strikeNow = api.casting.strikeNow.bind(api.casting);
    vi.spyOn(api.casting, 'strikeNow').mockImplementation((...args) => {
      shields.push(fight.health(entity)!.shield);
      return strikeNow(...args);
    });
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.health(first)!.dead).toBe(true);
    // Four triggers fire inside one another, each bolt a kill; the fifth kill sets off none.
    expect(rest.filter((e) => fight.health(e)!.dead)).toHaveLength(4);
    expect(rest.filter((e) => !fight.health(e)!.dead).map(hp)).toEqual([5, 5]);
    // Each trigger's second effect (the shield) ran before its bolt, not after the chain.
    expect(shields).toEqual([2, 4, 6, 8]);
  });

  it('a dash moves the caster along its facing, hits everything on the path once, pushes along it, and stops at a wall', async () => {
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0, knockback: 24 });
    const { id, entity } = await player('pat@example.com', [7], 200, 300);
    const passed = dummy(260, 300);
    const ahead = dummy(330, 300);
    const far = dummy(380, 300);
    const aside = dummy(260, 345);
    settle();
    expect(await api.cast(id, 7, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity)).toEqual({ x: expect.closeTo(320, 5), y: 300 });
    expect([hp(passed), hp(ahead), hp(far), hp(aside)]).toEqual([85, 85, 100, 100]);
    // The one it passed is pushed the way the dash went, not back towards where it began.
    expect(where(passed).x).toBeCloseTo(284, 5);
    // The wall at x 400 stops the next dash: the caster's edge touches it.
    settle();
    expect(await api.cast(id, 7, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity).x).toBeCloseTo(WALL_X - 8, 0);
    expect(where(entity).x).toBeLessThanOrEqual(WALL_X - 8);
    expect(hp(far)).toBe(85);
  });

  it('a teleport crosses entities but not walls; a blink behind the target lands behind it and strikes it, and with nobody in range it is refused', async () => {
    const { id, entity } = await player('pat@example.com', [8, 9], 100, 500);
    moves.makeMover(entity);
    const between = dummy(175, 500);
    settle();
    const teleports = moves.mover(entity)!.teleports;
    expect(await api.cast(id, 8, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity)).toEqual({ x: expect.closeTo(250, 5), y: 500 });
    expect(hp(between)).toBe(100);
    // The client drops its prediction, as for a warp.
    expect(moves.mover(entity)!.teleports).toBe(teleports + 1);
    // From 300 it would land at 450, past the wall: it stops at the wall.
    moves.teleport(entity, 300, 500);
    expect(await api.cast(id, 8, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity).x).toBeLessThanOrEqual(WALL_X - 8);
    expect(where(entity).x).toBeGreaterThan(380);

    // Behind the target: 12 (its size) + 8 (the caster's) + 2 past it, facing it.
    moves.teleport(entity, 100, 200);
    const mark = dummy(180, 200);
    settle();
    expect(await api.cast(id, 9, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity)).toEqual({ x: expect.closeTo(202, 5), y: 200 });
    expect(hp(mark)).toBe(90);
    expect(mp(id)).toBe(45);
    // Nobody within 200 px: refused before anything is spent.
    moves.teleport(entity, 600, 620);
    settle();
    expect(await api.cast(id, 9, { facing: RIGHT })).toEqual({ ok: false, reason: 'no_target' });
    expect(mp(id)).toBe(45);
  });

  it('a dash and a teleport stop at a cliff, from below and from above', async () => {
    const { id, entity } = await player('pat@example.com', [7, 8], 560, 200);
    moves.setPlatformerMap(worldApi.spaceOf(entity)!.id, CLIFF_LANE);
    moves.teleport(entity, 560, 200);
    moves.makeMover(entity);
    settle();
    // 120 px would climb the plateau at x 640: it stops at the cliff's foot.
    expect(await api.cast(id, 7, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity).x).toBeGreaterThan(600);
    expect(where(entity).x).toBeLessThan(CLIFF_X);
    expect(worldApi.position(entity)!.z).toBe(0);
    // 150 px would land on the plateau: it stops at the foot too.
    moves.teleport(entity, 560, 300);
    expect(await api.cast(id, 8, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity).x).toBeGreaterThan(600);
    expect(where(entity).x).toBeLessThan(CLIFF_X);
    // From the top, nothing goes over the edge.
    moves.teleport(entity, 720, 400);
    expect(worldApi.position(entity)!.z).toBe(64);
    expect(await api.cast(id, 8, { facing: LEFT })).toEqual({ ok: true });
    expect(where(entity).x).toBeGreaterThanOrEqual(CLIFF_X);
    expect(where(entity).x).toBeLessThan(720);
    expect(worldApi.position(entity)!.z).toBe(64);
    settle();
    expect(await api.cast(id, 7, { facing: LEFT })).toEqual({ ok: true });
    expect(where(entity).x).toBeGreaterThanOrEqual(CLIFF_X);
  });

  it('a pull brings what it hits towards the caster, never past it and not through walls; resistance stops it', async () => {
    const { id, entity } = await player('pat@example.com', [10], 100, 400);
    const far = dummy(250, 400);
    settle();
    expect(await api.cast(id, 10, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(far)).toBe(90);
    expect(where(far)).toEqual({ x: expect.closeTo(170, 5), y: 400 });
    // Close by, it stops side by side with the caster (12 + 8 apart).
    settle();
    expect(await api.cast(id, 10, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(far).x).toBeCloseTo(120, 5);
    // A stance (100 percent knockback resistance) holds it.
    fight.remove(far);
    worldApi.remove(far);
    const steady = dummy(250, 400, 100, { knockback_resist: 100 });
    settle();
    expect(await api.cast(id, 10, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(steady), where(steady).x]).toEqual([90, 250]);
    // Across a wall the pull stops at the wall.
    moves.teleport(entity, 500, 400);
    const behind = dummy(330, 400);
    settle();
    expect(await api.cast(id, 10, { facing: LEFT })).toEqual({ ok: true });
    expect(where(behind).x).toBeLessThanOrEqual(WALL_X - 12);
    expect(where(behind).x).toBeGreaterThan(380);
  });

  it("a taunt puts the caster first on its targets' threat tables and keeps it first while they are taunted; a boss immune to crowd control only takes the threat", async () => {
    const tank = await player('tank@example.com', [11], 100, 100);
    const mage = await player('mage@example.com', [1], 100, 140);
    const wolf = dummy(150, 120, 1000);
    settle();
    expect(await api.cast(mage.id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.threat(wolf)[0]).toEqual({ entity: mage.entity, threat: 10 });
    expect(await api.cast(tank.id, 11)).toEqual({ ok: true });
    expect(hp(wolf)).toBe(990);
    expect(statuses!.has(wolf, 'taunted')).toBe(true);
    expect(fight.threat(wolf)).toEqual([
      { entity: tank.entity, threat: 11 },
      { entity: mage.entity, threat: 10 },
    ]);
    // The mage does more; taunted, the wolf still wants the tank.
    for (const ms of [300, 600]) {
      at(ms);
      expect(await api.cast(mage.id, 1, { facing: RIGHT })).toEqual({ ok: true });
    }
    expect(fight.threat(wolf)).toEqual([
      { entity: tank.entity, threat: 11 },
      { entity: mage.entity, threat: 30 },
    ]);
    // The taunt ends after 2 s: threat decides again.
    at(2100);
    expect(statuses!.has(wolf, 'taunted')).toBe(false);
    expect(fight.threat(wolf)[0]).toEqual({ entity: mage.entity, threat: 30 });
    // A boss immune to crowd control is not taunted: it only takes the taunt's threat.
    const boss = dummy(150, 60, 1000);
    statuses!.setImmune(boss, ['crowd_control']);
    settle();
    fight.damage(boss, 10, { source: mage.entity });
    expect(await api.cast(tank.id, 11)).toEqual({ ok: true });
    expect(statuses!.has(boss, 'taunted')).toBe(false);
    expect(fight.threat(boss)[0]).toEqual({ entity: tank.entity, threat: 11 });
    fight.damage(boss, 10, { source: mage.entity });
    expect(fight.threat(boss)[0]).toEqual({ entity: mage.entity, threat: 20 });
  });

  it('a chain hits the nearest, then jumps to the nearest enemy in range, weaker each jump, each once, never to a friend', async () => {
    const { id } = await player('pat@example.com', [12], 100, 560);
    const friend = await player('sam@example.com', [], 200, 600);
    const a = dummy(160, 560);
    const b = dummy(240, 560);
    const c = dummy(320, 560);
    // 130 px from c: out of a jump's reach.
    const d = dummy(320, 430);
    settle();
    expect(await api.cast(id, 12, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(a), hp(b), hp(c), hp(d)]).toEqual([90, 92, 95, 100]);
    expect(hp(friend.entity)).toBe(100);
    // With only two in reach it does not jump back.
    fight.remove(c);
    worldApi.remove(c);
    settle();
    expect(await api.cast(id, 12, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(a), hp(b), hp(d)]).toEqual([80, 84, 100]);
  });

  it('a charged skill deals more the longer it is held, up to its longest; the server times the hold; a stun while held cancels and refunds', async () => {
    const { id, entity } = await player('pat@example.com', [13]);
    const target = dummy(200, 100, 1000);
    settle();
    expect(await api.cast(id, 13, { facing: RIGHT })).toEqual({ ok: true });
    expect(await api.cast(id, 13, { facing: RIGHT })).toMatchObject({ reason: 'busy' });
    // Let go at 50 ms: it still waits out its windup (200 ms), held 200 ms: 140 percent.
    at(50);
    expect(api.casting.release(entity, 13)).toBe(true);
    expect(hp(target)).toBe(1000);
    at(199);
    expect(hp(target)).toBe(1000);
    at(200);
    expect(hp(target)).toBe(986);
    expect(ended.at(-1)).toMatchObject({ skillId: 13, cancelled: false });
    // Held half the way: 200 percent.
    at(1000);
    expect(await api.cast(id, 13, { facing: RIGHT })).toEqual({ ok: true });
    at(1500);
    expect(api.casting.release(entity, 13)).toBe(true);
    expect(hp(target)).toBe(966);
    // Held all the way, it lets go by itself: 300 percent.
    at(2000);
    expect(await api.cast(id, 13, { facing: RIGHT })).toEqual({ ok: true });
    at(3000);
    expect(hp(target)).toBe(936);
    // Nothing is held now.
    expect(api.casting.release(entity, 13)).toBe(false);
    expect(mp(id)).toBe(35);
    // A stun while held cancels it, and its MP comes back.
    at(4000);
    expect(await api.cast(id, 13, { facing: RIGHT })).toEqual({ ok: true });
    expect(mp(id)).toBe(30);
    statuses!.apply(entity, 'stun');
    at(4100);
    expect(ended.at(-1)).toMatchObject({ skillId: 13, cancelled: true });
    expect([mp(id), hp(target)]).toEqual([35, 936]);
    expect(started.filter((s) => s.skillId === 13)).toHaveLength(4);
    expect(ended.filter((e) => e.skillId === 13)).toHaveLength(4);
  });

  it('a channel pulses while held, paying each pulse, until let go, out of MP or at its longest; moving cancels it', async () => {
    const { id, entity } = await player('pat@example.com', [14]);
    const target = dummy(200, 100, 1000);
    settle();
    // Held all the way: pulses at 200, 450, 700, 950 and 1200.
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    for (let ms = 0; ms <= 1300; ms += 50) at(ms);
    expect([hp(target), mp(id)]).toEqual([950, 35]);
    expect(ended.at(-1)).toMatchObject({ skillId: 14, cancelled: false });
    // Let go after two pulses.
    at(2000);
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    at(2200);
    at(2450);
    expect(await api.cast(id, 14, { facing: RIGHT })).toMatchObject({ reason: 'busy' });
    expect(api.casting.release(entity, 14)).toBe(true);
    at(3000);
    expect([hp(target), mp(id)]).toEqual([930, 29]);
    expect(ended.at(-1)).toMatchObject({ skillId: 14, cancelled: false });
    // Out of MP after the first pulse: it ends there.
    chars.stats.spend(id, 'mp', mp(id) - 4);
    at(4000);
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    for (let ms = 4000; ms <= 5300; ms += 50) at(ms);
    expect([hp(target), mp(id)]).toEqual([920, 1]);
    expect(ended.at(-1)).toMatchObject({ skillId: 14, cancelled: false });
    // Moving cancels a channel that does not allow it.
    chars.stats.restore(id, 'mp', 50);
    at(6000);
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    at(6200);
    expect(hp(target)).toBe(910);
    moves.teleport(entity, 120, 100);
    at(6300);
    expect(ended.at(-1)).toMatchObject({ skillId: 14, cancelled: true });
    // It holds the caster only for its recovery (none here), as letting go does, not until
    // the channel's longest time (7200): it casts again at once, and pulses all the way.
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    at(7600);
    expect(hp(target)).toBe(860);
  });

  it('a stun stops a channel; one that says so stops when damaged after its first pulse, as if let go', async () => {
    const { id, entity } = await player('pat@example.com', [14, 48]);
    const target = dummy(200, 100, 1000);
    settle();
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    at(200);
    expect(hp(target)).toBe(990);
    statuses!.apply(entity, 'stun');
    at(300);
    expect(ended.at(-1)).toMatchObject({ skillId: 14, cancelled: true });
    at(2300);
    expect(hp(target)).toBe(990);
    // Damage after its first pulse: no more pulses, its recovery (100 ms), then it ends.
    expect(await api.cast(id, 48, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(980);
    at(2550);
    expect(hp(target)).toBe(970);
    fight.damage(entity, 5);
    expect(await api.cast(id, 14, { facing: RIGHT })).toMatchObject({ reason: 'busy' });
    at(2650);
    expect(ended.at(-1)).toMatchObject({ skillId: 48, cancelled: false });
    at(3500);
    expect(hp(target)).toBe(970);
    // Damage does not stop a channel that does not say so.
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    at(3700);
    expect(hp(target)).toBe(960);
    fight.damage(entity, 5);
    at(3950);
    expect(hp(target)).toBe(950);
  });

  it('a transformation swaps skills on the hotbar and at the cast, locks the rest, and ends on its time, a recast, a dispel or death', async () => {
    const { id, entity } = await player('pat@example.com', [1, 7, 15]);
    await api.setHotbar(id, 0, { kind: 'skill', ref: 1 });
    await api.setHotbar(id, 1, { kind: 'skill', ref: 15 });
    const target = dummy(150, 100, 1000);
    settle();
    const bar = async () => api.hotbarView(await api.hotbar(id), entity).map((s) => s.ref);
    expect(await bar()).toEqual([1, 15]);
    expect(await api.cast(id, 16, { facing: RIGHT })).toMatchObject({ reason: 'not_learned' });
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    expect(api.casting.formOf(entity)).toEqual({ skill: 15, level: 1, remainingMs: 5000 });
    expect(statuses!.has(entity, 'rage')).toBe(true);
    expect(chars.stats.value(id, 'defense')).toBe(10);
    expect(await bar()).toEqual([16, 15]);
    // The main attack casts the rage slash (300 percent); so does the rage slash itself.
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(started.at(-1)).toMatchObject({ skillId: 16, level: 1 });
    expect(hp(target)).toBe(970);
    expect(await api.cast(id, 16, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(940);
    // Locked: what it does not swap in is refused.
    expect(await api.cast(id, 7, { facing: RIGHT })).toEqual({ ok: false, reason: 'transformed' });
    // Its time ends it: the real skills come back.
    at(5000);
    expect(api.casting.formOf(entity)).toBeUndefined();
    expect(statuses!.has(entity, 'rage')).toBe(false);
    expect(await bar()).toEqual([1, 15]);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(target)).toBe(930);

    // Casting it again ends it at once.
    at(5300);
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    expect(await api.cast(id, 15)).toEqual({ ok: true, on: false });
    expect(api.casting.formOf(entity)).toBeUndefined();
    expect(statuses!.has(entity, 'rage')).toBe(false);
    expect(chars.stats.value(id, 'defense')).toBe(0);
    // A dispel (or the player cancelling the status) ends it on the next tick.
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    statuses!.remove(entity, 'beneficial', { category: 'magic' });
    at(5400);
    expect(api.casting.formOf(entity)).toBeUndefined();
    // Death ends it.
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    fight.damage(entity, 1000);
    expect(api.casting.formOf(entity)).toBeUndefined();
    // So does leaving the world.
    fight.revive(entity);
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    expect(api.casting.formOf(entity)).toMatchObject({ skill: 15 });
    ctx.events.emit(standardEvents.characterLeftWorld, { characterId: id, reason: 'test' });
    expect(api.casting.formOf(entity)).toBeUndefined();
  });

  it('in a form the skill bar shows the swap, a drag moves what is stored, and a slot the form swaps waits for it to end', async () => {
    const { id, entity } = await player('pat@example.com', [1, 7, 15]);
    await api.setHotbar(id, 0, { kind: 'skill', ref: 1 });
    await api.setHotbar(id, 1, { kind: 'skill', ref: 15 });
    settle();
    const stored = async () => (await api.hotbar(id)).map((s) => [s.slot, s.ref]);
    const bar = async () =>
      api.hotbarView(await api.hotbar(id), entity).map((s) => [s.slot, s.ref]);
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    expect(await bar()).toEqual([
      [0, 16],
      [1, 15],
    ]);
    // Dragged onto slot 2: the stored skill 1 moves there (the form's 16 shows over it),
    // and nothing of the form is written into the stored bar.
    await api.swapHotbar(id, 0, 2);
    expect(await stored()).toEqual([
      [1, 15],
      [2, 1],
    ]);
    expect(await bar()).toEqual([
      [1, 15],
      [2, 16],
    ]);
    // Changing or emptying the slot that shows the lent skill would lose skill 1 under it.
    await expect(api.setHotbar(id, 2, null)).rejects.toMatchObject({ code: 'form_slot' });
    await expect(api.setHotbar(id, 2, { kind: 'skill', ref: 7 })).rejects.toMatchObject({
      code: 'form_slot',
    });
    // Other slots change as ever.
    await api.setHotbar(id, 3, { kind: 'skill', ref: 7 });
    await api.swapHotbar(id, 3, 4);
    await api.swapHotbar(id, 5, 6);
    expect(await stored()).toEqual([
      [1, 15],
      [2, 1],
      [4, 7],
    ]);
    // The form ends: the stored bar is whole, and the slot is free to change.
    at(5000);
    expect(api.casting.formOf(entity)).toBeUndefined();
    expect(await bar()).toEqual([
      [1, 15],
      [2, 1],
      [4, 7],
    ]);
    await api.setHotbar(id, 2, null);
    expect(await stored()).toEqual([
      [1, 15],
      [4, 7],
    ]);
    await expect(api.swapHotbar(id, 0, 99)).rejects.toMatchObject({ code: 'bad_slot' });
  });

  it('in a locked form a toggle that is on can still be turned off, so its drain stops', async () => {
    const { id, entity } = await player('pat@example.com', [7, 15, 47]);
    settle();
    expect(await api.cast(id, 47)).toEqual({ ok: true, on: true });
    expect(mp(id)).toBe(48);
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    expect(await api.cast(id, 7, { facing: RIGHT })).toEqual({ ok: false, reason: 'transformed' });
    expect(await api.cast(id, 47)).toEqual({ ok: true, on: false });
    expect(api.casting.isOn(entity, 47)).toBe(false);
    at(3000);
    expect(mp(id)).toBe(48);
    // Off, it does not come back on inside the form.
    expect(await api.cast(id, 47)).toEqual({ ok: false, reason: 'transformed' });
  });

  it('a counter stance strikes back when hit while the stance is on; counters answer a block and a dodge', async () => {
    const { id, entity } = await player('pat@example.com', [17, 19, 25]);
    const wolf = dummy(150, 100, 1000);
    settle();
    // No stance: no riposte.
    expect(swing(wolf)).toMatchObject({ hits: [{ target: entity, amount: 10 }] });
    expect(hp(wolf)).toBe(1000);
    expect(await api.cast(id, 17)).toEqual({ ok: true });
    expect(statuses!.has(entity, 'stance')).toBe(true);
    expect(swing(wolf)).toMatchObject({ hits: [{ target: entity, amount: 10 }] });
    expect(hp(wolf)).toBe(980);
    // Inside its internal cooldown (500 ms): no riposte.
    swing(wolf);
    expect(hp(wolf)).toBe(980);
    at(500);
    swing(wolf);
    expect([hp(wolf), hp(entity)]).toEqual([960, 60]);
    // The stance ends after 3 s, and so do the ripostes.
    at(3000);
    swing(wolf);
    expect(hp(wolf)).toBe(960);

    // A block (100 percent block rate) is answered too.
    chars.stats.addModifier(id, { source: 'test', stat: 'block_rate', stage: 'flat', value: 100 });
    expect(swing(wolf)).toMatchObject({ hits: [{ target: entity, blocked: true }] });
    expect(hp(wolf)).toBe(940);
    // So is a dodge: with this chance to hit, the player's avoid makes every swing miss.
    await ts.server.settings.set('combat', {
      ...NO_REACTIONS,
      critRate: 0,
      hitChance: 'clamp(1 - avoid * 0.01, 0, 1)',
    });
    chars.stats.removeBySource(id, 'test');
    chars.stats.addModifier(id, { source: 'test', stat: 'avoid', stage: 'flat', value: 1000 });
    expect(swing(wolf)).toMatchObject({ hits: [{ target: entity, missed: true }] });
    expect(hp(wolf)).toBe(920);
    // A dodge of a hit a trigger made is answered by nothing, so counters cannot loop.
    expect(
      fight.attack(wolf, {
        source: 'test',
        shape: { kind: 'circle', radius: 100 },
        triggered: true,
      }),
    ).toMatchObject({ hits: [{ target: entity, missed: true }] });
    expect(hp(wolf)).toBe(920);
  });

  it('stealth hides the holder from enemies until it hits something; friends still reach it', async () => {
    const { id, entity } = await player('pat@example.com', [1, 20]);
    const friend = await player('sam@example.com', [], 100, 140);
    const wolf = dummy(150, 100, 1000);
    settle();
    fight.damage(entity, 30);
    expect(await api.cast(id, 20)).toEqual({ ok: true });
    expect(statuses!.has(entity, 'dark_sight')).toBe(true);
    expect(fight.hidden(entity)).toBe(true);
    // The wolf's swing passes the player by and finds the one behind; so do its searches.
    expect(swing(wolf)).toMatchObject({ ok: true, hits: [{ target: friend.entity, amount: 10 }] });
    expect(hp(entity)).toBe(70);
    expect(fight.findTargets(wolf, { kind: 'circle', radius: 200 }).map((f) => f.entity)).toEqual([
      friend.entity,
    ]);
    // A friend's heal still lands.
    fight.attack(friend.entity, {
      source: 'test',
      shape: { kind: 'circle', radius: 100 },
      targets: 'friendly',
      damagePercent: 0,
      effects: [{ type: 'combat.heal', params: { amount: 10 } }],
    });
    await expect.poll(() => hp(entity)).toBe(80);
    // Hitting something ends it.
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(statuses!.has(entity, 'dark_sight')).toBe(false);
    swing(wolf);
    expect(hp(entity)).toBe(70);
    // A status that ends on being hit (sleep) ends with a hit, not with damage over time.
    statuses!.apply(wolf, 'sleep');
    statuses!.apply(wolf, 'poison', { source: entity });
    at(1000);
    expect(statuses!.has(wolf, 'sleep')).toBe(true);
    at(1300);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(statuses!.has(wolf, 'sleep')).toBe(false);
  });

  it('an invincible state stops hits, damage over time and pushes until it ends or is cancelled, on monsters too', async () => {
    const { id, entity } = await player('pat@example.com', [1, 21]);
    const wolf = dummy(150, 100, 1000);
    settle();
    expect(await api.cast(id, 21)).toEqual({ ok: true });
    expect(fight.invincible(entity)).toBe(true);
    expect(swing(wolf)).toMatchObject({ hits: [{ target: entity, amount: 0, invincible: true }] });
    expect(fight.damage(entity, 20)).toBe(0);
    expect(statuses!.apply(entity, 'poison', { source: wolf })).toBe('applied');
    at(1000);
    expect(statuses!.has(entity, 'poison')).toBe(true);
    expect(hp(entity)).toBe(100);
    expect(fight.knockback(entity, 0, 50)).toBeUndefined();
    expect(fight.pull(entity, wolf, 50)).toBeUndefined();
    expect(fight.threat(entity)).toEqual([]);
    // The player takes it off: hits land again.
    expect(statuses!.cancel(entity, 'iron_will')).toBe(true);
    swing(wolf);
    expect(hp(entity)).toBe(90);
    // The poison's next tick takes HP again.
    at(2000);
    expect(hp(entity)).toBe(85);
    // Its time ends it too; on a monster it works the same.
    statuses!.apply(wolf, 'iron_will');
    expect(await api.cast(id, 1, { facing: RIGHT })).toMatchObject({ ok: true });
    expect(hp(wolf)).toBe(1000);
    at(5500);
    expect(statuses!.has(wolf, 'iron_will')).toBe(false);
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(wolf)).toBe(990);
  });

  it('an SP reset ends what skills no longer learned keep on: passives, self buffs and a form; the same buff from someone else stays', async () => {
    const { id, entity } = await player('pat@example.com', [2, 15, 21, 49]);
    const friend = await player('sam@example.com', [], 100, 140);
    settle();
    // The form is locked: the buffs go first.
    expect(await api.cast(id, 21)).toEqual({ ok: true });
    expect(await api.cast(id, 49)).toEqual({ ok: true });
    statuses!.apply(entity, 'bless', { source: friend.entity });
    const blessings = () => statuses!.list(entity).filter((x) => x.key === 'bless').length;
    expect(blessings()).toBe(2);
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    expect([statuses!.has(entity, 'rage'), statuses!.has(entity, 'iron_will')]).toEqual([
      true,
      true,
    ]);
    expect(chars.stats.value(id, 'max_hp')).toBe(120);
    await api.resetSp(id);
    expect(api.casting.formOf(entity)).toBeUndefined();
    await expect.poll(() => statuses!.has(entity, 'iron_will')).toBe(false);
    expect(statuses!.has(entity, 'rage')).toBe(false);
    expect(chars.stats.value(id, 'max_hp')).toBe(100);
    await expect.poll(blessings).toBe(1);
  });

  it('bad kind data blocks the publish', async () => {
    const bad = [
      skill({ id: 30, trigger: { on: 'hit' } }),
      skill({ id: 31, trigger: { on: 'hit', skill: 31 } }),
      skill({ id: 32, trigger: { on: 'kill', skill: 999 } }),
      skill({ id: 33, category: 'passive', movement: { kind: 'dash' } }),
      skill({ id: 34, charge: { max_ms: 500 }, channel: { pulse_ms: 100 } }),
      skill({ id: 35, chain: { jumps: 2 }, spawn: { kind: 'projectile' } }),
      skill({ id: 36, movement: { kind: 'dash' } }),
      skill({ id: 37, movement: { kind: 'teleport' }, casting: { move_allowed: false } }),
      skill({ id: 38, transform: { replaces: [{ skill: 1, with: 998 }] } }),
      skill({ id: 39, channel: { pulse_ms: 100 }, casting: { active_ms: [0, 100] } }),
      skill({
        id: 40,
        category: 'passive',
        passive: { modifiers: [{ stat: 'max_hp', value: '@missing' }] },
      }),
      skill({
        id: 41,
        trigger: {
          on: 'hurt',
          skill: 18,
          when: { condition: 'status-effects.has', params: { status: 7 } },
        },
      }),
      skill({
        id: 42,
        trigger: { on: 'hit', effects: [{ type: 'combat.heal', params: { amount: '@gone' } }] },
      }),
      skill({ id: 43, category: 'toggle', toggle: { status: 'stance' }, charge: { max_ms: 500 } }),
      skill({ id: 51, chain: { jumps: 2 }, targeting: { filter: 'ally' } }),
      skill({
        id: 52,
        movement: { kind: 'dash', behind_target: true },
        targeting: { shape: 'rectangle' },
      }),
      skill({
        id: 53,
        movement: { kind: 'teleport', behind_target: true },
        targeting: { filter: 'ally' },
      }),
      skill({ id: 54, transform: { status: 'rage', locked: true } }),
      skill({ id: 55, transform: { replaces: [{ skill: 1, with: 1 }] } }),
      // Kinds given as level columns are checked as the cast reads them.
      skill({ id: 56, casting: { active_ms: [0, 100] }, levels: [{ pulse_ms: 200 }] }),
      skill({ id: 57, levels: [{ charge_ms: 500, pulse_ms: 100 }] }),
      skill({ id: 58, max_level: 2, spawn: { kind: 'projectile' }, levels: [{}, { jumps: 2 }] }),
      skill({ id: 59, category: 'passive', levels: [{ charge_ms: 500 }] }),
    ];
    for (const row of bad) await ts.server.content.saveDraft(skillDefs, row, { author: 'test' });
    const { ok, issues } = await ts.server.content.publish({ author: 'test' });
    expect(ok).toBe(false);
    const errors = issues.filter((i) => i.severity === 'error').map((i) => [i.key, i.message]);
    expect(errors).toEqual(
      expect.arrayContaining([
        ['30', 'a trigger needs effects or a skill to cast'],
        ['31', 'a trigger cannot cast its own skill'],
        ['32', 'trigger skill 999 does not exist'],
        ['33', 'a passive is never cast: it cannot have movement'],
        ['34', 'a skill is charged or channelled, not both'],
        ['35', 'a chain needs an instant hit'],
        ['36', 'a dash hits along its path: targeting.shape must be rectangle or line'],
        ['37', 'a dash or teleport moves the caster: casting.move_allowed must be on'],
        ['38', 'transform: skill 998 does not exist'],
        ['39', 'a channel hits every pulse_ms: give it one active frame'],
        ['40', 'passive max_hp, level 1: @missing is not a column of the level table'],
        [
          '41',
          expect.stringContaining(
            "trigger condition: condition 'status-effects.has' has invalid parameters",
          ),
        ],
        ['42', 'trigger effect 1, level 1: @gone is not a column of the level table'],
        ['43', 'a toggle cannot be charged or channelled'],
        ['51', 'a chain jumps to enemies only'],
        ['52', 'behind_target is for a teleport'],
        ['53', 'a teleport behind the target needs an enemy skill'],
        ['54', 'a locked transformation needs the skills it replaces'],
        ['55', 'transform: skill 1 cannot be replaced by 1'],
        ['56', 'a channel hits every pulse_ms: give it one active frame'],
        ['57', 'a skill is charged or channelled, not both'],
        ['58', 'a chain needs an instant hit'],
        ['59', 'a passive is never cast: it cannot have charge'],
      ]),
    );
  });
});

describe('skill kinds without status-effects (B5.4c, design 2.10.5)', () => {
  it('every kind still casts: status entries are skipped, a form still swaps, a counter waits for a stance that never comes', async () => {
    const { ok, issues } = await start(false);
    expect(ok).toBe(true);
    expect(issues.every((i) => i.severity === 'warning')).toBe(true);
    const warned = (key: string) => issues.filter((i) => i.key === key).map((i) => i.message);
    expect(warned('15')).toEqual([
      'a transformation keeps its status through status-effects, which is off: the form still swaps skills',
    ]);
    expect(warned('17')).toEqual(
      expect.arrayContaining([
        "trigger condition 'status-effects.has' has no handler (is its module enabled?): it counts as false, so the trigger never fires (under a 'not', it fires every time)",
      ]),
    );
    expect(warned('4').length).toBe(1);
    at(0);
    const learned = [1, 2, 7, 8, 10, 11, 12, 13, 14, 15, 17, 20, 21];
    const { id, entity } = await player('pat@example.com', learned);
    const wolf = dummy(150, 100, 1000);
    settle();
    // Passives do not need statuses.
    expect(chars.stats.value(id, 'max_hp')).toBe(120);
    // The form swaps skills with no status.
    expect(await api.cast(id, 15)).toEqual({ ok: true });
    expect(api.casting.formOf(entity)).toMatchObject({ skill: 15 });
    expect(await api.cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(wolf)).toBe(970);
    at(5000);
    expect(api.casting.formOf(entity)).toBeUndefined();
    // Stance, stealth and invincibility cast; their statuses are skipped and logged.
    for (const s of [17, 20, 21]) expect(await api.cast(id, s)).toEqual({ ok: true });
    await expect.poll(() => ts.logs.some((l) => l.msg === 'effect skipped')).toBe(true);
    expect(swing(wolf)).toMatchObject({ hits: [{ target: entity, amount: 10 }] });
    expect(hp(wolf)).toBe(970);

    // Every other kind needs no status: a dash, a teleport, a pull, a taunt, a chain, a
    // charged shot and a channel all do their work.
    moves.makeMover(entity);
    moves.teleport(entity, 100, 300);
    const path = dummy(160, 300);
    settle();
    expect(await api.cast(id, 7, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity).x).toBeCloseTo(220, -1);
    expect(hp(path)).toBe(85);
    expect(await api.cast(id, 8, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(entity).x).toBeGreaterThan(360);
    moves.teleport(entity, 100, 500);
    const a = dummy(250, 500);
    settle();
    expect(await api.cast(id, 10, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(a), where(a).x]).toEqual([90, expect.closeTo(170, 5)]);
    expect(await api.cast(id, 11)).toEqual({ ok: true });
    expect(fight.threat(a)[0]).toMatchObject({ entity });
    const b = dummy(250, 500);
    const c = dummy(330, 500);
    settle();
    expect(await api.cast(id, 12, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(a), hp(b), hp(c)]).toEqual([80, 92, 95]);
    at(5500);
    expect(await api.cast(id, 13, { facing: RIGHT })).toEqual({ ok: true });
    at(6000);
    expect(api.casting.release(entity, 13)).toBe(true);
    expect(hp(a)).toBe(60);
    at(7000);
    expect(await api.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    for (let ms = 7000; ms <= 8300; ms += 50) at(ms);
    expect(hp(a)).toBe(10);
  });
});

describe('skill kinds from a client (B5.4c)', () => {
  it('a client lets go of a charged skill with skills.release, sees a form swap its hotbar, and sees procs fire', async () => {
    await start(true);
    const target = dummy(150, 100, 1000);
    const cookie = await signUp(ts, 'pat@example.com');
    const post = (path: string, body: unknown) =>
      fetch(ts.server.url(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify(body),
      }).then((r) => r.json() as Promise<Record<string, unknown>>);
    const { character } = (await post('/api/characters', { name: 'pat' })) as {
      character: { id: number };
    };
    await api.grant(character.id, 0, 10);
    for (const s of [1, 13, 15, 23, 26]) await api.learn(character.id, s);
    await api.setHotbar(character.id, 0, { kind: 'skill', ref: 1 });
    const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
    const client = new GameClient();
    const seen = {
      entity: 0,
      hits: [] as { target: number; amount: number }[],
      released: [] as { caster: number; skill: number; heldMs: number }[],
      triggered: [] as { caster: number; skill: number; target: number }[],
      hotbars: [] as number[][],
    };
    client.on(enteredWorld, (m) => (seen.entity = m.entity));
    client.on(hitMessage, (m) => void seen.hits.push(m));
    client.on(castReleased, (m) => void seen.released.push(m));
    client.on(triggeredMessage, (m) => void seen.triggered.push(m));
    client.on(hotbarMessage, (m) => void seen.hotbars.push(m.slots.map((s) => s.ref)));
    client.register(enterWorld, castSkill, releaseCast);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    const send = <T>(message: MessageDef<T>, body: T) => {
      client.send(message, body);
      client.flush();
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
    send(enterWorld, { characterId: character.id });
    await tick(() => seen.entity !== 0 && seen.hotbars.length > 0, 'entered');
    expect(seen.hotbars).toEqual([[1]]);
    // A passive's move speed reaches walking speed once it applies on entering the world.
    await expect.poll(() => moves.mover(seen.entity)?.speed).toBe(180);
    // The slash procs the echo: the client sees the trigger and both numbers.
    send(castSkill, { skill: 1, tick: 0, facing: 3 });
    await tick(() => seen.triggered.length === 1 && seen.hits.length === 2, 'the echo');
    expect(seen.triggered).toEqual([{ caster: seen.entity, skill: 23, target }]);
    expect(seen.hits.map((h) => h.amount)).toEqual([10, 5]);
    // A charged shot let go by the client, held for about 400 ms of server time (at least
    // its windup). The slash's recovery (300 ms) passes first.
    const wait = async (ms: number) => {
      await new Promise((r) => setTimeout(r, ms));
      ts.server.runTick();
    };
    await wait(350);
    send(castSkill, { skill: 13, tick: 0, facing: 3 });
    await wait(400);
    send(releaseCast, { skill: 13, tick: 0, facing: 3 });
    await tick(() => seen.released.length === 1 && seen.hits.length === 4, 'the shot');
    expect(seen.released[0]).toMatchObject({ caster: seen.entity, skill: 13 });
    // Let go by the message, not by itself at its longest (1000 ms).
    const heldMs = seen.released[0]!.heldMs;
    expect(heldMs).toBeGreaterThanOrEqual(200);
    expect(heldMs).toBeLessThan(1000);
    // The shot dealt what that hold gives: 100 percent, plus up to 200 more at 1000 ms.
    expect(Math.abs(seen.hits[2]!.amount - 10 * (1 + (2 * heldMs) / 1000))).toBeLessThanOrEqual(1);
    // A form swaps the hotbar, and gives it back when it ends.
    await wait(50);
    send(castSkill, { skill: 15, tick: 0, facing: 3 });
    await tick(() => seen.hotbars.length === 2, 'the form');
    expect(seen.hotbars[1]).toEqual([16]);
    send(castSkill, { skill: 15, tick: 0, facing: 3 });
    await tick(() => seen.hotbars.length === 3, 'the form ends');
    expect(seen.hotbars[2]).toEqual([1]);
    // An SP reset ends the move speed passive: walking speed falls back to the stat's base.
    await api.resetSp(character.id);
    expect(moves.mover(seen.entity)?.speed).toBe(150);
    client.close();
  });
});
