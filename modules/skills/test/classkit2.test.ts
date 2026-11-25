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
import movement from '@mmorpg/module-movement';
import p2d from '@mmorpg/module-p2d';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import skills, { cooldownMessage, skillDefs, type SkillsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * Class kit II, first block (B5.11b): `skills.reset-cooldowns` (Still Pond: a dodge ends every
 * wait) and the `free_cast` state (Lull: the next skill costs no MP and ignores shared waits),
 * each made as content and played through the real cast pipeline.
 */

let ts: TestServer;
let api: SkillsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let statuses: StatusEffectsApi | undefined;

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
      sessions: '^0.1.0',
    },
    optional: { 'status-effects': '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<SkillsApi>('skills')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects');
  },
});

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);
const status = (row: z.input<typeof statusDefs.schema>) => statusDefs.schema.parse(row);
const apply = (key: string) => ({ type: 'status-effects.apply', params: { status: key } });
const reset = (params: Record<string, unknown> = {}) => ({
  type: 'skills.reset-cooldowns',
  params,
});
const self = { filter: 'self' as const };

const SKILLS = [
  // A 30 s cooldown.
  skill({ id: 51, category: 'buff', targeting: self, timing: { cooldown_ms: 30_000 } }),
  // A 10 s shared wait of its group.
  skill({
    id: 52,
    category: 'buff',
    targeting: self,
    timing: { group: 'g1', group_ms: 10_000 },
  }),
  // Ends every wait of its caster.
  skill({ id: 53, category: 'buff', targeting: self, effects: [reset()] }),
  // Ends only skill 51's cooldown; the shared waits stay.
  skill({
    id: 54,
    category: 'buff',
    targeting: self,
    effects: [reset({ skills: ['51'], groups: false })],
  }),
  // Two charges, 20 s for one to come back.
  skill({
    id: 55,
    category: 'buff',
    targeting: self,
    timing: { charges: 2, recharge_ms: 20_000 },
  }),
  // Still Pond: a stance that keeps the status `pond`, and a dodge that ends every wait.
  skill({
    id: 56,
    category: 'toggle',
    targeting: self,
    toggle: { status: 'pond' },
  }),
  skill({
    id: 57,
    category: 'passive',
    trigger: {
      on: 'dodge',
      when: { condition: 'status-effects.has', params: { status: 'pond' } },
      target: 'self',
      effects: [reset()],
    },
  }),
  // Lull: the next skill is free.
  skill({ id: 58, category: 'buff', targeting: self, effects: [apply('calm')] }),
  // 30 MP in the shared group g2, 1 s of its own cooldown.
  skill({
    id: 59,
    category: 'buff',
    targeting: self,
    cost: { mp: 30 },
    timing: { cooldown_ms: 1000, group: 'g2', group_ms: 5000 },
  }),
  // Needs a sword: refused with bare hands, before anything is spent.
  skill({
    id: 60,
    category: 'buff',
    targeting: self,
    cost: { mp: 5 },
    casting: { weapons: ['sword'] },
  }),
  // Starts the group g2's wait.
  skill({
    id: 61,
    category: 'buff',
    targeting: self,
    cost: { mp: 5 },
    timing: { group: 'g2', group_ms: 5000 },
  }),
  // Ends every wait, but has a 30 s cooldown of its own, which the reset must keep.
  skill({
    id: 62,
    category: 'buff',
    targeting: self,
    timing: { cooldown_ms: 30_000 },
    effects: [reset()],
  }),
];

const STATUSES = [
  status({ key: 'pond', category: 'buff', duration_ms: 600_000 }),
  status({ key: 'calm', category: 'special', duration_ms: 600_000, states: ['free_cast'] }),
  status({ key: 'calm2', category: 'special', duration_ms: 600_000, states: ['free_cast'] }),
];

const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

async function start(withStatus = true, extra: z.input<typeof skillDefs.schema>[] = []) {
  await resetDatabase();
  const modules = [accounts, characters, world, p2d, movement, sessions, combat];
  ts = testServer([...modules, ...(withStatus ? [statusEffects] : []), skills, probe]);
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
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      mastery_percent: 100,
      attack_ms: 300,
    }),
    a,
  );
  if (withStatus) for (const s of STATUSES) await c.saveDraft(statusDefs, s, a);
  for (const s of [...SKILLS, ...extra.map((e) => skill(e))]) await c.saveDraft(skillDefs, s, a);
  const published = await c.publish(a);
  await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
  return published;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

