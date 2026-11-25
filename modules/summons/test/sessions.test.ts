import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { resourceDefs, startingKits, statDefs } from '@mmorpg/module-characters';
import combat, { weaponTypes, type CombatApi } from '@mmorpg/module-combat';
import world, { chunkRows, mapChunks, maps, type WorldApi } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions, {
  enteredWorld,
  enterWorld,
  resumeWorld,
  type SessionsApi,
} from '@mmorpg/module-sessions';
import skills from '@mmorpg/module-skills';
import summons, { summonDefs, summonRefused, type SummonsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * Logout with real sessions (design 2.26.2): a character that leaves takes its summons
 * with it; one that drops in a fight stays for the combat logout, and a resume takes over
 * the same entity, summons and all.
 */
let ts: TestServer;
let ctx: ModuleContext;
let api: SummonsApi;
let fight: CombatApi;
let worldApi: WorldApi;
let sessionsApi: SessionsApi;
const left: number[] = [];

const probe = defineModule({
  manifest: {
    id: 'probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      summons: '^0.1.0',
      combat: '^0.1.0',
      'core-world': '^0.1.0',
      sessions: '^0.1.0',
    },
  },
  register(c) {
    c.events.on(standardEvents.characterLeftWorld, (e) => void left.push(e.characterId));
  },
  start(c) {
    ctx = c;
    api = c.modules.api<SummonsApi>('summons')!;
    fight = c.modules.api<CombatApi>('combat')!;
    worldApi = c.modules.api<WorldApi>('core-world')!;
    sessionsApi = c.modules.api<SessionsApi>('sessions')!;
  },
});

const clients: GameClient[] = [];

beforeEach(async () => {
  await resetDatabase();
  left.length = 0;
  ts = testServer([
    accounts,
    characters,
    world,
    movement,
    sessions,
    combat,
    skills,
    summons,
    probe,
  ]);
  await ts.server.start();
  const a = { author: 'test' };
  const c = ts.server.content;
  await c.saveDraft(maps, maps.schema.parse({ id: 1, width: 30, height: 20 }), a);
  for (const row of chunkRows(1, new MapGrid({ width: 30, height: 20, tileSize: 32 }))) {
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
  await c.saveDraft(summonDefs, summonDefs.schema.parse({ id: 1, lifespan_ms: 60_000 }), a);
  expect((await c.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

const ticksUntil = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

/** A new connection on the account, entering (or coming back) as `enter` sends. */
async function connect(cookie: string, enter: (client: GameClient) => void) {
  const ticket = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket: token } = (await ticket.json()) as { ticket: string };
  const client = new GameClient();
  let entered: { entity: number; resumeToken: string } | undefined;
  client.on(enteredWorld, (m) => (entered = m));
  client.register(enterWorld, resumeWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token });
  clients.push(client);
  enter(client);
  client.flush();
  await ticksUntil(() => entered !== undefined, 'entered');
  return { client, entity: entered!.entity, resume: entered!.resumeToken };
}

async function join(email: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: email.split('@')[0] }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  const joined = await connect(cookie, (c) => c.send(enterWorld, { characterId: character.id }));
  return { ...joined, id: character.id, cookie };
}

const summonFor = (owner: number) => {
  const r = api.summon(owner, 1);
  if (!r.ok) throw new Error(r.reason);
  return r.entities[0]!;
};

describe('logout with sessions', () => {
  it('a character that leaves the world takes its summons with it', async () => {
    const pat = await join('pat@example.com');
    const turret = summonFor(pat.entity);
    pat.client.close();
    await ticksUntil(() => left.includes(pat.id), 'left the world');
    expect(worldApi.spaceOf(turret)).toBeUndefined();
    expect(fight.health(turret)).toBeUndefined();
    expect(api.summonOf(turret)).toBeUndefined();
  });

  it('one that drops in a fight keeps them through the combat logout and a resume', async () => {
    const pat = await join('pat@example.com');
    const turret = summonFor(pat.entity);
    // An attack puts it in combat: a drop leaves it in the world for a while.
    expect(fight.basicAttack(pat.entity, { facing: 0 })).toMatchObject({ ok: true });
    pat.client.close();
    // The server has seen the drop: the character lingers, its summons with it.
    await ticksUntil(() => sessionsApi.presence(pat.id)?.connected === false, 'the drop seen');
    for (let i = 0; i < 10; i++) ts.server.runTick();
    expect(left).toEqual([]);
    expect(api.ownerOf(turret)).toBe(pat.entity);
    const again = await connect(pat.cookie, (c) => c.send(resumeWorld, { token: pat.resume }));
    expect(again.entity).toBe(pat.entity);
    ts.server.runTick();
    expect(api.summonsOf(pat.entity)).toEqual([turret]);
    expect(left).toEqual([]);
  });

  it('one that drops in a fight and does not come back loses them as the linger ends', async () => {
    await ts.server.settings.set('sessions', { combatLogoutSeconds: 0.5 });
    const pat = await join('pat@example.com');
    const turret = summonFor(pat.entity);
    expect(fight.basicAttack(pat.entity, { facing: 0 })).toMatchObject({ ok: true });
    pat.client.close();
    await ticksUntil(() => sessionsApi.presence(pat.id)?.connected === false, 'the drop seen');
    expect(api.ownerOf(turret)).toBe(pat.entity);
    await ticksUntil(() => left.includes(pat.id), 'left after the linger');
    expect(worldApi.spaceOf(turret)).toBeUndefined();
    expect(fight.health(turret)).toBeUndefined();
    expect(api.summonOf(turret)).toBeUndefined();
  });

  it("tells the owner's client why a summoning effect made nothing", async () => {
    const pat = await join('pat@example.com');
    const told: { summon: number; messageKey: string }[] = [];
    pat.client.on(summonRefused, (m) => void told.push(m));
    await ctx.effects.run([{ type: 'summons.summon', params: { summon: 99 } }], {
      source: pat.entity,
      target: pat.entity,
    });
    await ticksUntil(() => told.length > 0, 'the refusal');
    expect(told).toEqual([{ summon: 99, messageKey: 'summons.error.unknown_summon' }]);
  });
});
