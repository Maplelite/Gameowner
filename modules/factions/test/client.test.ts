import { describe, expect, it } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import { FactionClient, sidesMessage, tagMessage } from '../src/client.js';

/** A net that lets the test send what the server would. */
function net() {
  const handlers = new Map<string, (payload: never) => void>();
  return {
    on<T>(def: MessageDef<T>, handler: (payload: T) => void) {
      handlers.set(def.name, handler as (payload: never) => void);
      return () => handlers.delete(def.name);
    },
    send<T>(def: MessageDef<T>, payload: T) {
      handlers.get(def.name)?.(payload as never);
    },
    count: () => handlers.size,
  };
}

const SIDES = [
  { id: 1, name: 'g.one', color: '#2fa39a', emblem: '' },
  { id: 2, name: 'g.two', color: '#e0aa2e', emblem: '' },
];

describe('the faction client', () => {
  it('keeps the sides and the side of each body, and forgets a body whose side is 0', () => {
    const n = net();
    const client = new FactionClient(n);
    let changes = 0;
    client.onChange(() => changes++);
    // A tag before the sides are known gives no side yet.
    n.send(tagMessage, { entity: 7, faction: 2 });
    expect(client.sideOf(7)).toBeUndefined();
    n.send(sidesMessage, { sides: SIDES });
    expect(client.sideOf(7)).toEqual(SIDES[1]);
    expect(client.sideOf(8)).toBeUndefined();
    n.send(tagMessage, { entity: 8, faction: 1 });
    expect([...client.entities()].sort()).toEqual([7, 8]);
    // The body leaves view: the server sends side 0.
    n.send(tagMessage, { entity: 7, faction: 0 });
    expect(client.sideOf(7)).toBeUndefined();
    expect([...client.entities()]).toEqual([8]);
    expect(changes).toBe(4);
    client.forget(8);
    expect([...client.entities()]).toEqual([]);
  });

  it('stops listening when disposed', () => {
    const n = net();
    const client = new FactionClient(n);
    client.dispose();
    expect(n.count()).toBe(0);
    n.send(tagMessage, { entity: 1, faction: 1 });
    expect([...client.entities()]).toEqual([]);
  });
});
