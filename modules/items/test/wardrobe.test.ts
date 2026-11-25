import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { defineModule, MapGrid, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import accounts from '@mmorpg/module-accounts';
import characters, { startingKits } from '@mmorpg/module-characters';
import world, { chunkRows, mapChunks, maps } from '@mmorpg/module-core-world';
import movement from '@mmorpg/module-movement';
import paperdoll, { LookClient } from '@mmorpg/module-paperdoll';
import sessions, { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import items, {
  collectionMessage,
  collections,
  itemDefs,
  wardrobeMessage,
  wearCostume,
  type ItemsApi,
} from '../src/index.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { signUp } from '../../../tests/support/accounts.js';
import { until } from '../../../tests/support/wait.js';

let ts: TestServer;
let ctx: ModuleContext;
let api: ItemsApi;
const clients: GameClient[] = [];

const probe = defineModule({
  manifest: { id: 'probe', version: '1.0.0', layer: 'gameplay', requires: { items: '^0.1.0' } },
  start(c) {
    ctx = c;
    api = c.modules.api<ItemsApi>('items')!;
  },
});

beforeEach(async () => {
  await resetDatabase();
  ts = testServer([accounts, characters, world, movement, sessions, paperdoll, items, probe]);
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
  const hat = { id: 8, kind: 'costume', look: [{ layer: 'hat', part: 'lpc.hat.wizard' }] };
  await c.saveDraft(itemDefs, itemDefs.schema.parse(hat), a);
  await c.saveDraft(itemDefs, itemDefs.schema.parse({ id: 11, kind: 'material' }), a);
  await c.saveDraft(collections, collections.schema.parse({ key: 'hats', items: [8, 11] }), a);
  expect((await c.publish(a)).issues).toEqual([]);
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

const settle = (cond: () => boolean, what: string) =>
  until(
    () => {
      ts.server.runTick();
      return cond();
    },
    3000,
    what,
  );

/** Signs up, makes a character and enters the world with a client that hears items. */
async function enter(email: string, name: string, before?: (id: number) => Promise<void>) {
  const cookie = await signUp(ts, email);
  const post = (path: string, body: unknown) =>
    fetch(ts.server.url(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    }).then((r) => r.json() as Promise<Record<string, unknown>>);
  const { character } = (await post('/api/characters', { name })) as { character: { id: number } };
  await before?.(character.id);
  const { ticket } = (await post('/api/accounts/ticket', {})) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const seen = new LookClient(client);
  const heard = {
    wardrobe: [] as { owned: number[]; worn: number[] }[],
    collection: [] as { key: string; items: number[]; complete: boolean }[][],
  };
  let entity: number | undefined;
  client.on(enteredWorld, (m) => (entity = m.entity));
  client.on(wardrobeMessage, (m) => void heard.wardrobe.push(m));
  client.on(collectionMessage, (m) => void heard.collection.push(m.categories));
  client.register(enterWorld, wearCostume);
  await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: character.id });
  client.flush();
  await settle(() => entity !== undefined, `${name} entered`);
  return { id: character.id, entity: entity!, client, seen, heard };
}

describe('the wardrobe in play (B6.1)', () => {
  it('a costume put on from the wardrobe is seen by everyone nearby', async () => {
    const ana = await enter('ana@example.com', 'Ana', async (id) => {
      await api.collection.collect(id, 'hats', 8);
    });
    const bob = await enter('bob@example.com', 'Bob');
    // Entering the world sends the collection list and the wardrobe.
    await settle(() => ana.heard.wardrobe.length > 0, 'the wardrobe');
    expect(ana.heard.wardrobe.at(-1)).toEqual({ owned: [8], worn: [] });
    await settle(() => ana.heard.collection.length > 0, 'the collection');
    expect(ana.heard.collection.at(-1)).toEqual([{ key: 'hats', items: [8], complete: false }]);
    await settle(() => bob.heard.wardrobe.length > 0, "Bob's wardrobe");
    expect(bob.heard.wardrobe.at(-1)).toEqual({ owned: [], worn: [] });

    ana.client.send(wearCostume, { item: 8, worn: true });
    ana.client.flush();
    await settle(() => ana.heard.wardrobe.at(-1)?.worn[0] === 8, 'the costume worn');
    for (const p of [ana, bob]) {
      await settle(() => p.seen.look(ana.entity)?.hat?.part === 'lpc.hat.wizard', 'the hat seen');
    }

    // A costume not in the wardrobe changes nothing: the client is told the truth again.
    const told = bob.heard.wardrobe.length;
    bob.client.send(wearCostume, { item: 8, worn: true });
    bob.client.flush();
    await settle(() => bob.heard.wardrobe.length > told, 'the refusal');
    expect(bob.heard.wardrobe.at(-1)).toEqual({ owned: [], worn: [] });
    expect(ana.seen.look(bob.entity)?.hat).toBeUndefined();

    ana.client.send(wearCostume, { item: 8, worn: false });
    ana.client.flush();
    for (const p of [ana, bob]) {
      await settle(() => p.seen.look(ana.entity)?.hat === undefined, 'the hat off');
    }

    // A costume worn in a bag's costume slot (inventory's item events, B6.2) is seen too.
    const worn = { characterId: ana.id, itemId: 8, instanceId: 1, slot: 'costume_hat' };
    ctx.events.emit(standardEvents.itemEquipped, worn);
    for (const p of [ana, bob]) {
      await settle(() => p.seen.look(ana.entity)?.hat?.part === 'lpc.hat.wizard', 'the bag hat');
    }
    ctx.events.emit(standardEvents.itemUnequipped, worn);
    for (const p of [ana, bob]) {
      await settle(() => p.seen.look(ana.entity)?.hat === undefined, 'the bag hat off');
    }
  });

  it('a hand-in in a transaction reaches the client only after the commit', async () => {
    const ana = await enter('cy@example.com', 'Cyra');
    await settle(() => ana.heard.collection.length > 0, 'the collection');
    await settle(() => ana.heard.wardrobe.length > 0, 'the wardrobe');
    // Rolled back: nothing changes, and the client is told nothing.
    await expect(
      ts.server.db.transaction(async (tx) => {
        await api.collection.collect(ana.id, 'hats', 8, { tx });
        throw new Error('the bag was busy');
      }),
    ).rejects.toThrow('the bag was busy');
    // Committed: the client hears it once the caller reloads.
    await ts.server.db.transaction((tx) => api.collection.collect(ana.id, 'hats', 11, { tx }));
    await api.collection.reload(ana.id);
    await settle(() => ana.heard.collection.at(-1)?.[0]?.items.length === 1, 'the hand-in');
    expect(ana.heard.collection.at(-1)).toEqual([{ key: 'hats', items: [11], complete: false }]);
    // Messages come in order, so none before it showed the costume that rolled back.
    expect(ana.heard.collection.some((c) => c[0]!.items.includes(8))).toBe(false);
    expect(ana.heard.wardrobe.every((w) => w.owned.length === 0)).toBe(true);

    // The costume, committed: the wardrobe sent after the commit holds it.
    await ts.server.db.transaction((tx) => api.collection.collect(ana.id, 'hats', 8, { tx }));
    await api.collection.reload(ana.id);
    await settle(() => ana.heard.wardrobe.at(-1)?.owned[0] === 8, 'the costume in the wardrobe');
    expect(ana.heard.wardrobe.at(-1)).toEqual({ owned: [8], worn: [] });
    expect(ana.heard.collection.at(-1)).toEqual([{ key: 'hats', items: [8, 11], complete: true }]);

    // A switch of scope sends the list the character has now: the account's is empty.
    const told = ana.heard.collection.length;
    await ts.server.settings.set('items', { collectionScope: 'account' });
    await settle(() => ana.heard.collection.length > told, 'the account list');
    expect(ana.heard.collection.at(-1)).toEqual([{ key: 'hats', items: [], complete: false }]);
  });
});
