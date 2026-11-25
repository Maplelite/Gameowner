import { describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import type { PaperdollLibrary, SheetDef } from '@mmorpg/render-core';
import { mobInfo } from '@mmorpg/module-mobs/client';
import { summonInfo } from '@mmorpg/module-summons/client';
import { MISSED_SWEEPS, MonsterBook } from '../src/game/monsters.js';

interface Info {
  entity: number;
  mob: number;
  name: string;
  level: number;
  look: string;
  rank: number;
  radius: number;
  hp: number;
  maxHp: number;
}

/** A connection that hands `mobs.info` and `summons.info` to whoever listens. */
function fakeClient() {
  const heard = new Map<string, (m: unknown) => void>();
  const client = {
    on: (def: { name: string }, fn: (m: unknown) => void) => {
      heard.set(def.name, fn);
      return () => heard.delete(def.name);
    },
  } as unknown as GameClient;
  const summon = (m: { entity: number; summon: number; owner: number; look: string }) =>
    heard.get(summonInfo.name)?.({
      name: 'summons.name.wolf',
      level: 4,
      radius: 12,
      hp: 30,
      maxHp: 30,
      ...m,
    });
  const send = (m: Partial<Info> & { entity: number; look: string }) =>
    heard.get(mobInfo.name)?.({
      mob: 1,
      name: 'mobs.name.x',
      level: 1,
      rank: 0,
      radius: 12,
      hp: 50,
      maxHp: 50,
      ...m,
    });
  return { client, send, summon, listening: () => heard.size > 0 };
}

/** Parts the art has: anything but `missing`. */
const library = {
  part: (id: string) => (id.includes('missing') ? undefined : { id }),
  palette: () => undefined,
} as unknown as PaperdollLibrary;

const slime = { frame: 64, foot: 17 } as unknown as SheetDef;

describe('a fight on screen (B5.9b)', () => {
  it('knows which monster an entity is and how to draw it: a sheet, a paper doll or a stand-in', () => {
    // The sheets load later than the first monster comes.
    const art: { sheets?: Map<string, SheetDef> } = {};
    const book = new MonsterBook(() => art.sheets);
    const looked: number[] = [];
    book.onLook = (e) => void looked.push(e);
    const net = fakeClient();
    book.attach(net.client);
    net.send({ entity: 7, look: 'sheet:slime', rank: 2 });
    net.send({ entity: 8, look: 'body=lpc.male.body_skeleton head=lpc.male.missing_head' });
    net.send({ entity: 9, look: 'sheet:nothing' });
    net.send({ entity: 10, look: 'this is no look' });
    expect(looked).toEqual([7, 8, 9, 10]);
    expect(book.get(7)).toMatchObject({ rank: 'boss', hp: 50, maxHp: 50 });
    // Players and the rest are no monsters; a sheet monster waits while the sheets load.
    expect(book.body(1, library)).toBeUndefined();
    expect(book.body(7, library)).toBeUndefined();
    art.sheets = new Map([['slime', slime]]);
    expect(book.body(7, library)).toEqual({ sheet: slime });
    // Parts the art lacks are left off; a sheet or a look nobody knows draws a stand-in.
    expect(book.body(8, library)).toEqual({ look: { body: { part: 'lpc.male.body_skeleton' } } });
    expect(book.body(9, library)).toEqual({ standIn: true });
    expect(book.body(10, library)).toEqual({ standIn: true });
    // Its bar goes over its head: the sheet's frame above its feet.
    expect(book.height(7)).toBe(64 - 17 + 4);
    expect(book.height(8)).toBe(64);
    // Hits move its HP; the same monster told again draws nothing new.
    book.setHp(7, 20, 50);
    expect(book.get(7)?.hp).toBe(20);
    net.send({ entity: 7, look: 'sheet:slime', hp: 20 });
    expect(looked).toEqual([7, 8, 9, 10]);
    book.forget(7);
    expect(book.get(7)).toBeUndefined();
    book.detach();
    expect(net.listening()).toBe(false);
  });

  it("knows summons too, with their owner, drawn as monsters are; paper dolls wait for the art's parts", () => {
    const book = new MonsterBook(() => new Map());
    const net = fakeClient();
    book.attach(net.client);
    net.summon({ entity: 20, summon: 5, owner: 1, look: 'body=lpc.male.body_skeleton' });
    expect(book.get(20)).toMatchObject({
      kind: 'summon',
      mob: 5,
      owner: 1,
      level: 4,
      name: 'summons.name.wolf',
      rank: 'normal',
    });
    // No parts library yet: it waits, it is not drawn as a stand-in for good.
    expect(book.body(20, undefined)).toBeUndefined();
    expect(book.body(20, library)).toEqual({ look: { body: { part: 'lpc.male.body_skeleton' } } });
  });

  it('forgets what stayed out of the snapshot for a few sweeps; what comes back is kept', () => {
    const book = new MonsterBook(() => new Map());
    const net = fakeClient();
    book.attach(net.client);
    net.send({ entity: 7, look: 'sheet:slime' });
    net.send({ entity: 8, look: 'sheet:slime' });
    for (let i = 0; i < MISSED_SWEEPS - 1; i++) book.sweep((e) => e === 8);
    // 7 comes back just in time: its count starts again.
    book.sweep((e) => e === 7 || e === 8);
    for (let i = 0; i < MISSED_SWEEPS - 1; i++) book.sweep((e) => e === 8);
    expect(book.get(7)).toBeDefined();
    book.sweep((e) => e === 8);
    expect(book.get(7)).toBeUndefined();
    expect(book.get(8)).toBeDefined();
    expect(book.size).toBe(1);
  });
});
