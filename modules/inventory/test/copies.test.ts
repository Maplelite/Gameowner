import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContentRow } from '@mmorpg/sdk';
import { itemDefs, type ItemDef } from '@mmorpg/module-items';
import { keptChanges } from '../src/copies.js';
import {
  BOW,
  GREATSWORD,
  MODULES,
  newCharacter,
  POTION,
  SHIELD,
  start,
  SWORD,
  worldContent,
} from './support.js';
import { signUp } from '../../../tests/support/accounts.js';
import { TEST_DATABASE_URL, withClient } from '../../../tests/support/db.js';
import type { TestServer } from '../../../tests/support/server.js';

/**
 * What an item edit does not reach (E22a; docs/admin/issues.md 17): each copy keeps the stats,
 * grade, expiry time and binding it was made with. keptChanges names which of those a draft
 * changes; two editor routes count the copies players hold.
 */

const def = (row: Record<string, unknown>): ItemDef => itemDefs.schema.parse({ id: 1, ...row });

describe('keptChanges', () => {
  const base = def({
    kind: 'equipment',
    stats: [
      { stat: 'attack', base: 17, variance: 5 },
      { stat: 'max_hp', base: 10 },
    ],
  });
  const groups = (row: Record<string, unknown>) => keptChanges(base, def({ ...base, ...row }));

  it('names each group a copy keeps', () => {
    expect(groups({ stats: [{ stat: 'attack', base: 20, variance: 5 }, base.stats[1]] })).toEqual([
      'stats',
    ]);
    expect(groups({ stats: [{ stat: 'attack', base: 17, variance: 6 }, base.stats[1]] })).toEqual([
      'stats',
    ]);
    expect(groups({ stats: [...base.stats, { stat: 'str', base: 1 }] })).toEqual(['stats']);
    expect(groups({ grade: 'rare' })).toEqual(['grade']);
    expect(groups({ expires_after_s: 3600 })).toEqual(['expiry']);
    expect(groups({ bound_on_pickup: true })).toEqual(['binding']);
    expect(groups({ bind_to: 'account' })).toEqual(['binding']);
    expect(
      groups({
        stats: [{ stat: 'attack', base: 1 }],
        grade: 'rare',
        expires_after_s: 60,
        bind_to: 'account',
      }),
    ).toEqual(['stats', 'grade', 'expiry', 'binding']);
  });

  it('expiry: a date reaches every copy, a removed date does not (the sweep never clears one)', () => {
    const after = def({ ...base, expires_after_s: 3600 });
    const dated = def({ ...base, expires_at: '2027-01-31T23:59:00Z' });
    // "After a time" changed to "at a date": the sweep gives every held copy the date.
    expect(
      keptChanges(after, def({ ...after, expires_after_s: 0, expires_at: dated.expires_at })),
    ).toEqual([]);
    // The date cleared (Never): held copies keep it and still go at the old date.
    expect(keptChanges(dated, def({ ...dated, expires_at: '' }))).toEqual(['expiry']);
    // A date changed for another date reaches every copy.
    expect(keptChanges(dated, def({ ...dated, expires_at: '2028-01-01T00:00:00Z' }))).toEqual([]);
  });

  it('binding: only what held copies really keep', () => {
    // Bind when worn turned on: an unbound copy reads the live item the next time it is worn.
    expect(groups({ bound_on_equip: true })).toEqual([]);
    // Turned off: copies already bound by wearing stay bound.
    const worn = def({ ...base, bound_on_equip: true });
    expect(keptChanges(worn, def({ ...worn, bound_on_equip: false }))).toEqual(['binding']);
  });

  it('stats: only for items whose copies keep them (one per slot)', () => {
    const stack = def({ kind: 'consumable', max_stack: 100, stats: [{ stat: 'attack', base: 1 }] });
    expect(keptChanges(stack, def({ ...stack, stats: [{ stat: 'attack', base: 9 }] }))).toEqual([]);
  });

  it('names none for what every copy reads live, or stat lines only reordered', () => {
    expect(groups({ stats: [base.stats[1], base.stats[0]] })).toEqual([]);
    for (const row of [
      { expires_at: '2027-01-31T23:59:00Z' },
      { tier: 3 },
      { name: 'item.other.name' },
      { value: 500 },
      { level: 30 },
      { look: [{ layer: 'weapon_main', part: 'lpc.x' }] },
      { tradable: false },
    ]) {
      expect(groups(row), JSON.stringify(row)).toEqual([]);
    }
  });
});

