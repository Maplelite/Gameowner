import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  defineModule,
  MapGrid,
  standardEvents,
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
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import mobs, { mobDefs, type MobDef, type MobsApi } from '@mmorpg/module-mobs';
import skills, { skillDefs, type SkillsApi } from '@mmorpg/module-skills';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import summons, {
  summonDefs,
  summonEnded,
  type SummonDef,
  type SummonEnded,
  type SummonsApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: SummonsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let mv: MovementApi;
let chars: CharactersApi;
let mobsApi: MobsApi;
let skillsApi: SkillsApi;
let statuses: StatusEffectsApi;
/** Players are enemies while this is on (a stand-in for pvp's zones and battlefields). */
let pvp = false;
/** Every summon that ended, and why. */
const ended: SummonEnded[] = [];
const reason = (e: EntityId) => ended.find((x) => x.entity === e)?.reason;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      summons: '^0.1.0',
      mobs: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      movement: '^0.1.0',
      skills: '^0.1.0',
      'status-effects': '^0.1.0',
    },
  },
  register(c) {
    c.modules
      .api<CharactersApi>('characters')!
      .relations.register('probe.pvp', (a, b) =>
        pvp && a.kind === 'player' && b.kind === 'player' && a.id !== b.id ? 'enemy' : undefined,
      );
    c.events.on(summonEnded, (e) => void ended.push(e));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<SummonsApi>('summons')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    mv = c.modules.api<MovementApi>('movement')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    mobsApi = c.modules.api<MobsApi>('mobs')!;
    skillsApi = c.modules.api<SkillsApi>('skills')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
  },
});

const a = { author: 'test' };

const summon = (id: number, extra: Partial<z.input<typeof summonDefs.schema>> = {}): SummonDef =>
  summonDefs.schema.parse({ id, lifespan_ms: 60_000, hp: 100, range: 200, ...extra });

const mob = (id: number, extra: Partial<MobDef> = {}): MobDef =>
  mobDefs.schema.parse({
    id,
    hp: 1000,
    speed: 0,
    wander_radius: 0,
    touch_damage: 0,
    leash: 0,
    ...extra,
  });

/** 1: a turret. 2: a follower. 3: a decoy that nothing hurts. 4: a second turret. */
const SUMMONS = [
  summon(1, { kind: 'turret', cap: 2 }),
  summon(2, { kind: 'follower', speed: 200, follow_distance: 48, leash: 400 }),
  summon(3, { kind: 'decoy', invulnerable: true, taunt_radius: 200, basic_weight: 0 }),
  summon(4, { kind: 'turret', cap: 5 }),
];

async function saveMap(id: number, width = 40, height = 20) {
  const c = ts.server.content;
  const grid = new MapGrid({ width, height, tileSize: 32 });
  await c.saveDraft(maps, maps.schema.parse({ id, width, height }), a);
  for (const row of chunkRows(id, grid)) await c.saveDraft(mapChunks, row, a);
}

/**
 * Two open maps (1280 by 640). Every character has 40 strength; claws hit for the
 * attacker's strength (so a summon at 50 percent hits for 20), bare hands for 10, both
 * every 500 ms with a reach of 32.
 */
async function publishGame(
  extra: (c: TestServer['server']['content']) => Promise<void> = async () => {},
) {
  const c = ts.server.content;
  await saveMap(1);
  await saveMap(2);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['max_hp', 1000],
    ['strength', 40],
    ['knockback_resist', 0],
  ] as const) {
    await c.saveDraft(
      statDefs,
      statDefs.schema.parse({ key, kind: 'base', default_value: value }),
      a,
    );
  }
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  for (const [key, damage] of [
    ['bare_hands', '10'],
    ['claw', 'a.stat(strength)'],
  ] as const) {
    await c.saveDraft(
      weaponTypes,
      weaponTypes.schema.parse({
        key,
        hands: 0,
        damage_max: damage,
        mastery_percent: 100,
        attack_ms: 500,
        range: 32,
      }),
      a,
    );
  }
  for (const s of SUMMONS) await c.saveDraft(summonDefs, s, a);
  await c.saveDraft(mobDefs, mob(1), a);
  await extra(c);
  return c.publish(a);
}

/** No crits, pushes, flinches or blinks. */
const QUIET = { critRate: 0, knockback: 0, flinchMs: 0, blinkMs: 0, reviveBlinkMs: 0 };

/** Wall-clock time the tests move by hand: combat, mobs and summons read Date.now. */
let now = 0;

