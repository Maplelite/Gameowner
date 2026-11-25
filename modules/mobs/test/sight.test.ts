import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { resourceDefs, startingKits, statDefs } from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import {
  diedMessage,
  healthMessage,
  revivedMessage,
  swingMessage,
} from '@mmorpg/module-combat/client';
import { moveSnapshot } from '@mmorpg/module-movement/client';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills, { skillDefs } from '@mmorpg/module-skills';
import statusEffects, { statusDefs, type StatusEffectsApi } from '@mmorpg/module-status-effects';
import { statusLooksMessage } from '@mmorpg/module-status-effects/client';
import mobs, { mobDefs, type MobsApi } from '../src/index.js';
import { MOB_RANKS, mobInfo } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * What clients learn to draw a fight (B5.9b): which monster an entity is (`mobs.info`),
 * everyone's basic attacks (`combat.swing`), how statuses look on their holder
 * (`status-effects.looks`) and who lies dead (`combat.died`, `combat.revived`), each to
 * the clients that see it, once per sight. "Only once" is checked after a round trip
 * (`synced`): the server's own message to that client comes after anything sent before.
 */

let ts: TestServer;
let api: MobsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let mv: MovementApi;
let statuses: StatusEffectsApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      mobs: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      movement: '^0.1.0',
      'status-effects': '^0.1.0',
    },
  },
  start(c) {
    api = c.modules.api<MobsApi>('mobs')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    mv = c.modules.api<MovementApi>('movement')!;
    statuses = c.modules.api<StatusEffectsApi>('status-effects')!;
  },
});

const a = { author: 'test' };
const SLIME = 'sheet:slime';
const SKELETON = 'body=lpc.male.body_skeleton@cloth.white head=lpc.male.heads_skeleton';

/** Map 1 is 60 tiles wide: a player at its west end does not see its east end. */
async function publishGame(extra: () => Promise<void> = async () => {}) {
  const c = ts.server.content;
  const grid = new MapGrid({ width: 60, height: 10, tileSize: 32 });
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 60, height: 10 }), a);
  for (const row of chunkRows(1, grid)) await c.saveDraft(mapChunks, row, a);
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 1000 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({
      key: 'bare_hands',
      hands: 0,
      damage_max: '10',
      attack_ms: 500,
      range: 48,
      animation: 'thrust',
    }),
    a,
  );
  const mob = (id: number, extra: Record<string, unknown>) =>
    c.saveDraft(
      mobDefs,
      mobDefs.schema.parse({ id, hp: 100, wander_radius: 0, touch_damage: 0, ...extra }),
      a,
    );
  await mob(1, { name: 'mobs.name.slime', level: 3, sprite: SLIME, radius: 14 });
  await mob(2, { name: 'mobs.name.skeleton', level: 9, sprite: SKELETON, mini_boss: true });
  await c.saveDraft(
    statusDefs,
    statusDefs.schema.parse({
      key: 'poison',
      category: 'damage_over_time',
      duration_ms: 60_000,
      look: { tint: '#44cc66', effect: 'poison' },
    }),
    a,
  );
  await c.saveDraft(
    statusDefs,
    statusDefs.schema.parse({ key: 'hide', category: 'buff', states: ['stealth'] }),
    a,
  );
  await extra();
  return c.publish(a);
}

