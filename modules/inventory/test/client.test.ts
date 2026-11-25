import { describe, expect, it } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import {
  bagMessage,
  expiredMessage,
  InventoryClient,
  quantityMessage,
  refusedMessage,
  tokensMessage,
  usedMessage,
  type InventoryNet,
  type StackView,
} from '../src/client.js';

/** The client half of inventory: what it keeps of what the server says. */

const arrows: StackView = {
  id: 7,
  item: 5,
  quantity: 1,
  place: 0,
  tab: 'consumable',
  slot: 2,
  grade: 'common',
  bound: false,
  boundAccount: false,
  expiresAt: 0,
  stats: [],
  upgradeSlots: -1,
  upgrades: 0,
};

describe('InventoryClient', () => {
  it('keeps a stack shot down to nothing, so a cancelled cast shows it again', () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const net: InventoryNet = {
      on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
        handlers.set(def.name, handler as (payload: unknown) => void);
        return () => handlers.delete(def.name);
      },
      send: () => {},
      flush: () => {},
    };
    const client = new InventoryClient(net);
    handlers.get(bagMessage.name)!({
      sizes: [{ tab: 'consumable', slots: 24 }],
      items: [arrows],
      defs: [],
    });
    expect(client.at('consumable', 2)?.quantity).toBe(1);
    // The last arrow is shot: the slot shows empty.
    handlers.get(quantityMessage.name)!({ id: 7, quantity: 0 });
    expect(client.at('consumable', 2)).toBeUndefined();
    expect(client.count(5)).toBe(0);
    // The cast is cancelled: the server gives it back, and the slot shows it again.
    handlers.get(quantityMessage.name)!({ id: 7, quantity: 1 });
    expect(client.at('consumable', 2)?.quantity).toBe(1);
    expect(client.count(5)).toBe(1);
  });

  it('marks a refused use as one, and keeps the wait of a cooldown group after a use', () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const sent: { name: string; payload: { request: string } }[] = [];
    const net: InventoryNet = {
      on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
        handlers.set(def.name, handler as (payload: unknown) => void);
        return () => handlers.delete(def.name);
      },
      send: (def, payload) => void sent.push({ name: def.name, payload: payload as never }),
      flush: () => {},
    };
    const client = new InventoryClient(net);
    const view = (id: number, group: string, cooldownMs = 2000) => ({
      id,
      name: '',
      icon: '',
      kind: 'consumable',
      equipType: '',
      tab: 'consumable',
      maxStack: 100,
      level: 0,
      part: '',
      usable: true,
      group,
      cooldownMs,
    });
    handlers.get(bagMessage.name)!({
      sizes: [{ tab: 'consumable', slots: 24 }],
      items: [
        { ...arrows, id: 1, item: 10, slot: 0 },
        { ...arrows, id: 2, item: 11, slot: 1 },
        { ...arrows, id: 3, item: 12, slot: 3 },
      ],
      defs: [view(10, 'hp'), view(11, 'hp'), view(12, 'item:12', 0)],
    });
    // A skill bar key: by item id.
    expect(client.useItem(10)).toBe(true);
    expect(sent[0]).toMatchObject({ name: 'inventory.use-item', payload: { item: 10 } });
    const first = sent[0]!.payload.request;
    // A second press of the group while the first is on its way is not sent: it would only
    // meet the wait the first one starts.
    expect(client.useItem(11)).toBe(false);
    expect(client.use('consumable', 1)).toBe(false);
    expect(sent).toHaveLength(1);
    // Its answer starts the group's wait, for every item of the group.
    handlers.get(usedMessage.name)!({ request: first, item: 10, group: 'hp', cooldownMs: 2000 });
    expect(client.cooling(11)).toMatchObject({ ms: 2000 });
    expect(client.cooling(11, performance.now() + 2001)).toBeUndefined();
    // While it waits, presses send nothing (the slot shows the wait).
    expect(client.useItem(11)).toBe(false);
    expect(sent).toHaveLength(1);
    // An item with no wait is sent at every press, answered or not.
    expect(client.useItem(12)).toBe(true);
    expect(client.use('consumable', 3)).toBe(true);
    expect(sent).toHaveLength(3);
    // A refused use is marked as one; another refusal is not.
    handlers.get(refusedMessage.name)!({
      request: sent[2]!.payload.request,
      messageKey: 'inventory.error.conditions',
      params: [{ key: 'seconds', value: '2' }],
    });
    expect(client.current.refused).toMatchObject({ use: true, params: { seconds: '2' } });
    client.move('consumable', 0, 5);
    handlers.get(refusedMessage.name)!({
      request: sent[3]!.payload.request,
      messageKey: 'inventory.error.empty',
      params: [],
    });
    expect(client.current.refused?.use).toBe(false);
  });

  it('lets a group be used again once a use of it was refused, without waiting', () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const sent: { name: string; payload: { request: string } }[] = [];
    const net: InventoryNet = {
      on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
        handlers.set(def.name, handler as (payload: unknown) => void);
        return () => handlers.delete(def.name);
      },
      send: (def, payload) => void sent.push({ name: def.name, payload: payload as never }),
      flush: () => {},
    };
    const client = new InventoryClient(net);
    handlers.get(bagMessage.name)!({
      sizes: [{ tab: 'consumable', slots: 24 }],
      items: [{ ...arrows, id: 1, item: 10, slot: 0 }],
      defs: [
        {
          id: 10,
          name: '',
          icon: '',
          kind: 'consumable',
          equipType: '',
          tab: 'consumable',
          maxStack: 100,
          level: 0,
          part: '',
          usable: true,
          group: 'potion',
          cooldownMs: 150,
        },
      ],
    });
    expect(client.useItem(10)).toBe(true);
    // Refused (stunned): no wait started, so the next press goes at once.
    handlers.get(refusedMessage.name)!({
      request: sent[0]!.payload.request,
      messageKey: 'inventory.error.blocked',
      params: [],
    });
    expect(client.useItem(10)).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it('keeps the tokens with their caps, and the latest expiry notice (B6.3b)', () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const net: InventoryNet = {
      on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
        handlers.set(def.name, handler as (payload: unknown) => void);
        return () => handlers.delete(def.name);
      },
      send: () => {},
      flush: () => {},
    };
    const client = new InventoryClient(net);
    handlers.get(tokensMessage.name)!({
      tokens: [
        { token: 'honor', amount: 90, cap: 100 },
        { token: 'tickets', amount: 5, cap: 0 },
      ],
      defs: [
        { key: 'honor', name: 'Honor', description: '', icon: '', source: 'Won in battle' },
        { key: 'tickets', name: 'Tickets', description: '', icon: '', source: '' },
      ],
      lost: [{ token: 'honor', amount: 30 }],
    });
    expect(client.current.tokens.map((t) => [t.key, t.amount, t.cap, t.source])).toEqual([
      ['honor', 90, 100, 'Won in battle'],
      ['tickets', 5, 0, ''],
    ]);
    expect(client.current.tokensLost).toEqual([{ token: 'honor', amount: 30 }]);
    expect(client.current.expired).toBeNull();
    handlers.get(expiredMessage.name)!({ items: [{ item: 30, quantity: 2 }], defs: [] });
    expect(client.current.expired?.items).toEqual([{ item: 30, quantity: 2 }]);
  });
});
