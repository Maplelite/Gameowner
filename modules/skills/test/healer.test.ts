import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, type z, type EntityId } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import p2d from '@mmorpg/module-p2d';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import skills, {
  castOn,
  castRefused,
  castSkill,
  revivedNotice,
  skillDefs,
  type SkillsApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * The healer kit (B5.13): heals and shields that grow with Spirit (Heal power), ticks that
 * grow with a stat or the skill's level and are fixed when the status is applied (Tick
 * power), and a revive that wakes a fallen ally. Each made as content and played through the
 * real cast pipeline.
 */

let ts: TestServer;
let api: SkillsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let moves: MovementApi;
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
      movement: '^0.1.0',
      sessions: '^0.1.0',
      'status-effects': '^0.1.0',
    },
  },
  start(c) {
    api = c.modules.api<SkillsApi>('skills')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    moves = c.modules.api<MovementApi>('movement')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
  },
});

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);
const around = (range: number, filter: 'enemy' | 'ally' = 'ally') => ({
  filter,
  shape: 'circle' as const,
  range,
});
const LEVELS = [{}, {}, {}, {}];

const SKILLS = [
  // Mend: heals 2 per point of Spirit and 5 per skill level.
  skill({
    id: 60,
    category: 'active',
    max_level: 4,
    levels: LEVELS,
    targeting: around(120),
    effects: [
      { type: 'combat.heal', params: { amount: 0, formula: 'heal_power * 2 + skill_level * 5' } },
    ],
  }),
  // Ward: a shield of 3 per point of Spirit.
  skill({
    id: 61,
    max_level: 4,
    levels: LEVELS,
    targeting: around(120),
    effects: [{ type: 'combat.shield', params: { formula: 'heal_power * 3' } }],
  }),
  // Gift: a heal that grows with Arcana instead (this skill's own Heal power stat).
  skill({
    id: 62,
    targeting: around(120),
    power: { heal_stat: 'arcana' },
    effects: [{ type: 'combat.heal', params: { formula: 'heal_power * 4' } }],
  }),
  // Soft Glow: a heal over time on an ally.
  skill({
    id: 63,
    max_level: 4,
    levels: LEVELS,
    targeting: around(120),
    effects: [{ type: 'status-effects.apply', params: { status: 'mending' } }],
  }),
  // Rend: a bleed on an enemy that grows with the skill's level.
  skill({
    id: 64,
    max_level: 4,
    levels: LEVELS,
    targeting: around(120, 'enemy'),
    damage: { percent: 0 },
    effects: [{ type: 'status-effects.apply', params: { status: 'bleed' } }],
  }),
  // Relight: wakes a fallen ally with 30 percent of its HP, 60 at level 2.
  skill({
    id: 65,
    max_level: 2,
    levels: [{ revive_percent: 30 }, { revive_percent: 60 }],
    cost: { mp: 10 },
    targeting: around(150),
    revive: { hp_percent: 30 },
  }),
  // Relight with a wind-up, to wake someone who wakes by themselves meanwhile.
  skill({
    id: 68,
    casting: { windup_ms: 300 },
    cost: { mp: 10 },
    targeting: around(150),
    revive: { hp_percent: 50 },
  }),
];

const STATUSES = [
  // 2 a second and 3 more for each level of the skill that put it on.
  statusDefs.schema.parse({
    key: 'bleed',
    category: 'damage_over_time',
    duration_ms: 3500,
    tick_ms: 1000,
    tick_damage: 2,
    tick_damage_formula: 'skill_level * 3',
  }),
  // Half the caster's Spirit a second.
  statusDefs.schema.parse({
    key: 'mending',
    category: 'heal_over_time',
    duration_ms: 3500,
    tick_ms: 1000,
    tick_heal_formula: 'tick_power * 0.5',
  }),
];

