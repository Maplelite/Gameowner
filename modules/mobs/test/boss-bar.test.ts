import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, type CodecType } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { resourceDefs, startingKits, statDefs } from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import statusEffects from '@mmorpg/module-status-effects';
import mobs, { bossDefs, fieldBosses, mobDefs, type MobsApi } from '../src/index.js';
import { announce, bossBar, bossShout } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * What a player sees of a boss fight (B8.4): the HP bar while near it with the phase and the
 * enrage clock, the shouts, the bar closing when the fight is over or the player walks off,
 * and the server-wide announcement of a field boss.
 */

let ts: TestServer;
let api: MobsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let mv: MovementApi;
const clients: GameClient[] = [];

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
    },
  },
  start(c) {
    api = c.modules.api<MobsApi>('mobs')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    mv = c.modules.api<MovementApi>('movement')!;
  },
});

const a = { author: 'test' };
const BOSS = 10;

beforeEach(async () => {
  await resetDatabase();
  ts = testServer(
    [accounts, characters, world, movement, sessions, combat, statusEffects, skills, mobs, probe],
    { interest: { cellSize: 256, radiusCells: 1 } },
  );
  await ts.server.start();
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 80, height: 10 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 80, height: 10, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 200, y: 100 }),
    a,
  );
  for (const [key, value] of [
    ['max_hp', 100_000],
    ['knockback_resist', 0],
    ['defense', 0],
    ['status_resist', 0],
  ] as const) {
    await c.saveDraft(
      statDefs,
      statDefs.schema.parse({ key, kind: 'base', default_value: value }),
      a,
    );
  }
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({ key: 'bare_hands', hands: 0, damage_max: '1', range: 24 }),
    a,
  );
  await c.saveDraft(
    mobDefs,
    mobDefs.schema.parse({
      id: BOSS,
      name: 'mobs.name.boss',
      hp: 1000,
      boss: true,
      radius: 12,
      wander_radius: 0,
      touch_damage: 0,
      leash: 0,
    }),
    a,
  );
  await c.saveDraft(
    bossDefs,
    bossDefs.schema.parse({
      mob: BOSS,
      phases: [
        { hp_below: 100, shout: 'boss.one' },
        { hp_below: 50, shout: 'boss.two' },
      ],
      enrage: { after_ms: 20_000, shout: 'boss.enrage' },
    }),
    a,
  );
  await c.saveDraft(
    fieldBosses,
    fieldBosses.schema.parse({
      id: 1,
      mob: BOSS,
      map: 1,
      spots: [{ x: 400, y: 100 }],
      respawn_ms: 1000,
      warn_ms: 0,
      spawn_text: 'fb.spawn',
      defeat_text: 'fb.defeat',
    }),
    a,
  );
  expect((await c.publish(a)).issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('combat', { critRate: 0, knockback: 0, flinchMs: 0, blinkMs: 0 });
  await ts.server.settings.set('mobs', { bossBarMs: 50, bossBarRange: 400 });
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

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
  clients.push(client);
  const heard = {
    bars: [] as CodecType<(typeof bossBar)['codec']>[],
    shouts: [] as string[],
    announced: [] as string[],
  };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(bossBar, (m) => void heard.bars.push(m));
  client.on(bossShout, (m) => void heard.shouts.push(m.text));
  client.on(announce, (m) => void heard.announced.push(`${m.text}|${m.name}`));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await ticksUntil(() => entity !== undefined, 'entered');
  return { client, entity: entity!, characterId: character.id, heard };
}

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

describe('the boss HP bar and shouts', () => {
  it('shows the bar to a player near the boss with its phase, updates it, and closes it at death', async () => {
    const pat = await join('pat@example.com');
    const space = worldApi.field(1).id;
    const boss = api.spawn(space, BOSS, { x: 230, y: 100 })!;
    fight.damage(boss, 10, { source: pat.entity });
    await ticksUntil(() => pat.heard.bars.length > 0, 'the bar');
    expect(pat.heard.bars[0]).toMatchObject({
      entity: boss,
      name: 'mobs.name.boss',
      hp: 990,
      maxHp: 1000,
      phase: 1,
      phases: 2,
      shown: true,
    });
    expect(pat.heard.bars[0]!.enrageMs).toBeGreaterThan(0);
    expect(pat.heard.shouts).toContain('boss.one');
    // Halfway: phase 2, its shout, and the bar says so.
    fight.damage(boss, 500, { source: pat.entity });
    await ticksUntil(() => pat.heard.bars.at(-1)?.phase === 2, 'phase 2');
    expect(pat.heard.shouts).toEqual(['boss.one', 'boss.two']);
    expect(pat.heard.bars.at(-1)).toMatchObject({ hp: 490, shown: true });
    // It dies: the bar closes.
    fight.damage(boss, 10_000, { source: pat.entity });
    await ticksUntil(() => pat.heard.bars.at(-1)?.shown === false, 'the bar to close');
  });

  it('shows the bar only to players within range, and closes it for one who walks away', async () => {
    const pat = await join('pat@example.com');
    const lee = await join('lee@example.com');
    const space = worldApi.field(1).id;
    // Lee stands far from the boss (the map is 2560 wide), Pat close by.
    mv.teleport(lee.entity, 2000, 100);
    const boss = api.spawn(space, BOSS, { x: 230, y: 100 })!;
    fight.damage(boss, 10, { source: pat.entity });
    await ticksUntil(() => pat.heard.bars.length > 0, 'pat to see the bar');
    for (let i = 0; i < 10; i++) tick();
    await new Promise((r) => setTimeout(r, 50));
    expect(lee.heard.bars).toHaveLength(0);
    // Pat walks out of range: the bar closes for Pat alone.
    mv.teleport(pat.entity, 1200, 100);
    await ticksUntil(() => pat.heard.bars.at(-1)?.shown === false, 'the bar to close for pat');
    // The boss gave up on nobody: Lee, still far away, has heard nothing.
    expect(lee.heard.bars).toHaveLength(0);
  });
});

describe('the field boss announcement', () => {
  it('tells every player on the server when the boss appears and when it falls', async () => {
    const pat = await join('pat@example.com');
    const lee = await join('lee@example.com');
    mv.teleport(lee.entity, 2000, 100);
    // Its wait is one second: tick past it.
    await new Promise((r) => setTimeout(r, 1100));
    await ticksUntil(() => pat.heard.announced.length > 0, 'the appearance');
    await ticksUntil(() => lee.heard.announced.length > 0, 'lee to hear it too');
    expect(pat.heard.announced[0]).toBe('fb.spawn|mobs.name.boss');
    const boss = api
      .mobsIn(worldApi.field(1).id)
      .find((e) => api.mobOf(e)!.mob === BOSS && api.mobOf(e)!.deadAt === null)!;
    fight.damage(boss, 10_000, { source: pat.entity });
    await ticksUntil(() => pat.heard.announced.length > 1, 'the defeat');
    expect(pat.heard.announced[1]).toBe('fb.defeat|mobs.name.boss');
  });
});
