import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  coreEvents,
  defineModule,
  MapGrid,
  standardEvents,
  type ConnectionFlag,
  type EntityId,
  type ModuleContext,
  type z,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import combat, {
  basicAttack,
  facingAngle,
  hitMessage,
  weaponTypes,
  type CombatApi,
} from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { moveInput, type MoveCommand } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld, resumeWorld } from '@mmorpg/module-sessions';
import skills, {
  castAt,
  castSkill,
  castStarted,
  skillDefs,
  type SkillsApi,
} from '@mmorpg/module-skills';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import targeting, {
  clearTarget,
  cycleTarget,
  selectTarget,
  targetMessage,
  type TargetingApi,
  type TargetView,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * targeting (B5.5): selection, cycling, auto-target, the validity rules and the server's own
 * check of the target, against real combat, skills and status-effects. Monsters are
 * training dummies (`combat.add`); mobs come later (B5.6).
 */

let ts: TestServer;
let ctx: ModuleContext;
let api: TargetingApi;
let fight: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let skillsApi: SkillsApi;
let statuses: StatusEffectsApi;
const flags: ConnectionFlag[] = [];
/** Every hit that did damage, and when (combat's swings run on the wall clock). */
const damaged: { target: EntityId; at: number }[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      characters: '^0.1.0',
      'core-world': '^0.1.0',
      movement: '^0.1.0',
      sessions: '^0.1.0',
      skills: '^0.1.0',
      'status-effects': '^0.1.0',
    },
    // Optional: the done-when boots the game without it.
    optional: { targeting: '^0.1.0' },
  },
  register(c) {
    c.events.on(coreEvents.connectionFlagged, (f) => void flags.push(f));
    c.events.on(standardEvents.entityDamaged, (e) => {
      if (e.hit) damaged.push({ target: e.target, at: Date.now() });
    });
  },
  start(c) {
    ctx = c;
    api = c.modules.api<TargetingApi>('targeting')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    skillsApi = c.modules.api<SkillsApi>('skills')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
  },
});

const skill = (row: z.input<typeof skillDefs.schema>) => skillDefs.schema.parse(row);

const SKILLS = [
  // A thrust 100 px ahead, one target.
  skill({ id: 1, targeting: { shape: 'line', range: 100, width: 20 } }),
  // A heal of 20 on one friend within 150 px.
  skill({
    id: 2,
    targeting: { filter: 'ally', shape: 'circle', range: 150 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 20 } }],
  }),
  // A blink of at most 100 px, to a picked spot or along the facing.
  skill({ id: 3, movement: { kind: 'teleport', distance: 100 }, targeting: { filter: 'self' } }),
  // A fire field placed 120 px ahead (or on the target), a 30 px circle.
  skill({
    id: 4,
    spawn: { kind: 'zone', offset: 120, delay_ms: 0 },
    targeting: { shape: 'circle', range: 30, max_targets: 5 },
  }),
  // The blink of skill 3 after a 200 ms windup the caster may walk in.
  skill({
    id: 5,
    movement: { kind: 'teleport', distance: 100 },
    targeting: { filter: 'self' },
    casting: { windup_ms: 200 },
  }),
  // A healing field 80 px ahead (or on its target), healing 5 every 100 ms for 3 s.
  skill({
    id: 6,
    targeting: { filter: 'ally', shape: 'circle', range: 40, max_targets: 5 },
    spawn: { kind: 'zone', offset: 80, delay_ms: 0, tick_ms: 100, duration_ms: 3000 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 5 } }],
  }),
  // A dash of 60 px that hits along its path.
  skill({
    id: 7,
    movement: { kind: 'dash', distance: 60 },
    targeting: { shape: 'line', range: 10, width: 20 },
  }),
  // A blink behind an enemy within 200 px, and a strike.
  skill({
    id: 8,
    movement: { kind: 'teleport', behind_target: true },
    targeting: { shape: 'circle', range: 200 },
  }),
  // An arrow that flies 300 px.
  skill({
    id: 9,
    targeting: { shape: 'line', range: 300, width: 10 },
    spawn: { kind: 'projectile', speed: 600 },
  }),
  // A 300 ms windup that does nothing (a cast to wait on).
  skill({ id: 10, targeting: { filter: 'self' }, casting: { windup_ms: 300 } }),
  // A thrust whose hit jumps once, 45 px, half as strong.
  skill({
    id: 11,
    targeting: { shape: 'line', range: 100, width: 20 },
    chain: { jumps: 1, range: 45, falloff: 50 },
  }),
  // A party heal of 20: the caster and the party members within 150 px of it.
  skill({
    id: 12,
    targeting: { filter: 'party', shape: 'circle', range: 150, max_targets: 5 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 20 } }],
  }),
  // The thrust of skill 1 that needs no target (needs_target off).
  skill({ id: 13, targeting: { shape: 'line', range: 100, width: 20, needs_target: false } }),
  // A heal for one friend that cannot be used on its caster (can_target_self off).
  skill({
    id: 15,
    targeting: { filter: 'ally', shape: 'circle', range: 150, can_target_self: false },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 20 } }],
  }),
  // A healing bolt: a projectile cannot hit its own caster.
  skill({
    id: 16,
    targeting: { filter: 'ally', shape: 'line', range: 300, width: 20 },
    spawn: { kind: 'projectile', speed: 600 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 20 } }],
  }),
  // A party healing field (on the caster, with nobody selected): it is placed, and heals the party members standing in it.
  skill({
    id: 17,
    targeting: { filter: 'party', shape: 'circle', range: 40, max_targets: 5 },
    spawn: { kind: 'zone', offset: 80, delay_ms: 0, tick_ms: 100, duration_ms: 3000 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 5 } }],
  }),
  // A heal of one friend within 150 px that costs 10 MP.
  skill({
    id: 20,
    targeting: { filter: 'ally', shape: 'circle', range: 150 },
    cost: { mp: 10 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 20 } }],
  }),
  // A long thrust, 500 px ahead (reaches past targeting.range when that is lowered).
  skill({ id: 18, targeting: { shape: 'line', range: 500, width: 20 } }),
  // A party heal that reaches the caster and at most one more member.
  skill({
    id: 19,
    targeting: { filter: 'party', shape: 'circle', range: 150, max_targets: 2 },
    damage: { percent: 0 },
    effects: [{ type: 'combat.heal', params: { amount: 20 } }],
  }),
  // The thrust of skill 1 with a cost and a long cooldown, to show a refusal is free.
  skill({
    id: 14,
    targeting: { shape: 'line', range: 100, width: 20 },
    cost: { mp: 10 },
    timing: { cooldown_ms: 5000 },
  }),
];

const STEALTH = statusDefs.schema.parse({
  key: 'dark_sight',
  category: 'special',
  duration_ms: 60_000,
  states: ['stealth'],
});

// Hit reactions (B5.1c) are off: a push would move the dummies.
const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0, critRate: 0 };
const RIGHT = 0;
const LEFT = Math.PI;
const DOWN = facingAngle(2);