async function start() {
  await resetDatabase();
  ts = testServer([
    accounts,
    characters,
    world,
    p2d,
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
  for (const id of [1, 2]) {
    await c.saveDraft(maps, maps.schema.parse({ id, width: 30, height: 20 }), a);
    for (const row of chunkRows(id, grid)) await c.saveDraft(mapChunks, row, a);
  }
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
    ['mastery', 0],
    ['avoid', 0],
    ['block_rate', 0],
    ['knockback_resist', 0],
    ['spirit', 10],
    ['arcana', 5],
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
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({ key: 'bare_hands', hands: 0, damage_max: '10' }),
    a,
  );
  for (const s of STATUSES) await c.saveDraft(statusDefs, s, a);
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

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

/** A character standing on map 1 that learned each skill in `learn` up to `levels`. */
async function player(email: string, learn: Record<number, number>, x = 100, y = 100) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const id = character.id;
  await api.grant(id, 0, 50);
  for (const [skillId, levels] of Object.entries(learn)) {
    for (let i = 0; i < levels; i++) await api.learn(id, Number(skillId));
  }
  await chars.stats.load(id);
  const entity = worldApi.spawn(space(), { x, y }, id);
  await api.levels(id);
  moves.makeMover(entity);
  return { id, entity, cookie };
}

function monster(x: number, y: number, maxHp = 1000): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  fight.add(entity, { kind: 'monster', maxHp, radius: 12 });
  return entity;
}

const hp = (e: EntityId) => fight.health(e)!.hp;
const RIGHT = 0;
const spirit = (id: number, value: number) =>
  chars.stats.addModifier(id, { source: 'test', stat: 'spirit', stage: 'flat', value });
const settle = () => ts.server.runTick();

beforeEach(async () => {
  const { issues } = await start();
  expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
});

