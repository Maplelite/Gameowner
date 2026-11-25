import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import type { MessageDef } from '@mmorpg/sdk';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import {
  gainedMessage,
  goneMessage,
  groundMessage,
  LootClient,
  pickupMessage,
  refusedMessage,
  type GroundView,
  type LootNet,
} from '../src/client.js';
import type { TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';
import { kill, MODULES, player, probe, start, SWORD, type Reach } from './support.js';

const item = (id: number, extra: Partial<GroundView> = {}): GroundView => ({
  id,
  x: 100,
  y: 100,
  item: SWORD,
  quantity: 1,
  grade: 'normal',
  color: '#ffffff',
  name: 'item.sword',
  icon: '',
  part: '',
  mine: false,
  freeIn: 0,
  fresh: true,
  ...extra,
});

describe('LootClient', () => {
  it('keeps the ground, marks the owner’s items until they are free and finds the nearest', () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const sent: unknown[] = [];
    const net: LootNet = {
      on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
        handlers.set(def.name, handler as (payload: unknown) => void);
        return () => handlers.delete(def.name);
      },
      send: (_def, payload) => void sent.push(payload),
      flush: () => {},
    };
    let now = 1000;
    const client = new LootClient(net, () => now);
    const hear = <T>(def: MessageDef<T>, payload: T) => handlers.get(def.name)!(payload);
    hear(groundMessage, {
      reset: true,
      range: 40,
      items: [
        item(1, { x: 130, mine: true, freeIn: 5000 }),
        item(2, { x: 110, freeIn: 5000 }),
        item(3, { x: 200 }),
      ],
    });
    expect(client.size).toBe(3);
    // Item 2 is nearer but someone else's for five seconds: item 1, which is mine, is offered.
    expect(client.nearest(100, 100)?.id).toBe(1);
    expect(client.marked(client.get(1)!)).toBe(true);
    now += 5001;
    expect(client.marked(client.get(1)!)).toBe(false);
    expect(client.nearest(100, 100)?.id).toBe(2);
    // Item 3 is out of reach.
    hear(goneMessage, { ids: [1, 2] });
    expect(client.nearest(100, 100)).toBeUndefined();
    client.pickup(3);
    expect(sent).toEqual([{ id: 3 }]);
    // A map change sends everything again.
    hear(groundMessage, { reset: true, range: 40, items: [item(9)] });
    expect([...client.values()].map((g) => g.id)).toEqual([9]);
    const gained = vi.fn();
    const refused = vi.fn();
    client.onGained(gained);
    client.onRefused(refused);
    hear(gainedMessage, { exp: 0, gold: 15, item: 0, quantity: 0, name: '' });
    hear(refusedMessage, { id: 9, messageKey: 'loot.error.too_far' });
    expect(gained).toHaveBeenCalledWith({ exp: 0, gold: 15, item: 0, quantity: 0, name: '' });
    expect(refused).toHaveBeenCalledWith('loot.error.too_far');
  });
});

describe('loot over the wire', () => {
  let ts: TestServer;
  const clients: GameClient[] = [];

  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await ts.server.stop();
  });

  it('tells the players on the map, takes the pick-up key and refuses with a key', async () => {
    let r!: Reach;
    ts = await start([...MODULES, probe((x) => (r = x))]);
    // Ana comes in through a client; Boris stands on the map with none.
    const ana = await player(ts, r, 'ana@example.com', { x: 100, y: 100 }, 1, false);
    const boris = await player(ts, r, 'boris@example.com', { x: 110, y: 100 });
    const res = await fetch(ts.server.url('/api/accounts/ticket'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ana.cookie },
      body: '{}',
    });
    const { ticket } = (await res.json()) as { ticket: string };
    const client = new GameClient();
    clients.push(client);
    let entered = false;
    const lists: { reset: boolean; items: GroundView[] }[] = [];
    const gone: number[][] = [];
    const refused: string[] = [];
    const gained: number[] = [];
    client.on(enteredWorld, () => (entered = true));
    client.on(groundMessage, (m) => void lists.push(m));
    client.on(goneMessage, (m) => void gone.push(m.ids));
    client.on(refusedMessage, (m) => void refused.push(m.messageKey));
    client.on(gainedMessage, (m) => void gained.push(m.exp || m.gold || m.item));
    client.register(enterWorld, pickupMessage);
    await client.connect({ url: ts.server.wsUrl(), clientBuild: 1, token: ticket });
    client.send(enterWorld, { characterId: ana.id });
    client.flush();
    const tick = () => ts.server.runTick();
    const wait = (cond: () => boolean, what: string) =>
      until(
        () => {
          tick();
          return cond();
        },
        5000,
        what,
      );
    await wait(() => entered && lists.length > 0, 'entered');
    expect(lists[0]).toMatchObject({ reset: true, items: [] });
    const anaEntity = r.combat.entityOf(ana.id)!;
    // Boris did most: his for five seconds. Ana's client hears of them, not hers.
    await r.loot.killed(
      kill(
        r,
        [
          { entity: boris.entity, damage: 60 },
          { entity: anaEntity, damage: 40 },
        ],
        { table: 'slime', at: { x: 100, y: 100 } },
      ),
    );
    await wait(() => lists.length > 1 && gained.length > 0, 'the drops');
    const drops = lists[1]!;
    expect(drops.reset).toBe(false);
    expect(drops.items.map((i) => [i.item, i.mine, i.fresh])).toEqual([
      [SWORD, false, true],
      [2, false, true],
      [0, false, true],
    ]);
    expect(drops.items[0]!.freeIn).toBeGreaterThan(4000);
    expect(drops.items[0]!.name).toBe('item.sword');
    expect(drops.items[2]!.name).toBe('loot.gold');
    expect(gained[0]).toBe(40);
    // Pressing the pick-up key on Boris's sword: refused, with the string key.
    client.send(pickupMessage, { id: drops.items[0]!.id });
    client.flush();
    await wait(() => refused.length > 0, 'a refusal');
    expect(refused).toEqual(['loot.error.not_yours']);
    // Boris takes it: Ana's client sees it go.
    await r.loot.pickup(boris.id, drops.items[0]!.id);
    await wait(() => gone.length > 0, 'gone');
    expect(gone[0]).toEqual([drops.items[0]!.id]);
    // A pickup that fails (here a gold rule that breaks) is answered too, so a held key
    // does not wait on nothing; the gold stays where it was.
    const mine = await r.loot.killed(
      kill(r, [{ entity: anaEntity, damage: 100 }], { table: 'slime', at: { x: 100, y: 100 } }),
    );
    const pile = mine.drops.find((id) => (r.loot.item(id)?.gold ?? 0) > 0)!;
    const stop = r.loot.goldShares.register('test.broken', () => {
      throw new Error('a broken rule');
    });
    client.send(pickupMessage, { id: pile });
    client.flush();
    await wait(() => refused.length > 1, 'the failure');
    expect(refused[1]).toBe('loot.error.failed');
    expect(r.loot.item(pile)).toBeDefined();
    stop();
    // Ana goes to map 2, where nothing lies: her client hears all of it, which is nothing.
    const seen = lists.length;
    r.world.moveTo(anaEntity, r.world.field(2).id, { x: 50, y: 50 });
    await wait(() => lists.length > seen, 'the new map');
    expect(lists.at(-1)).toMatchObject({ reset: true, items: [] });
  });
});