beforeEach(async () => {
  await resetDatabase();
  pvp = false;
  ended.length = 0;
  ts = testServer([
    accounts,
    characters,
    world,
    movement,
    combat,
    statusEffects,
    skills,
    mobs,
    summons,
    probe,
  ]);
  await ts.server.start();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

async function setUp(extra?: Parameters<typeof publishGame>[0]) {
  expect((await publishGame(extra)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('combat', QUIET);
  now = Date.now() + 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
}

/** Runs `n` ticks of 50 ms of game time each. */
function tick(n = 1) {
  for (let i = 0; i < n; i++) {
    now += 50;
    ts.server.runTick();
  }
}

/** Ticks until `cond` holds, at most `max` ticks; fails if it never does. */
function until(cond: () => boolean, max = 200, what = 'condition') {
  for (let i = 0; i < max; i++) {
    if (cond()) return i;
    tick();
  }
  throw new Error(`timed out waiting for ${what}`);
}

const field = (map: number) => worldApi.field(map).id;

/** A character standing on a map, with no client, facing right. */
async function player(email: string, map: number, x: number, y: number) {
  const mocked = vi.isMockFunction(Date.now);
  if (mocked) vi.mocked(Date.now).mockRestore();
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  await chars.stats.load(character.id);
  if (mocked) vi.spyOn(Date, 'now').mockImplementation(() => now);
  const entity = worldApi.spawn(field(map), { x, y }, character.id);
  // sessions makes a player's mover as it enters; here the test does.
  mv.makeMover(entity, { radius: 8 });
  mv.setFacing(entity, 3);
  return { id: character.id, entity };
}

const xy = (e: EntityId) => {
  const p = worldApi.position(e)!;
  return { x: p.x, y: p.y };
};
const dist = (e: EntityId, f: EntityId) => Math.hypot(xy(e).x - xy(f).x, xy(e).y - xy(f).y);
const hp = (e: EntityId) => fight.health(e)!.hp;
const made = (owner: EntityId, id: number, options = {}) => {
  const r = api.summon(owner, id, options);
  if (!r.ok) throw new Error(`summon refused: ${r.reason}`);
  return r.entities;
};
/** Gone for good: off its map and out of combat. */
const gone = (e: EntityId) =>
  worldApi.spaceOf(e) === undefined && fight.health(e) === undefined && !api.summonOf(e);

describe('cleanup (the done-when)', () => {
  it("ends on logout, after the character has left the world; others' stay", async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const [turret] = made(pat.entity, 1);
    const [follower] = made(pat.entity, 2);
    const kept = [...made(sam.entity, 1), ...made(sam.entity, 2)];
    tick();
    // As sessions does: off the map, then the event.
    worldApi.remove(pat.entity);
    ctx.events.emit(standardEvents.characterLeftWorld, { characterId: pat.id, reason: 'test' });
    expect(gone(turret!)).toBe(true);
    expect(gone(follower!)).toBe(true);
    expect(reason(turret!)).toBe('logout');
    expect(api.summonsIn(field(1)).sort()).toEqual([...kept].sort());
    tick();
    expect(api.summonsOf(sam.entity)).toEqual(kept);
  });

  it('ends on the next tick when the owner is off its map before the event comes', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const [turret] = made(pat.entity, 1);
    worldApi.remove(pat.entity);
    tick();
    expect(gone(turret!)).toBe(true);
    expect(reason(turret!)).toBe('logout');
  });

  it("ends on a map change; another player's summons on that map stay", async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const [turret] = made(pat.entity, 1);
    const [decoy] = made(pat.entity, 3);
    const [kept] = made(sam.entity, 1);
    tick();
    expect(worldApi.instance(field(1))?.stale).toBe(false);
    worldApi.moveTo(pat.entity, field(2), { x: 100, y: 100 });
    tick();
    for (const e of [turret!, decoy!]) {
      expect(gone(e)).toBe(true);
      expect(reason(e)).toBe('map_change');
    }
    expect(api.summonsOf(sam.entity)).toEqual([kept]);
    expect(api.ownerOf(kept!)).toBe(sam.entity);
  });

  it('ends on a map change, and the stale map it was on can retire', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const old = field(1);
    const [turret] = made(pat.entity, 1);
    const [decoy] = made(pat.entity, 3);
    tick();
    // A newer version makes map 1 stale: it switches once nobody is on it.
    await ts.server.content.saveDraft(summonDefs, summon(9), a);
    await ts.server.content.publish(a);
    expect(worldApi.instance(old)?.stale).toBe(true);
    worldApi.moveTo(pat.entity, field(2), { x: 100, y: 100 });
    tick();
    expect(gone(turret!)).toBe(true);
    expect(gone(decoy!)).toBe(true);
    expect(worldApi.instance(old)).toBeUndefined();
    // On its new map the owner summons again.
    expect(made(pat.entity, 1)).toHaveLength(1);
  });

  it("ends at once when its owner dies; others' stay", async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const list = [...made(pat.entity, 1), ...made(pat.entity, 2), ...made(pat.entity, 3)];
    const kept = [...made(sam.entity, 1), ...made(sam.entity, 2), ...made(sam.entity, 3)];
    tick();
    fight.damage(pat.entity, 5000);
    expect(fight.health(pat.entity)!.dead).toBe(true);
    for (const e of list) {
      expect(gone(e)).toBe(true);
      expect(reason(e)).toBe('owner_death');
    }
    tick();
    expect(api.summonsOf(sam.entity)).toEqual(kept);
    // A dead owner summons nothing.
    expect(api.summon(pat.entity, 1)).toEqual({ ok: false, reason: 'dead' });
  });

  it('stays as configured: through owner death, and alone after logout until its lifespan ends', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        summonDefs,
        summon(5, {
          lifespan_ms: 2000,
          cleanup_logout: false,
          cleanup_map_change: false,
          cleanup_owner_death: false,
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const [stays] = made(pat.entity, 5);
    const [left] = made(sam.entity, 5);
    tick();
    fight.damage(pat.entity, 5000);
    tick();
    expect(api.ownerOf(stays!)).toBe(pat.entity);
    worldApi.remove(pat.entity);
    ctx.events.emit(standardEvents.characterLeftWorld, { characterId: pat.id, reason: 'test' });
    worldApi.moveTo(sam.entity, field(2), { x: 100, y: 100 });
    tick();
    // Alone: still summons on map 1, with no owner, until their lifespan ends.
    for (const e of [stays!, left!]) {
      expect(worldApi.spaceOf(e)?.id).toBe(field(1));
      expect(api.ownerOf(e)).toBeUndefined();
    }
    until(() => gone(stays!) && gone(left!), 60, 'lifespan end');
  });

  it('ends when its lifespan ends, and when it dies', async () => {
    await setUp(async (c) => {
      await c.saveDraft(summonDefs, summon(5, { lifespan_ms: 1000 }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const [short] = made(pat.entity, 5);
    const [turret] = made(pat.entity, 1);
    tick(19);
    expect(api.summonOf(short!)).toBeDefined();
    tick(1);
    expect(gone(short!)).toBe(true);
    fight.damage(turret!, 5000);
    expect(api.summonsOf(pat.entity)).toEqual([]);
    tick();
    expect(gone(turret!)).toBe(true);
  });

  it('ends with an instance that closes with it inside', async () => {
    await setUp();
    const space = worldApi.createInstance(1).id;
    const pat = await player('pat@example.com', 1, 300, 300);
    worldApi.moveTo(pat.entity, space, { x: 300, y: 300 });
    const [turret] = made(pat.entity, 1);
    expect(worldApi.spaceOf(turret!)?.id).toBe(space);
    worldApi.closeInstance(space, { force: true });
    expect(fight.health(turret!)).toBeUndefined();
    expect(api.summonsOf(pat.entity)).toEqual([]);
  });

  it('a GM refresh of the map moves summons along with their owner', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const [turret] = made(pat.entity, 1);
    tick();
    const fresh = worldApi.refresh(1).id;
    tick();
    expect(worldApi.spaceOf(turret!)?.id).toBe(fresh);
    expect(api.summonOf(turret!)).toBeDefined();
  });

  it('dismissing takes it off every threat table', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 1, { x: 380, y: 300 })!;
    const [decoy] = made(pat.entity, 3, { distance: 40 });
    tick(2);
    expect(fight.threat(monster).map((t) => t.entity)).toContain(decoy);
    expect(api.dismiss(decoy!)).toBe(true);
    expect(fight.threat(monster).map((t) => t.entity)).not.toContain(decoy);
    expect(api.dismiss(decoy!)).toBe(false);
    expect(reason(decoy!)).toBe('dismissed');
  });

  it('ending clears its statuses and cancels the cast it is making', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        statusDefs,
        statusDefs.schema.parse({ key: 'guarded', category: 'buff', duration_ms: 60_000 }),
        a,
      );
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({
          id: 10,
          casting: { windup_ms: 2000 },
          targeting: { range: 150 },
          damage: { percent: 100 },
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 1, { x: 400, y: 300 })!;
    const [turret] = made(pat.entity, 1);
    expect(statuses.apply(turret!, 'guarded')).toBe('applied');
    expect(skillsApi.castAs(turret!, 10, 1, { target: monster })).toMatchObject({ ok: true });
    expect(skillsApi.casting.casting(turret!)).toMatchObject({ skill: 10 });
    api.dismiss(turret!);
    expect(statuses.has(turret!, 'guarded')).toBe(false);
    expect(statuses.list(turret!)).toEqual([]);
    expect(skillsApi.casting.casting(turret!)).toBeUndefined();
    tick(60);
    expect(hp(monster)).toBe(1000);
  });

  it("an ended summon's damage share goes to its owner (loot and EXP credit)", async () => {
    await setUp();
    const killed: { target: EntityId; contributors: { entity: EntityId; damage: number }[] }[] = [];
    ctx.events.on(standardEvents.entityKilled, (e) => void killed.push(e));
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 1, { x: 360, y: 300 })!;
    const [turret] = made(pat.entity, 1);
    until(() => hp(monster) < 1000, 40, 'the turret hits');
    expect(api.dismiss(turret!)).toBe(true);
    fight.damage(monster, 5000, { source: pat.entity });
    expect(killed.find((k) => k.target === monster)?.contributors).toEqual([
      { entity: pat.entity, damage: 1000 },
    ]);
  });

  it('a hot reload keeps every summon counted, running and cleaned up', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const [turret] = made(pat.entity, 1);
    const [follower] = made(pat.entity, 2);
    tick();
    vi.mocked(Date.now).mockRestore();
    await ts.server.reloadModule('summons', summons);
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    api = ctx.modules.api<SummonsApi>('summons')!;
    expect(api.summonsOf(pat.entity)).toEqual([turret, follower]);
    // It still fights.
    const monster = mobsApi.spawn(field(1), 1, { x: 360, y: 300 })!;
    until(() => hp(monster) < 1000, 40, 'the turret hits after the reload');
    // It still counts against the caps, as the oldest: turret 1 allows two.
    const [second] = made(pat.entity, 1);
    const [third] = made(pat.entity, 1);
    expect(gone(turret!)).toBe(true);
    expect(reason(turret!)).toBe('replaced');
    // And it still ends with its owner.
    fight.damage(pat.entity, 5000);
    for (const e of [follower!, second!, third!]) expect(gone(e)).toBe(true);
  });
});

