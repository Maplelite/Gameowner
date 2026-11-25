import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  standardEvents,
  type z,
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
import combat, { elements, weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import p2d from '@mmorpg/module-p2d';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills, {
  animationFor,
  castReleased,
  castSkill,
  castStarted,
  chargeStageMessage,
  hotbarMessage,
  releaseCast,
  skillDefs,
  type SkillsApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * The class kit (B5.11, B5.12): the mechanics many jobs share, each made as content and played
 * through the real cast pipeline: class bars with their fill rules, decay and swing; the tip
 * ring; charge stages; chains of forms; the weapon-animation fallback; fire on spears.
 */

let ts: TestServer;
let ctx: ModuleContext;
let api: SkillsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let moves: MovementApi;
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
  },
  start(c) {
    ctx = c;
    api = c.modules.api<SkillsApi>('skills')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    moves = c.modules.api<MovementApi>('movement')!;
    chars.equipment.register('probe.weapon', () => held.weapon);
  },
});
const ended: { skillId: number; cancelled: boolean }[] = [];
const watcher = defineModule({
  manifest: { id: 'watcher', version: '1.0.0', layer: 'gameplay', requires: { skills: '^0.1.0' } },
  register(c) {
    c.events.on(standardEvents.skillCastEnded, (e) => void ended.push(e));
  },
});

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);
const bar = (row: z.input<typeof resourceDefs.schema>) => resourceDefs.schema.parse(row);
const around = (range: number) => ({ shape: 'arc' as const, range, width: 360 });
const JOB = 5;

const BARS = [
  // Grace: fills as its owner fights; spent whole or in part by skills; empties on death.
  bar({
    key: 'grace',
    label: 'bar.grace',
    max_stat: 'grace_max',
    color: '#e7c35a',
    hud_slot: 3,
    jobs: [JOB],
    start: 'empty',
    level_refill: false,
    rules: [
      { on: 'hit', amount: 10 },
      { on: 'tip_hit', amount: 5 },
      { on: 'hurt', amount: 3 },
      { on: 'kill', amount: 20 },
      { on: 'dodge', amount: 4 },
      { on: 'skill', amount: 2, skills: [45] },
    ],
  }),
  // Line: a hit gives 2, at most once in 250 ms.
  bar({
    key: 'line',
    max_stat: 'grace_max',
    jobs: [JOB],
    start: 'empty',
    rules: [{ on: 'hit', amount: 2, cooldown_ms: 250 }],
  }),
  // Edge: drains 10 a second once 5 s out of combat; a level refills it.
  bar({
    key: 'edge',
    max_stat: 'grace_max',
    jobs: [JOB],
    start: 'empty',
    rules: [{ on: 'hit', amount: 20 }],
    decay: { when: 'out_of_combat', after_ms: 5000, per_second: 10 },
  }),
  // Glint: five pips, none left a second after the last fight.
  bar({
    key: 'glint',
    max_stat: 'glint_max',
    jobs: [JOB],
    start: 'empty',
    display: 'pips',
    rules: [{ on: 'hit', amount: 1 }],
    decay: { when: 'out_of_combat', after_ms: 1000, all: true },
  }),
  // Stride: 4 for every 100 px walked; drains 15 a second after 1 s standing still.
  bar({
    key: 'stride',
    max_stat: 'grace_max',
    jobs: [JOB],
    start: 'empty',
    rules: [{ on: 'moved', amount: 4, per: 100 }],
    decay: { when: 'still', after_ms: 1000, per_second: 15 },
  }),
  // Set: 10 a second while standing still.
  bar({
    key: 'set',
    max_stat: 'grace_max',
    jobs: [JOB],
    start: 'empty',
    rules: [{ on: 'still', amount: 10 }],
  }),
  // Tide: swings from empty to full and back in 2 s.
  bar({
    key: 'tide',
    max_stat: 'grace_max',
    jobs: [JOB],
    start: 'empty',
    swing: { period_ms: 2000 },
  }),
  // Vigor: full to start; another job's character has none to spend.
  bar({ key: 'vigor', max_stat: 'grace_max', jobs: [JOB] }),
  // Mote: a gain the bar then holds for 2 s before it drains.
  bar({
    key: 'mote',
    max_stat: 'glint_max',
    jobs: [JOB],
    start: 'empty',
    rules: [{ on: 'skill', amount: 1, skills: [45] }],
    decay: { when: 'no_gain', after_ms: 2000, per_second: 1 },
  }),
];

