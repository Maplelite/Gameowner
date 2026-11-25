import { describe, expect, it } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import {
  pickTarget,
  selectTarget,
  TargetClient,
  targetMessage,
  type TargetNet,
  type TargetView,
} from '../src/client.js';

/** The client half of targeting (B5.5): tap picking and the target the server says. */

describe('pickTarget', () => {
  const drawn = new Map([
    [7, { x: 100, y: 100 }],
    [8, { x: 140, y: 100 }],
  ]);

  it('picks the body nearest the ground point, a little north of its feet', () => {
    // A tap on a sprite's chest lands behind its feet on the ground plane.
    expect(pickTarget({ x: 100, y: 84 }, drawn, { radius: 28, lift: 16 })).toBe(7);
    expect(pickTarget({ x: 136, y: 84 }, drawn, { radius: 28, lift: 16 })).toBe(8);
    // Between the two, the nearer one.
    expect(pickTarget({ x: 118, y: 84 }, drawn, { radius: 28, lift: 16 })).toBe(7);
    expect(pickTarget({ x: 122, y: 84 }, drawn, { radius: 28, lift: 16 })).toBe(8);
  });

  it('gives 0 for empty ground beyond the radius, and never the skipped entity', () => {
    expect(pickTarget({ x: 100, y: 40 }, drawn, { radius: 28, lift: 16 })).toBe(0);
    expect(pickTarget({ x: 100, y: 57 }, drawn, { radius: 28, lift: 16 })).toBe(7);
    expect(pickTarget({ x: 100, y: 55 }, drawn, { radius: 28, lift: 16 })).toBe(0);
    expect(pickTarget({ x: 100, y: 84 }, drawn, { radius: 28, lift: 16, skip: 7 })).toBe(0);
    expect(pickTarget({ x: 100, y: 84 }, new Map())).toBe(0);
  });
});

describe('TargetClient', () => {
  it('keeps what the server said, counts every answer and asks with taps', () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const sent: { name: string; payload: unknown }[] = [];
    const net: TargetNet = {
      on<T>(def: MessageDef<T>, handler: (payload: T) => void) {
        handlers.set(def.name, handler as (payload: unknown) => void);
        return () => handlers.delete(def.name);
      },
      send<T>(def: MessageDef<T>, payload: T) {
        sent.push({ name: def.name, payload });
      },
      flush() {},
    };
    const client = new TargetClient(net);
    const view: TargetView = {
      target: 9,
      relation: 2,
      color: 0x46a758,
      radius: 12,
      attacking: false,
      level: 3,
      hp: 50,
      maxHp: 100,
      panel: false,
      messageKey: '',
    };
    expect([client.current.target, client.received]).toEqual([0, 0]);
    handlers.get(targetMessage.name)!(view);
    // The same target again (a tap on empty ground) is still an answer.
    handlers.get(targetMessage.name)!(view);
    expect(client.current).toMatchObject({ target: 9, relation: 'friendly' });
    expect(client.received).toBe(2);
    client.select(0);
    expect(sent).toEqual([{ name: selectTarget.name, payload: { entity: 0 } }]);
  });
});