beforeEach(async () => {
  await resetDatabase();
  // Cells of 256 pixels, one around: a player sees about 750 pixels each way.
  ts = testServer(
    [accounts, characters, world, movement, sessions, combat, statusEffects, skills, mobs, probe],
    { interest: { cellSize: 256, radiusCells: 1 } },
  );
  await ts.server.start();
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

interface Info {
  entity: number;
  mob: number;
  name: string;
  level: number;
  look: string;
  rank: number;
  radius: number;
  hp: number;
  maxHp: number;
}
const clients: GameClient[] = [];

/** A player entering map 1 through a client that hears what B5.9b sends. */
async function join(email: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  const heard = {
    info: [] as Info[],
    swings: [] as { attacker: number; facing: number; animation: string }[],
    looks: [] as { entity: number; statuses: { key: string; tint: string; stealth: boolean }[] }[],
    died: [] as number[],
    revived: [] as number[],
    health: 0,
    /** The entities in the newest snapshot (no acks: each one is whole). */
    sees: new Set<number>(),
  };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(mobInfo, (m) => void heard.info.push(m));
  client.on(swingMessage, (m) => void heard.swings.push(m));
  client.on(statusLooksMessage, (m) => void heard.looks.push(m));
  client.on(diedMessage, (m) => void heard.died.push(m.target));
  client.on(revivedMessage, (m) => void heard.revived.push(m.target));
  client.on(healthMessage, () => void heard.health++);
  client.on(moveSnapshot, (m) => {
    if (m.base === 0) heard.sees = new Set(m.entities.map((e) => e.id));
  });
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  clients.push(client);
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await ticksUntil(() => entity !== undefined, 'entered');
  return { client, entity: entity!, characterId: character.id, heard };
}

/**
 * Waits for the server's own message to this client, sent now: everything sent to it
 * before has arrived by then (one connection keeps its order).
 */
async function synced(p: Awaited<ReturnType<typeof join>>) {
  const n = p.heard.health;
  fight.sendHealth(p.characterId);
  await ticksUntil(() => p.heard.health > n, 'the round trip');
}

const space = () => worldApi.field(1).id;
const tick = () => ts.server.runTick();
async function ticksUntil(cond: () => boolean, what: string) {
  await until(
    () => {
      tick();
      return cond();
    },
    5000,
    what,
  );
}
/** A few real ticks, with time for messages to arrive. */
async function settle(n = 3) {
  for (let i = 0; i < n; i++) {
    tick();
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('which monster an entity is (mobs.info)', () => {
  it('comes once per sight with the look, name, level, rank, size and HP, and again after the monster comes back into view', async () => {
    expect((await publishGame()).issues).toEqual([]);
    const p = await join('ana@example.com');
    const slime = api.spawn(space(), 1, { x: 180, y: 100 })!;
    await ticksUntil(() => p.heard.info.length === 1, 'the first info');
    expect(p.heard.info[0]).toMatchObject({
      entity: slime,
      mob: 1,
      name: 'mobs.name.slime',
      level: 3,
      look: SLIME,
      rank: MOB_RANKS.indexOf('normal'),
      radius: 14,
      hp: 100,
      maxHp: 100,
    });
    await settle(5);
    await synced(p);
    expect(p.heard.info).toHaveLength(1);

    // Hurt, out of view, then back: told again, with the HP it has now.
    fight.damage(slime, 30);
    mv.teleport(slime, 1800, 100);
    await settle(4);
    mv.teleport(slime, 200, 100);
    await ticksUntil(() => p.heard.info.length === 2, 'the info again');
    expect(p.heard.info[1]).toMatchObject({ entity: slime, hp: 70, maxHp: 100 });

    // A mini-boss with a paper-doll look.
    const skeleton = api.spawn(space(), 2, { x: 240, y: 140 })!;
    await ticksUntil(() => p.heard.info.some((i) => i.entity === skeleton), 'the skeleton');
    expect(p.heard.info.find((i) => i.entity === skeleton)).toMatchObject({
      mob: 2,
      look: SKELETON,
      level: 9,
      rank: MOB_RANKS.indexOf('mini_boss'),
    });
    // Players are not monsters: nobody is told about them.
    expect(p.heard.info.some((i) => i.entity === p.entity)).toBe(false);
  });

  it('refuses a sprite it cannot read at publish', async () => {
    const result = await publishGame(async () => {
      await ts.server.content.saveDraft(
        mobDefs,
        mobDefs.schema.parse({ id: 3, sprite: 'lpc.male.body_skeleton' }),
        a,
      );
      await ts.server.content.saveDraft(
        mobDefs,
        mobDefs.schema.parse({ id: 4, sprite: 'snout=lpc.x' }),
        a,
      );
    });
    expect(result.issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('sprite: "lpc.male.body_skeleton" is not layer=part'),
        expect.stringContaining('sprite: snout is not a paper-doll layer'),
      ]),
    );
  });
});

describe('swings (combat.swing)', () => {
  it("every client on the map sees a monster's basic attack with its weapon type's animation; a refused one sends nothing", async () => {
    expect((await publishGame()).issues).toEqual([]);
    const p = await join('ana@example.com');
    const q = await join('bowen@example.com');
    const slime = api.spawn(space(), 1, { x: 130, y: 100 })!;
    await settle(2);
    const result = fight.basicAttack(slime, { focus: p.entity });
    expect(result.ok).toBe(true);
    // At once again: the weapon is not ready, so no swing goes out.
    expect(fight.basicAttack(slime, { focus: p.entity }).ok).toBe(false);
    await settle(3);
    await synced(p);
    await synced(q);
    for (const who of [p, q]) {
      expect(who.heard.swings).toEqual([
        { attacker: slime, facing: expect.any(Number), animation: 'thrust' },
      ]);
    }
    // A player's swing too, facing the way it attacked.
    expect(fight.basicAttack(q.entity, { facing: Math.PI }).ok).toBe(true);
    await ticksUntil(() => p.heard.swings.some((w) => w.attacker === q.entity), "q's swing");
    const swing = p.heard.swings.find((w) => w.attacker === q.entity)!;
    expect(swing).toMatchObject({ attacker: q.entity, animation: 'thrust' });
    expect(swing.facing).toBeCloseTo(Math.PI, 5);
  });
});

describe('how statuses look (status-effects.looks)', () => {
  it('comes to everyone who sees the holder, its own client too, when statuses change and when it comes into view', async () => {
    expect((await publishGame()).issues).toEqual([]);
    const p = await join('ana@example.com');
    const slime = api.spawn(space(), 1, { x: 200, y: 100 })!;
    await settle(2);
    expect(statuses.apply(slime, 'poison')).toBe('applied');
    await ticksUntil(() => p.heard.looks.length === 1, 'the poison look');
    expect(p.heard.looks[0]).toEqual({
      entity: slime,
      statuses: [
        {
          key: 'poison',
          category: 'damage_over_time',
          tint: '#44cc66',
          effect: 'poison',
          stealth: false,
          invincible: false,
        },
      ],
    });
    // A stealthed player is drawn faded for everyone, never hidden: its look says stealth.
    expect(statuses.apply(p.entity, 'hide')).toBe('applied');
    await ticksUntil(() => p.heard.looks.some((l) => l.entity === p.entity), 'the own look');
    expect(p.heard.looks.find((l) => l.entity === p.entity)!.statuses[0]).toMatchObject({
      key: 'hide',
      stealth: true,
    });

    // Someone who comes later hears the poison at first sight, and the stealthed player's
    // look too: q still sees p (in its snapshot), drawn faded, never hidden.
    const q = await join('bowen@example.com');
    await ticksUntil(() => q.heard.looks.some((l) => l.entity === slime), 'the late look');
    await ticksUntil(() => q.heard.looks.some((l) => l.entity === p.entity), 'the stealth look');
    expect(q.heard.looks.find((l) => l.entity === p.entity)!.statuses[0]).toMatchObject({
      key: 'hide',
      stealth: true,
    });
    await ticksUntil(() => q.heard.sees.has(p.entity), 'p in the snapshot');

    // Taken off: an empty list, once.
    statuses.removeKey(slime, 'poison');
    await ticksUntil(
      () => p.heard.looks.filter((l) => l.entity === slime).length === 2,
      'the cleared look',
    );
    expect(p.heard.looks.filter((l) => l.entity === slime).at(-1)!.statuses).toEqual([]);
    await settle(3);
    await synced(p);
    expect(p.heard.looks.filter((l) => l.entity === slime)).toHaveLength(2);
  });
});

describe('who lies dead (combat.died, combat.revived)', () => {
  it('a client that sees a body only later is told it lies dead, once; a revive stands it up on every screen', async () => {
    expect((await publishGame()).issues).toEqual([]);
    // The corpse stays for the whole test.
    await ts.server.settings.set('mobs', { corpseMs: 600_000 });
    const p = await join('ana@example.com');
    const slime = api.spawn(space(), 1, { x: 200, y: 100 })!;
    await settle(2);
    fight.damage(slime, 10_000);
    await ticksUntil(() => p.heard.died.includes(slime), 'the death');
    // p dies too, and waits to wake up (no respawn by itself).
    fight.damage(p.entity, 100_000);
    await ticksUntil(() => p.heard.died.includes(p.entity), 'p dies');

    // Someone who comes later sees both bodies: each lies dead on its screen, told once.
    const q = await join('bowen@example.com');
    await ticksUntil(
      () => q.heard.died.includes(slime) && q.heard.died.includes(p.entity),
      'the bodies q sees',
    );
    await settle(3);
    await synced(q);
    expect(q.heard.died.filter((e) => e === slime)).toHaveLength(1);
    expect(q.heard.died.filter((e) => e === p.entity)).toHaveLength(1);
    // Its own death is not told again to the one who lies there.
    await synced(p);
    expect(p.heard.died.filter((e) => e === p.entity)).toHaveLength(1);

    // Out of q's view and back: told again.
    mv.teleport(q.entity, 1800, 100);
    await settle(4);
    const before = q.heard.died.filter((e) => e === slime).length;
    mv.teleport(q.entity, 120, 100);
    await ticksUntil(
      () => q.heard.died.filter((e) => e === slime).length > before,
      'the body seen again',
    );

    // p is revived: every screen on the map stands it up, its own too.
    expect(fight.revive(p.entity, 50)).toBe(true);
    await ticksUntil(
      () => p.heard.revived.includes(p.entity) && q.heard.revived.includes(p.entity),
      'the revive',
    );
    // Up again: nobody is told it lies dead any more.
    const r = await join('cara@example.com');
    await settle(3);
    await synced(r);
    expect(r.heard.died).not.toContain(p.entity);
    expect(r.heard.died).toContain(slime);
  });
});

describe('how skills look (GET /api/skills/looks)', () => {
  it('gives every client the casting animation and effects of the skills that have them', async () => {
    const result = await publishGame(async () => {
      await ts.server.content.saveDraft(
        skillDefs,
        skillDefs.schema.parse({
          id: 7,
          casting: { animation: 'spellcast' },
          presentation: { sprites: [{ sprite: 'bolt', anchor: 'projectile' }], screen_shake: 3 },
        }),
        a,
      );
      await ts.server.content.saveDraft(skillDefs, skillDefs.schema.parse({ id: 8 }), a);
    });
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
    // Nobody signed in: the looks are the game's content, the same for everyone.
    const res = await fetch(ts.server.url('/api/skills/looks'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { looks: { skill: number }[] };
    expect(body.looks).toEqual([
      {
        skill: 7,
        animation: 'spellcast',
        sprites: [{ sprite: 'bolt', anchor: 'projectile', at_ms: 0 }],
        screenShake: 3,
        hitStopMs: 0,
      },
    ]);
  });
});
