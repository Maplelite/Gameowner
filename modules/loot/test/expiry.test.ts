import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContentTypeDef } from '@mmorpg/sdk';
import { itemDefs } from '@mmorpg/module-items';
import type { TestServer } from '../../../tests/support/server.js';
import { lootTables } from '../src/index.js';
import {
  clock,
  content,
  fakeSummons,
  kill,
  MODULES,
  player,
  probe,
  refusal,
  start,
  type Reach,
} from './support.js';

/** Item services on the ground (B6.3b): an expiring item goes there too, on time. */

const LANTERN = 30; // expires 10 minutes after it is got
const OLD_TICKET = 33; // expired on a date long past
const CROWN = 34; // one of a kind
const TEN_MINUTES = 600_000;

let ts: TestServer;
let r: Reach;

afterEach(async () => {
  vi.restoreAllMocks();
  await ts.server.stop();
});

function rows(): [ContentTypeDef, Record<string, unknown>][] {
  const item = (row: Record<string, unknown>): [ContentTypeDef, Record<string, unknown>] => [
    itemDefs,
    row,
  ];
  return [
    ...content(),
    item({ id: LANTERN, kind: 'misc', max_stack: 10, expires_after_s: 600 }),
    item({ id: OLD_TICKET, kind: 'misc', expires_at: '2000-01-01T00:00:00Z' }),
    item({ id: CROWN, kind: 'misc', one_of_a_kind: true }),
    [lootTables, { key: 'old', entries: [{ item: OLD_TICKET, chance: 100 }] }],
    [lootTables, { key: 'crown', entries: [{ item: CROWN, chance: 100 }] }],
  ];
}

const boot = async () => {
  ts = await start([...MODULES, fakeSummons, probe((x) => (r = x))], rows());
  // Long enough on the ground that only the item's own time can take it.
  await ts.server.settings.set('loot', { groundSeconds: 3600, ownerSeconds: 0 });
};

const ground = () => r.loot.groundIn(r.world.field(1).id);

describe('expiring items on the ground (B6.3b)', () => {
  it('goes on time: a dropped item’s clock runs on the ground and takes it', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    clock.freeze();
    const [lantern] = (await r.inv.add(ana.id, [{ item: LANTERN }], { reason: 'test' })).value!;
    await r.inv.drop(ana.id, lantern!.tab, lantern!.slot, 1);
    await r.loot.idle();
    const [g] = ground();
    expect(g!.stack).toMatchObject({ item: LANTERN, expiresAt: lantern!.expiresAt });
    clock.pass(TEN_MINUTES - 1000);
    ts.server.runTick();
    expect(ground()).toHaveLength(1);
    clock.pass(2000);
    // Its time is up: nobody can pick it up, and the next tick takes it.
    expect(await refusal(r.loot.pickup(ana.id, g!.id))).toBe('expired');
    ts.server.runTick();
    expect(ground()).toEqual([]);
    expect(await r.inv.count(ana.id, LANTERN)).toBe(0);
  });

  it('never lies on the ground when its date has passed', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'old' }));
    expect(ground()).toHaveLength(1);
    ts.server.runTick();
    expect(ground()).toEqual([]);
  });
});

describe('one-of-a-kind items on the ground (B6.3b)', () => {
  it('stay for a character that has none: the holder cannot pick up another', async () => {
    await boot();
    const ana = await player(ts, r, 'ana@example.com', { x: 200, y: 200 });
    const bo = await player(ts, r, 'boris@example.com', { x: 210, y: 200 });
    await r.inv.add(ana.id, [{ item: CROWN }], { reason: 'test' });
    await r.loot.killed(kill(r, [{ entity: ana.entity, damage: 10 }], { table: 'crown' }));
    const [g] = ground();
    expect(await refusal(r.loot.pickup(ana.id, g!.id))).toBe('unique_held');
    // It lies there still, and the one with none takes it.
    expect(ground()).toHaveLength(1);
    await r.loot.pickup(bo.id, g!.id);
    expect(await r.inv.count(bo.id, CROWN)).toBe(1);
    expect(ground()).toEqual([]);
  });
});