async function start(modules = [statusEffects, skills, targeting]) {
  await resetDatabase();
  flags.length = 0;
  damaged.length = 0;
  ts = testServer([accounts, characters, world, movement, sessions, combat, ...modules, probe]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  for (const id of [1, 2]) {
    await c.saveDraft(maps, maps.schema.parse({ id, width: 40, height: 30 }), a);
    for (const row of chunkRows(id, new MapGrid({ width: 40, height: 30, tileSize: 32 }))) {
      await c.saveDraft(mapChunks, row, a);
    }
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['max_hp', 100],
    ['max_mp', 50],
    ['defense', 0],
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
  // Bare hands hit exactly 10, 48 px ahead in a 120 degree arc, every 100 ms.
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      mastery_percent: 100,
      attack_ms: 100,
    }),
    a,
  );
  for (const s of SKILLS) await c.saveDraft(skillDefs, s, a);
  if (modules.includes(statusEffects)) await c.saveDraft(statusDefs, STEALTH, a);
  expect((await c.publish(a)).issues).toEqual([]);
  await ts.server.settings.set('combat', NO_REACTIONS);
}

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

const field = (id = 1) => worldApi.field(id).id;

/** A training dummy: a monster with HP, or an NPC. */
function dummy(x: number, y: number, maxHp = 100, kind: 'monster' | 'npc' = 'monster'): EntityId {
  const entity = worldApi.spawn(field(), { x, y });
  fight.add(entity, { kind, maxHp, radius: 12 });
  return entity;
}

/** A character standing on map 1, as entering the world leaves it (no connection). */
async function player(email: string, x = 100, y = 100, learn: number[] = []) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const id = character.id;
  await skillsApi.grant(id, 0, 50);
  for (const s of learn) await skillsApi.learn(id, s);
  await chars.stats.load(id);
  const entity = worldApi.spawn(field(), { x, y }, id);
  await skillsApi.levels(id);
  return { id, entity, cookie };
}

/** A character in the world through a client, hearing its target and the hits. */
async function join(email: string, learn: number[] = []) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await skillsApi.grant(character.id, 0, 50);
  for (const s of learn) await skillsApi.learn(character.id, s);
  const joined = await connect(cookie, (client) =>
    client.send(enterWorld, { characterId: character.id }),
  );
  return { ...joined, id: character.id };
}

/** A new connection on the account, entering (or coming back) as `enter` sends. */
async function connect(cookie: string, enter: (client: GameClient) => void) {
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  const heard: TargetView[] = [];
  const hits: number[] = [];
  const starts: { skill: number; aimed: boolean; facing: number }[] = [];
  let entered: { entity: number; resumeToken: string } | undefined;
  client.on(enteredWorld, (m) => (entered = m));
  client.on(targetMessage, (m) => void heard.push(m));
  client.on(hitMessage, (m) => void hits.push(m.target));
  client.on(castStarted, (m) => void starts.push(m));
  client.register(
    enterWorld,
    resumeWorld,
    selectTarget,
    clearTarget,
    cycleTarget,
    basicAttack,
    castAt,
    castSkill,
    moveInput,
  );
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  clients.push(client);
  enter(client);
  client.flush();
  await ticksUntil(() => entered !== undefined, 'entered');
  return {
    client,
    entity: entered!.entity,
    resume: entered!.resumeToken,
    cookie,
    heard,
    hits,
    starts,
  };
}
const clients: GameClient[] = [];

const hp = (e: EntityId) => fight.health(e)!.hp;
const where = (e: EntityId) => {
  const p = worldApi.position(e)!;
  return { x: Math.round(p.x), y: Math.round(p.y) };
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A real tick: the interest index learns where things are, and targeting checks. */
const tick = () => ts.server.runTick();
const ticksUntil = (cond: () => boolean, what: string) =>
  until(
    () => {
      tick();
      return cond();
    },
    3000,
    what,
  );
/** Real ticks for `ms` of wall-clock time, so every attack time in it gets its turn. */
async function ticksFor(ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    tick();
    await pause(10);
  }
}
/** A basic attack once the last swing's wait is over (combat runs on the wall clock). */
async function swing(me: EntityId, options: { facing?: number } = {}) {
  const end = Date.now() + 2000;
  for (;;) {
    const result = fight.basicAttack(me, options);
    if (result.ok || result.reason !== 'cooldown' || Date.now() > end) return result;
    await pause(5);
  }
}
/** A skill cast once nothing holds it (a cooldown, a cast still running). */
async function cast(id: number, skillId: number, options: Parameters<SkillsApi['cast']>[2] = {}) {
  const end = Date.now() + 3000;
  for (;;) {
    tick();
    const result = await skillsApi.cast(id, skillId, options);
    const waits = !result.ok && (result.reason === 'cooldown' || result.reason === 'busy');
    if (!waits || Date.now() > end) return result;
    await pause(10);
  }
}

/** Walking input as the movement client sends it: every command not acked yet, again. */
function walker(client: GameClient) {
  const sent: MoveCommand[] = [];
  let seq = 0;
  return {
    /** One 50 ms frame walking along (x, y), sent with every earlier command. */
    step(x: number, y: number): void {
      sent.push({
        seq: ++seq,
        moveX: x,
        moveY: y,
        dtMs: 50,
        facing: x < 0 ? 1 : 3,
        actions: 0,
        jump: 0,
        up: 0,
        down: 0,
      });
      this.resend();
    },
    /** The commands sent before, again (a lost ack): applied once already. */
    resend(): void {
      client.send(moveInput, { ack: 0, commands: sent.slice(-30) });
      client.flush();
    },
  };
}