describe('the copies routes', () => {
  let ts: TestServer;
  let designer: string;
  let player: string;
  let anaId: number;

  beforeAll(async () => {
    ts = await start(MODULES, worldContent());
    designer = await signUp(ts, 'dee@example.com');
    await ts.server.executeCommand('accounts.role', { email: 'dee@example.com', role: 'designer' });
    const ana = await newCharacter(ts, 'ana@example.com', 'Ana', undefined, { body: 'male' });
    const bo = await newCharacter(ts, 'bo@example.com', 'Bowen', undefined, { body: 'male' });
    player = ana.cookie;
    anaId = ana.id;
    const give = (character: number, item: number, quantity: number) =>
      ts.server.executeCommand('inventory.give', { character, item, quantity });
    await give(ana.id, SWORD, 2);
    await give(bo.id, SWORD, 1);
    await give(ana.id, POTION, 30);
  }, 60_000);

  afterAll(async () => {
    await ts?.server.stop();
  });

  const get = (path: string, cookie?: string) =>
    fetch(ts.server.url(`/api/inventory${path}`), { headers: cookie ? { cookie } : {} });

  it('counts the copies held and the holders, one entry per id asked, in that order', async () => {
    const res = await get(`/copies?items=${SWORD},${POTION},${SHIELD}`, designer);
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as {
      items: { item: number; name: string; copies: number; holders: number; changed: string[] }[];
    };
    expect(
      items.map(({ item, copies, holders, changed }) => ({ item, copies, holders, changed })),
    ).toEqual([
      { item: SWORD, copies: 3, holders: 2, changed: [] },
      { item: POTION, copies: 30, holders: 1, changed: [] },
      { item: SHIELD, copies: 0, holders: 0, changed: [] },
    ]);
    expect(items[0]!.name).toBe(`Item ${SWORD}`);
  });

  it('counts worn gear, a character’s storage and a stack in shared storage (one holder)', async () => {
    // Placed straight in the table: one worn and one in Ana's storage, five in an account's
    // shared storage.
    await withClient(async (c) => {
      await c.query(
        `INSERT INTO inventory_items (character_id, account_id, place, tab, slot, item_id, quantity)
         VALUES ($1, NULL, 'worn', 'test_slot', 0, $2, 1),
                ($1, NULL, 'storage', 'storage', 90, $2, 1),
                (NULL, 4242, 'storage', 'storage', 0, $2, 5)`,
        [anaId, GREATSWORD],
      );
    }, TEST_DATABASE_URL);
    const { items } = (await (await get(`/copies?items=${GREATSWORD}`, designer)).json()) as {
      items: { copies: number; holders: number }[];
    };
    expect(items[0]).toMatchObject({ copies: 7, holders: 2 });
  });

  it('is for the editor only, and refuses a bad list', async () => {
    expect((await get(`/copies?items=${SWORD}`, player)).status).toBe(403);
    expect((await get(`/copies?items=${SWORD}`)).status).toBe(401);
    expect((await get('/copies?items=abc', designer)).status).toBe(400);
    const many = Array.from({ length: 501 }, (_, i) => i + 1).join(',');
    expect((await get(`/copies?items=${many}`, designer)).status).toBe(400);
    expect((await get('/copies?items=', designer)).status).toBe(400);
    // Above the database's integer: refused, not a server error.
    expect((await get('/copies?items=2147483648', designer)).status).toBe(400);
    expect((await get(`/copies/changed`, player)).status).toBe(403);
  });

  it('lists the drafts that change what held copies keep, with their copies', async () => {
    const author = { author: 'test' };
    const live = (id: number) => ts.server.content.snapshot().get(itemDefs, id)!;
    const save = (row: ItemDef) =>
      ts.server.content.saveDraft(itemDefs, row as ContentRow<typeof itemDefs>, author);
    await save({ ...live(SWORD), stats: [{ stat: 'attack', base: 20, variance: 5 }] });
    await save({ ...live(POTION), expires_after_s: 3600 });
    await save({ ...live(SHIELD), value: 99 });
    await save({ ...live(BOW), grade: 'rare' });
    const res = await get('/copies/changed', designer);
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as {
      items: { item: number; copies: number; holders: number; changed: string[] }[];
    };
    expect(items.map(({ item, copies, changed }) => ({ item, copies, changed }))).toEqual([
      { item: SWORD, copies: 3, changed: ['stats'] },
      { item: POTION, copies: 30, changed: ['expiry'] },
    ]);
    // The same draft through the first route.
    const one = (await (await get(`/copies?items=${SWORD}`, designer)).json()) as {
      items: { changed: string[] }[];
    };
    expect(one.items[0]!.changed).toEqual(['stats']);
  });
});
