import { describe, expect, it } from 'vitest';
import { playerLeft, sellUnit, sharedLeft, shopTakes } from '../src/stock.js';

describe('selling price', () => {
  it('pays a share of the value in whole gold, at least 1 for anything worth something', () => {
    expect(sellUnit(400, 25)).toBe(100);
    expect(sellUnit(20, 25)).toBe(5);
    expect(sellUnit(10, 25)).toBe(2);
    expect(sellUnit(3, 25)).toBe(1);
    expect(sellUnit(0, 25)).toBe(0);
    expect(sellUnit(100, 0)).toBe(0);
    expect(sellUnit(100, 100)).toBe(100);
  });

  it('takes quest items and untradable items only when the item allows it', () => {
    const item = (o: Partial<Parameters<typeof shopTakes>[0]>) =>
      shopTakes({ sellable: 'auto', kind: 'misc', tradable: true, ...o });
    expect(item({})).toBe(true);
    expect(item({ kind: 'quest' })).toBe(false);
    expect(item({ tradable: false })).toBe(false);
    expect(item({ tradable: false, sellable: 'yes' })).toBe(true);
    expect(item({ kind: 'quest', sellable: 'yes' })).toBe(true);
    expect(item({ sellable: 'no' })).toBe(false);
  });
});

describe('stock counts', () => {
  const past = new Date(1000);
  const future = new Date(5000);
  const now = new Date(2000);

  it('shared stock is full until it runs down, and full again when its refill time comes', () => {
    expect(sharedLeft(5, undefined, now)).toBe(5);
    expect(sharedLeft(5, { remaining: 2, refill_at: future }, now)).toBe(2);
    expect(sharedLeft(5, { remaining: 2, refill_at: past }, now)).toBe(5);
    // Content lowered the limit: never more than it.
    expect(sharedLeft(3, { remaining: 9, refill_at: null }, now)).toBe(3);
  });

  it("a player's stock is the limit less today's buys, until the reset", () => {
    expect(playerLeft(3, undefined, now)).toBe(3);
    expect(playerLeft(3, { bought: 2, reset_at: future }, now)).toBe(1);
    expect(playerLeft(3, { bought: 3, reset_at: future }, now)).toBe(0);
    expect(playerLeft(3, { bought: 3, reset_at: past }, now)).toBe(3);
    expect(playerLeft(3, { bought: 9, reset_at: future }, now)).toBe(0);
  });
});