const space = () => worldApi.field(1).id;

function dummy(x: number, y: number, maxHp = 1000): EntityId {
  const entity = worldApi.spawn(space(), { x, y });
  fight.add(entity, { kind: 'monster', maxHp, radius: 12, stats: {} });
  return entity;
}

async function player(email: string, learn: number[]) {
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
  const entity = worldApi.spawn(space(), { x: 100, y: 100 }, id);
  await api.levels(id);
  api.applyPassives(id);
  return { id, entity, cookie };
}

const mp = (id: number) => chars.stats.resource(id, 'mp').value;
let T0 = 0;
let clock = 0;
const at = (ms: number) => {
  clock = ms;
  statuses?.step(T0 + ms);
  api.casting.step(T0 + ms);
};
const settle = () => {
  ts.server.runTick();
  at(clock);
};
const RIGHT = 0;
/** Lets effects that wait a turn (the reset reads the learned levels) finish. */
const flush = () => new Promise((r) => setTimeout(r, 20));
/** A cast 400 ms after the last one, so no cast is still running. */
const cast = async (id: number, skillId: number) => {
  at(clock + 400);
  const result = await api.cast(id, skillId, { facing: RIGHT });
  await flush();
  return result;
};

beforeEach(() => {
  T0 = Date.now() + 60_000;
  clock = 0;
});

describe('skills.reset-cooldowns (B5.11b)', () => {
  beforeEach(async () => {
    const { issues } = await start();
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    at(0);
  });

  it('ends every cooldown and shared wait, so both skills cast again at once', async () => {
    const { id, entity } = await player('pat@example.com', [51, 52, 53]);
    expect(await cast(id, 51)).toEqual({ ok: true });
    expect(await cast(id, 52)).toEqual({ ok: true });
    expect(await cast(id, 51)).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(await cast(id, 52)).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(await cast(id, 53)).toEqual({ ok: true });
    expect([api.casting.readyIn(entity, 51), api.casting.readyIn(entity, 52)]).toEqual([0, 0]);
    expect(await cast(id, 51)).toEqual({ ok: true });
    expect(await cast(id, 52)).toEqual({ ok: true });
  });

  it('with skills named and groups off, only those cooldowns end; the shared wait stays', async () => {
    const { id, entity } = await player('pat@example.com', [51, 52, 54]);
    await cast(id, 51);
    await cast(id, 52);
    expect(await cast(id, 54)).toEqual({ ok: true });
    expect(api.casting.readyIn(entity, 51)).toBe(0);
    expect(api.casting.readyIn(entity, 52)).toBeGreaterThan(0);
    expect(await cast(id, 52)).toMatchObject({ ok: false, reason: 'cooldown' });
  });

  it('a skill that resets everything keeps the cooldown its own cast started', async () => {
    const { id, entity } = await player('pat@example.com', [51, 62]);
    expect(await cast(id, 51)).toEqual({ ok: true });
    expect(await cast(id, 62)).toEqual({ ok: true });
    // The other skill's wait ended; its own stays, so it cannot be cast endlessly.
    expect(api.casting.readyIn(entity, 51)).toBe(0);
    expect(api.casting.readyIn(entity, 62)).toBeGreaterThan(0);
    expect(await cast(id, 62)).toMatchObject({ ok: false, reason: 'cooldown' });
  });

  it('brings the charges of a skill that used them up back', async () => {
    const { id, entity } = await player('pat@example.com', [55, 53]);
    expect(await cast(id, 55)).toEqual({ ok: true });
    expect(await cast(id, 55)).toEqual({ ok: true });
    expect(api.casting.charges(entity, 55)).toBe(0);
    expect(await cast(id, 55)).toMatchObject({ ok: false, reason: 'cooldown' });
    await cast(id, 53);
    expect(api.casting.charges(entity, 55)).toBe(2);
  });

  it('Still Pond: a dodge with the stance on ends the waits; off, or on a hit that lands, it ends nothing', async () => {
    const { id, entity } = await player('pat@example.com', [51, 56, 57]);
    const wolf = dummy(150, 100);
    settle();
    await ts.server.settings.set('combat', {
      ...NO_REACTIONS,
      critRate: 0,
      hitChance: 'clamp(1 - avoid * 0.01, 0, 1)',
    });
    const swing = () =>
      fight.attack(wolf, { source: 'test', shape: { kind: 'circle', radius: 100 } });
    expect(await cast(id, 51)).toEqual({ ok: true });
    // Dodged with the stance off: nothing ends.
    chars.stats.addModifier(id, { source: 'test', stat: 'avoid', stage: 'flat', value: 1000 });
    expect(swing()).toMatchObject({ hits: [{ target: entity, missed: true }] });
    await flush();
    expect(api.casting.readyIn(entity, 51)).toBeGreaterThan(0);
    // The stance on: the dodge ends the wait.
    expect(await cast(id, 56)).toEqual({ ok: true, on: true });
    expect(statuses!.has(entity, 'pond')).toBe(true);
    expect(swing()).toMatchObject({ hits: [{ target: entity, missed: true }] });
    await flush();
    expect(api.casting.readyIn(entity, 51)).toBe(0);
    // A hit that lands ends nothing.
    expect(await cast(id, 51)).toEqual({ ok: true });
    chars.stats.removeBySource(id, 'test');
    expect(swing()).toMatchObject({ hits: [{ target: entity, amount: 10 }] });
    await flush();
    expect(api.casting.readyIn(entity, 51)).toBeGreaterThan(0);
    // The stance off again: a dodge ends nothing.
    expect(await cast(id, 56)).toEqual({ ok: true, on: false });
    expect(statuses!.has(entity, 'pond')).toBe(false);
    chars.stats.addModifier(id, { source: 'test', stat: 'avoid', stage: 'flat', value: 1000 });
    swing();
    await flush();
    expect(api.casting.readyIn(entity, 51)).toBeGreaterThan(0);
  });

  it('a publish with a reset naming a skill that does not exist is refused', async () => {
    await ts.server.stop();
    const { issues } = await start(true, [
      { id: 70, category: 'buff', targeting: self, effects: [reset({ skills: ['999'] })] },
      { id: 71, category: 'buff', targeting: self, effects: [reset({ skills: ['51'] })] },
    ]);
    const errors = issues.filter((i) => i.severity === 'error').map((i) => i.message);
    expect(errors).toEqual(['Effect skills.reset-cooldowns in skill 70: there is no skill 999']);
  });
});