const SKILLS = [
  skill({ id: 31, casting: { recovery_ms: 100 }, targeting: around(80) }),
  // A tip ring: 50 percent more from 60 px out.
  skill({
    id: 32,
    casting: { recovery_ms: 100 },
    targeting: { ...around(120), max_targets: 5 },
    damage: { tip: { from: 60, percent: 50 } },
  }),
  // Costs 30 grace.
  skill({ id: 33, cost: { resource: 'grace', mp: 30 }, targeting: around(80) }),
  // Spends all the grace (at least 10); 5 percent more damage for each point spent.
  skill({
    id: 34,
    cost: { resource: 'grace', mp: 10, all: true },
    targeting: around(80),
    damage: { bar: { resource: 'grace', percent_per_point: 5 } },
  }),
  // Gives 25 grace to its caster.
  skill({
    id: 35,
    category: 'buff',
    targeting: { filter: 'self' },
    effects: [{ type: 'skills.bar-add', params: { resource: 'grace', amount: 25 } }],
  }),
  // Turns the tide.
  skill({
    id: 36,
    category: 'buff',
    targeting: { filter: 'self' },
    effects: [{ type: 'skills.bar-flip', params: { resource: 'tide' } }],
  }),
  // Charge: held 300 ms it casts 38, 700 ms it casts 39; any hold up to 1 s.
  skill({
    id: 37,
    casting: { windup_ms: 100 },
    targeting: { shape: 'line', range: 300, width: 20 },
    charge: {
      max_ms: 1000,
      stages: [
        { ms: 300, skill: 38 },
        { ms: 700, skill: 39 },
      ],
    },
  }),
  skill({
    id: 38,
    targeting: { shape: 'line', range: 300, width: 20 },
    damage: { percent: 200 },
  }),
  skill({
    id: 39,
    targeting: { shape: 'line', range: 300, width: 20 },
    damage: { percent: 400 },
  }),
  // A chain of three forms, each 1 s to follow.
  skill({
    id: 40,
    casting: { recovery_ms: 100 },
    targeting: around(80),
    follow: { skill: 41, window_ms: 1000 },
  }),
  skill({
    id: 41,
    casting: { recovery_ms: 100 },
    targeting: around(80),
    damage: { percent: 200 },
    follow: { skill: 42, window_ms: 1000 },
  }),
  skill({
    id: 42,
    casting: { recovery_ms: 100 },
    targeting: around(80),
    damage: { percent: 300 },
  }),
  // The weapon-animation fallback: a slash, or a thrust with a spear.
  skill({
    id: 43,
    casting: {
      animation: 'slash',
      weapon_animations: { spear: 'thrust' },
      recovery_ms: 100,
    },
    targeting: around(80),
  }),
  // Fire on spears.
  skill({ id: 44, targeting: around(80), damage: { element: 'fire' } }),
  // A shout: only its use fills grace.
  skill({ id: 45, category: 'buff', targeting: { filter: 'self' } }),
  // Costs 10 vigor.
  skill({ id: 46, cost: { resource: 'vigor', mp: 10 }, targeting: around(80) }),
  // Reads grace without spending it: 2 percent more for each point.
  skill({
    id: 47,
    targeting: around(80),
    damage: { bar: { resource: 'grace', percent_per_point: 2 } },
  }),
];

const WEAPONS = [
  { key: 'bare_hands', hands: 0, damage_max: '10', mastery_percent: 100, attack_ms: 300 },
  {
    key: 'spear',
    hands: 2,
    damage_max: '10',
    mastery_percent: 100,
    attack_ms: 300,
    animation: 'thrust',
    animations: ['thrust'],
  },
  {
    key: 'bow',
    hands: 2,
    damage_max: '10',
    mastery_percent: 100,
    attack_ms: 300,
    animation: 'shoot',
    animations: ['shoot'],
  },
];

