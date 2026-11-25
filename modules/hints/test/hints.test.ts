import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { type CharactersApi } from '@mmorpg/module-characters';
import world from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import hints, { hintDefs, hintsMessage, type HintsApi } from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

/**
 * First-time hints (B9.0): each shows once per character, when its trigger first happens
 * while the player is connected; two triggers at once show it once; switched off, nothing
 * shows and nothing is used up; a map hint names a real map.
 */

let ts: TestServer;
let ctx: ModuleContext;

const probe = defineModule({
  manifest: {
    id: 'hints-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: { hints: '^0.1.0', characters: '^0.1.0' },
  },
  start(c) {
    ctx = c;
  },
});

const service = () => ctx.modules.api<HintsApi>('hints')!;
const chars = () => ctx.modules.api<CharactersApi>('characters')!;

const HINTS = [
  { id: 1, text: 'hints.test.welcome', shows_on: 'enter', sort_order: 1 },
  { id: 2, text: 'hints.test.field', shows_on: 'map', map: 1, sort_order: 2 },
  { id: 3, text: 'hints.test.walk', shows_on: 'map', map: 1, sort_order: 1 },
  { id: 4, text: 'hints.test.level', shows_on: 'level' },
  { id: 5, text: 'hints.test.level3', shows_on: 'level', level: 3 },
  { id: 6, text: 'hints.test.pickup', shows_on: 'pickup' },
  { id: 7, text: 'hints.test.equip', shows_on: 'equip' },
];

async function publish(rows: Record<string, unknown>[] = HINTS) {
  const a = { author: 'test' };
  for (const r of rows) await ts.server.content.saveDraft(hintDefs, hintDefs.schema.parse(r), a);
  return ts.server.content.publish(a);
}

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, world, movement, sessions, hints, probe], {
    autoTick: true,
  });
  await ts.server.start();
  await ts.server.seed();
});

afterEach(async () => {
  await ts?.server.stop();
});

async function newCharacter(email: string, name: string) {
  const cookie = await signUp(ts, email);
  const res = await fetch(ts.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name }),
  });
  const { character } = (await res.json()) as { character: { id: number } };
  return { cookie, id: character.id };
}

/** A client in the world with the character, hearing its hints. */
async function enter(cookie: string, characterId: number) {
  const res = await fetch(ts.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: '{}',
  });
  const { ticket } = (await res.json()) as { ticket: string };
  const client = new GameClient();
  const heard: { id: number; text: string }[][] = [];
  let entered = false;
  client.on(enteredWorld, () => (entered = true));
  client.on(hintsMessage, (m) => void heard.push(m.hints));
  client.register(enterWorld);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId });
  client.flush();
  await until(() => entered, 5000, 'entered');
  return { client, heard, ids: () => heard.flat().map((h) => h.id) };
}

const settle = () => new Promise((r) => setTimeout(r, 300));

