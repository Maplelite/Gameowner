import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  coreEvents,
  defineModule,
  MapGrid,
  standardEvents,
  type ConnectionFlag,
  type ContentRow,
  type EntityId,
  type EntityKilled,
  type ModuleContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  resourceDefs,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import classes, { jobs } from '@mmorpg/module-classes';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld, type SessionsApi } from '@mmorpg/module-sessions';
import combat, {
  basicAttack,
  diedMessage,
  healthMessage,
  hitMessage,
  weaponTypes,
  type AttackSpec,
  type CombatApi,
} from '../src/index.js';
import { resetDatabase, withClient } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
const killed: EntityKilled[] = [];
const flags: ConnectionFlag[] = [];
const left: { characterId: number; reason: string }[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      sessions: '^0.1.0',
      movement: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.entityKilled, (e) => void killed.push(e));
    c.events.on(coreEvents.connectionFlagged, (f) => void flags.push(f));
    c.events.on(standardEvents.characterLeftWorld, (e) => void left.push(e));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    chars = c.modules.api<CharactersApi>('characters')!;
  },
});

const stat = (key: string, value: number) =>
  statDefs.schema.parse({ key, kind: 'base', default_value: value });
const weapon = (row: Partial<ContentRow<typeof weaponTypes>> & { key: string }) =>
  weaponTypes.schema.parse({ attack_ms: 100, mastery_percent: 100, ...row });

// Hit reactions (B5.1c) are off here; modules/combat/test/reactions.test.ts tests them.
const NO_REACTIONS = { knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

beforeEach(async () => {
  await resetDatabase();
  killed.length = 0;
  flags.length = 0;
  left.length = 0;
  ts = testServer([accounts, characters, classes, world, movement, sessions, combat, probe]);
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
  for (const s of [
    stat('str', 10),
    stat('dex', 5),
    stat('max_hp', 50),
    stat('defense', 0),
    stat('hp_regen', 4),
  ]) {
    await c.saveDraft(statDefs, s, a);
  }
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp', regen_stat: 'hp_regen' }),
    a,
  );
  // The beginner's class stats, for `primary` and `secondary` (Review D16).
  await c.saveDraft(
    jobs,
    jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'str', secondary_stat: 'dex' }),
    a,
  );
  // Bare hands from Appendix A.3: (10 * 1.4 + 5) * 15 / 100 = 2.85, so 3 a hit.
  await c.saveDraft(
    weaponTypes,
    weapon({
      key: 'bare_hands',
      hands: 0,
      damage_max: '(a.stat(str) * 1.4 + a.stat(dex)) * 15 / 100',
    }),
    a,
  );
  await c.saveDraft(
    weaponTypes,
    weapon({
      key: 'spear',
      hands: 2,
      range: 90,
      shape: 'line',
      width: 16,
      max_targets: 2,
      damage_max: 'a.stat(primary) * 2 + a.stat(secondary)',
    }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
  await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 0 });
});

afterEach(async () => {
  await ts.server.stop();
});

const tick = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

/** A training dummy: a monster with HP and nothing else, at a point of map 1. */
function dummy(x: number, y: number, maxHp: number, stats: Record<string, number> = {}): EntityId {
  const entity = worldApi.spawn(worldApi.field(1).id, { x, y });
  api.add(entity, { kind: 'monster', maxHp, radius: 12, stats, mobId: 7 });
  return entity;
}

/** Signs up, creates a character and enters the world with a client. */
async function enter(email: string, name: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return join(cookie, character.id);
}

/** Enters the world with a new client as the account's character. */
async function join(cookie: string, characterId: number) {
  const res = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket } = (await res.json()) as { ticket: string };
  const client = new GameClient();
  const seen = {
    entered: undefined as { entity: number } | undefined,
    hits: [] as { target: number; amount: number; hp: number; missed: boolean }[],
    died: [] as number[],
    health: [] as { hp: number; maxHp: number; shield: number; dead: boolean }[],
  };
  client.on(enteredWorld, (m) => (seen.entered = m));
  client.on(hitMessage, (m) => void seen.hits.push(m));
  client.on(diedMessage, (m) => void seen.died.push(m.target));
  client.on(healthMessage, (m) => void seen.health.push(m));
  client.register(enterWorld, basicAttack);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId });
  client.flush();
  await tick(() => seen.entered !== undefined, 'entered');
  return { client, seen, cookie, characterId, entity: seen.entered!.entity as EntityId };
}

