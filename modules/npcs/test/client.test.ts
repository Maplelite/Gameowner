import { describe, expect, it, vi } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import {
  closedMessage,
  closeMessage,
  dialogueMessage,
  MARKERS,
  MISSED_SWEEPS,
  NpcClient,
  npcInfo,
  refusedMessage,
  roleMessage,
  talkMessage,
  type NpcInfo,
  type NpcNet,
} from '../src/client.js';

/** A connection that delivers what the test says the server says, and keeps what is sent. */
function fakeNet() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const sent: [string, unknown][] = [];
  const net: NpcNet = {
    on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
      handlers.set(def.name, handler as (payload: unknown) => void);
      return () => handlers.delete(def.name);
    },
    send: (def, payload) => void sent.push([def.name, payload]),
    flush: () => {},
  };
  const hear = <T>(def: MessageDef<T>, payload: T) => handlers.get(def.name)!(payload);
  return { net, hear, sent };
}

const info = (entity: number, extra: Partial<NpcInfo> = {}): NpcInfo => ({
  entity,
  npc: 1,
  name: 'npcs.name.keeper',
  look: 'sheet:slime',
  radius: 12,
  range: 96,
  marker: MARKERS.indexOf('talk'),
  shown: true,
  idle: 'stand',
  hp: 0,
  maxHp: 0,
  talk: true,
  ...extra,
});

describe('NpcClient (B6.6)', () => {
  it('keeps each NPC as this player sees it and finds the nearest shown one in range', () => {
    const { net, hear } = fakeNet();
    const client = new NpcClient(net);
    const changed = vi.fn();
    client.onChange(changed);
    hear(npcInfo, info(10));
    hear(npcInfo, info(11, { marker: MARKERS.indexOf('ready') }));
    hear(npcInfo, info(12, { shown: false }));
    expect(client.get(11)?.marker).toBe('ready');
    expect(changed).toHaveBeenCalledTimes(3);
    // The same again changes nothing; a marker or a look that changes is told.
    hear(npcInfo, info(10));
    expect(changed).toHaveBeenCalledTimes(3);
    hear(npcInfo, info(10, { marker: MARKERS.indexOf('available') }));
    expect(changed).toHaveBeenCalledTimes(4);
    const where = new Map([
      [10, { x: 150, y: 100 }],
      [11, { x: 120, y: 100 }],
      [12, { x: 101, y: 100 }],
    ]);
    // 12 is nearest but hidden; 11 is next, within its 96 pixels.
    expect(client.nearest(100, 100, (e) => where.get(e))).toBe(11);
    expect(client.distance).toBe(20);
    // Out of everyone's range, or not drawn: none.
    expect(client.nearest(400, 100, (e) => where.get(e))).toBe(0);
    expect(client.nearest(100, 100, () => undefined)).toBe(0);
  });

  it('leaves an animal that does not talk out of the nearest NPC', () => {
    const { net, hear } = fakeNet();
    const client = new NpcClient(net);
    hear(npcInfo, info(10));
    hear(npcInfo, info(11, { talk: false }));
    expect(client.get(11)?.talk).toBe(false);
    const where = new Map([
      [10, { x: 150, y: 100 }],
      [11, { x: 101, y: 100 }],
    ]);
    expect(client.nearest(100, 100, (e) => where.get(e))).toBe(10);
    expect(client.nearest(101, 100, (e) => (e === 11 ? where.get(e) : undefined))).toBe(0);
  });

  it('asks to talk, choose a role and close, and hears dialogues, closings and refusals', () => {
    const { net, hear, sent } = fakeNet();
    const client = new NpcClient(net);
    const dialogues = vi.fn();
    const closed = vi.fn();
    const refused = vi.fn();
    client.onDialogue(dialogues);
    client.onClosed(closed);
    client.onRefused(refused);
    client.talk(10);
    hear(dialogueMessage, {
      entity: 10,
      npc: 1,
      name: 'n',
      look: '',
      text: 'g',
      buttons: [{ role: 'storage', label: 'inventory.role.storage' }],
    });
    expect(client.talking).toBe(10);
    expect(dialogues).toHaveBeenCalledOnce();
    client.chooseRole(10, 'storage');
    expect(client.talking).toBe(0);
    // Closing what is not open sends nothing.
    client.close(10);
    hear(dialogueMessage, { entity: 11, npc: 1, name: '', look: '', text: '', buttons: [] });
    client.close(11);
    hear(closedMessage, { entity: 12 });
    hear(refusedMessage, { entity: 13, messageKey: 'npcs.error.too_far' });
    expect(sent).toEqual([
      [talkMessage.name, { entity: 10 }],
      [roleMessage.name, { entity: 10, role: 'storage' }],
      [closeMessage.name, { entity: 11 }],
    ]);
    expect(closed).toHaveBeenCalledWith(12);
    expect(refused).toHaveBeenCalledWith(13, 'npcs.error.too_far');
  });

  it('forgets an NPC that stays off the screen for a few sweeps', () => {
    const { net, hear } = fakeNet();
    const client = new NpcClient(net);
    hear(npcInfo, info(10));
    hear(npcInfo, info(11));
    for (let i = 0; i < MISSED_SWEEPS - 1; i++) client.sweep((e) => e === 10);
    expect(client.size).toBe(2);
    client.sweep((e) => e === 10);
    expect(client.has(10)).toBe(true);
    expect(client.has(11)).toBe(false);
  });
});