describe('heal power (B5.13)', () => {
  it('a heal grows with Spirit and with the skill level; the formula is the content’s', async () => {
    const cleric = await player('cleric@example.com', { 60: 1 });
    const ally = await player('ally@example.com', {}, 130, 100);
    settle();
    fight.damage(ally.entity, 900, { kind: 'true' });
    expect(hp(ally.entity)).toBe(100);
    // Spirit 10, level 1: 10 * 2 + 5.
    expect(await api.cast(cleric.id, 60, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(ally.entity)).toBe(125);
    // 30 more Spirit: 40 * 2 + 5, and the heal reads Spirit when it lands.
    spirit(cleric.id, 30);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    api.casting.step(Date.now());
    expect(await api.cast(cleric.id, 60, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(ally.entity)).toBe(125 + 85);
    // Only the caster's Spirit counts: the healed ally's own does not.
    spirit(ally.id, 100);
    fight.damage(ally.entity, 150, { kind: 'true' });
    const before = hp(ally.entity);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    api.casting.step(Date.now());
    expect(await api.cast(cleric.id, 60, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(ally.entity) - before).toBe(85);
    // Level 3: 5 per level.
    await api.learn(cleric.id, 60);
    await api.learn(cleric.id, 60);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    api.casting.step(Date.now());
    fight.damage(ally.entity, 100, { kind: 'true' });
    const low = hp(ally.entity);
    expect(await api.cast(cleric.id, 60, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(ally.entity) - low).toBe(40 * 2 + 15);
  });

  it('a shield grows with Spirit the same way, and a skill can name its own Heal power stat', async () => {
    const cleric = await player('cleric@example.com', { 61: 1, 62: 1 });
    const ally = await player('ally@example.com', {}, 130, 100);
    settle();
    expect(await api.cast(cleric.id, 61, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.health(ally.entity)!.shield).toBe(30);
    spirit(cleric.id, 10);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    api.casting.step(Date.now());
    // The shield stacks on the old one: 20 * 3 more.
    expect(await api.cast(cleric.id, 61, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.health(ally.entity)!.shield).toBe(90);
    // Gift reads Arcana (5): 5 * 4, whatever the Spirit.
    fight.damage(ally.entity, 500, { kind: 'true' });
    const low = hp(ally.entity);
    expect(await api.cast(cleric.id, 62, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(ally.entity) - low).toBe(20);
  });

  it('the formula is checked at publish, and the game’s Heal power stat is a setting', async () => {
    const dry = (row: z.input<typeof skillDefs.schema>) =>
      ts.server.content
        .validate({ with: [{ def: skillDefs, row: skill(row) }] })
        .then((issues) => issues.filter((i) => i.severity === 'error').map((i) => i.message));
    expect(
      await dry({
        id: 66,
        targeting: around(120),
        effects: [{ type: 'combat.heal', params: { formula: 'heal_power * ' } }],
      }),
    ).toEqual([expect.stringContaining('combat.heal formula')]);
    expect(
      await dry({
        id: 66,
        targeting: around(120),
        effects: [{ type: 'combat.shield', params: { formula: 'no_such_name' } }],
      }),
    ).toEqual([expect.stringContaining('combat.shield formula')]);
    expect(
      await dry({ id: 66, targeting: around(120, 'enemy'), revive: { hp_percent: 50 } }),
    ).toEqual(['a revive needs targeting.filter ally or party']);
    expect(
      await dry({
        id: 66,
        targeting: around(120),
        effects: [{ type: 'combat.heal', params: { formula: 'heal_power * 1.5 + skill_level' } }],
      }),
    ).toEqual([]);
    // The setting maps Heal power to another stat for every skill without its own.
    await ts.server.settings.set('combat', { stats: { healPower: 'arcana' } });
    const cleric = await player('cleric@example.com', { 60: 1 });
    const ally = await player('ally@example.com', {}, 130, 100);
    settle();
    fight.damage(ally.entity, 900, { kind: 'true' });
    expect(await api.cast(cleric.id, 60, { facing: RIGHT })).toEqual({ ok: true });
    // Arcana 5: 5 * 2 + 5.
    expect(hp(ally.entity)).toBe(115);
  });
});

describe('tick power (B5.13)', () => {
  it('a bleed grows with the skill level', async () => {
    const rogue = await player('rogue@example.com', { 64: 1 });
    const prey = monster(130, 100);
    settle();
    statuses.step(1000);
    expect(await api.cast(rogue.id, 64, { facing: RIGHT })).toEqual({ ok: true });
    expect(statuses.has(prey, 'bleed')).toBe(true);
    statuses.step(2000);
    // 2 + 3 * 1.
    expect(hp(prey)).toBe(1000 - 5);
    await api.learn(rogue.id, 64);
    await api.learn(rogue.id, 64);
    await api.learn(rogue.id, 64);
    statuses.step(5000);
    expect(statuses.has(prey, 'bleed')).toBe(false);
    const full = hp(prey);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    api.casting.step(Date.now());
    expect(await api.cast(rogue.id, 64, { facing: RIGHT })).toEqual({ ok: true });
    statuses.step(6000);
    // Level 4: 2 + 3 * 4.
    expect(full - hp(prey)).toBe(14);
  });

  it('a heal over time grows with the caster’s Spirit, read when it is applied', async () => {
    const cleric = await player('cleric@example.com', { 63: 1 });
    const ally = await player('ally@example.com', {}, 130, 100);
    settle();
    fight.damage(ally.entity, 900, { kind: 'true' });
    statuses.step(1000);
    expect(await api.cast(cleric.id, 63, { facing: RIGHT })).toEqual({ ok: true });
    statuses.step(2000);
    expect(hp(ally.entity)).toBe(105);
    // A later change of Spirit leaves the ticks that are running as they were.
    spirit(cleric.id, 30);
    statuses.step(3000);
    expect(hp(ally.entity)).toBe(110);
    // Applying again takes the stat as it is then: 40 * 0.5.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    api.casting.step(Date.now());
    expect(await api.cast(cleric.id, 63, { facing: RIGHT })).toEqual({ ok: true });
    statuses.step(4000);
    expect(hp(ally.entity)).toBe(130);
    // A tick formula that does not compile is refused at publish.
    const broken = statusDefs.schema.parse({
      key: 'broken',
      category: 'heal_over_time',
      tick_ms: 1000,
      tick_heal_formula: 'tick_power +',
    });
    const issues = await ts.server.content.validate({ with: [{ def: statusDefs, row: broken }] });
    expect(issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([
      expect.stringContaining('tick_heal_formula'),
    ]);
  });
});

describe('revive (B5.13)', () => {
  const kill = (target: { entity: EntityId }) => {
    fight.damage(target.entity, 5000, { kind: 'true' });
    expect(fight.health(target.entity)!.dead).toBe(true);
  };

  it('wakes a fallen ally in place with the level’s share of HP, for the cost, and ends its wait', async () => {
    await ts.server.settings.set('characters', { autoRespawnSeconds: 5 });
    const t0 = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(t0);
    const cleric = await player('cleric@example.com', { 65: 1 });
    const ally = await player('ally@example.com', {}, 180, 120);
    settle();
    kill(ally);
    expect(chars.deaths.isDead(ally.id)).toBe(true);
    const mp = () => chars.stats.resource(cleric.id, 'mp').value;
    expect(await api.cast(cleric.id, 65, { facing: RIGHT })).toEqual({ ok: true });
    expect(mp()).toBe(40);
    expect(fight.health(ally.entity)).toMatchObject({ hp: 300, dead: false });
    expect(chars.deaths.isDead(ally.id)).toBe(false);
    expect(worldApi.position(ally.entity)).toMatchObject({ x: 180, y: 120 });
    // Its respawn wait is over: the time passing wakes nobody and moves nobody to town.
    clock.mockReturnValue(t0 + 20_000);
    for (let i = 0; i < 5; i++) settle();
    expect(fight.health(ally.entity)).toMatchObject({ hp: 300, dead: false });
    expect(worldApi.position(ally.entity)).toMatchObject({ x: 180, y: 120 });
    // Level 2 wakes with 60 percent.
    await api.learn(cleric.id, 65);
    kill(ally);
    clock.mockReturnValue(t0 + 40_000);
    api.casting.step(Date.now());
    expect(await api.cast(cleric.id, 65, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.health(ally.entity)).toMatchObject({ hp: 600, dead: false });
  });

  it('is refused on the living, on enemies, on another map, out of range and on one who woke up; nothing is paid', async () => {
    const cleric = await player('cleric@example.com', { 65: 1 });
    const ally = await player('ally@example.com', {}, 180, 100);
    const mp = () => chars.stats.resource(cleric.id, 'mp').value;
    const reason = async (options: Parameters<SkillsApi['cast']>[2]) => {
      const r = await api.cast(cleric.id, 65, options);
      return r.ok ? 'ok' : r.reason;
    };
    settle();
    // Nobody is down: nobody to wake; a named living friend is not down.
    expect(await reason({ facing: RIGHT })).toBe('no_fallen');
    expect(await reason({ facing: RIGHT, reviveTarget: ally.entity })).toBe('not_fallen');
    expect(await reason({ facing: RIGHT, reviveTarget: cleric.entity })).toBe('not_fallen');
    // A dead enemy is not a friend, and a dead monster is not a player.
    const wolf = monster(150, 100, 5);
    fight.damage(wolf, 50, { kind: 'true' });
    expect(await reason({ facing: RIGHT, reviveTarget: wolf })).toBe('not_ally');
    expect(await reason({ facing: RIGHT })).toBe('no_fallen');
    // Far away: named, it says so; unnamed, nobody is in range.
    kill(ally);
    worldApi.moveTo(ally.entity, space(), { x: 700, y: 400 });
    expect(await reason({ facing: RIGHT, reviveTarget: ally.entity })).toBe('far');
    expect(await reason({ facing: RIGHT })).toBe('no_fallen');
    // On another map.
    worldApi.moveTo(ally.entity, worldApi.field(2).id, { x: 180, y: 100 });
    expect(await reason({ facing: RIGHT, reviveTarget: ally.entity })).toBe('other_map');
    // One who woke up by itself is up again.
    worldApi.moveTo(ally.entity, space(), { x: 180, y: 100 });
    expect(chars.deaths.revive(ally.id, 100)).toBe(true);
    expect(await reason({ facing: RIGHT, reviveTarget: ally.entity })).toBe('not_fallen');
    expect(mp()).toBe(50);
    // The skill that heals enemies cannot be a revive: publish said so; and the cast of a
    // revive that is in reach works after all of that.
    kill(ally);
    expect(await reason({ facing: RIGHT })).toBe('ok');
    expect(mp()).toBe(40);
    expect(fight.health(ally.entity)).toMatchObject({ hp: 300, dead: false });
  });

  it('goes to the nearest fallen friend in reach when none is named', async () => {
    const cleric = await player('cleric@example.com', { 65: 1 });
    const far = await player('far@example.com', {}, 230, 100);
    const near = await player('near@example.com', {}, 160, 100);
    settle();
    kill(far);
    kill(near);
    expect(await api.cast(cleric.id, 65, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.health(near.entity)!.dead).toBe(false);
    expect(fight.health(far.entity)!.dead).toBe(true);
  });

  it('tells both players, and refuses a frame whose ally woke up during the wind-up', async () => {
    const join = async (email: string, learn: number[]) => {
      const cookie = await signUp(ts, email);
      const res = await fetch(ts.server.url('/api/characters'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ name: email.split('@')[0] }),
      });
      const { character } = (await res.json()) as { character: { id: number } };
      await api.grant(character.id, 0, 50);
      for (const s of learn) await api.learn(character.id, s);
      const ticketRes = await fetch(ts.server.url('/api/accounts/ticket'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: '{}',
      });
      const { ticket } = (await ticketRes.json()) as { ticket: string };
      const client = new GameClient();
      const seen = {
        entity: 0,
        notices: [] as { skillName: string; role: number; name: string }[],
        refused: [] as string[],
      };
      client.on(enteredWorld, (m) => (seen.entity = m.entity));
      client.on(revivedNotice, (m) => void seen.notices.push(m));
      client.on(castRefused, (m) => void seen.refused.push(m.messageKey));
      client.register(enterWorld, castSkill, castOn);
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
      await tick(() => seen.entity !== 0, 'entered');
      return { id: character.id, client, seen, tick };
    };
    const cleric = await join('cleric@example.com', [65, 68]);
    const ally = await join('ally@example.com', []);
    const entity = (p: { seen: { entity: number } }) => p.seen.entity as EntityId;
    kill({ entity: entity(ally) });
    // Named by the client (`skills.cast-on`): both hear it, with the other's name.
    cleric.client.send(castOn, { skill: 65, tick: 0, facing: 0, target: ally.seen.entity });
    cleric.client.flush();
    await cleric.tick(
      () => cleric.seen.notices.length === 1 && ally.seen.notices.length === 1,
      'both told',
    );
    expect(cleric.seen.notices[0]).toMatchObject({ role: 0, name: 'ally' });
    expect(ally.seen.notices[0]).toMatchObject({ role: 1, name: 'cleric' });
    expect(fight.health(entity(ally))).toMatchObject({ hp: 300, dead: false });
    // Naming a living player is refused.
    cleric.client.send(castOn, { skill: 65, tick: 0, facing: 0, target: ally.seen.entity });
    cleric.client.flush();
    await cleric.tick(() => cleric.seen.refused.length === 1, 'refused');
    expect(cleric.seen.refused).toEqual(['skills.error.not_fallen']);
    // The wind-up: the ally wakes by itself first, so the frame wakes nobody and says so.
    kill({ entity: entity(ally) });
    cleric.client.send(castSkill, { skill: 68, tick: 0, facing: 0 });
    cleric.client.flush();
    await cleric.tick(() => api.casting.casting(entity(cleric)) !== undefined, 'winding up');
    expect(chars.deaths.revive(ally.id, 100)).toBe(true);
    api.casting.step(Date.now() + 1000);
    await cleric.tick(() => cleric.seen.refused.length === 2, 'the frame refused');
    expect(cleric.seen.refused[1]).toBe('skills.error.not_fallen');
    expect(cleric.seen.notices).toHaveLength(1);
    expect(fight.health(entity(ally))).toMatchObject({ hp: 1000, dead: false });
    cleric.client.close();
    ally.client.close();
  });
});