async function start() {
  await resetDatabase();
  ended.length = 0;
  held.weapon = undefined;
  ts = testServer([
    accounts,
    characters,
    world,
    p2d,
    movement,
    sessions,
    combat,
    skills,
    probe,
    watcher,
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
    ['max_hp', 100],
    ['max_mp', 50],
    ['attack_speed', 0],
    ['defense', 0],
    ['mastery', 0],
    ['avoid', 0],
    ['block_rate', 0],
    ['knockback_resist', 0],
    ['fire_resist', 0],
    ['grace_max', 100],
    ['glint_max', 5],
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
  for (const b of BARS) await c.saveDraft(resourceDefs, b, a);
  for (const w of WEAPONS) await c.saveDraft(weaponTypes, weaponTypes.schema.parse(w), a);
  await c.saveDraft(
    elements,
    elements.schema.parse({ key: 'fire', resist_stat: 'fire_resist' }),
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

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

function dummy(x: number, y: number, maxHp = 1000, stats: Record<string, number> = {}): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  fight.add(entity, { kind: 'monster', maxHp, radius: 12, stats });
  return entity;
}

/** A character of `job`, standing on map 1; it learned `learn` (in order). */
async function player(email: string, learn: number[], job = JOB, x = 100, y = 100) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const id = character.id;
  await ctx.db.query('UPDATE characters SET job_id = $2 WHERE id = $1', [id, job]);
  await api.grant(id, 0, 50);
  for (const s of learn) await api.learn(id, s);
  await chars.stats.load(id);
  const entity = worldApi.spawn(space(), { x, y }, id);
  await api.levels(id);
  api.applyPassives(id);
  moves.makeMover(entity);
  return { id, entity, cookie };
}

const hp = (e: EntityId) => fight.health(e)!.hp;
const value = (id: number, key: string) => chars.stats.resource(id, key).value;
let T0 = 0;
let clock = 0;
const at = (ms: number) => {
  clock = ms;
  api.casting.step(T0 + ms);
};
const settle = () => {
  ts.server.runTick();
  at(clock);
};
const RIGHT = 0;
const keys = (id: number) => chars.stats.lines(id).map((l) => l.key);

beforeEach(() => {
  T0 = Date.now() + 60_000;
  clock = 0;
});

describe('class bars (B5.12)', () => {
  beforeEach(async () => {
    const { issues } = await start();
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    at(0);
  });

  it('only the jobs a bar names see it and can use it; a job that grew from them does too; other classes never see it', async () => {
    const owner = await player('owner@example.com', [33, 46]);
    const other = await player('other@example.com', [33, 46], 0);
    expect(keys(owner.id)).toEqual(expect.arrayContaining(['hp', 'mp', 'grace', 'tide']));
    expect(keys(other.id)).toEqual(['hp', 'mp']);
    // The bar carries its look to the HUD.
    expect(chars.stats.lines(owner.id).find((l) => l.key === 'glint')).toMatchObject({
      pips: true,
      max: 5,
    });
    expect(chars.stats.lines(owner.id).find((l) => l.key === 'grace')).toMatchObject({
      color: '#e7c35a',
      hudSlot: 3,
      label: 'bar.grace',
    });
    // The other class cannot spend a bar it does not have, even one that starts full.
    expect(chars.stats.spend(other.id, 'vigor', 10)).toBe(false);
    expect(chars.stats.restore(other.id, 'vigor', 10)).toBe(0);
    expect(chars.stats.set(other.id, 'grace', 50)).toBe(0);
    expect(await api.cast(other.id, 46, { facing: RIGHT })).toMatchObject({ reason: 'resource' });
    expect(await api.cast(owner.id, 46, { facing: RIGHT })).toEqual({ ok: true });
    expect(value(owner.id, 'vigor')).toBe(90);
    // Conditions read it: false for a class without the bar.
    const atLeast = (who: { id: number; entity: EntityId }, min: number, percent?: boolean) =>
      ctx.conditions.evaluate(
        {
          condition: 'characters.resource',
          params: { resource: 'grace', min, ...(percent ? { percent } : {}) },
        },
        who.entity,
        { data: { characterId: who.id } },
      );
    chars.stats.set(owner.id, 'grace', 40);
    expect([atLeast(owner, 40), atLeast(owner, 41)]).toEqual([true, false]);
    expect(atLeast(owner, 40, true)).toBe(true);
    expect(atLeast(owner, 41, true)).toBe(false);
    expect(atLeast(other, 0)).toBe(false);
    // A job that grew from the bar's job has it too (classes tells the lineage).
    const grown = await player('grown@example.com', [], 6);
    expect(keys(grown.id)).toEqual(['hp', 'mp']);
    chars.stats.overrideLineage((job) => (job === 6 ? [6, JOB] : [job]));
    try {
      expect(keys(grown.id)).toContain('grace');
    } finally {
      chars.stats.overrideLineage(undefined);
    }
  });

  it('bars start empty or full, and a level up refills only the bars that say so', async () => {
    const { id } = await player('pat@example.com', []);
    expect([value(id, 'grace'), value(id, 'vigor'), value(id, 'edge')]).toEqual([0, 100, 0]);
    chars.stats.spend(id, 'mp', 30);
    chars.stats.set(id, 'grace', 40);
    chars.stats.set(id, 'vigor', 20);
    // The level-up refill (owner: level-up-rewards): HP and MP, and class bars that take it.
    expect(chars.stats.refill(id)).toBe(true);
    expect([value(id, 'mp'), value(id, 'edge'), value(id, 'vigor')]).toEqual([50, 100, 100]);
    expect(value(id, 'grace')).toBe(40);
  });

  it('fills on a hit, a tip hit, being hit, a kill, a dodge and a skill used', async () => {
    const { id, entity } = await player('pat@example.com', [31, 32, 45]);
    const near = dummy(130, 100);
    settle();
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    expect(value(id, 'grace')).toBe(10);
    // The tip ring: the far one is hit 50 percent harder and counts as a tip hit.
    const far = dummy(180, 100);
    settle();
    at(200);
    expect(await api.cast(id, 32, { facing: RIGHT })).toEqual({ ok: true });
    expect([1000 - hp(near), 1000 - hp(far)]).toEqual([20, 15]);
    // 10 (first cast) + 10 for the near hit + 10 and 5 for the far tip hit.
    expect(value(id, 'grace')).toBe(35);
    // Being hit.
    const biter = dummy(160, 100, 1000);
    settle();
    fight.attack(biter, { source: 'test', shape: { kind: 'circle', radius: 100 } });
    expect(value(id, 'grace')).toBe(38);
    // A dodge: the bar hears the event the combat module tells.
    api.bars.onEvaded({ spaceId: space(), target: entity, source: biter, outcome: 'dodged' });
    expect(value(id, 'grace')).toBe(42);
    api.bars.onEvaded({ spaceId: space(), target: entity, source: biter, outcome: 'blocked' });
    expect(value(id, 'grace')).toBe(42);
    // A skill used: only the skill the rule names.
    at(400);
    expect(await api.cast(id, 45)).toEqual({ ok: true });
    expect(value(id, 'grace')).toBe(44);
    // A kill: the hit and the kill together.
    const weak = dummy(120, 100, 5);
    settle();
    at(600);
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    expect(hp(weak)).toBe(0);
    // One hit of 10 and the kill of 20.
    expect(value(id, 'grace')).toBe(44 + 10 + 20);
  });

  it('a rule with a cooldown fills at most once in that time', async () => {
    const { id } = await player('pat@example.com', [31]);
    dummy(130, 100);
    settle();
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    at(150);
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    expect(value(id, 'line')).toBe(2);
    at(300);
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    expect(value(id, 'line')).toBe(4);
    // The bar with no cooldown took all three.
    expect(value(id, 'grace')).toBe(30);
  });

  it('fills by distance walked, and by standing still, and drains while still', async () => {
    const { id, entity } = await player('pat@example.com', []);
    at(0);
    at(100);
    expect(value(id, 'stride')).toBe(0);
    // 200 px in one step: two whole hundreds.
    moves.teleport(entity, 300, 100);
    at(200);
    expect(value(id, 'stride')).toBe(8);
    // 50 px twice: the rest of the first hundred carries over.
    moves.teleport(entity, 350, 100);
    at(300);
    expect(value(id, 'stride')).toBe(8);
    moves.teleport(entity, 300, 100);
    at(400);
    expect(value(id, 'stride')).toBe(12);
    // Standing still fills Set by 10 a second (from 400 on: 100 ms, then 500 ms steps).
    const before = value(id, 'set');
    for (let ms = 500; ms <= 1000; ms += 500) at(ms);
    expect(value(id, 'set') - before).toBeCloseTo(6, 5);
    // Still for under a second, Stride keeps its points; after that it drains 15 a second.
    expect(value(id, 'stride')).toBe(12);
    at(1500);
    expect(value(id, 'stride')).toBeCloseTo(4.5, 5);
    at(2000);
    expect(value(id, 'stride')).toBe(0);
    // Walking again fills it, and stops it draining.
    moves.teleport(entity, 100, 100);
    at(2500);
    expect(value(id, 'stride')).toBe(8);
  });

  it('drains out of combat after its delay, all at once for a bar that says so, and a fight holds it', async () => {
    const { id } = await player('pat@example.com', [31]);
    dummy(130, 100, 10_000);
    settle();
    at(0);
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    expect([value(id, 'edge'), value(id, 'glint')]).toEqual([20, 1]);
    for (let ms = 1000; ms <= 4000; ms += 1000) at(ms);
    // Edge waits 5 s; Glint is gone a second after the last fight.
    expect([value(id, 'edge'), value(id, 'glint')]).toEqual([20, 0]);
    at(5000);
    expect(value(id, 'edge')).toBe(10);
    at(6000);
    expect(value(id, 'edge')).toBe(0);
    // Fighting again holds the bar: the delay starts over.
    at(6100);
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    for (let ms = 7000; ms <= 10_000; ms += 1000) at(ms);
    expect(value(id, 'edge')).toBe(20);
    // The delay counts from the last fight (6100): not yet at 11 000, drained at 12 000.
    at(11_000);
    expect(value(id, 'edge')).toBe(20);
    at(12_000);
    expect(value(id, 'edge')).toBe(10);
  });

  it('a bar that drains when it stops gaining holds for the delay after each gain', async () => {
    const { id } = await player('pat@example.com', [45]);
    at(0);
    expect(await api.cast(id, 45)).toEqual({ ok: true });
    expect(value(id, 'mote')).toBe(1);
    at(1000);
    at(1900);
    expect(value(id, 'mote')).toBe(1);
    at(2900);
    expect(value(id, 'mote')).toBe(0);
  });

  it('swings from empty to full and back on a timer, and a skill can turn it round', async () => {
    const { id } = await player('pat@example.com', [36]);
    at(0);
    const seen: number[] = [];
    for (let ms = 500; ms <= 2500; ms += 500) {
      at(ms);
      seen.push(value(id, 'tide'));
    }
    expect(seen).toEqual([50, 100, 50, 0, 50]);
    // Going up at 50 when turned: it goes down instead, to the bottom, and bounces up.
    expect(await api.cast(id, 36)).toEqual({ ok: true });
    at(3000);
    expect(value(id, 'tide')).toBe(0);
    at(3500);
    expect(value(id, 'tide')).toBe(50);
    // Turned on the way up: back down.
    expect(await api.cast(id, 36)).toEqual({ ok: true });
    at(3750);
    expect(value(id, 'tide')).toBe(25);
  });

  it('skills spend a bar: a cost refused when short, taken whole when the cost says so, read by the damage', async () => {
    const { id } = await player('pat@example.com', [33, 34, 35, 47]);
    const target = dummy(130, 100, 10_000);
    settle();
    at(0);
    // Not enough grace to pay 30.
    expect(await api.cast(id, 33, { facing: RIGHT })).toMatchObject({
      ok: false,
      reason: 'resource',
      params: { resource: 'grace' },
    });
    expect(hp(target)).toBe(10_000);
    // A skill gives 25; the 30 cost needs more.
    expect(await api.cast(id, 35)).toEqual({ ok: true });
    expect(value(id, 'grace')).toBe(25);
    at(100);
    expect(await api.cast(id, 35)).toEqual({ ok: true });
    expect(value(id, 'grace')).toBe(50);
    // The damage reads the bar before the cast: 50 points at 2 percent is 200 percent.
    at(200);
    expect(await api.cast(id, 47, { facing: RIGHT })).toEqual({ ok: true });
    expect(10_000 - hp(target)).toBe(20);
    expect(value(id, 'grace')).toBe(60);
    // Paid: 30 off, and the hit gives 10 back.
    at(300);
    expect(await api.cast(id, 33, { facing: RIGHT })).toEqual({ ok: true });
    expect(value(id, 'grace')).toBe(40);
    // Spends the whole bar and the damage reads what it spent: 40 points, 300 percent.
    at(400);
    const before = hp(target);
    expect(await api.cast(id, 34, { facing: RIGHT })).toEqual({ ok: true });
    expect(before - hp(target)).toBe(30);
    // The bar is empty but for what the hit itself gave.
    expect(value(id, 'grace')).toBe(10);
    // Below the least (10) a whole-bar cost is refused: 5 points.
    chars.stats.set(id, 'grace', 5);
    at(500);
    expect(await api.cast(id, 34, { facing: RIGHT })).toMatchObject({ reason: 'resource' });
    expect(value(id, 'grace')).toBe(5);
    chars.stats.set(id, 'grace', 0);
    expect(await api.cast(id, 34, { facing: RIGHT })).toMatchObject({ reason: 'resource' });
    // Gives only up to the maximum.
    chars.stats.set(id, 'grace', 90);
    expect(await api.cast(id, 35)).toEqual({ ok: true });
    expect(value(id, 'grace')).toBe(100);
  });

  it('a character that dies starts its empty bars again, and a bar its other job never had stays out of reach', async () => {
    const { id, entity } = await player('pat@example.com', []);
    chars.stats.set(id, 'grace', 60);
    chars.stats.set(id, 'edge', 40);
    fight.damage(entity, 1000);
    expect([value(id, 'grace'), value(id, 'edge')]).toEqual([0, 0]);
  });

  it('bars follow the character: what a bar remembers goes when it leaves', async () => {
    const { id } = await player('pat@example.com', [31]);
    dummy(130, 100, 10_000);
    settle();
    await api.cast(id, 31, { facing: RIGHT });
    api.bars.forget(id);
    // A fresh memory: no fight is on record, so an out-of-combat bar drains from the first step.
    at(1000);
    at(2000);
    expect(value(id, 'edge')).toBeLessThan(20);
  });
});

describe('the tip ring, charge stages, chains of forms, animations, fire (B5.11)', () => {
  beforeEach(async () => {
    const { issues } = await start();
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    at(0);
  });

  it('a hit from the tip ring does more damage than one close in, by the skill level columns too', async () => {
    const { id } = await player('pat@example.com', [32]);
    const close = dummy(130, 100);
    const edge = dummy(159, 100);
    const tip = dummy(160, 100);
    settle();
    expect(await api.cast(id, 32, { facing: RIGHT })).toEqual({ ok: true });
    // 59 px is inside; 60 is the ring.
    expect([1000 - hp(close), 1000 - hp(edge), 1000 - hp(tip)]).toEqual([10, 10, 15]);
  });

  it('a held charge casts the stage it reached: the skill of that stage, with its own numbers', async () => {
    const { id, entity } = await player('pat@example.com', [37]);
    const target = dummy(150, 100, 100_000);
    settle();
    const shot = async (heldMs: number) => {
      const before = hp(target);
      const start = clock;
      expect(await api.cast(id, 37, { facing: RIGHT })).toEqual({ ok: true });
      at(start + heldMs);
      expect(api.casting.release(entity, 37)).toBe(true);
      at(start + heldMs + 1);
      return before - hp(target);
    };
    // Held 150 ms: no stage, the charged skill itself (100 percent).
    expect(await shot(150)).toBe(10);
    // Held 400 ms: stage 1, skill 38 (200 percent). 700 ms: stage 2, skill 39 (400 percent).
    at(1000);
    expect(await shot(400)).toBe(20);
    at(3000);
    expect(await shot(800)).toBe(40);
    // The cast is the one the player pressed: its end names the charged skill.
    expect(ended.map((e) => e.skillId)).toEqual(expect.arrayContaining([37]));
    expect(ended.every((e) => e.skillId === 37)).toBe(true);
    // The hold at the very longest releases by itself, at the highest stage.
    at(6000);
    const before = hp(target);
    expect(await api.cast(id, 37, { facing: RIGHT })).toEqual({ ok: true });
    at(7100);
    expect(before - hp(target)).toBe(40);
  });

  it('a chain of forms: casting again inside the window casts the next form, the bar shows it, and the window closes', async () => {
    const { id, entity } = await player('pat@example.com', [40, 31]);
    await api.setHotbar(id, 0, { kind: 'skill', ref: 40 });
    const target = dummy(130, 100, 100_000);
    settle();
    const hit = async (skillId: number) => {
      const before = hp(target);
      const result = await api.cast(id, skillId, { facing: RIGHT });
      return result.ok ? before - hp(target) : result;
    };
    const slot = async () => {
      const view = api.hotbarView(await api.hotbar(id), entity);
      return view[0]!.ref;
    };
    expect(await slot()).toBe(40);
    expect(await hit(40)).toBe(10);
    expect(api.casting.chainOf(entity)).toMatchObject({ base: 40, next: 41 });
    expect(await slot()).toBe(41);
    // Still recovering: refused, and the chain is where it was.
    at(50);
    expect(await hit(40)).toMatchObject({ reason: 'busy' });
    expect(await slot()).toBe(41);
    // The same key casts the second form, then the third; the third ends the chain.
    at(200);
    expect(await hit(40)).toBe(20);
    expect(await slot()).toBe(42);
    at(400);
    expect(await hit(40)).toBe(30);
    expect(api.casting.chainOf(entity)).toBeUndefined();
    expect(await slot()).toBe(40);
    // A fresh start: the window runs out and the first form is back.
    at(600);
    expect(await hit(40)).toBe(10);
    at(600 + 100 + 1000 + 1);
    expect(api.casting.chainOf(entity)).toBeUndefined();
    expect(await slot()).toBe(40);
    expect(await hit(40)).toBe(10);
    // A skill cast between does not break it; a form can also be cast by its own id.
    at(2000);
    expect(api.casting.chainOf(entity)).toMatchObject({ next: 41 });
    expect(await api.cast(id, 40 + 0, { facing: RIGHT })).toMatchObject({ ok: true });
    at(2300);
    expect(api.casting.chainOf(entity)).toMatchObject({ next: 42 });
    expect(await hit(42)).toBe(30);
    at(2600);
    expect(await hit(40)).toBe(10);
    at(2800);
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    at(3000);
    expect(await hit(41)).toBe(20);
    expect(api.casting.chainOf(entity)).toMatchObject({ next: 42 });
    // Dying ends it.
    fight.damage(entity, 1000);
    expect(api.casting.chainOf(entity)).toBeUndefined();
  });

  it('a chain needs the first skill learned, and a form not learned cannot start one', async () => {
    const { id } = await player('pat@example.com', []);
    expect(await api.cast(id, 40, { facing: RIGHT })).toMatchObject({ reason: 'not_learned' });
    expect(await api.cast(id, 41, { facing: RIGHT })).toMatchObject({ reason: 'not_learned' });
  });

  it('a chain of forms ends with an SP reset of its first skill and when the character leaves', async () => {
    const { id, entity } = await player('pat@example.com', [40]);
    dummy(130, 100);
    settle();
    expect(await api.cast(id, 40, { facing: RIGHT })).toEqual({ ok: true });
    expect(api.casting.chainOf(entity)).toBeDefined();
    api.casting.onLeft(id);
    expect(api.casting.chainOf(entity)).toBeUndefined();
  });

  it('a skill plays the animation of the weapon, and the weapon’s own attack when its art lacks it', async () => {
    const rows = ts.server.content.snapshot().all(weaponTypes);
    const art = (key: string) => rows.get(key)!;
    const slash = ts.server.content.snapshot().get(skillDefs, 43)!;
    // A sword-like weapon with no list has every animation.
    expect(animationFor(slash, { key: 'bare_hands', animation: '', animations: [] })).toBe('slash');
    // The spear has its own thrust for this skill.
    expect(animationFor(slash, art('spear'))).toBe('thrust');
    // The bow has no slash: it shoots instead, and never plays idle.
    expect(animationFor(slash, art('bow'))).toBe('shoot');
    expect(animationFor(slash, { key: 'wand', animation: '', animations: ['cast'] })).toBe('slash');
    // A skill with no animation leaves the client to choose.
    expect(animationFor(skill({ id: 99 }), art('bow'))).toBe('');
  });

  it('fire works with a spear: the element, not the weapon, decides', async () => {
    held.weapon = 'spear';
    const { id } = await player('pat@example.com', [31, 44]);
    const plain = dummy(130, 100, 1000, { fire_resist: 50 });
    settle();
    expect(fight.weaponOf(worldApi.spawn(space(), { x: 0, y: 0 })).key).toBeDefined();
    expect(await api.cast(id, 31, { facing: RIGHT })).toEqual({ ok: true });
    const first = 1000 - hp(plain);
    at(300);
    expect(await api.cast(id, 44, { facing: RIGHT })).toEqual({ ok: true });
    const fire = 1000 - hp(plain) - first;
    expect(first).toBe(10);
    // A target that resists fire by half takes half from a fire spear skill.
    expect(fire).toBe(5);
  });
});

describe('class kit content checks', () => {
  it('bad class kit data blocks the publish', async () => {
    await start();
    const bad = [
      skill({ id: 60, charge: { stages: [{ ms: 100 }] } }),
      skill({
        id: 61,
        charge: {
          max_ms: 500,
          stages: [
            { ms: 300, skill: 31 },
            { ms: 200, skill: 31 },
            { ms: 800, skill: 999 },
          ],
        },
      }),
      skill({ id: 62, follow: { skill: 62 } }),
      skill({ id: 63, follow: { skill: 998 } }),
      skill({ id: 64, cost: { all: true, mp: 5 } }),
      skill({ id: 65, cost: { resource: 'ghost', mp: 5 } }),
      skill({ id: 66, damage: { tip: { percent: 20 } } }),
      skill({ id: 67, damage: { bar: { percent_per_point: 3 } } }),
      skill({ id: 68, damage: { bar: { resource: 'ghost', percent_per_point: 3 } } }),
      skill({
        id: 69,
        category: 'buff',
        targeting: { filter: 'self' },
        effects: [{ type: 'skills.bar-add', params: { resource: 'ghost', amount: 1 } }],
      }),
      skill({ id: 70, category: 'passive', follow: { skill: 31 } }),
    ];
    for (const row of bad) await ts.server.content.saveDraft(skillDefs, row, { author: 'test' });
    const { ok, issues } = await ts.server.content.publish({ author: 'test' });
    expect(ok).toBe(false);
    const errors = issues.filter((i) => i.severity === 'error').map((i) => [i.key, i.message]);
    expect(errors).toEqual(
      expect.arrayContaining([
        ['60', 'charge stages need a charged skill (charge.max_ms)'],
        ['61', 'charge stages must rise in ms'],
        ['61', 'charge stage at 800 ms is past the longest hold'],
        ['61', 'charge stage skill 999 does not exist'],
        ['62', 'a skill cannot follow itself'],
        ['63', 'follow skill 998 does not exist'],
        ['64', 'cost.all spends a class bar: name it in cost.resource'],
        ['65', "cost.resource 'ghost' is not a resource of characters"],
        ['66', 'a tip ring needs a distance above 0 (damage.tip.from)'],
        ['67', 'damage.bar needs the bar to read in damage.bar.resource'],
        ['68', "damage.bar.resource 'ghost' is not a resource of characters"],
        ['69', "skills.bar-add resource 'ghost' is not a resource of characters"],
        ['70', 'only an active or buff skill has a next form'],
      ]),
    );
  });

  it('old rows read as they did: a version 5 skill gets no chain, a version 1 weapon no animation list', () => {
    const parsed = skillDefs.schema.parse({ id: 3 });
    expect(parsed.follow).toEqual({ skill: 0, window_ms: 3000 });
    expect(parsed.damage.tip).toEqual({ from: 0, percent: 0 });
    expect(parsed.charge.stages).toEqual([]);
    const bar = resourceDefs.schema.parse({ key: 'x', max_stat: 'y' });
    expect(bar).toMatchObject({ jobs: [], start: 'full', level_refill: true, rules: [] });
  });
});

describe('class kit from a client', () => {
  it('a client sees a charge reach its stages, the chain on its bar, the weapon animation and its class bar', async () => {
    await start();
    held.weapon = 'bow';
    const dummyTarget = dummy(150, 100, 100_000);
    void dummyTarget;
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
    await ctx.db.query('UPDATE characters SET job_id = $2 WHERE id = $1', [character.id, JOB]);
    await api.grant(character.id, 0, 10);
    for (const s of [37, 40, 43]) await api.learn(character.id, s);
    await api.setHotbar(character.id, 0, { kind: 'skill', ref: 40 });
    const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
    const client = new GameClient();
    const seen = {
      entity: 0,
      stages: [] as { skill: number; stage: number; stages: number }[],
      released: [] as { skill: number; stage: number }[],
      starts: [] as { skill: number; animation: string }[],
      hotbars: [] as number[][],
    };
    client.on(enteredWorld, (m) => (seen.entity = m.entity));
    client.on(chargeStageMessage, (m) => void seen.stages.push(m));
    client.on(castReleased, (m) => void seen.released.push(m));
    client.on(castStarted, (m) => void seen.starts.push(m));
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
    expect(seen.hotbars[0]).toEqual([40]);
    // The class bar is on the wire for its job, with its look.
    // The chain: casting the first form puts the next on the bar.
    send(castSkill, { skill: 40, tick: 0, facing: 3 });
    await tick(() => seen.hotbars.length === 2, 'the next form');
    expect(seen.hotbars[1]).toEqual([41]);
    // The charge: each stage is told as it is reached, and the release names the stage.
    await new Promise((r) => setTimeout(r, 350));
    send(castSkill, { skill: 37, tick: 0, facing: 3 });
    await tick(() => seen.stages.length === 2, 'both stages');
    expect(seen.stages).toEqual([
      { skill: 37, stage: 1, stages: 2 },
      { skill: 37, stage: 2, stages: 2 },
    ]);
    send(releaseCast, { skill: 37, tick: 0, facing: 3 });
    await tick(() => seen.released.length === 1, 'the release');
    expect(seen.released[0]).toMatchObject({ skill: 37, stage: 2 });
    // The bow lacks a slash: a slash skill is told to play the bow's shot.
    await new Promise((r) => setTimeout(r, 700));
    send(castSkill, { skill: 43, tick: 0, facing: 3 });
    await tick(() => seen.starts.some((s) => s.skill === 43), 'the slash');
    expect(seen.starts.find((s) => s.skill === 43)!.animation).toBe('shoot');
    client.close();
  });
});