describe('targeting (B5.5)', () => {
  beforeEach(async () => {
    await start();
  });

  it('selects a tapped target, switches to another, and a tap on empty ground clears it', async () => {
    const { entity: me } = await player('ana@example.com');
    const a = dummy(140, 100);
    const b = dummy(100, 160);
    tick();
    expect(api.select(me, a)).toEqual({ ok: true });
    expect(api.selection(me)).toMatchObject({ target: a, relation: 'enemy', attacking: true });
    expect(api.select(me, b)).toEqual({ ok: true });
    expect(api.selected(me)).toBe(b);
    // A tap where there is no target clears it (owner, 14 November: "just tap where there is
    // no target to cancel current, like the ground"); a game can switch that off.
    api.tap(me, 0);
    expect(api.selected(me)).toBeUndefined();
    api.select(me, b);
    await ts.server.settings.set('targeting', { tapGroundClears: false });
    api.tap(me, 0);
    expect(api.selected(me)).toBe(b);
    api.select(me, a);
    api.clear(me);
    expect(api.selected(me)).toBeUndefined();
  });

  it('says whether the target panel shows: off unless the game switches it on (owner, 14 November)', async () => {
    const { entity: me } = await player('ana@example.com');
    const a = dummy(140, 100);
    tick();
    api.select(me, a);
    expect(api.view(me)).toMatchObject({ target: a, panel: false });
    expect(api.view(9_999_999)).toMatchObject({ target: 0, panel: false });
    await ts.server.settings.set('targeting', { targetPanel: true });
    expect(api.view(me)).toMatchObject({ target: a, panel: true });
  });

  it('tells a player who holds a target when the panel is switched in the editor', async () => {
    const { entity: me, heard } = await join('ana@example.com');
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    const a = dummy(130, 100);
    tick();
    api.select(me, a);
    await ticksUntil(() => heard.at(-1)?.target === a, 'chosen');
    expect(heard.at(-1)?.panel).toBe(false);
    const told = heard.length;
    await ts.server.settings.set('targeting', { targetPanel: true });
    await ticksUntil(() => heard.length > told && heard.at(-1)?.panel === true, 'panel on');
    expect(heard.at(-1)).toMatchObject({ target: a, panel: true });
    await ts.server.settings.set('targeting', { targetPanel: false });
    await ticksUntil(() => heard.at(-1)?.panel === false, 'panel off');
    expect(heard.at(-1)).toMatchObject({ target: a, panel: false });
  });

  it('refuses what is not there, on another map, dead, hidden or too far, and keeps the old target', async () => {
    const { entity: me } = await player('ana@example.com');
    const kept = dummy(130, 100);
    const dead = dummy(160, 100, 5);
    const far = dummy(100, 700);
    const hidden = dummy(100, 140);
    const elsewhere = worldApi.spawn(field(2), { x: 100, y: 100 });
    fight.add(elsewhere, { kind: 'monster', maxHp: 10 });
    fight.damage(dead, 50);
    const friend = await player('bowen@example.com', 100, 160);
    const blinking = dummy(70, 100);
    // A real tick first: statuses run on tick time.
    tick();
    statuses.apply(hidden, 'dark_sight');
    statuses.apply(friend.entity, 'dark_sight');
    api.select(me, kept);
    expect(api.select(me, 999_999)).toEqual({
      ok: false,
      messageKey: 'targeting.error.not_found',
    });
    expect(api.select(me, elsewhere)).toMatchObject({ messageKey: 'targeting.error.not_found' });
    expect(api.select(me, dead)).toMatchObject({ messageKey: 'targeting.error.dead' });
    expect(api.select(me, far)).toMatchObject({ messageKey: 'targeting.error.far' });
    // A stealthed enemy is not there for its enemies (Review D36), as for attacks.
    expect(api.select(me, hidden)).toMatchObject({ messageKey: 'targeting.error.not_found' });
    expect(api.selected(me)).toBe(kept);
    // A stealthed friend still is (a heal can find it), and so is one that cannot be hit.
    expect(api.select(me, friend.entity)).toEqual({ ok: true });
    tick();
    expect(api.selected(me)).toBe(friend.entity);
    fight.blink(blinking, 5000);
    expect(api.select(me, blinking)).toEqual({ ok: true });
    tick();
    expect(api.selected(me)).toBe(blinking);
    // An NPC is selectable (yellow, for its panel), never attacked.
    const npc = dummy(80, 100, 50, 'npc');
    tick();
    expect(api.select(me, npc)).toEqual({ ok: true });
    expect(api.selection(me)).toMatchObject({ relation: 'neutral', attacking: false });
    await ticksFor(300);
    for (let i = 0; i < 3; i++)
      expect(await swing(me, { facing: LEFT })).toMatchObject({ ok: true });
    expect(hp(npc)).toBe(50);
  });

  it('cycles through nearby enemies, nearest first, and back, without starting an attack', async () => {
    const { entity: me } = await player('ana@example.com');
    const near = dummy(130, 100);
    const mid = dummy(100, 170);
    const farther = dummy(300, 100);
    dummy(100, 900); // beyond the range: never in the cycle
    const friend = await player('bowen@example.com', 90, 120);
    tick();
    const order = () => {
      api.cycle(me);
      return api.selected(me);
    };
    expect([order(), order(), order(), order()]).toEqual([near, mid, farther, near]);
    expect(api.attacking(me)).toBe(false);
    api.cycle(me, true);
    expect(api.selected(me)).toBe(farther);
    expect(api.selected(me)).not.toBe(friend.entity);
    // At most `cycleCount` of them, nearest first.
    await ts.server.settings.set('targeting', { cycleCount: 2 });
    api.clear(me);
    expect([order(), order(), order()]).toEqual([near, mid, near]);
    // Nothing near: refused, the target stays.
    await ts.server.settings.set('targeting', { range: 10 });
    expect(api.cycle(me)).toMatchObject({ messageKey: 'targeting.error.none_near' });
    expect(api.selected(me)).toBe(near);
  });

  it('the cycle key landing on the enemy being hit keeps hitting it', async () => {
    const { entity: me } = await player('ana@example.com');
    const only = dummy(130, 100, 1000);
    tick();
    api.select(me, only);
    await ticksUntil(() => hp(only) < 1000, 'a first swing');
    expect(api.cycle(me)).toEqual({ ok: true });
    expect(api.selection(me)).toMatchObject({ target: only, attacking: true });
    const after = hp(only);
    await ticksUntil(() => hp(only) < after, 'more swings');
  });

  it('a tapped enemy is hit on the attack time until it dies; the target is then lost (owner: combat-targeting-input)', async () => {
    const { entity: me } = await player('ana@example.com');
    const target = dummy(130, 100, 40);
    const other = dummy(100, 125, 40);
    tick();
    api.select(me, target);
    const before = where(me);
    // Ticks as fast as they can, the clock moving 10 ms between them and never inside one,
    // so each hit's time is the time combat swung (not read a moment later on a slow run).
    let clock = Date.now();
    const frozen = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      await until(
        () => {
          clock += 10;
          tick();
          return fight.health(target)!.dead;
        },
        3000,
        'the target dies',
      );
    } finally {
      frozen.mockRestore();
    }
    // Four swings of 10, each on combat's attack time (100 ms); the nearer one was never hit.
    const swings = damaged.filter((d) => d.target === target).map((d) => d.at);
    expect(swings).toHaveLength(4);
    for (let i = 1; i < swings.length; i++) {
      expect(swings[i]! - swings[i - 1]!).toBeGreaterThanOrEqual(100);
    }
    expect(hp(other)).toBe(40);
    expect(api.selected(me)).toBeUndefined();
    expect(api.attacking(me)).toBe(false);
    // The player did all the walking: none.
    expect(where(me)).toEqual(before);
    // Nothing else is hit once it died.
    await ticksFor(400);
    expect(hp(other)).toBe(40);
  });

  it('walking to a chosen enemy keeps the attack; walking away stops it and keeps the target (real movement input)', async () => {
    const { client, entity: me, heard } = await join('ana@example.com');
    const target = dummy(220, 100, 1000);
    tick();
    client.send(selectTarget, { entity: target });
    client.flush();
    await ticksUntil(() => heard.at(-1)?.attacking === true, 'attacking');
    // Out of reach (48 px and its size): nothing swings, nobody walks for the player.
    await ticksFor(300);
    expect([hp(target), where(me)]).toEqual([1000, { x: 100, y: 100 }]);
    // The player walks to it, 7.5 px a frame, each frame sent with the earlier ones.
    const walk = walker(client);
    for (let i = 0; i < 9; i++) {
      walk.step(1, 0);
      await pause(20);
      tick();
    }
    await ticksUntil(() => hp(target) < 1000, 'a swing once there');
    expect(api.selection(me)).toMatchObject({ target, attacking: true });
    // Stood still, the old commands come again (no ack yet): they are not walking.
    const there = where(me);
    for (let i = 0; i < 4; i++) {
      walk.resend();
      await pause(20);
      tick();
    }
    expect(where(me)).toEqual(there);
    const now = hp(target);
    await ticksUntil(() => hp(target) < now, 'still swinging');
    expect(api.attacking(me)).toBe(true);
    // Two frames away from it: the attack stops, the target stays, the client is told.
    walk.step(-1, 0);
    walk.step(-1, 0);
    await ticksUntil(() => !api.attacking(me), 'the attack stops');
    expect(api.selected(me)).toBe(target);
    await ticksUntil(() => heard.at(-1)?.attacking === false, 'told');
    expect(heard.at(-1)).toMatchObject({ target, attacking: false });
    const left = hp(target);
    await ticksFor(300);
    expect(hp(target)).toBe(left);
  });

  it('an enemy out of reach is waited for, never walked to, and nothing else is hit meanwhile', async () => {
    const { entity: me } = await player('ana@example.com');
    const near = dummy(130, 100, 1000);
    const away = dummy(250, 100, 1000);
    tick();
    api.select(me, away);
    const at = where(me);
    await ticksFor(400);
    // The one in reach is never the server's to hit: only the chosen one is.
    expect([hp(away), hp(near), where(me), api.attacking(me)]).toEqual([1000, 1000, at, true]);
    // It comes into reach: the swings start.
    worldApi.moveTo(away, field(), { x: 100, y: 140 });
    await ticksUntil(() => hp(away) < 1000, 'a swing once in reach');
    expect(hp(near)).toBe(1000);
  });

  it('a running cast holds the swings; they go on after it', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [10]);
    const target = dummy(130, 100, 1000);
    tick();
    api.select(me, target);
    await ticksUntil(() => hp(target) < 1000, 'a first swing');
    expect(await skillsApi.cast(id, 10)).toEqual({ ok: true });
    const held = hp(target);
    await ticksFor(250);
    expect(hp(target)).toBe(held);
    await ticksUntil(() => hp(target) < held, 'swings after the cast');
    expect(api.attacking(me)).toBe(true);
  });

  it('drops a target that dies, leaves the map, hides, goes past the leash or changes sides', async () => {
    const { entity: me, heard } = await join('ana@example.com');
    await ts.server.settings.set('targeting', { range: 100, attackOnSelect: false });
    // Its client is told it has no target now, and why.
    const told = (key: string) =>
      ticksUntil(() => heard.at(-1)?.target === 0 && heard.at(-1)?.messageKey === key, key);

    const dies = dummy(130, 100, 10);
    tick();
    api.select(me, dies);
    fight.damage(dies, 50);
    expect(api.selected(me)).toBeUndefined();
    await told('targeting.lost.dead');

    const leaves = dummy(130, 100);
    tick();
    api.select(me, leaves);
    worldApi.moveTo(leaves, field(2), { x: 100, y: 100 });
    tick();
    expect(api.selected(me)).toBeUndefined();
    await told('targeting.lost.left');

    const hides = dummy(130, 100);
    tick();
    api.select(me, hides);
    statuses.apply(hides, 'dark_sight');
    tick();
    expect(api.selected(me)).toBeUndefined();
    await told('targeting.lost.hidden');

    // The leash is twice the range (design 8.3): 200 px here, plus its size.
    const runs = dummy(190, 100);
    tick();
    api.select(me, runs);
    worldApi.moveTo(runs, field(), { x: 300, y: 100 });
    tick();
    expect(api.selected(me)).toBe(runs);
    worldApi.moveTo(runs, field(), { x: 320, y: 100 });
    tick();
    expect(api.selected(me)).toBeUndefined();
    await told('targeting.lost.far');

    // PvP rules change (here a provider makes it a friend): the target is dropped.
    const turns = dummy(130, 100);
    tick();
    api.select(me, turns);
    const stop = chars.relations.register('probe', (_a, b) =>
      b.id === turns ? 'friendly' : undefined,
    );
    tick();
    stop();
    expect(api.selected(me)).toBeUndefined();
    await told('targeting.lost.relation');

    // Gone from combat (a despawn): dropped too.
    const despawns = dummy(130, 100);
    tick();
    api.select(me, despawns);
    fight.remove(despawns);
    tick();
    expect(api.selected(me)).toBeUndefined();
    await told('targeting.lost.gone');

    // The player goes to another map: its own target goes, quietly.
    const stays = dummy(130, 100);
    tick();
    api.select(me, stays);
    await ticksUntil(() => heard.at(-1)?.target === stays, 'chosen');
    worldApi.moveTo(me, field(2), { x: 100, y: 100 });
    tick();
    expect(api.selected(me)).toBeUndefined();
    await told('');
    worldApi.moveTo(me, field(), { x: 100, y: 100 });
    tick();

    // The player dies: its own target goes, quietly.
    const kept = dummy(130, 100);
    tick();
    expect(api.select(me, kept)).toEqual({ ok: true });
    await ticksUntil(() => heard.at(-1)?.target === kept, 'chosen again');
    fight.damage(me, 1000);
    expect(api.selected(me)).toBeUndefined();
    await told('');
  });

  it('a character that drops in a fight stays in the world with its target, and its new connection is told', async () => {
    const first = await join('ana@example.com');
    const chosen = dummy(130, 100);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    first.client.send(selectTarget, { entity: chosen });
    first.client.flush();
    await ticksUntil(() => first.heard.length > 0, 'chosen');
    // In a fight, a dropped character stays in the world for the combat logout (B3.10b).
    expect(fight.basicAttack(first.entity, { facing: RIGHT })).toMatchObject({ ok: true });
    first.client.close();
    await ticksUntil(
      () => !ctx.connections.list().some((c) => c.view?.entity === first.entity),
      'the drop is seen',
    );
    expect(api.selected(first.entity)).toBe(chosen);
    const again = await connect(first.cookie, (c) => c.send(resumeWorld, { token: first.resume }));
    expect(again.entity).toBe(first.entity);
    await ticksUntil(() => again.heard.length > 0, 'told again');
    expect(again.heard[0]).toMatchObject({ target: chosen, relation: 1, messageKey: '' });
  });

  it('basic attacks go to the chosen target before a nearer one in the same swing, and turn to it', async () => {
    const { entity: me } = await player('ana@example.com');
    // Both in one arc to the right; one target a swing.
    const chosen = dummy(140, 100);
    const nearer = dummy(130, 104);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    api.select(me, chosen);
    // The client faces down; the swing turns to the target and hits it, not the nearer one.
    expect(fight.basicAttack(me, { facing: DOWN })).toMatchObject({
      ok: true,
      hits: [{ target: chosen, amount: 10 }],
    });
    expect([hp(chosen), hp(nearer)]).toEqual([90, 100]);
  });

  it('with nothing chosen, attacks take the nearest enemy ahead first, else the nearest anywhere, and keep it as the target; with no enemy in reach they are refused', async () => {
    const { entity: me } = await player('ana@example.com');
    const behind = dummy(125, 100);
    const ahead = dummy(60, 100);
    tick();
    // Facing left: the one ahead, though the one behind is nearer; it becomes the target
    // (without a keep-hitting attack: only the player's own tap or key starts that).
    expect(fight.basicAttack(me, { facing: LEFT })).toMatchObject({
      hits: [{ target: ahead }],
    });
    expect(api.selection(me)).toMatchObject({ target: ahead, relation: 'enemy', attacking: false });
    // Facing right with only enemies behind: the nearest anywhere.
    fight.remove(ahead);
    const alsoBehind = dummy(130, 112);
    tick();
    expect(await swing(me, { facing: LEFT })).toMatchObject({ hits: [{ target: behind }] });
    expect(api.selected(me)).toBe(behind);
    expect(hp(alsoBehind)).toBe(100);
    // Nobody in reach: refused, before any cost.
    worldApi.moveTo(behind, field(), { x: 300, y: 100 });
    worldApi.moveTo(alsoBehind, field(), { x: 300, y: 160 });
    tick();
    expect(await swing(me, { facing: LEFT })).toEqual({ ok: false, reason: 'too_far' });
    api.clear(me);
    expect(await swing(me, { facing: LEFT })).toEqual({ ok: false, reason: 'no_target' });
    // Auto-target off: nothing is picked, though an enemy is in reach behind.
    worldApi.moveTo(behind, field(), { x: 125, y: 100 });
    tick();
    await ts.server.settings.set('targeting', { autoTarget: false });
    expect(await swing(me, { facing: LEFT })).toEqual({ ok: false, reason: 'no_target' });
    expect(api.selected(me)).toBeUndefined();
    // Require-target off: today's swing along the facing.
    await ts.server.settings.set('targeting', { autoTarget: false, requireTarget: false });
    expect(await swing(me, { facing: LEFT })).toEqual({ ok: true, hits: [] });
  });

  it('checks the chosen target again on every action: out of reach, the nearest valid one is hit, or the swing misses', async () => {
    const { entity: me } = await player('ana@example.com');
    const chosen = dummy(200, 100);
    const near = dummy(130, 100);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    api.select(me, chosen);
    // The chosen one is beyond the swing's reach: the nearest valid enemy instead.
    expect(fight.basicAttack(me, { facing: LEFT })).toMatchObject({ hits: [{ target: near }] });
    // The enemy picked is the target from now on (B5.5b); the old choice is chosen again.
    expect(api.selected(me)).toBe(near);
    api.select(me, chosen);
    // Without auto-target the chosen one is out of reach and nothing else is picked: refused.
    await ts.server.settings.set('targeting', { autoTarget: false });
    expect(await swing(me, { facing: LEFT })).toEqual({ ok: false, reason: 'too_far' });
    // With require-target off the swing goes along the facing and misses.
    await ts.server.settings.set('targeting', { autoTarget: false, requireTarget: false });
    expect(await swing(me, { facing: LEFT })).toEqual({ ok: true, hits: [] });
    expect([hp(chosen), hp(near)]).toEqual([100, 90]);
  });

  it('a monster is never aimed by targeting: it swings the way it faces', async () => {
    const monster = dummy(200, 100);
    const { entity: player1 } = await player('ana@example.com', 230, 100);
    tick();
    expect(fight.basicAttack(monster, { facing: LEFT })).toEqual({ ok: true, hits: [] });
    expect(hp(player1)).toBe(100);
  });

  it('skills go to the chosen target; heals go to the chosen friend, else the caster', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [1, 2]);
    const chosen = dummy(100, 180);
    const nearer = dummy(150, 100);
    const friend = await player('bowen@example.com', 140, 100);
    const partner = await player('cyrus@example.com', 100, 200);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    // The thrust faces right (towards the nearer one) but goes to the chosen one below.
    api.select(me, chosen);
    expect(await cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect([hp(chosen), hp(nearer)]).toEqual([90, 100]);
    // The heal goes to the chosen friend, though another friend is nearer.
    for (const e of [me, friend.entity, partner.entity]) fight.damage(e, 50);
    api.select(me, partner.entity);
    expect(await cast(id, 2)).toEqual({ ok: true });
    expect([hp(friend.entity), hp(partner.entity), hp(me)]).toEqual([50, 70, 50]);
    // Nothing chosen: the caster (owner: a buff or heal targets self unless an ally is
    // selected), though both friends are nearer than nothing.
    api.clear(me);
    expect(await cast(id, 2)).toEqual({ ok: true });
    expect([hp(friend.entity), hp(partner.entity), hp(me)]).toEqual([50, 70, 70]);
  });

  it('a chain starts from the chosen target, not the nearer one in the same thrust', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [11]);
    const nearer = dummy(100, 140);
    const chosen = dummy(100, 180);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    api.select(me, chosen);
    // The first hit is whole, the jump half: the chosen one takes the whole hit.
    expect(await cast(id, 11, { facing: DOWN })).toEqual({ ok: true });
    expect([hp(chosen), hp(nearer)]).toEqual([90, 95]);
  });

  it('a blink behind the target goes behind the chosen one; an arrow flies to it; a dash goes where the player faces', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [7, 8, 9]);
    const nearer = dummy(140, 100, 1000);
    const chosen = dummy(100, 200, 1000);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    api.select(me, chosen);
    // The arrow is cast facing right (the nearer one) and flies down to the chosen one.
    expect(await cast(id, 9, { facing: RIGHT })).toEqual({ ok: true });
    await ticksUntil(() => hp(chosen) < 1000, 'the arrow hits the chosen one');
    expect(hp(nearer)).toBe(1000);
    // Behind the chosen one, as seen from the caster, not the nearer one.
    expect(await cast(id, 8)).toEqual({ ok: true });
    expect(where(me).x).toBe(100);
    expect(where(me).y).toBeGreaterThan(200);
    // A dash away from an enemy right behind goes the way the player faces, not into it.
    api.clear(me);
    worldApi.moveTo(me, field(), { x: 300, y: 300 });
    const behind = dummy(240, 300, 1000);
    tick();
    expect(await cast(id, 7, { facing: RIGHT })).toEqual({ ok: true });
    expect(where(me)).toEqual({ x: 360, y: 300 });
    expect(hp(behind)).toBe(1000);
  });

  it('a teleport goes to a picked ground spot, at most its distance away; a ground zone is placed there, not on an enemy auto-target would pick', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [1, 3, 4, 5]);
    tick();
    expect(await cast(id, 3, { at: { x: 160, y: 100 } })).toEqual({ ok: true });
    expect(where(me)).toEqual({ x: 160, y: 100 });
    // Farther than its 100 px: as far as it may go along the same line.
    expect(await cast(id, 3, { at: { x: 160, y: 500 } })).toEqual({ ok: true });
    expect(where(me)).toEqual({ x: 160, y: 200 });
    // The zone on a picked spot behind the caster; an enemy ahead (where the caster faces,
    // which auto-target would pick) does not burn.
    const spot = dummy(160, 100);
    const ahead = dummy(160, 260);
    tick();
    expect(await cast(id, 4, { at: { x: 160, y: 100 } })).toEqual({ ok: true });
    await ticksUntil(() => hp(spot) < 100, 'the zone burns the spot');
    await ticksFor(200);
    expect(hp(ahead)).toBe(100);
    // Any other skill faces the spot: the thrust goes left, to the enemy there.
    const left = dummy(100, 200);
    tick();
    expect(await cast(id, 1, { at: { x: 0, y: 200 } })).toEqual({ ok: true });
    expect([hp(left), hp(ahead)]).toEqual([90, 100]);
    // Walked back in the windup: still at most 100 px from where the caster stands then.
    expect(await cast(id, 5, { at: { x: 260, y: 200 } })).toEqual({ ok: true });
    worldApi.moveTo(me, field(), { x: 100, y: 200 });
    await ticksUntil(() => where(me).x !== 100, 'the blink');
    expect(where(me)).toEqual({ x: 200, y: 200 });
  });

  it('a healing field with nobody else near goes on the caster and heals whoever comes', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [6]);
    const friend = await player('bowen@example.com', 600, 600);
    fight.damage(friend.entity, 50);
    tick();
    expect(await cast(id, 6)).toEqual({ ok: true });
    worldApi.moveTo(friend.entity, field(), { x: 110, y: 100 });
    await ticksUntil(() => hp(friend.entity) >= 60, 'two heals from the field');
    expect(where(me)).toEqual({ x: 100, y: 100 });
  });

  it('a client selects, cycles and clears with messages, hears its target, and its attack goes to it', async () => {
    const near = dummy(130, 100, 1000);
    const chosen = dummy(100, 135, 100);
    // (Empty ground clears by default; here the game keeps the target on it, the switch off.)
    await ts.server.settings.set('targeting', { attackOnSelect: false, tapGroundClears: false });
    const { client, entity: me, heard, hits, starts } = await join('ana@example.com', [3, 9]);
    const answer = async (n: number) => {
      client.flush();
      await ticksUntil(() => heard.length >= n, `answer ${n}`);
    };
    client.send(selectTarget, { entity: chosen });
    await answer(1);
    expect(heard[0]).toMatchObject({
      target: chosen,
      relation: 1,
      color: 0xe5484d,
      radius: 12,
      attacking: false,
      hp: 100,
      maxHp: 100,
      messageKey: '',
    });
    // A made-up id: refused, the target stays.
    client.send(selectTarget, { entity: 987_654 });
    await answer(2);
    expect(heard[1]).toMatchObject({ target: chosen, messageKey: 'targeting.error.not_found' });
    expect(api.selected(me)).toBe(chosen);
    // Empty ground with the switch off: answered, the target stays.
    client.send(selectTarget, { entity: 0 });
    await answer(3);
    expect(heard[2]).toMatchObject({ target: chosen, messageKey: '' });
    // The attack faces right, towards the nearer one, and hits the chosen one.
    client.send(basicAttack, { tick: 0, facing: 3 });
    client.flush();
    await ticksUntil(() => hits.length > 0, 'a hit');
    expect(hits).toEqual([chosen]);
    expect(hp(near)).toBe(1000);
    client.send(cycleTarget, { back: false });
    await answer(4);
    expect(heard[3]).toMatchObject({ target: near });
    client.send(clearTarget, undefined);
    await answer(5);
    expect(heard[4]).toMatchObject({ target: 0, relation: 0 });

    // Chosen with a tap, the enemy is hit, and the condition says so.
    await ts.server.settings.set('targeting', { attackOnSelect: true });
    await ts.server.settings.set('combat', { ...NO_REACTIONS, earlyAttackFlag: 3 });
    const early = () => flags.filter((f) => f.kind === 'combat.early-attacks').length;
    client.send(selectTarget, { entity: near });
    await answer(6);
    expect(heard[5]).toMatchObject({ target: near, attacking: true });
    expect(ctx.conditions.evaluate({ condition: 'targeting.attacking', params: {} }, me)).toBe(
      true,
    );
    // A client attack sent while the server's own swing holds the turn is not early
    // (B3.1b would flag a streak of three).
    for (let i = 0; i < 6; i++) {
      const n = hits.length;
      await ticksUntil(() => hits.length > n, `server swing ${i}`);
      client.send(basicAttack, { tick: 0, facing: 3 });
      client.flush();
      await pause(20);
      tick();
    }
    expect(early()).toBe(0);
    // Chosen out of reach, the server never swings: the same streak is flagged.
    const away = dummy(300, 100, 100);
    tick();
    client.send(selectTarget, { entity: away });
    await answer(7);
    expect(heard[6]).toMatchObject({ target: away, attacking: true });
    // The last swing's wait over, a burst: one lands, the rest are early.
    await ticksFor(150);
    for (let i = 0; i < 6; i++) client.send(basicAttack, { tick: 0, facing: 1 });
    client.flush();
    await ticksUntil(() => early() > 0, 'the early attacks flagged');

    // The swings above picked other targets (the nearest in reach is kept, B5.5b): choose
    // the one on the right again.
    api.select(me, away);
    // An arrow sent facing down goes to the chosen one on the right, and the players near
    // are told it faces there (they draw the cast that way).
    client.send(castSkill, { skill: 9, tick: 0, facing: 2 });
    client.flush();
    await ticksUntil(() => starts.some((m) => m.skill === 9), 'the cast start');
    const start = starts.find((m) => m.skill === 9)!;
    expect(start.aimed).toBe(true);
    expect(start.facing).toBeCloseTo(0, 3);

    // skills.cast-at: the blink lands on the spot sent (x along, y down).
    client.send(castAt, { skill: 3, tick: 0, x: 100, y: 160 });
    client.flush();
    await ticksUntil(() => where(me).y === 160, 'the blink to the spot');
    expect(where(me)).toEqual({ x: 100, y: 160 });
  });
});

