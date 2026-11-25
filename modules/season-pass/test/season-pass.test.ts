import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule, type ContentRow, type ContentTypeDef } from '@mmorpg/sdk';
import quests from '@mmorpg/module-quests';
import type { InventoryApi } from '@mmorpg/module-inventory';
import { lineMessage } from '@mmorpg/module-chat';
import type { GameClient } from '@mmorpg/client-core';
import seasonPass, {
  passQuests,
  rewards,
  seasons,
  stateMessage,
  type SeasonPassApi,
} from '../src/index.js';
import { SeasonPassClient } from '../src/client.js';
import { content, join, MODULES, ORE, POTION, ticksUntil } from '../../mail/test/support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * The seasonal pass (owner, 18 November): free; pass EXP from the season's quests and a little
 * from play (capped each day); 50 levels; each level's points buy any reward on the season's
 * list, up to each reward's times; a season runs two months, and none runs outside its dates.
 */

let ts: TestServer;
let api: SeasonPassApi;
let inv: InventoryApi;
const clients: GameClient[] = [];

const probe = defineModule({
  manifest: {
    id: 'season-pass-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { 'season-pass': '^0.1.0', inventory: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<SeasonPassApi>('season-pass')!;
    inv = c.modules.api<InventoryApi>('inventory')!;
  },
});

const DAY = 24 * 60 * 60 * 1000;
/** 1 March 2029, the season's first day. */
const START = Date.UTC(2029, 2, 1);

const save = async (rows: [ContentTypeDef, unknown][]) => {
  for (const [d, row] of rows) {
    await ts.server.content.saveDraft(d, d.schema.parse(row) as ContentRow<typeof d>, {
      author: 'test',
    });
  }
  return ts.server.content.publish({ author: 'test' });
};

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([...MODULES, quests, seasonPass, probe]);
  await ts.server.start();
  const r = await save([
    ...(content() as [ContentTypeDef, unknown][]),
    [
      seasons,
      { id: 1, name: 'Lanterns of Spring', starts: '2029-03-01', levels: 50, level_exp: 100 },
    ],
    [rewards, { id: 1, season: 1, item: POTION, quantity: 5, cost: 2, times: 1 }],
    [rewards, { id: 2, season: 1, item: ORE, quantity: 1, cost: 1, times: 0 }],
    [passQuests, { quest: 900, exp: 250 }],
  ]);
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
  await ts.server.settings.set('season-pass', { killExp: 2, playCap: 30 });
}, 120_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await ts?.server.stop();
});

describe('the seasonal pass', () => {
  it('earns pass EXP from quests and capped play, and spends points on rewards', async () => {
    let now = START + 10 * DAY;
    api.setClock(() => now);
    const p = await join(ts, 'pass@example.com', clients);
    const pass = new SeasonPassClient(p.client);
    const lines: string[] = [];
    p.client.on(lineMessage, (l) => lines.push(l.text));
    pass.setOpen(true);
    p.client.flush();
    await ticksUntil(ts, () => pass.view.season.id === 1, 'the open window');
    expect(pass.view.season.name).toBe('Lanterns of Spring');
    expect(pass.view.season.endsAt).toBe(START + 61 * DAY);
    expect(pass.view.rewards.map((r) => [r.id, r.cost, r.times])).toEqual([
      [2, 1, 0],
      [1, 2, 1],
    ]);

    // A pass quest: 250 pass EXP, level 2 (100 each), 2 points.
    await api.questDone(p.id, 900);
    await ticksUntil(ts, () => pass.view.level === 2, 'level 2');
    expect(pass.view.points).toBe(2);
    await ticksUntil(
      ts,
      () => lines.some((l) => l.startsWith('season-pass.level_up')),
      'the level-up line',
    );
    // A quest that is not on the pass gives nothing.
    await api.questDone(p.id, 901);
    expect((await api.view(p.id)).exp).toBe(250);

    // Play is capped each day: 30, then nothing until tomorrow.
    expect(await api.gain(p.id, 25, true)).toBe(25);
    expect(await api.gain(p.id, 25, true)).toBe(5);
    expect(await api.gain(p.id, 25, true)).toBe(0);
    now += DAY;
    expect(await api.gain(p.id, 25, true)).toBe(25);
    expect((await api.view(p.id)).exp).toBe(305);

    // Points buy rewards: the potions once only; points run out.
    pass.buy(1);
    p.client.flush();
    await ticksUntil(ts, () => pass.view.points === 1, 'bought');
    expect((await inv.count(p.id, POTION)) >= 5).toBe(true);
    pass.buy(1);
    p.client.flush();
    await ticksUntil(ts, () => pass.view.error === 'season-pass.error.taken', 'once only');
    pass.buy(2);
    p.client.flush();
    await ticksUntil(ts, () => pass.view.points === 0, 'the ore');
    pass.buy(2);
    p.client.flush();
    await ticksUntil(ts, () => pass.view.error === 'season-pass.error.points', 'no points');

    // Past its two months, no season runs: no window list, no pass EXP.
    now = START + 61 * DAY;
    expect(api.season()).toBeUndefined();
    expect(await api.gain(p.id, 50, false)).toBe(0);
    await api.purge(p.id);
    now = START + 10 * DAY;
    expect((await api.view(p.id)).exp).toBe(0);
    api.setClock();
    expect(stateMessage.name).toBe('season-pass.state');
  });

  it('refuses seasons that overlap', async () => {
    const r = await save([[seasons, { id: 2, name: 'Clash', starts: '2029-04-01' }]]);
    expect(r.issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([
      'Seasons 1 and 2 overlap',
    ]);
    await ts.server.content.deleteDraft(seasons, 2, 'test');
  });
});