describe('first-time hints (B9.0)', () => {
  it('shows the enter and map hints once, in order, and never again', async () => {
    expect((await publish()).issues.filter((i) => i.severity === 'error')).toEqual([]);
    const { cookie, id } = await newCharacter('ana@example.com', 'Ana');
    const first = await enter(cookie, id);
    await until(() => first.ids().length === 3, 5000, 'the hints');
    // Entering's own first, then the map's in their order.
    expect(first.ids()).toEqual([1, 3, 2]);
    expect(first.heard.flat()[0]).toEqual({ id: 1, text: 'hints.test.welcome' });
    expect(await service().seen(id)).toEqual([1, 2, 3]);
    first.client.close();
    await settle();
    const again = await enter(cookie, id);
    await settle();
    expect(again.ids()).toEqual([]);
    again.client.close();
  });

  it('shows a level hint on the first level-up, and a hint for level 3 only there', async () => {
    await publish();
    const { cookie, id } = await newCharacter('bo@example.com', 'Bodo');
    const p = await enter(cookie, id);
    await until(() => p.ids().length === 3, 5000, 'the enter hints');
    await chars().progress.give(id, await chars().progress.expToNext(1));
    await until(() => p.ids().includes(4), 5000, 'the level hint');
    expect(p.ids()).not.toContain(5);
    await chars().progress.setLevel(id, 2);
    await chars().progress.give(id, await chars().progress.expToNext(2));
    await until(() => p.ids().includes(5), 5000, 'the level 3 hint');
    expect(p.ids().filter((x) => x === 4)).toHaveLength(1);
    p.client.close();
  });

  it('waits for the player: a trigger while offline uses nothing up', async () => {
    await publish();
    const { cookie, id } = await newCharacter('cy@example.com', 'Cyra');
    // Gear worn and an item picked up before the player entered (a starting kit).
    ctx.events.emit(standardEvents.itemEquipped, {
      characterId: id,
      itemId: 1,
      instanceId: 1,
      slot: 'weapon',
    });
    expect(await service().show(id, { on: 'pickup' })).toEqual([]);
    await settle();
    expect(await service().seen(id)).toEqual([]);
    const p = await enter(cookie, id);
    await until(() => p.ids().length === 3, 5000, 'the enter hints');
    // Picked up from the ground: the hint; an item from anywhere else is not a pickup.
    ctx.events.emit(standardEvents.itemObtained, {
      characterId: id,
      itemId: 1,
      quantity: 1,
      reason: 'quest',
    });
    await settle();
    expect(p.ids()).not.toContain(6);
    ctx.events.emit(standardEvents.itemObtained, {
      characterId: id,
      itemId: 1,
      quantity: 1,
      reason: 'pickup',
    });
    await until(() => p.ids().includes(6), 5000, 'the pickup hint');
    p.client.close();
  });

  it('shows a hint once when two triggers come at once', async () => {
    await publish();
    const { cookie, id } = await newCharacter('di@example.com', 'Dina');
    const p = await enter(cookie, id);
    await until(() => p.ids().length === 3, 5000, 'the enter hints');
    const [a, b] = await Promise.all([
      service().show(id, { on: 'equip' }),
      service().show(id, { on: 'equip' }),
    ]);
    expect([...a, ...b]).toEqual([7]);
    await settle();
    expect(p.ids().filter((x) => x === 7)).toHaveLength(1);
    p.client.close();
  });

  it('shows nothing and uses nothing up while switched off; a GM shows them again', async () => {
    await publish();
    await ts.server.settings.set('hints', { enabled: false });
    const { cookie, id } = await newCharacter('ed@example.com', 'Edda');
    const off = await enter(cookie, id);
    await settle();
    expect(off.ids()).toEqual([]);
    expect(await service().seen(id)).toEqual([]);
    off.client.close();
    await settle();
    await ts.server.settings.set('hints', { enabled: true });
    const on = await enter(cookie, id);
    await until(() => on.ids().length === 3, 5000, 'the hints once on');
    on.client.close();
    await settle();
    expect(await ts.server.executeCommand('hints.reset', { id })).toEqual({
      ok: true,
      output: `3 hints will show again for ${id}`,
    });
    expect(await service().seen(id)).toEqual([]);
  });

  it('refuses a map hint with no map, or a map the game has not got', async () => {
    const result = await publish([
      { id: 1, text: 'hints.test.a', shows_on: 'map' },
      { id: 2, text: 'hints.test.b', shows_on: 'map', map: 99 },
      { id: 3, text: 'hints.test.c', shows_on: 'enter', map: 1 },
    ]);
    expect(result.ok).toBe(false);
    const said = result.issues.map((i) => `${i.severity} ${i.key} ${i.message}`);
    expect(said).toEqual(
      expect.arrayContaining([
        'error 1 a map hint needs its map',
        'error 2 map 99 is not a map',
        'warning 3 only a map hint uses map',
      ]),
    );
  });
});