describe('free_cast (B5.11b)', () => {
  beforeEach(async () => {
    const { issues } = await start();
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    at(0);
  });

  it('the next skill costs no MP and ignores a shared wait, uses the status up, and the one after pays and waits', async () => {
    const { id, entity } = await player('pat@example.com', [58, 59, 60, 61]);
    // A running shared wait of g2.
    expect(await cast(id, 61)).toEqual({ ok: true });
    expect(mp(id)).toBe(45);
    // Lull itself does not use its own status up.
    expect(await cast(id, 58)).toEqual({ ok: true });
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
    // A refused cast (the wrong weapon) keeps it.
    expect(await cast(id, 60)).toMatchObject({ ok: false, reason: 'weapon' });
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
    expect(mp(id)).toBe(45);
    // The next cast: no MP despite the group's wait, and the status is gone.
    expect(await cast(id, 59)).toEqual({ ok: true });
    expect(mp(id)).toBe(45);
    expect(statuses!.inState(entity, 'free_cast')).toBe(false);
    // It started its own cooldown and its group's wait.
    expect(api.casting.readyIn(entity, 59)).toBeGreaterThan(0);
    // The one after pays MP and waits for the group.
    expect(await cast(id, 59)).toMatchObject({ ok: false, reason: 'cooldown' });
    at(clock + 6000);
    expect(await cast(id, 59)).toEqual({ ok: true });
    expect(mp(id)).toBe(15);
  });

  it('Lull cast while a free cast is waiting uses that one up and leaves its own new status', async () => {
    const { id, entity } = await player('pat@example.com', [58]);
    expect(await cast(id, 58)).toEqual({ ok: true });
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
    // The second Lull is the free cast: it uses the first status up, then gives its own.
    expect(await cast(id, 58)).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
  });

  it('the earlier status is the one a Lull uses up, and the new one stays', async () => {
    const { id, entity } = await player('pat@example.com', [58]);
    statuses!.apply(entity, 'calm2');
    expect(await cast(id, 58)).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(statuses!.has(entity, 'calm2')).toBe(false);
    expect(statuses!.has(entity, 'calm')).toBe(true);
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
  });

  it('turning a toggle off, and a trigger’s free strike, do not use the status up', async () => {
    const { id, entity } = await player('pat@example.com', [51, 56, 57, 58]);
    const wolf = dummy(150, 100);
    settle();
    await ts.server.settings.set('combat', {
      ...NO_REACTIONS,
      critRate: 0,
      hitChance: 'clamp(1 - avoid * 0.01, 0, 1)',
    });
    expect(await cast(id, 56)).toEqual({ ok: true, on: true });
    expect(await cast(id, 51)).toEqual({ ok: true });
    statuses!.apply(entity, 'calm');
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
    // A dodge fires skill 57 (a free strike, it ends skill 51's wait): the status stays.
    chars.stats.addModifier(id, { source: 'test', stat: 'avoid', stage: 'flat', value: 1000 });
    expect(
      fight.attack(wolf, { source: 'test', shape: { kind: 'circle', radius: 100 } }),
    ).toMatchObject({ hits: [{ target: entity, missed: true }] });
    await flush();
    expect(api.casting.readyIn(entity, 51)).toBe(0);
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
    // Turning the stance off is not a cast that pays: the status stays.
    expect(await cast(id, 56)).toEqual({ ok: true, on: false });
    await flush();
    expect(statuses!.inState(entity, 'free_cast')).toBe(true);
  });

  it('two casts in the same tick cannot both be free', async () => {
    const { id, entity } = await player('pat@example.com', [58, 59, 61]);
    expect(await cast(id, 58)).toEqual({ ok: true });
    at(clock + 400);
    const first = api.casting.castFor(id, 61, 1, { facing: RIGHT });
    const second = api.casting.castFor(id, 59, 1, { facing: RIGHT });
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: false });
    await flush();
    expect(statuses!.inState(entity, 'free_cast')).toBe(false);
  });

  it('uses up one status when there are several, and a skill short of MP still casts free', async () => {
    const { id, entity } = await player('pat@example.com', [58, 59]);
    chars.stats.spend(id, 'mp', 40);
    expect(mp(id)).toBe(10);
    expect(await cast(id, 59)).toMatchObject({ ok: false, reason: 'resource' });
    statuses!.apply(entity, 'calm');
    statuses!.apply(entity, 'calm2');
    expect(await cast(id, 59)).toEqual({ ok: true });
    expect(mp(id)).toBe(10);
    expect(statuses!.has(entity, 'calm')).toBe(false);
    expect(statuses!.has(entity, 'calm2')).toBe(true);
  });
});