describe('with targeting disabled (the done-when: attacks fall back to facing)', () => {
  beforeEach(async () => {
    await start([statusEffects, skills]);
  });

  it('basic attacks and skills go along the facing; nothing aims them', async () => {
    expect(ctx.modules.has('targeting')).toBe(false);
    expect(fight.aims.active).toBe(false);
    const { id, entity: me } = await player('ana@example.com', 100, 100, [1, 2, 4]);
    const right = dummy(135, 100);
    const below = dummy(100, 125);
    const friend = await player('bowen@example.com', 100, 60);
    tick();
    // Facing right: the one on the right, though the one below is nearer.
    expect(fight.basicAttack(me, { facing: RIGHT })).toMatchObject({ hits: [{ target: right }] });
    expect(await swing(me, { facing: DOWN })).toMatchObject({ hits: [{ target: below }] });
    // Facing left, where nobody stands: the swing misses.
    expect(await swing(me, { facing: LEFT })).toEqual({ ok: true, hits: [] });
    expect([hp(right), hp(below)]).toEqual([90, 90]);
    // A skill faces the way it is cast.
    expect(await cast(id, 1, { facing: DOWN })).toEqual({ ok: true });
    expect([hp(right), hp(below)]).toEqual([90, 80]);
    // A heal goes to the nearest friend in its shape (never the caster: nothing aims it).
    fight.damage(me, 50);
    fight.damage(friend.entity, 50);
    expect(await cast(id, 2)).toEqual({ ok: true });
    expect([hp(friend.entity), hp(me)]).toEqual([70, 50]);
    // A ground zone with no picked spot: its offset ahead of the caster (design 8.3).
    const ahead = dummy(100, 220);
    tick();
    expect(await cast(id, 4, { facing: DOWN })).toEqual({ ok: true });
    await ticksUntil(() => hp(ahead) < 100, 'the zone ahead burns');
    expect(hp(right)).toBe(90);
  });

  it('a client attack goes along the facing it sends', async () => {
    const { client, entity: me, hits } = await join('ana@example.com');
    const right = dummy(135, 100);
    const below = dummy(100, 125);
    tick();
    expect(where(me)).toEqual({ x: 100, y: 100 });
    client.send(basicAttack, { tick: 0, facing: 3 });
    client.flush();
    await ticksUntil(() => hits.length > 0, 'a hit');
    expect(hits).toEqual([right]);
    expect(hp(below)).toBe(100);
  });
});

