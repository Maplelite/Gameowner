import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule, type ContentRow } from '@mmorpg/sdk';
import loot, { type LootApi } from '@mmorpg/module-loot';
import { lineMessage } from '@mmorpg/module-chat';
import type { GameClient } from '@mmorpg/client-core';
import hotTime, {
  clashes,
  defaultWeek,
  hotTimeSlots,
  overlaps,
  stateMessage,
  type HotTimeApi,
  type HotTimeSlot,
} from '../src/index.js';
import { HotTimeClient } from '../src/client.js';
import { content, join, MODULES, ticksUntil } from '../../mail/test/support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * Hot time (owner, 18 November): boosts on a weekly calendar in UTC that start and end by
 * themselves; the same boost may not overlap; four a day by default; a banner and a chat line at
 * the start and end; the website's schedule.
 */

const slot = (over: Partial<HotTimeSlot>): HotTimeSlot => ({
  id: 1,
  day: 0,
  start: 0,
  minutes: 60,
  exp: 0,
  drops: 0,
  craft: 0,
  gold: 0,
  ...over,
});
const MIN = 60_000;
/** Sunday 7 January 2029, 00:00 UTC. */
const SUNDAY = Date.UTC(2029, 0, 7);

describe('the calendar', () => {
  it('finds overlaps across the week, the end of Saturday meeting Sunday', () => {
    expect(overlaps(slot({ start: 0 }), slot({ start: 30 }))).toBe(true);
    expect(overlaps(slot({ start: 0 }), slot({ start: 60 }))).toBe(false);
    expect(overlaps(slot({ day: 6, start: 23 * 60 + 30 }), slot({ day: 0, start: 0 }))).toBe(true);
    expect(overlaps(slot({ day: 6, start: 23 * 60 }), slot({ day: 0, start: 0 }))).toBe(false);
    const a = slot({ id: 1, exp: 50 });
    const b = slot({ id: 2, start: 30, exp: 20 });
    const c = slot({ id: 3, start: 30, drops: 20 });
    // The same boost may not overlap; different boosts may.
    expect(clashes([a, b, c]).map(([x, y, k]) => [x.id, y.id, k])).toEqual([[1, 2, 'exp']]);
  });

  it('gives four an hour long a day, EXP and gold on Sun, Tue, Thu, Sat, else drops and crafting', () => {
    const week = defaultWeek();
    expect(week).toHaveLength(28);
    expect(clashes(week)).toEqual([]);
    for (const s of week) {
      expect([0, 360, 720, 1080]).toContain(s.start);
      expect(s.minutes).toBe(60);
      const expGold = [0, 2, 4, 6].includes(s.day);
      expect([s.exp > 0, s.gold > 0, s.drops > 0, s.craft > 0]).toEqual([
        expGold,
        expGold,
        !expGold,
        !expGold,
      ]);
    }
  });
});

let ts: TestServer;
let api: HotTimeApi;
let lootApi: LootApi;
const clients: GameClient[] = [];

const probe = defineModule({
  manifest: {
    id: 'hot-time-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { 'hot-time': '^0.1.0', loot: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<HotTimeApi>('hot-time')!;
    lootApi = c.modules.api<LootApi>('loot')!;
  },
});

const publish = async (rows: HotTimeSlot[]) => {
  for (const d of await ts.server.content.drafts(hotTimeSlots)) {
    await ts.server.content.deleteDraft(hotTimeSlots, d.row.id, 'test');
  }
  for (const r of rows) {
    await ts.server.content.saveDraft(hotTimeSlots, r as ContentRow<typeof hotTimeSlots>, {
      author: 'test',
    });
  }
  return ts.server.content.publish({ author: 'test' });
};

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([...MODULES, loot, hotTime, probe]);
  await ts.server.start();
  for (const [def, row] of content()) {
    await ts.server.content.saveDraft(def, def.schema.parse(row) as ContentRow<typeof def>, {
      author: 'test',
    });
  }
  await ts.server.content.publish({ author: 'test' });
}, 120_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await ts?.server.stop();
});