describe('free_cast without status-effects (B5.11b)', () => {
  it('changes nothing: the cast pays and waits as before', async () => {
    await start(false);
    at(0);
    const { id } = await player('pat@example.com', [58, 59, 61]);
    expect(await cast(id, 61)).toEqual({ ok: true });
    expect(await cast(id, 58)).toEqual({ ok: true });
    expect(await cast(id, 59)).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(mp(id)).toBe(45);
  });
});

describe('the reset reaches the client (B5.11b)', () => {
  it('a client hears the cleared cooldown at once', async () => {
    await start();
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
    for (const s of [51, 52, 53]) await api.learn(character.id, s);
    const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
    const client = new GameClient();
    const heard: { skill: number; readyMs: number; groupMs: number }[] = [];
    let entered = false;
    client.on(enteredWorld, () => (entered = true));
    client.on(cooldownMessage, (m) => void heard.push(m));
    client.register(enterWorld);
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
    await tick(() => entered, 'entered');
    const real = async (skillId: number) => {
      const result = await api.cast(character.id, skillId, { facing: RIGHT });
      expect(result).toEqual({ ok: true });
      await new Promise((r) => setTimeout(r, 120));
      ts.server.runTick();
    };
    await real(51);
    await real(52);
    await tick(() => heard.some((m) => m.skill === 52 && m.groupMs > 0), 'the waits');
    heard.length = 0;
    await real(53);
    await tick(
      () =>
        heard.some((m) => m.skill === 51 && m.readyMs === 0) &&
        heard.some((m) => m.skill === 52 && m.readyMs === 0 && m.groupMs === 0),
      'the cleared waits',
    );
    client.close();
  });
});