describe('targeting rules (B5.5b)', () => {
  beforeEach(async () => {
    await start();
  });

  const mp = (id: number) => chars.stats.resource(id, 'mp').value;

  it('the enemy a swing or a cast picks becomes the target, and no keep-hitting starts; auto-target off picks nothing', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [1]);
    const near = dummy(130, 100, 1000);
    tick();
    expect(await cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(api.selection(me)).toMatchObject({ target: near, relation: 'enemy', attacking: false });
    // The ring colour a client draws is the enemy colour.
    expect(api.view(me)).toMatchObject({ target: near, relation: 1, attacking: false });
    // Keeps what the player chose while it is valid and in reach.
    api.clear(me);
    const other = dummy(100, 140, 1000);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    api.select(me, other);
    expect(fight.basicAttack(me, { facing: RIGHT })).toMatchObject({ hits: [{ target: other }] });
    expect(api.selected(me)).toBe(other);
    // Auto-target off: nothing is picked or kept.
    api.clear(me);
    await ts.server.settings.set('targeting', { autoTarget: false });
    expect(await swing(me, { facing: RIGHT })).toEqual({ ok: false, reason: 'no_target' });
    expect(api.selected(me)).toBeUndefined();
  });

  it('with no target a basic attack and a cast are refused before any cost, and the refusal costs no cooldown', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [14]);
    tick();
    expect(fight.basicAttack(me, { facing: RIGHT })).toEqual({ ok: false, reason: 'no_target' });
    expect(await skillsApi.cast(id, 14, { facing: RIGHT })).toEqual({
      ok: false,
      reason: 'no_target',
    });
    expect(mp(id)).toBe(50);
    // An enemy arrives: both go off at once (no cooldown was started by the refusals).
    const enemy = dummy(130, 100, 1000);
    tick();
    expect(fight.basicAttack(me, { facing: RIGHT })).toMatchObject({ ok: true });
    expect(await skillsApi.cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    expect(mp(id)).toBe(40);
    expect(hp(enemy)).toBeLessThan(1000);
  });

  it('a chosen target out of reach, with nothing else in reach, is told as too far, not as no target', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [14]);
    const far = dummy(260, 100);
    tick();
    await ts.server.settings.set('targeting', { attackOnSelect: false });
    api.select(me, far);
    expect(fight.basicAttack(me, { facing: RIGHT })).toEqual({ ok: false, reason: 'too_far' });
    expect(await skillsApi.cast(id, 14, { facing: RIGHT })).toEqual({ ok: false, reason: 'far' });
    expect(mp(id)).toBe(50);
    expect(hp(far)).toBe(100);
  });

  it('needs_target off on a skill, or require-target off, keeps the swing along the facing', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [1, 3, 4, 7, 13]);
    tick();
    expect(await skillsApi.cast(id, 13, { facing: RIGHT })).toEqual({ ok: true });
    // Self, ground (a zone) and dash skills need no target by default.
    expect(await cast(id, 3, { facing: RIGHT })).toEqual({ ok: true });
    expect(await cast(id, 4, { facing: RIGHT })).toEqual({ ok: true });
    expect(await cast(id, 7, { facing: RIGHT })).toEqual({ ok: true });
    // The thrust of an enemy skill needs one, until the game says otherwise.
    expect(await cast(id, 1, { facing: RIGHT })).toEqual({ ok: false, reason: 'no_target' });
    await ts.server.settings.set('targeting', { requireTarget: false });
    expect(await cast(id, 1, { facing: RIGHT })).toEqual({ ok: true });
    expect(fight.basicAttack(me, { facing: RIGHT })).toEqual({ ok: true, hits: [] });
  });

  it('a skill for one friend goes to the caster, to the selected friend in reach, and, when that friend is out of reach, drops the selection and goes to the caster', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [2]);
    const friend = await player('bowen@example.com', 130, 100);
    for (const e of [me, friend.entity]) fight.damage(e, 50);
    tick();
    // The friend is the nearest, but not selected: the caster.
    expect(await cast(id, 2)).toEqual({ ok: true });
    expect([hp(me), hp(friend.entity)]).toEqual([70, 50]);
    // Selected from the player menu: the ring is the friend colour, nothing starts hitting.
    expect(api.select(me, friend.entity)).toEqual({ ok: true });
    expect(api.view(me)).toMatchObject({ target: friend.entity, relation: 2, attacking: false });
    expect(api.view(me).color).toBe(0x46a758);
    expect(await cast(id, 2)).toEqual({ ok: true });
    expect([hp(me), hp(friend.entity)]).toEqual([70, 70]);
    // Out of the skill's reach: the selection is dropped (the ring goes) and the caster is
    // healed; the friend is not, and nothing is refused as too far.
    fight.damage(friend.entity, 20);
    worldApi.moveTo(friend.entity, field(), { x: 100, y: 400 });
    tick();
    expect(await cast(id, 2)).toEqual({ ok: true });
    expect([hp(me), hp(friend.entity)]).toEqual([90, 50]);
    expect(api.selection(me)).toBeUndefined();
    expect(api.view(me).target).toBe(0);
  });

  it('can_target_self off: a skill for one friend goes to the nearest friend in reach, and is refused, at no cost, with nobody', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [15]);
    const near = await player('bowen@example.com', 140, 100);
    const other = await player('cyrus@example.com', 100, 200);
    for (const e of [me, near.entity, other.entity]) fight.damage(e, 50);
    tick();
    // Nobody selected: the nearest friend, never the caster.
    expect(await cast(id, 15)).toEqual({ ok: true });
    expect([hp(me), hp(near.entity), hp(other.entity)]).toEqual([50, 70, 50]);
    // A selected friend in reach comes first.
    api.select(me, other.entity);
    expect(await cast(id, 15)).toEqual({ ok: true });
    expect([hp(near.entity), hp(other.entity)]).toEqual([70, 70]);
    // Nobody in reach: refused, and the caster is not healed.
    api.clear(me);
    worldApi.moveTo(near.entity, field(), { x: 600, y: 600 });
    worldApi.moveTo(other.entity, field(), { x: 600, y: 650 });
    tick();
    expect(await cast(id, 15)).toMatchObject({ ok: false, reason: 'no_friend' });
    expect(hp(me)).toBe(50);
  });

  it('a friend selected but out of the skill reach is dropped: the skill goes to the nearest friend it can hit, else is refused, and the ring is gone', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [15]);
    const near = await player('bowen@example.com', 140, 100);
    const far = await player('cyrus@example.com', 100, 400);
    for (const e of [me, near.entity, far.entity]) fight.damage(e, 50);
    tick();
    expect(api.select(me, far.entity)).toEqual({ ok: true });
    worldApi.moveTo(far.entity, field(), { x: 100, y: 900 });
    tick();
    expect(await cast(id, 15)).toEqual({ ok: true });
    expect([hp(me), hp(near.entity), hp(far.entity)]).toEqual([50, 70, 50]);
    expect(api.selection(me)).toBeUndefined();
    // With nobody else in reach it is refused, at no cost, and the selection is gone too.
    worldApi.moveTo(near.entity, field(), { x: 600, y: 600 });
    api.select(me, far.entity);
    tick();
    expect(await cast(id, 15)).toMatchObject({ ok: false, reason: 'no_friend' });
    expect(api.selection(me)).toBeUndefined();
  });

  it('a healing projectile goes to the friend it can hit, not along the facing, and is refused with nobody', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [16]);
    const near = await player('bowen@example.com', 200, 100);
    for (const e of [me, near.entity]) fight.damage(e, 50);
    tick();
    expect(await cast(id, 16, { facing: LEFT })).toEqual({ ok: true });
    await ticksUntil(() => hp(near.entity) === 70, 'the friend is healed');
    expect(hp(me)).toBe(50);
    worldApi.moveTo(near.entity, field(), { x: 900, y: 900 });
    tick();
    expect(await cast(id, 16, { facing: RIGHT })).toMatchObject({ ok: false, reason: 'no_friend' });
  });

  it('a skill for one friend with can_target_self on (the default) goes to the caster when nobody is selected', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [2]);
    const near = await player('bowen@example.com', 140, 100);
    for (const e of [me, near.entity]) fight.damage(e, 50);
    tick();
    expect(await cast(id, 2)).toEqual({ ok: true });
    expect([hp(me), hp(near.entity)]).toEqual([70, 50]);
  });

  it('a party skill reaches the caster and the party members within its distance, and nobody else', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [12]);
    const near = await player('bowen@example.com', 180, 100);
    const far = await player('cyrus@example.com', 100, 600);
    const stranger = await player('dara@example.com', 120, 100);
    for (const e of [me, near.entity, far.entity, stranger.entity]) fight.damage(e, 50);
    const group = chars.groups.register('party', {
      of: (c) =>
        [id, near.id, far.id].includes(c)
          ? { id: 'p1', members: [id, near.id, far.id] }
          : undefined,
    });
    tick();
    expect(await cast(id, 12)).toEqual({ ok: true });
    await ticksUntil(() => hp(near.entity) === 70, 'the near member is healed');
    expect([hp(me), hp(near.entity), hp(far.entity), hp(stranger.entity)]).toEqual([
      70, 70, 50, 50,
    ]);
    group();
    // No party: the caster only.
    fight.damage(me, 20);
    expect(await cast(id, 12)).toEqual({ ok: true });
    await ticksFor(150);
    expect([hp(me), hp(near.entity), hp(stranger.entity)]).toEqual([70, 70, 50]);
  });

  it('a party skill that spawns a zone still places it (on the caster): it heals again and again, not once', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [17]);
    const near = await player('bowen@example.com', 130, 100);
    const stranger = await player('dara@example.com', 135, 100);
    for (const e of [me, near.entity, stranger.entity]) fight.damage(e, 50);
    const group = chars.groups.register('party', {
      of: (c) => ([id, near.id].includes(c) ? { id: 'p1', members: [id, near.id] } : undefined),
    });
    tick();
    expect(await cast(id, 17, { facing: RIGHT })).toEqual({ ok: true });
    await ticksUntil(() => hp(near.entity) >= 60, 'two heals from the field');
    group();
  });

  it('auto-target off: a healing bolt still flies along the facing and heals the friend in its path', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [16]);
    const near = await player('bowen@example.com', 200, 100);
    for (const e of [me, near.entity]) fight.damage(e, 50);
    tick();
    await ts.server.settings.set('targeting', { autoTarget: false });
    expect(await cast(id, 16, { facing: RIGHT })).toEqual({ ok: true });
    await ticksUntil(() => hp(near.entity) === 70, 'the friend is healed');
    expect(hp(me)).toBe(50);
  });

  it('an enemy picked beyond targeting.range (within the skill reach) is selected, and nothing is told as too far', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [18]);
    const enemy = dummy(400, 100, 1000);
    tick();
    await ts.server.settings.set('targeting', { range: 200 });
    expect(await cast(id, 18, { facing: RIGHT })).toEqual({ ok: true });
    expect(api.selection(me)).toMatchObject({ target: enemy, relation: 'enemy' });
    expect(api.view(me)).toMatchObject({ target: enemy, relation: 1 });
  });

  it('a cast refused for its cost leaves the selection as it was', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [20, 14]);
    const friend = await player('bowen@example.com', 100, 400);
    const enemy = dummy(130, 100, 1000);
    tick();
    // A friend out of the heal's reach stays selected when the heal cannot be paid for.
    api.select(me, friend.entity);
    chars.stats.set(id, 'mp', 1);
    expect(await cast(id, 20)).toMatchObject({ ok: false });
    expect(api.selected(me)).toBe(friend.entity);
    // The enemy picked for an unpaid thrust does not become the target either.
    api.clear(me);
    expect(await cast(id, 14, { facing: RIGHT })).toMatchObject({ ok: false });
    expect(api.selected(me)).toBeUndefined();
    chars.stats.set(id, 'mp', 50);
    expect(await cast(id, 14, { facing: RIGHT })).toEqual({ ok: true });
    expect(api.selected(me)).toBe(enemy);
  });

  it('an instant party skill reaches at most max_targets: the caster and the nearest members', async () => {
    const { id, entity: me } = await player('ana@example.com', 100, 100, [19]);
    const near = await player('bowen@example.com', 130, 100);
    const next = await player('cyrus@example.com', 180, 100);
    for (const e of [me, near.entity, next.entity]) fight.damage(e, 50);
    const group = chars.groups.register('party', {
      of: (c) =>
        [id, near.id, next.id].includes(c)
          ? { id: 'p1', members: [id, near.id, next.id] }
          : undefined,
    });
    tick();
    expect(await cast(id, 19)).toEqual({ ok: true });
    await ticksUntil(() => hp(near.entity) === 70, 'the near member is healed');
    expect([hp(me), hp(near.entity), hp(next.entity)]).toEqual([70, 70, 50]);
    group();
  });
});
