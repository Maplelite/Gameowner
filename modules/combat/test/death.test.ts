import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import {
  defineModule,
  MapGrid,
  standardEvents,
  type ContentRow,
  type EntityId,
  type ModuleContext,
} from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, {
  deathMessage,
  progressMessage,
  resourceDefs,
  resourcesMessage,
  respawnRequest,
  startingKits,
  statDefs,
  type CharactersApi,
} from '@mmorpg/module-characters';
import classes, { growth, jobs } from '@mmorpg/module-classes';
import world, {
  chunkRows,
  mapChunks,
  maps,
  portalRefused,
  portals,
  usePortal,
  type WorldApi,
} from '@mmorpg/module-core-world';
import movement, { moveInput, moveSnapshot } from '@mmorpg/module-movement';
import sessions, {
  enteredWorld,
  enterWorld,
  mapEntered,
  type SessionsApi,
} from '@mmorpg/module-sessions';
import combat, {
  basicAttack,
  healedMessage,
  healthMessage,
  hitMessage,
  weaponTypes,
  type CombatApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * Death, respawn and EXP loss (B5.9, design 5.2.4; owner, pve-death-respawn): a player who
 * dies in PvE loses up to 10% of the level's EXP (a death penalty modifier, the charm's
 * hook, can prevent it), lies dead (no walking, swinging or portals), and wakes up in the
 * nearest town (its map's return map) when it asks, with the revive blink. The HUD hears
 * every change: HP, MP, level and EXP, the death and what it cost.
 */

let ts: TestServer;
let api: CombatApi;
let worldApi: WorldApi;
let chars: CharactersApi;
let ctx: ModuleContext;
const revived: { characterId: number; spaceId: string }[] = [];
/** The EXP each revived character had as it came back (the wake-up waits for the loss). */
const expAtRevive: (number | undefined)[] = [];
const leveled: { level: number; maxHp: number }[] = [];
const left: number[] = [];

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
    c.events.on(standardEvents.entityRevived, (e) => {
      revived.push(e);
      expAtRevive.push(chars.stats.ifLoaded(e.characterId)?.exp);
    });
    c.events.on(standardEvents.characterLeftWorld, (e) => void left.push(e.characterId));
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
const map = (row: Partial<ContentRow<typeof maps>> & { id: number }) =>
  maps.schema.parse({ width: 20, height: 20, ...row });

/** The hunting field (1) returns to the town (2); the road (3) is a map with no town. */
const FIELD = 1;
const TOWN = 2;
const ROAD = 3;
const PORTAL = 9;

beforeEach(async () => {
  await resetDatabase();
  revived.length = 0;
  expAtRevive.length = 0;
  leveled.length = 0;
  left.length = 0;
  ts = testServer([accounts, characters, classes, world, movement, sessions, combat, probe]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(maps, map({ id: FIELD, return_map: TOWN }), a);
  await c.saveDraft(maps, map({ id: TOWN, spawn_x: 200, spawn_y: 210 }), a);
  await c.saveDraft(maps, map({ id: ROAD, spawn_x: 300, spawn_y: 310 }), a);
  for (const id of [FIELD, TOWN, ROAD]) {
    for (const row of chunkRows(id, new MapGrid({ width: 20, height: 20, tileSize: 32 }))) {
      await c.saveDraft(mapChunks, row, a);
    }
  }
  await c.saveDraft(
    portals,
    portals.schema.parse({
      id: PORTAL,
      map: FIELD,
      x: 100,
      y: 100,
      radius: 48,
      target_map: ROAD,
      target_x: 64,
      target_y: 64,
    }),
    a,
  );
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: FIELD, x: 100, y: 100 }),
    a,
  );
  const stats = [stat('str', 10), stat('max_hp', 50), stat('max_mp', 30), stat('mp_regen', 3)];
  // HP regenerates only in the test that names this stat in the hp resource.
  for (const s of [...stats, stat('hp_regen', 4)]) {
    await c.saveDraft(statDefs, s, a);
  }
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp', color: '#e5484d', hud_slot: 0 }),
    a,
  );
  await c.saveDraft(
    resourceDefs,
    resourceDefs.schema.parse({
      key: 'mp',
      label: 'MP',
      max_stat: 'max_mp',
      regen_stat: 'mp_regen',
      color: '#3e63dd',
      hud_slot: 1,
    }),
    a,
  );
  // The beginner job grows 10 max HP a level (the refill must see it).
  await c.saveDraft(jobs, jobs.schema.parse({ id: 0, tier: 0, primary_stat: 'str' }), a);
  await c.saveDraft(
    growth,
    growth.schema.parse({ key: 'hp', job: 0, stat: 'max_hp', min: 10, max: 10 }),
    a,
  );
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({ key: 'bare_hands', hands: 0, attack_ms: 100, damage_max: '1' }),
    a,
  );
  expect((await c.publish(a)).issues).toEqual([]);
  // No crits: a swing's `critical` is checked below, and the default 5 percent would make
  // one run in twenty fail.
  await ts.server.settings.set('combat', {
    knockback: 0,
    flinchMs: 0,
    blinkMs: 0,
    reviveBlinkMs: 3000,
    critRate: 0,
  });
  await ts.server.settings.set('sessions', { combatLogoutSeconds: 0 });
});

