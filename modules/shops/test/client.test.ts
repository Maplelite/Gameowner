import { describe, expect, it } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import {
  doneMessage,
  refusedMessage,
  ShopClient,
  windowMessage,
  type ShopNet,
} from '../src/client.js';

/** The client half of shops: one request at a time, and what it keeps of what the server says. */

function setup() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const sent: { name: string; payload: Record<string, unknown> }[] = [];
  const net: ShopNet = {
    on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
      handlers.set(def.name, handler as (payload: unknown) => void);
      return () => handlers.delete(def.name);
    },
    send: (def, payload) => void sent.push({ name: def.name, payload: payload as never }),
    flush: () => {},
  };
  const client = new ShopClient(net);
  const hear = (def: { name: string }, payload: unknown) => handlers.get(def.name)!(payload);
  const open = () =>
    hear(windowMessage, {
      open: true,
      shop: 1,
      name: 'shops.name.general',
      gold: 100,
      buys: true,
      entries: [
        {
          id: 7,
          item: 1,
          bundle: 1,
          grade: '',
          price: 50,
          currency: 0,
          stock: 1,
          left: 3,
          ok: true,
          lockedText: '',
        },
      ],
      sells: [{ item: 1, unit: 5 }],
      buyback: [],
      defs: [{ id: 1, name: 'item.potion', icon: '', part: '', kind: 'consumable', level: 0 }],
    });
  return { client, sent, hear, open };
}

describe('ShopClient', () => {
  it('keeps the window the server sent, with stock by name and prices of the bag', () => {
    const { client, open } = setup();
    expect(client.current.open).toBe(false);
    open();
    expect(client.current).toMatchObject({ open: true, shop: 1, gold: 100, buys: true });
    expect(client.current.entries[0]).toMatchObject({ id: 7, stock: 'player', left: 3 });
    expect(client.current.sells.get(1)).toBe(5);
    expect(client.current.defs.get(1)!.name).toBe('item.potion');
  });

  it('sends nothing while no shop is open', () => {
    const { client, sent } = setup();
    expect(client.buy(7, 1)).toBe(false);
    expect(sent).toEqual([]);
  });

  it('holds a second click back until the first is answered, then sends the next with a new id', () => {
    const { client, sent, hear, open } = setup();
    open();
    expect(client.buy(7, 1)).toBe(true);
    expect(client.buy(7, 1)).toBe(false);
    expect(client.sell('misc', 0, 1)).toBe(false);
    expect(client.current.busy).toBe(true);
    expect(sent).toHaveLength(1);
    const first = sent[0]!.payload.request as string;
    hear(doneMessage, { request: first, kind: 0, item: 1, quantity: 1, amount: 50 });
    expect(client.current.busy).toBe(false);
    expect(client.current.done).toMatchObject({ kind: 'bought', quantity: 1, amount: 50 });
    expect(client.buy(7, 1)).toBe(true);
    expect(sent[1]!.payload.request).not.toBe(first);
  });

  it('frees the next request on a refusal and keeps its key and parameters', () => {
    const { client, sent, hear, open } = setup();
    open();
    client.buy(7, 2);
    hear(refusedMessage, {
      request: sent[0]!.payload.request,
      messageKey: 'shops.error.not_enough_gold',
      params: [{ key: 'amount', value: '100' }],
    });
    expect(client.current.refused).toMatchObject({
      messageKey: 'shops.error.not_enough_gold',
      params: { amount: '100' },
    });
    expect(client.current.busy).toBe(false);
    expect(client.buy(7, 1)).toBe(true);
  });

  it('closes its own window and tells the server', () => {
    const { client, sent, open } = setup();
    open();
    client.close();
    expect(client.current.open).toBe(false);
    expect(sent.map((s) => s.name)).toEqual(['shops.close']);
  });
});
