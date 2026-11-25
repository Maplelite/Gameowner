import { afterEach, describe, expect, it } from 'vitest';
import { commonEvents } from '@mmorpg/module-events';
import { travelRoutes } from '@mmorpg/module-travel';
import { MAPS } from '../src/ids.js';
import {
  CART_EVENT,
  CART_FEE,
  cartCommands,
  cartRoutes,
  DECKS,
  docks,
  routes,
} from '../src/parts/travel.js';
import { apis, boot, join, mapOf, stopAll } from './bot.js';

/**
 * The ferries and airships (owner, 19 November: generic, a trip of X seconds on a deck the owner
 * designs): the doc's routes are rows, each dock has an event with at most five of them, and a
 * player who boards pays, stands on the deck for the trip and arrives.
 */

afterEach(stopAll);

const until = async (ok: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe('the travel routes', () => {
  it('has the doc’s routes, none toward the island, and at most five a dock', () => {
    const all = routes();
    expect(all.length).toBeGreaterThan(30);
    for (const r of all) expect(r.to).not.toBe('tidewick');
    for (const d of docks()) expect(d.routes.length).toBeLessThanOrEqual(5);
    expect(new Set(Object.values(DECKS).map((d) => d.id)).size).toBe(7);
  });

  it(
    'takes the fare, puts the player on the deck for the trip, and lands them where it goes',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      const bot = await join(t, { level: 40 });
      await apis.factions.choose(bot.id, 1);
      const route = routes().find((r) => r.from === 'candlemere' && r.to === 'frostgate')!;
      // The trip, shortened for the test: two seconds on the deck.
      const row = t.server.content.snapshot().get(travelRoutes, route.id)!;
      await t.server.content.saveDraft(travelRoutes, { ...row, seconds: 2 }, { author: 'test' });
      await t.server.content.publish({ author: 'test' });
      await apis.chars.gold.change(bot.id, 10_000, 'test');
      const before = await apis.chars.gold.balance(bot.id);
      await t.server.executeCommand('travel.board', { route: route.id, character: bot.id });
      expect(mapOf(bot)).toBe(DECKS.north.id);
      expect(await apis.chars.gold.balance(bot.id)).toBe(before - row.fee);
      await until(() => mapOf(bot) === row.to_map, 10_000, 'the arrival');
      expect(mapOf(bot)).not.toBe(MAPS.tidewick);
      // Too low a level: refused, and nothing is taken.
      const low = await join(t, { level: 10 });
      await apis.chars.gold.change(low.id, 10_000, 'test');
      const had = await apis.chars.gold.balance(low.id);
      const refused = await t.server.executeCommand('travel.board', {
        route: route.id,
        character: low.id,
      });
      expect(refused).toMatchObject({ ok: false });
      expect(await apis.chars.gold.balance(low.id)).toBe(had);
      expect(mapOf(low)).not.toBe(DECKS.north.id);
    },
  );

  it('lists every town on the cart, at most six picks a list', () => {
    const all = cartRoutes();
    expect(all.length).toBe(34);
    expect(new Set(all.map((r) => r.code)).size).toBe(34);
    const boarded = new Set<number>();
    for (const c of cartCommands()) {
      if (c.command === 'events.choices')
        expect((c.params.choices as string[]).length).toBeLessThanOrEqual(6);
      if (c.command === 'travel.board') boarded.add(c.params.route as number);
    }
    expect(boarded).toEqual(new Set(all.map((r) => r.id)));
  });

  it(
    'takes the cart fare to any town, visited or not, and refuses with too little gold',
    { timeout: 180_000 },
    async () => {
      const t = await boot();
      expect(t.server.content.snapshot().get(commonEvents, CART_EVENT)).toBeDefined();
      const bot = await join(t, { level: 10 });
      const far = cartRoutes().find((r) => r.code === 'dragonsleep')!;
      const row = t.server.content.snapshot().get(travelRoutes, far.id)!;
      expect(row.fee).toBe(CART_FEE);
      await apis.chars.gold.change(bot.id, 1_000, 'test');
      const before = await apis.chars.gold.balance(bot.id);
      await t.server.executeCommand('travel.board', { route: far.id, character: bot.id });
      await until(() => mapOf(bot) === row.to_map, 5_000, 'the cart ride');
      expect(await apis.chars.gold.balance(bot.id)).toBe(before - CART_FEE);
      const poor = await join(t, { level: 10 });
      const refused = await t.server.executeCommand('travel.board', {
        route: far.id,
        character: poor.id,
      });
      expect(refused).toMatchObject({ ok: false });
      expect(mapOf(poor)).not.toBe(row.to_map);
    },
  );
});