afterEach(async () => {
  vi.restoreAllMocks();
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

/** A monster that killed the player (it never moves; damage comes from the test). */
function ogre(): EntityId {
  const entity = worldApi.spawn(worldApi.field(FIELD).id, { x: 140, y: 100 });
  api.add(entity, { kind: 'monster', maxHp: 999, radius: 12, mobId: 3 });
  return entity;
}

async function newCharacter(email: string, name: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return { cookie, characterId: character.id };
}

/** Enters the world with a new client, hearing what the HUD hears. */
async function join(cookie: string, characterId: number) {
  const res = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket } = (await res.json()) as { ticket: string };
  const client = new GameClient();
  const seen = {
    entered: undefined as { entity: number; mapId: number } | undefined,
    health: [] as { hp: number; maxHp: number; shield: number; dead: boolean }[],
    resources: [] as { key: string; color: string; slot: number; value: number; max: number }[][],
    progress: [] as { level: number; exp: number; expToNext: number }[],
    deaths: [] as { expLost: number; place: string; autoMs: number }[],
    maps: [] as { mapId: number; x: number; y: number }[],
    hits: [] as { target: number; amount: number; hit: boolean; critical: boolean }[],
    heals: [] as { target: number; amount: number; hp: number }[],
    refused: [] as string[],
    /** The last input the server used (movement's snapshots). */
    ack: 0,
  };
  client.on(enteredWorld, (m) => (seen.entered = m));
  client.on(healthMessage, (m) => void seen.health.push(m));
  client.on(resourcesMessage, (m) => void seen.resources.push(m.resources));
  client.on(progressMessage, (m) => void seen.progress.push(m));
  client.on(deathMessage, (m) => void seen.deaths.push(m));
  client.on(mapEntered, (m) => void seen.maps.push(m));
  client.on(hitMessage, (m) => void seen.hits.push(m));
  client.on(healedMessage, (m) => void seen.heals.push(m));
  client.on(portalRefused, (m) => void seen.refused.push(m.messageKey));
  client.on(moveSnapshot, (m) => (seen.ack = Math.max(seen.ack, m.ack)));
  client.register(enterWorld, basicAttack, respawnRequest, usePortal, moveInput);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId });
  client.flush();
  await tick(
    () => seen.entered !== undefined && seen.progress.length > 0 && seen.health.length > 0,
    'entered with its HUD',
  );
  const send = <T>(def: Parameters<typeof client.send<T>>[0], body: T) => {
    client.send(def, body);
    client.flush();
  };
  return { client, seen, send, entity: seen.entered!.entity as EntityId };
}

async function enter(email: string, name: string) {
  const { cookie, characterId } = await newCharacter(email, name);
  return { cookie, characterId, ...(await join(cookie, characterId)) };
}

const mp = (resources: { key: string; value: number }[] | undefined) =>
  resources?.find((r) => r.key === 'mp')?.value;
const mapOf = (entity: EntityId) => worldApi.instance(worldApi.spaceOf(entity)!.id)!.mapId;