describe('combat (B5.1)', () => {
  it('basic attacks kill a dummy: hits, the death, and who gets the credit', async () => {
    const target = dummy(130, 100, 12);
    const bystander = worldApi.spawn(worldApi.field(1).id, { x: 125, y: 110 });
    api.add(bystander, { kind: 'npc', maxHp: 5 });
    const { client, seen, entity } = await enter('pat@example.com', 'Pat');

    for (let swing = 1; swing <= 4; swing++) {
      client.send(basicAttack, { tick: 0, facing: 3 });
      client.flush();
      await tick(() => seen.hits.length === swing, `hit ${swing}`);
      // Bare hands swing every 100 ms.
      await new Promise((r) => setTimeout(r, 110));
    }
    expect(seen.hits.map((h) => [h.target, h.amount, h.hp])).toEqual([
      [target, 3, 9],
      [target, 3, 6],
      [target, 3, 3],
      [target, 3, 0],
    ]);
    await tick(() => seen.died.length === 1, 'died');
    expect(seen.died).toEqual([target]);
    expect(killed).toEqual([
      {
        spaceId: worldApi.field(1).id,
        target,
        killer: entity,
        contributors: [{ entity, damage: 12 }],
        mobId: 7,
      },
    ]);
    // An NPC is neutral, not an enemy: basic attacks pass it by.
    expect(api.health(bystander)).toMatchObject({ hp: 5, dead: false });
    // The dead are not hit again.
    client.send(basicAttack, { tick: 0, facing: 3 });
    client.flush();
    for (let i = 0; i < 5; i++) ts.server.runTick();
    expect(seen.hits).toHaveLength(4);
    expect(api.inCombat(entity)).toBe(true);
    expect(ctx.conditions.evaluate({ condition: 'combat.in-combat' }, entity)).toBe(true);
    client.close();
  });

  it('weapon types have their own formulas, reach and targets; primary and secondary follow the class', async () => {
    const { client, entity, characterId } = await enter('sam@example.com', 'Sam');
    chars.equipment.register('test.weapon', (id) => (id === characterId ? 'spear' : undefined));
    const near = dummy(150, 100, 100);
    const far = dummy(180, 100, 100);
    const beyond = dummy(260, 100, 100);
    // The interest index learns new entities on the next tick.
    ts.server.runTick();
    const r = api.basicAttack(entity, { facing: 0 });
    // primary (str 10) * 2 + secondary (dex 5) = 25; the spear reaches two targets in 90 px.
    expect(r).toEqual({
      ok: true,
      hits: [
        { target: near, amount: 25, critical: false, missed: false, blocked: false, killed: false },
        { target: far, amount: 25, critical: false, missed: false, blocked: false, killed: false },
      ],
    });
    expect(api.health(beyond)!.hp).toBe(100);
    // Too soon for the next swing.
    expect(api.basicAttack(entity, { facing: 0 })).toEqual({ ok: false, reason: 'cooldown' });

    // Defense, crits and misses come from settings and stats.
    const tough = dummy(100, 160, 100, { defense: 100 });
    ts.server.runTick();
    await new Promise((r) => setTimeout(r, 110));
    await ts.server.settings.set('combat', { ...NO_REACTIONS, critRate: 100, critDamage: 100 });
    // 25 doubled by the crit, halved by 100 defense.
    expect(api.basicAttack(entity, { facing: Math.PI / 2 })).toMatchObject({
      ok: true,
      hits: [{ target: tough, amount: 25, critical: true }],
    });
    await new Promise((r) => setTimeout(r, 110));
    await ts.server.settings.set('combat', { ...NO_REACTIONS, hitChance: '0' });
    expect(api.basicAttack(entity, { facing: Math.PI / 2 })).toMatchObject({
      ok: true,
      hits: [{ target: tough, amount: 0, missed: true }],
    });
    client.close();
  });

  it('owns HP: shields, HP costs, heals and threat; HP is saved through characters', async () => {
    const { client, seen, entity, characterId } = await enter('kim@example.com', 'Kim');
    const wolf = dummy(300, 300, 40);
    const bear = dummy(320, 300, 40);
    expect(api.health(entity)).toEqual({ hp: 50, max: 50, shield: 0, dead: false });

    api.shield(entity, 5);
    expect(api.damage(entity, 12, { source: wolf })).toBe(7);
    expect(api.damage(entity, 3, { source: bear })).toBe(3);
    expect(api.health(entity)).toMatchObject({ hp: 40, shield: 0 });
    // Threat counts damage, shield included.
    expect(api.threat(entity)).toEqual([
      { entity: wolf, threat: 12 },
      { entity: bear, threat: 3 },
    ]);
    expect(api.spendHp(entity, 40)).toBe(false);
    expect(api.spendHp(entity, 4)).toBe(true);
    // A heal makes whoever fights the healed angry at the healer.
    api.damage(wolf, 1, { source: entity });
    const healer = dummy(310, 310, 10);
    expect(api.heal(entity, 100, healer)).toBe(14);
    expect(api.threat(wolf)).toEqual([
      { entity: healer, threat: 7 },
      { entity, threat: 1 },
    ]);
    await tick(() => seen.health.at(-1)?.hp === 50, 'health message');
    // An attack of 0 percent rolls no damage and only runs its effects: a heal on allies.
    api.damage(bear, 10);
    const mend = api.attack(wolf, {
      source: 'mend',
      shape: { kind: 'circle', radius: 50 },
      targets: 'friendly',
      damagePercent: 0,
      maxTargets: 3,
      effects: [{ type: 'combat.heal', params: { amount: 4 } }],
    });
    expect(mend).toMatchObject({ ok: true, hits: [{ amount: 0 }, { amount: 0 }] });
    await expect.poll(() => api.health(bear)!.hp).toBe(34);
    // On an enemy, 0 percent still has to land; it shows as a hit and angers the target.
    const hits = seen.hits.length;
    const guard: AttackSpec = {
      source: 'guard-break',
      shape: { kind: 'circle', radius: 5 },
      origin: { x: 320, y: 300 },
      damagePercent: 0,
      effects: [{ type: 'combat.shield', params: { amount: 5 } }],
    };
    expect(api.attack(entity, guard)).toMatchObject({
      ok: true,
      hits: [{ target: bear, amount: 0, missed: false }],
    });
    await expect.poll(() => api.health(bear)!.shield).toBe(5);
    expect(api.threat(bear)).toEqual([{ entity, threat: 0 }]);
    await tick(() => seen.hits.length > hits, 'the 0 percent hit');
    expect(seen.hits.at(-1)).toMatchObject({ target: bear, amount: 0, missed: false });
    await ts.server.settings.set('combat', { ...NO_REACTIONS, hitChance: '0' });
    expect(api.attack(entity, guard)).toMatchObject({ hits: [{ target: bear, missed: true }] });
    await new Promise((r) => setTimeout(r, 50));
    expect(api.health(bear)!.shield).toBe(5);

    // A hit, then the player leaves: characters saves the HP combat reports (Review D13).
    api.damage(entity, 20, { source: wolf });
    await ctx.modules.api<SessionsApi>('sessions')!.leaveAll('test');
    const hp = await withClient((db) =>
      db.query<{ hp: number }>('SELECT hp FROM characters WHERE id = $1', [characterId]),
    );
    expect(hp.rows[0]!.hp).toBe(30);
    client.close();

    // Loaded again, it has the saved HP; regeneration heals 4, doubled out of combat.
    await chars.stats.load(characterId);
    api.addPlayer(entity, characterId);
    expect(api.health(entity)!.hp).toBe(30);
    api.regenerate();
    expect(api.health(entity)!.hp).toBe(38);
  });

  it('lag compensation: a target that just walked off is hit where the attacker saw it', async () => {
    const { client, entity } = await enter('ada@example.com', 'Ada');
    const mv = ctx.modules.api<MovementApi>('movement')!;
    const runner = dummy(140, 100, 100);
    mv.makeMover(runner);
    for (let i = 0; i < 3; i++) ts.server.runTick();
    // It runs 60 px right, out of reach; the attacker's screen still shows it in reach.
    for (let i = 0; i < 4; i++) {
      mv.tryMove(runner, 15, 0);
      ts.server.runTick();
    }
    expect(api.basicAttack(entity, { facing: 0 })).toEqual({ ok: true, hits: [] });
    await new Promise((r) => setTimeout(r, 110));
    const r = api.basicAttack(entity, { facing: 0, rewindMs: 100 });
    expect(r).toMatchObject({ ok: true, hits: [{ target: runner, amount: 3 }] });
    // A client's tick turns into a rewind time; ticks from the future count as now.
    expect(api.rewindFor(0)).toBe(0);
    expect(api.rewindFor(1e9)).toBe(0);
    client.close();
  });

  /** Bare hands with another attack speed, published now. */
  const bareHands = async (attackMs: number) => {
    const a = { author: 'test' };
    await ts.server.content.saveDraft(
      weaponTypes,
      weapon({ key: 'bare_hands', hands: 0, damage_max: '3', attack_ms: attackMs }),
      a,
    );
    expect((await ts.server.content.publish(a)).issues).toEqual([]);
  };

  it('a script attacking at the rate limit is held to its weapon and flagged (B3.1b)', async () => {
    await bareHands(300);
    const target = dummy(130, 100, 1000);
    const { client, seen, characterId } = await enter('max@example.com', 'Max');
    // Fifteen attacks in one frame (the message's burst), with ticks and a facing no real
    // client sends: one swing lands, fourteen are refused for the weapon's cooldown.
    for (const t of [1, 0, 0xffffffff, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
      client.send(basicAttack, { tick: t, facing: 255 });
    }
    client.flush();
    await tick(() => seen.hits.length === 1, 'the first hit');
    for (let i = 0; i < 5; i++) ts.server.runTick();
    expect(seen.hits).toHaveLength(1);
    expect(api.health(target)!.hp).toBe(997);
    expect(flags).toEqual([]);
    // Then about seven a second, inside the message's rate limit (once the burst has
    // refilled a little): a swing still lands every 300 ms, but the refusals between keep
    // the streak going, to the flag at 20.
    await new Promise((r) => setTimeout(r, 150));
    const early = () => flags.filter((f) => f.kind === 'combat.early-attacks');
    const from = Date.now();
    while (early().length === 0 && Date.now() - from < 5000) {
      client.send(basicAttack, { tick: 0, facing: 3 });
      client.flush();
      await new Promise((r) => setTimeout(r, 150));
      ts.server.runTick();
    }
    const spent = Date.now() - from;
    expect(early()).toEqual([
      expect.objectContaining({
        kind: 'combat.early-attacks',
        accountId: expect.any(Number),
        characterId,
        detail: { count: 20, characterId },
      }),
    ]);
    for (let i = 0; i < 5; i++) ts.server.runTick();
    // Swings landed on the way, never more than the weapon allows.
    expect(seen.hits.length).toBeGreaterThan(1);
    expect(seen.hits.length).toBeLessThanOrEqual(1 + Math.ceil(spent / 300));
    client.close();
  });

  it('keeps a cooldown when the character leaves the world and comes back, and caps lag compensation (B3.1b)', async () => {
    await bareHands(60_000);
    const sessionsApi = ctx.modules.api<SessionsApi>('sessions')!;
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 0 });
    dummy(130, 100, 1000);
    const first = await enter('max@example.com', 'Max');
    first.client.send(basicAttack, { tick: 0, facing: 3 });
    first.client.flush();
    await tick(() => first.seen.hits.length === 1, 'the hit');
    // Leaves the world (the real way: the connection closes) and comes back. With no combat
    // logout it leaves at once. It has left when character.left-world comes, after the save:
    // sessions drops the presence as the leave starts, so nothing takes it over midway, and
    // a player who comes back during the save is told to try again (already_online).
    first.client.close();
    await tick(() => left.length > 0, 'left');
    expect(left).toEqual([{ characterId: first.characterId, reason: 'disconnect' }]);
    expect(sessionsApi.presence(first.characterId)).toBeUndefined();
    expect(worldApi.position(first.entity)).toBeUndefined();
    expect(api.entityOf(first.characterId)).toBeUndefined();
    const again = await join(first.cookie, first.characterId);
    expect(api.entityOf(first.characterId)).toBe(again.entity);
    expect(api.basicAttack(again.entity)).toEqual({ ok: false, reason: 'cooldown' });
    again.client.send(basicAttack, { tick: 0, facing: 3 });
    again.client.flush();
    for (let i = 0; i < 5; i++) ts.server.runTick();
    await new Promise((r) => setTimeout(r, 50));
    ts.server.runTick();
    expect(again.seen.hits).toEqual([]);
    // An old client tick asks for more lag compensation than there is: it gets 200 ms.
    for (let i = 0; i < 10; i++) ts.server.runTick();
    expect(api.rewindFor(1)).toBe(200);
    again.client.close();
  });

  it('kills players too, and the death is theirs to handle', async () => {
    const { client, entity, characterId } = await enter('lee@example.com', 'Lee');
    const ogre = dummy(110, 100, 999, { str: 0 });
    expect(api.damage(entity, 60, { source: ogre })).toBe(50);
    expect(api.health(entity)).toMatchObject({ hp: 0, dead: true });
    expect(killed.at(-1)).toMatchObject({ target: entity, killer: ogre, characterId });
    expect(api.basicAttack(entity)).toEqual({ ok: false, reason: 'dead' });
    expect(api.revive(entity, 50)).toBe(true);
    expect(api.health(entity)).toMatchObject({ hp: 25, dead: false });
    client.close();
  });
});