describe('caps', () => {
  it('past its own cap, a new one replaces the oldest of it', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const [first] = made(pat.entity, 1);
    const [second] = made(pat.entity, 1);
    const [third] = made(pat.entity, 1);
    expect(api.summonsOf(pat.entity)).toEqual([second, third]);
    expect(gone(first!)).toBe(true);
  });

  it('caps each kind and each owner (settings), and counts by owner', async () => {
    await setUp();
    await ts.server.settings.set('summons', { turretCap: 2, ownerCap: 3 });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const [old] = made(pat.entity, 4);
    const turrets = made(pat.entity, 4, { count: 3 });
    // Turret 4 allows five, but only two turrets of any kind: two are made, the old one goes.
    expect(turrets).toHaveLength(2);
    expect(api.summonsOf(pat.entity)).toEqual(turrets);
    expect(reason(old!)).toBe('replaced');
    const [follower] = made(pat.entity, 2);
    expect(api.summonsOf(pat.entity)).toHaveLength(3);
    const [decoy] = made(pat.entity, 3);
    // Four would be past the owner's cap: the oldest of all goes.
    expect(api.summonsOf(pat.entity)).toEqual([turrets[1], follower, decoy]);
    // Another owner has caps of its own.
    expect(made(sam.entity, 4, { count: 2 })).toHaveLength(2);
    expect(api.summonsOf(pat.entity)).toHaveLength(3);
  });

  it('caps followers and decoys by their own settings', async () => {
    await setUp(async (c) => {
      await c.saveDraft(summonDefs, summon(5, { kind: 'follower', cap: 5 }), a);
      await c.saveDraft(
        summonDefs,
        summon(6, {
          kind: 'decoy',
          cap: 5,
          invulnerable: true,
          taunt_radius: 100,
          basic_weight: 0,
        }),
        a,
      );
    });
    await ts.server.settings.set('summons', { followerCap: 1, decoyCap: 3 });
    const pat = await player('pat@example.com', 1, 300, 300);
    made(pat.entity, 5);
    const [follower] = made(pat.entity, 5);
    expect(api.summonsOf(pat.entity)).toEqual([follower]);
    const decoys = [1, 2, 3, 4].flatMap(() => made(pat.entity, 6));
    expect(api.summonsOf(pat.entity)).toEqual([follower, ...decoys.slice(1)]);
  });

  it('one call makes no more than its caps allow, and gives only those it made', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    // Follower 2 allows one.
    const followers = made(pat.entity, 2, { count: 3 });
    expect(followers).toHaveLength(1);
    expect(api.summonsOf(pat.entity)).toEqual(followers);
    expect(ended).toEqual([]);
    // Turret 1 allows two, so the command makes two.
    const out = await ctx.commands.execute(
      'summons.spawn',
      { summon: 1, character: pat.id, count: 3 },
      { kind: 'console', roles: [] },
    );
    expect(out).toEqual({ ok: true, output: 'summoned 2' });
    expect(api.summonsOf(pat.entity)).toHaveLength(3);
  });

  it('one that dies or ends frees its place', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const [first, second] = made(pat.entity, 1, { count: 2 });
    fight.damage(first!, 5000);
    const [third] = made(pat.entity, 1);
    // The dead one was not counted: the living one stays.
    expect(api.summonsOf(pat.entity)).toEqual([second, third]);
    tick();
    api.dismiss(second!);
    expect(made(pat.entity, 1)).toHaveLength(1);
    expect(api.summonsOf(pat.entity)).toHaveLength(2);
  });

  it("a full map makes no more, but one may take the place of the owner's own", async () => {
    await setUp();
    await ts.server.settings.set('summons', { mapCap: 2 });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const [first, second] = made(pat.entity, 1, { count: 2 });
    expect(api.summon(sam.entity, 4)).toEqual({ ok: false, reason: 'map_full' });
    // Turret 1 allows two: a third replaces the first, so the map holds no more.
    const [third] = made(pat.entity, 1);
    expect(gone(first!)).toBe(true);
    expect(api.summonsOf(pat.entity)).toEqual([second, third]);
    // One that would only add to the map is still refused, and nothing of the owner's goes.
    expect(api.summon(pat.entity, 4)).toEqual({ ok: false, reason: 'map_full' });
    expect(api.summonsOf(pat.entity)).toEqual([second, third]);
  });

  it('refuses what cannot summon', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(5, { stats: [{ stat: 'strength', value: 30 }] }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 5, { x: 500, y: 300 })!;
    expect(api.summon(pat.entity, 99)).toEqual({ ok: false, reason: 'unknown_summon' });
    expect(api.summon(999_999, 1)).toEqual({ ok: false, reason: 'not_on_map' });
    const bare = worldApi.spawn(field(1), { x: 10, y: 10 });
    expect(api.summon(bare, 1)).toEqual({ ok: false, reason: 'not_a_combatant' });
    // A monster can own summons too (boss adds later): relations are its own, and with no
    // stats named it inherits every stat the game defines.
    const [add] = made(monster, 4);
    expect(fight.actorOf(add!)?.owner).toEqual({ kind: 'monster', id: monster });
    expect(fight.statOf(monster, 'strength')).toBe(30);
    expect(fight.statOf(add!, 'strength')).toBe(30);
  });

  it('a summon summons for its owner; one left alone summons nothing', async () => {
    await setUp(async (c) => {
      await c.saveDraft(summonDefs, summon(5, { cleanup_logout: false }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const [turret] = made(pat.entity, 1);
    const [add] = made(turret!, 4);
    expect(api.ownerOf(add!)).toBe(pat.entity);
    expect(fight.actorOf(add!)?.owner).toEqual({ kind: 'player', id: pat.id });
    expect(api.summonsOf(pat.entity)).toEqual([turret, add]);
    const [alone] = made(sam.entity, 5);
    worldApi.remove(sam.entity);
    ctx.events.emit(standardEvents.characterLeftWorld, { characterId: sam.id, reason: 'test' });
    expect(api.ownerOf(alone!)).toBeUndefined();
    expect(api.summon(alone!, 4)).toEqual({ ok: false, reason: 'no_owner' });
  });
});

describe('kinds', () => {
  it('a turret stays where it was put and attacks a monster in reach, not one out of range', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const near = mobsApi.spawn(field(1), 1, { x: 360, y: 300 })!;
    const far = mobsApi.spawn(field(1), 1, { x: 900, y: 300 })!;
    const [turret] = made(pat.entity, 1);
    const at = xy(turret!);
    expect(at).toEqual({ x: 332, y: 300 });
    until(() => hp(near) < 1000, 40, 'the turret hits');
    tick(40);
    expect(xy(turret!)).toEqual(at);
    expect(hp(far)).toBe(1000);
    // It never hits its owner or another player.
    expect(hp(pat.entity)).toBe(1000);
  });

  it('a turret passes by a monster it cannot hit for one it can', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const [turret] = made(pat.entity, 1);
    // In range (200), out of its basic attack's reach.
    const idle = mobsApi.spawn(field(1), 1, { x: 482, y: 300 })!;
    tick(10);
    expect(api.summonOf(turret!)!.target).toBeNull();
    const near = mobsApi.spawn(field(1), 1, { x: 360, y: 300 })!;
    until(() => hp(near) < 1000, 40, 'the turret hits the near one');
    expect(hp(idle)).toBe(1000);
  });

  it('a turret whose target steps out of reach turns to a skill that reaches it', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({ id: 7, targeting: { range: 150 }, damage: { percent: 300 } }),
        a,
      );
      await c.saveDraft(
        summonDefs,
        summon(5, { invulnerable: true, skills: [{ skill: 7, min_range: 60 }] }),
        a,
      );
    });
    const casts: number[] = [];
    ctx.events.on(standardEvents.skillCastStarted, (e) => void casts.push(e.caster));
    const pat = await player('pat@example.com', 1, 300, 300);
    const [turret] = made(pat.entity, 5);
    const monster = mobsApi.spawn(field(1), 1, { x: 360, y: 300 })!;
    until(() => hp(monster) < 1000, 40, 'the basic attack hits');
    // Its next swing is chosen and waits for the attack time: then the monster is pushed off.
    until(() => api.summonOf(turret!)!.intent?.kind === 'basic', 40, 'a basic attack chosen');
    mv.teleport(monster, 460, 300);
    until(() => casts.includes(turret!), 40, 'the skill is cast');
  });

  it.each([
    ['nearest', 'right'],
    ['near_owner', 'left'],
    ['lowest_hp', 'left'],
  ] as const)('picks its target by the %s rule', async (rule, victim) => {
    await setUp(async (c) => {
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({ id: 7, targeting: { range: 150 }, damage: { percent: 100 } }),
        a,
      );
      await c.saveDraft(
        summonDefs,
        summon(5, { target: rule, basic_weight: 0, skills: [{ skill: 7 }] }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    // The turret goes at 332: right is 90 px from it and 122 from Pat; left is 100 px from it
    // and 68 from Pat, and has lost half its HP in the lowest_hp case.
    const right = mobsApi.spawn(field(1), 1, { x: 422, y: 300 })!;
    const left = mobsApi.spawn(field(1), 1, { x: 232, y: 300 })!;
    const start = rule === 'lowest_hp' ? 500 : 1000;
    if (rule === 'lowest_hp') fight.damage(left, 500);
    made(pat.entity, 5);
    until(() => hp(right) < 1000 || hp(left) < start, 60, 'the turret hits');
    if (victim === 'right') expect(hp(left)).toBe(start);
    else expect(hp(right)).toBe(1000);
  });

  it('a follower walks after its owner and fights near it', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const [follower] = made(pat.entity, 2);
    tick();
    mv.teleport(pat.entity, 600, 300);
    until(() => dist(follower!, pat.entity) <= 48, 60, 'the follower catches up');
    const monster = mobsApi.spawn(field(1), 1, { x: 700, y: 300 })!;
    until(() => hp(monster) < 1000, 80, 'the follower hits');
    // Far past its leash, it is put next to its owner.
    mv.teleport(pat.entity, 1200, 600);
    tick(2);
    expect(dist(follower!, pat.entity)).toBeLessThanOrEqual(48);
  });

  it('a decoy draws a monster from its owner, and nothing hurts it', async () => {
    await setUp(async (c) => {
      await c.saveDraft(mobDefs, mob(2, { aggro: 'aggressive', speed: 100, leash: 2000 }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 2, { x: 420, y: 300 })!;
    until(() => mobsApi.mobOf(monster)!.target === pat.entity, 40, 'the monster aggroes');
    const [decoy] = made(pat.entity, 3, { distance: 60 });
    until(() => mobsApi.mobOf(monster)!.target === decoy, 40, 'the decoy draws it');
    const before = hp(pat.entity);
    tick(60);
    expect(mobsApi.mobOf(monster)!.target).toBe(decoy);
    expect(fight.invincible(decoy!)).toBe(true);
    expect(hp(decoy!)).toBe(100);
    expect(fight.damage(decoy!, 500)).toBe(0);
    expect(hp(pat.entity)).toBe(before);
  });

  it('a decoy keeps drawing the monster while its owner hits it (taunts on its interval)', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(3, { aggro: 'aggressive', speed: 100, leash: 2000, hp: 100_000 }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 3, { x: 420, y: 300 })!;
    until(() => mobsApi.mobOf(monster)!.target === pat.entity, 40, 'the monster aggroes');
    const [decoy] = made(pat.entity, 3, { distance: 60 });
    until(() => mobsApi.mobOf(monster)!.target === decoy, 40, 'the decoy draws it');
    for (let i = 0; i < 4; i++) {
      // Each hit puts Pat first on its table; the decoy's next pulse takes it back.
      fight.damage(monster, 300, { source: pat.entity });
      expect(fight.threat(monster)[0]!.entity).toBe(pat.entity);
      tick(20);
      expect(fight.threat(monster)[0]!.entity).toBe(decoy);
    }
    tick(5);
    expect(mobsApi.mobOf(monster)!.target).toBe(decoy);
  });

  it('a monster with a reset time keeps fighting a decoy nothing hurts', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        mobDefs,
        mob(3, { aggro: 'aggressive', speed: 100, leash: 2000, reset_ms: 1500 }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 3, { x: 420, y: 300 })!;
    const [decoy] = made(pat.entity, 3, { distance: 60 });
    until(() => mobsApi.mobOf(monster)!.target === decoy, 40, 'the decoy draws it');
    // Four seconds, well past its reset time: it swings at the decoy the whole time.
    for (let i = 0; i < 8; i++) {
      tick(10);
      expect(['chase', 'attack']).toContain(mobsApi.mobOf(monster)!.state);
      expect(mobsApi.mobOf(monster)!.target).toBe(decoy);
    }
  });

  it('a decoy with HP is hit by the monsters it draws, and dies', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        summonDefs,
        summon(5, { kind: 'decoy', hp: 30, taunt_radius: 200, basic_weight: 0 }),
        a,
      );
      await c.saveDraft(mobDefs, mob(2, { aggro: 'aggressive', speed: 100, leash: 2000 }), a);
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 2, { x: 420, y: 300 })!;
    const [decoy] = made(pat.entity, 5, { distance: 60 });
    until(() => gone(decoy!), 200, 'the decoy dies');
    until(() => mobsApi.mobOf(monster)!.target === pat.entity, 40, 'it goes back to the owner');
  });

  it('inherits its share of the owner stats and HP, with its own added', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        summonDefs,
        summon(5, {
          inherit_percent: 50,
          hp_percent: 20,
          weapon: 'claw',
          stats: [{ stat: 'knockback_resist', value: 100 }],
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const [turret] = made(pat.entity, 5);
    expect(fight.statOf(turret!, 'strength')).toBe(20);
    expect(fight.statOf(turret!, 'knockback_resist')).toBe(100);
    expect(fight.health(turret!)!.max).toBe(200);
    expect(fight.levelOf(turret!)).toBe(fight.levelOf(pat.entity));
    const monster = mobsApi.spawn(field(1), 1, { x: 360, y: 300 })!;
    until(() => hp(monster) < 1000, 40, 'the turret hits');
    expect(hp(monster)).toBe(980);
  });

  it('uses the skills of its list, cast through skills', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({ id: 7, targeting: { range: 150 }, damage: { percent: 300 } }),
        a,
      );
      await c.saveDraft(
        summonDefs,
        summon(5, { basic_weight: 0, skills: [{ skill: 7, cooldown_ms: 2000 }] }),
        a,
      );
    });
    const casts: number[] = [];
    ctx.events.on(standardEvents.skillCastStarted, (e) => void casts.push(e.caster));
    const pat = await player('pat@example.com', 1, 300, 300);
    const [turret] = made(pat.entity, 5);
    // Out of a basic attack's reach, within the skill's.
    const monster = mobsApi.spawn(field(1), 1, { x: 450, y: 300 })!;
    until(() => hp(monster) < 1000, 40, 'the skill hits');
    expect(casts).toContain(turret);
    expect(hp(monster)).toBe(970);
    tick(10);
    // Its own cooldown holds the next cast.
    expect(casts.filter((e) => e === turret)).toHaveLength(1);
  });
});