describe('death, respawn and EXP loss (B5.9)', () => {
  it('a PvE death takes 10% of the level’s EXP; the dead cannot act; it wakes up in the nearest town with the blink', async () => {
    const p = await enter('pat@example.com', 'Pat');
    let seq = 0;
    /** One step of walking right, sent as the client does; done once the server used it. */
    const walk = async () => {
      seq++;
      p.send(moveInput, {
        ack: 0,
        commands: [
          { seq, moveX: 1, moveY: 0, dtMs: 50, facing: 3, actions: 0, jump: 0, up: 0, down: 0 },
        ],
      });
      await tick(() => p.seen.ack >= seq, `input ${seq} used`);
    };
    // Alive, the step moves it (the control for the dead below).
    const start = { ...worldApi.position(p.entity)! };
    await walk();
    expect(worldApi.position(p.entity)!.x).toBeGreaterThan(start.x);
    // The HUD starts with HP, MP (in HUD order, with their colours), level and EXP.
    expect(p.seen.health.at(-1)).toEqual({ hp: 50, maxHp: 50, shield: 0, dead: false });
    expect(p.seen.resources.at(-1)).toEqual([
      expect.objectContaining({ key: 'hp', color: '#e5484d', slot: 0, value: 50, max: 50 }),
      expect.objectContaining({ key: 'mp', color: '#3e63dd', slot: 1, value: 30, max: 30 }),
    ]);
    expect(p.seen.progress.at(-1)).toEqual({ level: 1, exp: 0, expToNext: 10 });

    await chars.progress.setLevel(p.characterId, 10);
    const need = await chars.progress.expToNext(10);
    await chars.progress.give(p.characterId, 1000);
    await tick(() => p.seen.progress.at(-1)?.exp === 1000, 'the EXP on the HUD');
    expect(p.seen.progress.at(-1)).toEqual({ level: 10, exp: 1000, expToNext: need });

    const killer = ogre();
    expect(api.damage(p.entity, 999, { source: killer })).toBe(50);
    await tick(() => p.seen.deaths.length === 1, 'the death box');
    // Damage from an effect is not a hit (its own number style).
    expect(p.seen.hits.at(-1)).toMatchObject({ target: p.entity, amount: 50, hit: false });
    const lost = Math.floor(need * 0.1);
    expect(p.seen.deaths).toEqual([{ expLost: lost, place: 'town', autoMs: 0 }]);
    expect(p.seen.health.at(-1)).toMatchObject({ hp: 0, dead: true });
    await tick(() => p.seen.progress.at(-1)?.exp === 1000 - lost, 'the EXP lost on the HUD');
    expect(await chars.progress.progress(p.characterId)).toMatchObject({
      level: 10,
      exp: 1000 - lost,
    });
    expect(chars.deaths.isDead(p.characterId)).toBe(true);

    // The dead do nothing: no swing, no portal, no walking. It waits to be asked to wake.
    expect(api.basicAttack(p.entity)).toEqual({ ok: false, reason: 'dead' });
    expect(worldApi.usePortal(p.entity, PORTAL)).toEqual({ ok: false, reason: 'dead' });
    p.send(usePortal, { portal: PORTAL });
    await tick(() => p.seen.refused.length === 1, 'the portal refused');
    expect(p.seen.refused).toEqual(['core-world.portal.dead']);
    // The same step, used by the server (acked) and dropped: it lies where it fell.
    const at = { ...worldApi.position(p.entity)! };
    await walk();
    expect(worldApi.position(p.entity)).toMatchObject({ x: at.x, y: at.y });
    expect(ctx.conditions.evaluate({ condition: 'combat.dead' }, p.entity)).toBe(true);
    for (let i = 0; i < 5; i++) ts.server.runTick();
    expect(mapOf(p.entity)).toBe(FIELD);

    // The death box's button: the town's spawn point, full HP, the blink, the same EXP.
    p.send(respawnRequest, undefined);
    await tick(() => p.seen.maps.length === 1, 'woken in town');
    expect(p.seen.maps[0]).toMatchObject({ mapId: TOWN, x: 200, y: 210 });
    expect(mapOf(p.entity)).toBe(TOWN);
    expect(worldApi.position(p.entity)).toMatchObject({ x: 200, y: 210 });
    expect(api.health(p.entity)).toMatchObject({ hp: 50, dead: false });
    expect(p.seen.health.at(-1)).toMatchObject({ hp: 50, dead: false });
    expect(api.blinking(p.entity)).toBe(true);
    expect(revived).toEqual([
      { characterId: p.characterId, entity: p.entity, spaceId: worldApi.field(TOWN).id },
    ]);
    expect(chars.deaths.isDead(p.characterId)).toBe(false);
    expect((await chars.progress.progress(p.characterId)).exp).toBe(1000 - lost);

    // Asking again while alive does nothing. The portal asked for right after it is refused
    // (it is on the field), so the server has handled the request by then: messages from
    // one client are handled in order.
    p.send(respawnRequest, undefined);
    p.send(usePortal, { portal: PORTAL });
    await tick(() => p.seen.refused.length === 2, 'the portal refused');
    expect(p.seen.refused[1]).toBe('core-world.portal.not_here');
    ts.server.runTick();
    expect(p.seen.maps).toHaveLength(1);
    expect(revived).toHaveLength(1);
    p.client.close();
  });

  it('a death penalty modifier (the protection charm’s hook) keeps the EXP; the loss never takes a level', async () => {
    const p = await enter('lee@example.com', 'Lee');
    await chars.progress.setLevel(p.characterId, 10);
    await chars.progress.give(p.characterId, 500);
    const charm = chars.progress.deathPenalties.register('test.charm', (d) =>
      d.characterId === p.characterId ? 0 : undefined,
    );
    api.damage(p.entity, 999, { source: ogre() });
    await tick(() => p.seen.deaths.length === 1, 'the death box');
    expect(p.seen.deaths[0]).toMatchObject({ expLost: 0 });
    expect((await chars.progress.progress(p.characterId)).exp).toBe(500);
    // The charm keeps the EXP, not the death: it still wakes up in town.
    expect(await chars.deaths.respawn(p.characterId)).toBe(true);
    expect(mapOf(p.entity)).toBe(TOWN);
    charm();

    // With 50 EXP, a death takes 50 and no more: 0 EXP, still level 10.
    // (Damage that is not a hit ignores the blink of the respawn.)
    await chars.progress.setLevel(p.characterId, 10);
    await chars.progress.give(p.characterId, 50);
    api.damage(p.entity, 999, { source: null });
    await tick(() => p.seen.deaths.length === 2, 'the second death');
    expect(p.seen.deaths[1]).toMatchObject({ expLost: 50 });
    expect(await chars.progress.progress(p.characterId)).toMatchObject({ level: 10, exp: 0 });
    p.client.close();
  });

  it('a map with no return map wakes the player at its own start; respawnAt and respawnHpPercent are settings', async () => {
    const p = await enter('kim@example.com', 'Kim');
    await ts.server.settings.set('characters', { respawnHpPercent: 50 });
    worldApi.moveTo(p.entity, worldApi.field(ROAD).id, { x: 64, y: 64 });
    await tick(() => p.seen.maps.length === 1, 'on the road');
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 1, 'the death box');
    // The road has no town: the death box says where it really wakes, the map's start.
    expect(p.seen.deaths[0]).toMatchObject({ place: 'spawn' });
    expect(await chars.deaths.respawn(p.characterId)).toBe(true);
    // The same map: a warp to its spawn point, half HP.
    expect(mapOf(p.entity)).toBe(ROAD);
    expect(worldApi.position(p.entity)).toMatchObject({ x: 300, y: 310 });
    expect(api.health(p.entity)).toMatchObject({ hp: 25, dead: false });

    // Waking where it fell.
    await ts.server.settings.set('characters', { respawnAt: 'here', respawnHpPercent: 100 });
    worldApi.moveTo(p.entity, worldApi.field(FIELD).id, { x: 150, y: 160 });
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 2, 'the second death');
    expect(p.seen.deaths[1]).toMatchObject({ place: 'here' });
    expect(await chars.deaths.respawn(p.characterId)).toBe(true);
    expect(mapOf(p.entity)).toBe(FIELD);
    expect(worldApi.position(p.entity)).toMatchObject({ x: 150, y: 160 });
    expect(api.health(p.entity)).toMatchObject({ hp: 50, dead: false });

    // A respawn rule (pvp's zones, B8) chooses for one death.
    const rule = chars.deaths.rules.register('test.rule', () => 'spawn');
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 3, 'the third death');
    expect(p.seen.deaths[2]).toMatchObject({ place: 'spawn' });
    expect(await chars.deaths.respawn(p.characterId)).toBe(true);
    expect(mapOf(p.entity)).toBe(FIELD);
    expect(worldApi.position(p.entity)).toMatchObject({ x: 0, y: 0 });
    rule();
    p.client.close();
  });

  it('wakes up by itself after autoRespawnSeconds, not before', async () => {
    await ts.server.settings.set('characters', { autoRespawnSeconds: 5 });
    const p = await enter('ola@example.com', 'Ola');
    const t0 = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(t0);
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 1, 'the death box');
    expect(p.seen.deaths[0]).toMatchObject({ autoMs: 5000 });
    // At 4.9 s the ticks start no wake-up: asked now, the player wakes (one already under
    // way, or done, would answer false).
    clock.mockReturnValue(t0 + 4900);
    for (let i = 0; i < 5; i++) ts.server.runTick();
    expect(await chars.deaths.respawn(p.characterId)).toBe(true);
    expect(revived).toHaveLength(1);
    await tick(() => p.seen.maps.length === 1, 'woken in town');

    // Again, left alone this time: at 5 s it wakes by itself.
    clock.mockReturnValue(t0 + 10_000);
    worldApi.moveTo(p.entity, worldApi.field(FIELD).id, { x: 100, y: 100 });
    await tick(() => p.seen.maps.length === 2, 'back on the field');
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 2, 'the second death box');
    clock.mockReturnValue(t0 + 14_900);
    for (let i = 0; i < 5; i++) ts.server.runTick();
    expect(chars.deaths.isDead(p.characterId)).toBe(true);
    clock.mockReturnValue(t0 + 15_000);
    await tick(() => p.seen.maps.length === 3, 'woken in town by itself');
    expect(p.seen.maps[2]).toMatchObject({ mapId: TOWN });
    expect(api.health(p.entity)).toMatchObject({ dead: false });
    expect(revived).toHaveLength(2);
    p.client.close();
  });

  it('a wake-up asked for at once waits until the EXP loss is taken (design 5.2.4 order)', async () => {
    const p = await enter('una@example.com', 'Una');
    await chars.progress.setLevel(p.characterId, 10);
    const need = await chars.progress.expToNext(10);
    await chars.progress.give(p.characterId, 1000);
    // The loss is slow this time (its level's EXP read takes a while).
    const expToNext = chars.progress.expToNext.bind(chars.progress);
    vi.spyOn(chars.progress, 'expToNext').mockImplementationOnce(async (level) => {
      await new Promise((r) => setTimeout(r, 100));
      return expToNext(level);
    });
    api.damage(p.entity, 999, { source: ogre() });
    // Asked for in the same moment as the death, before the loss is known.
    const woke = chars.deaths.respawn(p.characterId);
    expect(chars.deaths.isDead(p.characterId)).toBe(true);
    expect(await woke).toBe(true);
    // It came back with the loss already taken.
    const lost = Math.floor(need * 0.1);
    expect(expAtRevive).toEqual([1000 - lost]);
    expect(mapOf(p.entity)).toBe(TOWN);
    p.client.close();
  });

  it('one that left dead comes back in town; a client taking over a dead character sees the death box again', async () => {
    const p = await enter('ida@example.com', 'Ida');
    api.damage(p.entity, 999, { source: ogre() });
    await tick(() => p.seen.deaths.length === 1, 'the death box');
    p.client.close();
    await tick(() => left.length === 1, 'left');
    // Saved dead on the field; entering again wakes it in town at once.
    const again = await join(p.cookie, p.characterId);
    expect(again.seen.entered?.mapId).toBe(FIELD);
    await tick(() => again.seen.maps.length === 1, 'woken in town');
    expect(again.seen.maps[0]).toMatchObject({ mapId: TOWN, x: 200, y: 210 });
    expect(api.health(again.entity)).toMatchObject({ hp: 50, dead: false });
    expect(again.seen.health.at(-1)).toMatchObject({ hp: 50, dead: false });

    // Lingering in the world after a fight (combat logout): the next client takes it over
    // as it lies, dead, and is told again.
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 30 });
    api.damage(again.entity, 999, { source: ogre() });
    await tick(() => again.seen.deaths.length === 1, 'the second death');
    again.client.close();
    const sessionsApi = ctx.modules.api<SessionsApi>('sessions')!;
    await tick(() => sessionsApi.presence(p.characterId)?.connected === false, 'lingering');
    const third = await join(p.cookie, p.characterId);
    await tick(() => third.seen.deaths.length === 1, 'the death box again');
    expect(third.seen.health.at(-1)).toMatchObject({ hp: 0, dead: true });
    third.send(respawnRequest, undefined);
    await tick(() => third.seen.health.at(-1)?.dead === false, 'woken');
    third.client.close();
  });

  it('revive is the one call skills and items use: in place, with a share of HP; the effect names its target', async () => {
    const p = await enter('bob@example.com', 'Bob');
    worldApi.moveTo(p.entity, worldApi.field(FIELD).id, { x: 180, y: 190 });
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 1, 'the death box');
    expect(chars.deaths.revive(p.characterId, 40)).toBe(true);
    expect(api.health(p.entity)).toMatchObject({ hp: 20, dead: false });
    expect(worldApi.position(p.entity)).toMatchObject({ x: 180, y: 190 });
    expect(chars.deaths.revive(p.characterId, 40)).toBe(false);

    // A resurrection item or skill: the effect, aimed at the body.
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 2, 'the second death');
    const r = await ctx.effects.run(
      [{ type: 'characters.revive', params: { hp_percent: 100, at: 'town' } }],
      { source: null, target: p.entity },
    );
    expect(r.applied).toEqual(['characters.revive']);
    expect(mapOf(p.entity)).toBe(TOWN);
    expect(api.health(p.entity)).toMatchObject({ hp: 50, dead: false });
    // A GM's command too; the living are left alone.
    const gm = { kind: 'gm' as const, id: 'gm-1', roles: ['admin'] };
    expect(
      await ts.server.commands.execute('characters.revive', { id: p.characterId }, gm),
    ).toEqual({ ok: true, output: `${p.characterId} is not dead in the world` });
    api.damage(p.entity, 999);
    await tick(() => p.seen.deaths.length === 3, 'the third death');
    expect(
      await ts.server.commands.execute('characters.revive', { id: p.characterId }, gm),
    ).toEqual({ ok: true, output: `revived ${p.characterId}` });
    expect(api.health(p.entity)).toMatchObject({ hp: 50, dead: false });
    p.client.close();
  });

  it('every level gained refills HP and MP after the class’s growth; the level rewards hook runs after it', async () => {
    const p = await enter('max@example.com', 'Max');
    const stop = chars.progress.levelRewards.register('test.gift-box', ({ level }) => {
      leveled.push({ level, maxHp: api.health(p.entity)!.max });
    });
    api.damage(p.entity, 30);
    expect(chars.stats.spend(p.characterId, 'mp', 25)).toBe(true);
    await tick(() => mp(p.seen.resources.at(-1)) === 5, 'MP on the HUD');
    // Level 1 needs 10 EXP.
    const r = await chars.progress.give(p.characterId, 10);
    expect(r.level).toBe(2);
    // 10 more max HP from the growth, and full: 60 of 60; MP full.
    expect(api.health(p.entity)).toMatchObject({ hp: 60, max: 60 });
    expect(chars.stats.resource(p.characterId, 'mp')).toEqual({ value: 30, max: 30 });
    expect(leveled).toEqual([{ level: 2, maxHp: 60 }]);
    await tick(() => p.seen.health.at(-1)?.hp === 60, 'HP on the HUD');
    await tick(() => mp(p.seen.resources.at(-1)) === 30, 'MP on the HUD');
    await tick(() => p.seen.progress.at(-1)?.level === 2, 'the level on the HUD');
    // A refill is no heal number.
    expect(p.seen.heals).toEqual([]);

    // Off in the settings: no refill.
    await ts.server.settings.set('characters', { levelUpRefill: false });
    api.damage(p.entity, 30);
    await chars.progress.give(p.characterId, await chars.progress.expToNext(2));
    expect(api.health(p.entity)).toMatchObject({ hp: 30, max: 70 });
    stop();
    p.client.close();
  });

  it('MP regenerates on its job: times the rest bonus out of combat, once in combat, never while dead', async () => {
    const p = await enter('rae@example.com', 'Rae');
    const regen = async () => {
      await ts.server.jobs.run('characters.resource-regen');
      return chars.stats.resource(p.characterId, 'mp').value;
    };
    expect(chars.stats.spend(p.characterId, 'mp', 25)).toBe(true);
    // Out of combat: mp_regen (3) times the rest bonus (2 by default, then 3).
    expect(await regen()).toBe(11);
    await ts.server.settings.set('characters', { restBonus: 3 });
    expect(await regen()).toBe(20);
    // A hit puts it in combat (combat.in-combat, asked by character): just mp_regen.
    api.damage(p.entity, 1, { source: ogre() });
    expect(ctx.conditions.evaluate({ condition: 'combat.in-combat' }, p.entity)).toBe(true);
    expect(await regen()).toBe(23);
    // Dead: nothing comes back until it wakes.
    api.damage(p.entity, 999, { source: ogre() });
    await tick(() => p.seen.deaths.length === 1, 'the death box');
    expect(await regen()).toBe(23);
    expect(await chars.deaths.respawn(p.characterId)).toBe(true);
    expect(await regen()).toBe(26);
    p.client.close();
  });

  it('the HUD hears MP spent and regenerated, heals as numbers, a swing that is no crit as such, and damage over time as such', async () => {
    // characters' and combat's regeneration jobs run on their own 10 s timers, autoTick or
    // not, so on a slow machine one can land in this test: the numbers below are read from
    // the server just before they are checked, never assumed from the start.
    const p = await enter('ana@example.com', 'Ana');
    const watcher = await enter('ed@example.com', 'Eddy');
    expect(chars.stats.spend(p.characterId, 'mp', 10)).toBe(true);
    expect(chars.stats.spend(p.characterId, 'mp', 10)).toBe(true);
    // Two spends in one tick send one message: the HUD never hears the 20 between them.
    const before = p.seen.resources.length;
    const heard = () => p.seen.resources.slice(before).map(mp);
    ts.server.runTick();
    await tick(() => heard().includes(10), 'MP on the HUD');
    expect(heard()).not.toContain(20);
    // Out of combat, MP regenerates its stat times the rest bonus (3 * 2).
    const mpNow = () => chars.stats.resource(p.characterId, 'mp').value;
    const was = mpNow();
    chars.stats.regenerate(() => 2);
    expect(mpNow() - was).toBe(6);
    await tick(() => mp(p.seen.resources.at(-1)) === mpNow(), 'MP regenerated');

    api.damage(p.entity, 20);
    expect(api.heal(p.entity, 15, watcher.entity)).toBe(15);
    await tick(() => watcher.seen.heals.length === 1, 'the heal number');
    expect(watcher.seen.heals[0]).toEqual({
      source: watcher.entity,
      target: p.entity,
      amount: 15,
      hp: 45,
      maxHp: 50,
    });
    // Regeneration heals (hp now regenerates its `hp_regen`, 4) but shows no number: the
    // heal after it is the next number the watcher sees.
    await ts.server.content.saveDraft(
      resourceDefs,
      resourceDefs.schema.parse({
        key: 'hp',
        max_stat: 'max_hp',
        regen_stat: 'hp_regen',
        color: '#e5484d',
        hud_slot: 0,
      }),
      { author: 'test' },
    );
    expect((await ts.server.content.publish({ author: 'test' })).issues).toEqual([]);
    const hpNow = () => api.health(p.entity)!.hp;
    const hurt = hpNow() - 20;
    api.damage(p.entity, 20);
    expect(hpNow()).toBe(hurt);
    // Just hit, so in combat: `hp_regen` once.
    api.regenerate();
    expect(hpNow()).toBe(hurt + 4);
    await tick(() => p.seen.health.at(-1)?.hp === hpNow(), 'regenerated HP on the HUD');
    const hpBefore = hpNow();
    api.heal(p.entity, 1, watcher.entity);
    await tick(() => watcher.seen.heals.length === 2, 'the next heal number');
    expect(watcher.seen.heals[1]).toMatchObject({ amount: 1, hp: hpBefore + 1 });
    // A swing is a hit, a miss or a block of one.
    const dummy = worldApi.spawn(worldApi.field(FIELD).id, { x: 100, y: 115 });
    api.add(dummy, { kind: 'monster', maxHp: 99, radius: 12 });
    ts.server.runTick();
    expect(api.basicAttack(watcher.entity, { facing: Math.PI / 2 })).toMatchObject({ ok: true });
    await tick(() => watcher.seen.hits.some((h) => h.target === dummy), 'the swing');
    expect(watcher.seen.hits.find((h) => h.target === dummy)).toMatchObject({
      hit: true,
      critical: false,
    });
    p.client.close();
    watcher.client.close();
  });
});
