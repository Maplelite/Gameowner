import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { resourceDefs, startingKits, statDefs } from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import { healthMessage } from '@mmorpg/module-combat/client';
import world, { chunkRows, mapChunks, maps } from '@mmorpg/module-core-world';
import movement, { type MovementApi } from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import summons, { summonDefs, type SummonsApi } from '../src/index.js';
import { summonInfo } from '../src/client.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * Which summon an entity is (B5.9b): `summons.info` to each client that sees it, once per
 * sight, with its look, owner, name, level and HP, so clients draw it as monsters are
 * drawn and do not count it as a player nearby. Its look is checked at publish.
 */

let ts: TestServer;
let api: SummonsApi;
let fight: CombatApi;
let mv: MovementApi;

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { summons: '^0.1.0', combat: '^0.1.0', movement: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<SummonsApi>('summons')!;
    fight = c.modules.api<CombatApi>('combat')!;
    mv = c.modules.api<MovementApi>('movement')!;
  },
});

const a = { author: 'test' };
const WOLF = 'body=lpc.male.body_skeleton head=lpc.male.heads_skeleton';

async function publish(extra: () => Promise<void> = async () => {}) {
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 60, height: 10 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 60, height: 10, tileSize: 32 }))) {
    await c.saveDraft(mapChunks, row, a);
  }
  await c.saveDraft(
    startingKits,
    startingKits.schema.parse({ key: 'default', map_id: 1, x: 100, y: 100 }),
    a,
  );
  await c.saveDraft(
    statDefs,
    statDefs.schema.parse({ key: 'max_hp', kind: 'base', default_value: 100 }),
    a,
  );
  await c.saveDraft(resourceDefs, resourceDefs.schema.parse({ key: 'hp', max_stat: 'max_hp' }), a);
  await c.saveDraft(
    weaponTypes,
    weaponTypes.schema.parse({ key: 'bare_hands', hands: 0, damage_max: '10', attack_ms: 100 }),
    a,
  );
  await c.saveDraft(
    summonDefs,
    summonDefs.schema.parse({
      id: 1,
      name: 'summons.name.wolf',
      sprite: WOLF,
      hp: 40,
      lifespan_ms: 600_000,
    }),
    a,
  );
  await extra();
  return c.publish(a);
}

beforeEach(async () => {
  await resetDatabase();
  // Cells of 256 pixels, one around: a player sees about 750 pixels each way.
  ts = testServer(
    [accounts, characters, world, movement, sessions, combat, skills, summons, probe],
    {
      interest: { cellSize: 256, radiusCells: 1 },
    },
  );
  await ts.server.start();
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

const clients: GameClient[] = [];

interface Info {
  entity: number;
  summon: number;
  owner: number;
  name: string;
  level: number;
  look: string;
  hp: number;
  maxHp: number;
}

const ticksUntil = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    5000,
    what,
  );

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
  const heard = { info: [] as Info[], health: 0 };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(summonInfo, (m) => void heard.info.push(m));
  client.on(healthMessage, () => void heard.health++);
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  clients.push(client);
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await ticksUntil(() => entity !== undefined, 'entered');
  return { client, entity: entity!, characterId: character.id, heard };
}

/** Waits for the server's own message to this client: all sent before has arrived. */
async function synced(p: Awaited<ReturnType<typeof join>>) {
  const n = p.heard.health;
  fight.sendHealth(p.characterId);
  await ticksUntil(() => p.heard.health > n, 'the round trip');
}

describe('which summon an entity is (summons.info)', () => {
  it('comes once per sight to everyone who sees it, with its owner, look and HP, and again after it comes back into view', async () => {
    expect((await publish()).issues).toEqual([]);
    const p = await join('ana@example.com');
    const q = await join('bowen@example.com');
    const r = api.summon(p.entity, 1);
    expect(r.ok).toBe(true);
    const wolf = (r as { entities: number[] }).entities[0]!;
    await ticksUntil(() => p.heard.info.length === 1 && q.heard.info.length === 1, 'the info');
    for (const who of [p, q]) {
      expect(who.heard.info[0]).toMatchObject({
        entity: wolf,
        summon: 1,
        owner: p.entity,
        name: 'summons.name.wolf',
        look: WOLF,
        hp: 40,
        maxHp: 40,
      });
    }
    for (let i = 0; i < 5; i++) ts.server.runTick();
    await synced(p);
    expect(p.heard.info).toHaveLength(1);
    // Players are not summons: nobody is told about them.
    expect(p.heard.info.some((i) => i.entity === p.entity || i.entity === q.entity)).toBe(false);

    // Out of q's view and back: told again, with the HP it has now.
    fight.damage(wolf, 15);
    mv.teleport(q.entity, 1800, 100);
    for (let i = 0; i < 4; i++) ts.server.runTick();
    mv.teleport(q.entity, 120, 100);
    await ticksUntil(() => q.heard.info.length === 2, 'the info again');
    expect(q.heard.info[1]).toMatchObject({ entity: wolf, hp: 25, maxHp: 40 });
  });

  it('refuses a look it cannot read at publish', async () => {
    const result = await publish(async () => {
      await ts.server.content.saveDraft(
        summonDefs,
        summonDefs.schema.parse({ id: 2, sprite: 'snout=lpc.x' }),
        a,
      );
    });
    expect(result.issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([
      expect.stringContaining('sprite: snout is not a paper-doll layer'),
    ]);
  });
});