describe('relations are the owner', () => {
  it("auras treat a summon as its owner's", async () => {
    const buff = (key: string, extra: object = {}) =>
      statusDefs.schema.parse({ key, category: 'buff', duration_ms: 60_000, ...extra });
    await setUp(async (c) => {
      for (const row of [
        buff('guarded'),
        buff('pricked'),
        buff('cursed'),
        buff('guard_aura', { aura_radius: 300, aura_status: 'guarded', aura_targets: 'friendly' }),
        buff('thorn_aura', { aura_radius: 300, aura_status: 'pricked', aura_targets: 'enemy' }),
        buff('curse_aura', { aura_radius: 300, aura_status: 'cursed', aura_targets: 'enemy' }),
      ]) {
        await c.saveDraft(statusDefs, row, a);
      }
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    const monster = mobsApi.spawn(field(1), 1, { x: 500, y: 300 })!;
    const [turret] = made(pat.entity, 1);
    // Statuses run on tick time: one tick brings it to the test's clock.
    tick();
    statuses.apply(pat.entity, 'guard_aura');
    statuses.apply(pat.entity, 'thorn_aura');
    statuses.apply(monster, 'curse_aura');
    tick(30);
    // The owner's friendly aura reaches it and its enemy aura does not; a monster's does.
    expect(statuses.has(turret!, 'guarded')).toBe(true);
    expect(statuses.has(turret!, 'pricked')).toBe(false);
    expect(statuses.has(turret!, 'cursed')).toBe(true);
    expect(statuses.has(monster, 'pricked')).toBe(true);
    expect(statuses.has(monster, 'guarded')).toBe(false);
  });

  it("a player's summon's crowd control on a player is scaled as PvP", async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        statusDefs,
        statusDefs.schema.parse({
          key: 'stun',
          category: 'crowd_control',
          duration_ms: 4000,
          blocks: ['move'],
        }),
        a,
      );
    });
    await ts.server.settings.set('status-effects', { pvpDurationPercent: 50 });
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 600, 300);
    const lee = await player('lee@example.com', 1, 600, 400);
    const monster = mobsApi.spawn(field(1), 1, { x: 900, y: 300 })!;
    const [turret] = made(pat.entity, 1);
    statuses.apply(sam.entity, 'stun', { source: turret! });
    statuses.apply(lee.entity, 'stun', { source: monster });
    expect(statuses.list(sam.entity)).toMatchObject([{ key: 'stun', remainingMs: 2000 }]);
    expect(statuses.list(lee.entity)).toMatchObject([{ key: 'stun', remainingMs: 4000 }]);
  });

  it('a summon hits other players only where its owner may (pvp, battlefields)', async () => {
    await setUp();
    const pat = await player('pat@example.com', 1, 300, 300);
    const sam = await player('sam@example.com', 1, 360, 300);
    made(pat.entity, 1);
    tick(20);
    expect(hp(sam.entity)).toBe(1000);
    pvp = true;
    until(() => hp(sam.entity) < 1000, 40, 'the turret hits an enemy player');
    // Its owner is still its friend.
    expect(hp(pat.entity)).toBe(1000);
  });

  it('works the same on an instance as on a field', async () => {
    await setUp();
    const space = worldApi.createInstance(2).id;
    const pat = await player('pat@example.com', 1, 300, 300);
    worldApi.moveTo(pat.entity, space, { x: 300, y: 300 });
    const monster = mobsApi.spawn(space, 1, { x: 360, y: 300 })!;
    made(pat.entity, 1);
    until(() => hp(monster) < 1000, 40, 'the turret hits');
  });
});