describe('hot time in play', () => {
  it('refuses to publish two hot times with the same boost at the same time', async () => {
    const result = await publish([slot({ id: 1, exp: 50 }), slot({ id: 2, start: 30, exp: 10 })]);
    expect(result.issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([
      'Hot times 1 and 2 both give exp and their times overlap',
    ]);
  });

  it('starts and ends by the clock: loot rates, the banner, the chat line and the schedule', async () => {
    // Tuesday 12:00 UTC: +50% EXP and +20% gold for an hour; +30% drops from 12:30 for an hour.
    const tuesday = SUNDAY + 2 * 24 * 60 * MIN;
    const issues = await publish([
      slot({ id: 1, day: 2, start: 720, exp: 50, gold: 20 }),
      slot({ id: 2, day: 2, start: 750, drops: 30 }),
    ]);
    expect(issues.issues.filter((i) => i.severity === 'error')).toEqual([]);
    let now = tuesday + 11 * 60 * MIN;
    api.setClock(() => now);
    api.reset();
    api.tick();
    const p = await join(ts, 'hot@example.com', clients);
    const hot = new HotTimeClient(p.client);
    const lines: string[] = [];
    p.client.on(lineMessage, (l) => lines.push(l.text));
    const views: string[] = [];
    p.client.on(stateMessage, (v) => views.push(v.change));
    api.sendTo(p.id);
    await ticksUntil(ts, () => hot.view.now === now, 'the state at the test clock');
    expect(hot.view.active).toEqual([]);
    expect(hot.view.next.map((n) => [n.id, n.startsAt])).toEqual([[1, tuesday + 720 * MIN]]);
    expect(await lootApi.rates.of(p.id, 'exp')).toBe(1);

    now = tuesday + 720 * MIN + 5_000;
    api.tick();
    await ticksUntil(ts, () => hot.view.active.length === 1, 'the start');
    expect(views.at(-1)).toBe('start');
    expect(hot.view.active[0]).toMatchObject({
      id: 1,
      exp: 50,
      gold: 20,
      endsAt: tuesday + 780 * MIN,
    });
    await ticksUntil(ts, () => lines.includes('hot-time.started'), 'the chat line');
    expect(await lootApi.rates.of(p.id, 'exp')).toBe(1.5);
    expect(await lootApi.rates.of(p.id, 'gold')).toBe(1.2);
    expect(await lootApi.rates.of(p.id, 'drop')).toBe(1);
    expect(api.percent('craft')).toBe(0);

    // Both on: each boost its own.
    now = tuesday + 760 * MIN;
    api.tick();
    await ticksUntil(ts, () => hot.view.active.length === 2, 'the second start');
    expect(await lootApi.rates.of(p.id, 'drop')).toBe(1.3);

    // The website's Events page: the week, and what is on.
    const res = await fetch(ts.server.url('/api/hot-time/schedule'));
    const body = (await res.json()) as { slots: { id: number }[]; active: { id: number }[] };
    expect(body.slots.map((s) => s.id)).toEqual([1, 2]);
    expect(body.active.map((s) => s.id).sort()).toEqual([1, 2]);

    // The first ends; the second goes on, with no "ended" line yet.
    now = tuesday + 781 * MIN;
    api.tick();
    await ticksUntil(ts, () => hot.view.active.length === 1, 'the first end');
    expect(lines).not.toContain('hot-time.ended');
    expect(await lootApi.rates.of(p.id, 'exp')).toBe(1);
    // Both over: the chat says so, and the next is a week on.
    now = tuesday + 811 * MIN;
    api.tick();
    await ticksUntil(ts, () => lines.includes('hot-time.ended'), 'the ended line');
    expect(views.at(-1)).toBe('end');
    expect(hot.view.next[0]!.startsAt).toBe(tuesday + 7 * 24 * 60 * MIN + 720 * MIN);
    // Turned off: none on, even in its time.
    now = tuesday + 721 * MIN;
    await ts.server.settings.set('hot-time', { enabled: false });
    await ticksUntil(ts, () => api.active().length === 0, 'off');
    expect(await lootApi.rates.of(p.id, 'exp')).toBe(1);
    await ts.server.settings.set('hot-time', { enabled: true });
    api.setClock();
  });
});