describe('the summoning effect', () => {
  it('a skill summons with its level columns, the caster as owner', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({
          id: 8,
          max_level: 2,
          targeting: { filter: 'self' },
          effects: [{ type: 'summons.summon', params: { summon: 4, count: '@count' } }],
          levels: [{ count: 1 }, { count: 3 }],
        }),
        a,
      );
    });
    const pat = await player('pat@example.com', 1, 300, 300);
    expect(skillsApi.castAs(pat.entity, 8, 2)).toMatchObject({ ok: true });
    tick();
    await new Promise((r) => setImmediate(r));
    expect(api.summonsOf(pat.entity)).toHaveLength(3);
    for (const e of api.summonsOf(pat.entity)) {
      expect(api.ownerOf(e)).toBe(pat.entity);
      // Its skills follow the summoning skill's level; its combat level is the owner's.
      expect(api.summonOf(e)!.skillLevel).toBe(2);
      expect(fight.levelOf(e)).toBe(fight.levelOf(pat.entity));
    }
  });

  it('a skill cast at a spot puts it there, within range, and its skills cast at its level', async () => {
    await setUp(async (c) => {
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({
          id: 9,
          max_level: 3,
          targeting: { range: 150 },
          damage: { percent: 100 },
        }),
        a,
      );
      await c.saveDraft(
        summonDefs,
        summon(5, { basic_weight: 0, skills: [{ skill: 9, cooldown_ms: 5000 }] }),
        a,
      );
      await c.saveDraft(
        skillDefs,
        skillDefs.schema.parse({
          id: 11,
          max_level: 3,
          targeting: { filter: 'self', range: 200 },
          effects: [{ type: 'summons.summon', params: { summon: 5 } }],
        }),
        a,
      );
    });
    const casts: { caster: EntityId; level: number }[] = [];
    ctx.events.on(standardEvents.skillCastStarted, (e) => void casts.push(e));
    const pat = await player('pat@example.com', 1, 300, 300);
    // 224 px away: brought to 200 px along the same line.
    expect(skillsApi.castAs(pat.entity, 11, 2, { at: { x: 500, y: 400 } })).toMatchObject({
      ok: true,
    });
    tick();
    await new Promise((r) => setImmediate(r));
    const [turret] = api.summonsOf(pat.entity);
    expect(xy(turret!).x).toBeCloseTo(300 + 200 * (2 / Math.sqrt(5)), 3);
    expect(xy(turret!).y).toBeCloseTo(300 + 200 * (1 / Math.sqrt(5)), 3);
    const monster = mobsApi.spawn(field(1), 1, { x: xy(turret!).x + 100, y: xy(turret!).y })!;
    until(() => hp(monster) < 1000, 40, 'the turret casts');
    expect(casts.find((c) => c.caster === turret)?.level).toBe(2);
  });

  it('publish refuses summons and skills that name what does not exist', async () => {
    const c = ts.server.content;
    for (const row of [
      summon(1, { kind: 'decoy' }),
      summon(2, { skills: [{ skill: 99 }], weapon: 'nothing', inherit_stats: ['luck'] }),
      summon(3, { lifespan_ms: 0, cleanup_logout: false }),
    ]) {
      await c.saveDraft(summonDefs, row, a);
    }
    await c.saveDraft(
      skillDefs,
      skillDefs.schema.parse({
        id: 8,
        targeting: { filter: 'self' },
        effects: [{ type: 'summons.summon', params: { summon: 77 } }],
      }),
      a,
    );
    // A level column: each level's value must name a summon.
    await c.saveDraft(
      skillDefs,
      skillDefs.schema.parse({
        id: 9,
        max_level: 2,
        targeting: { filter: 'self' },
        effects: [{ type: 'summons.summon', params: { summon: '@summon_id' } }],
        levels: [{ summon_id: 1 }, { summon_id: 66 }],
      }),
      a,
    );
    const errors = (await c.publish(a)).issues
      .filter((i) => i.severity === 'error')
      .map((i) => i.message);
    for (const text of [
      'a decoy needs a taunt_radius',
      'skills: 99 is not a skill',
      'weapon nothing is not a weapon type',
      'luck is not a stat',
      'or it never ends',
      'summon 77 does not exist',
      'summon 66 does not exist',
    ]) {
      expect(errors.some((m) => m.includes(text))).toBe(true);
    }
    expect(errors.some((m) => m.includes('summon 1 does not exist'))).toBe(false);
  });
});
