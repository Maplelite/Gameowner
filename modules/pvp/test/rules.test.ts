import { describe, expect, it } from 'vitest';
import {
  honorOfKill,
  honorShare,
  rankOf,
  regionZone,
  strictest,
  ZONE_RULES,
} from '../src/index.js';

describe('honor from a kill (owner, 16 November)', () => {
  it('is full up to 10 levels lower, then 50, 40, 30, 20, 10 percent, and none from 16 lower', () => {
    expect([0, 5, 10, 11, 12, 13, 14, 15, 16, 30].map((gap) => honorShare(50, 50 - gap))).toEqual([
      1, 1, 1, 0.5, 0.4, 0.3, 0.2, 0.1, 0, 0,
    ]);
    // A victim above the killer gives full honor.
    expect(honorShare(10, 40)).toBe(1);
  });
  it('the victim loses a share of what the killer gains', () => {
    expect(honorOfKill(10, 50, 50, 100)).toEqual({ gain: 10, loss: 10 });
    expect(honorOfKill(10, 50, 50, 200)).toEqual({ gain: 10, loss: 20 });
    expect(honorOfKill(10, 50, 38, 100)).toEqual({ gain: 4, loss: 4 });
    expect(honorOfKill(10, 50, 30, 200)).toEqual({ gain: 0, loss: 0 });
  });
});

describe('honor ranks', () => {
  const ranks = [
    { id: 1, faction: null, honor: 0 },
    { id: 2, faction: 1, honor: 100 },
    { id: 3, faction: 2, honor: 100 },
    { id: 4, faction: 1, honor: 500 },
  ];
  it('the highest rank of its side (or every side) its honor reaches; lost when it falls', () => {
    expect(rankOf(ranks, 1, 50)?.id).toBe(1);
    expect(rankOf(ranks, 1, 100)?.id).toBe(2);
    expect(rankOf(ranks, 2, 100)?.id).toBe(3);
    expect(rankOf(ranks, 1, 900)?.id).toBe(4);
    expect(rankOf(ranks, 2, 900)?.id).toBe(3);
    expect(rankOf(ranks, 1, 99)?.id).toBe(1);
    expect(rankOf([], 1, 99)).toBeUndefined();
  });
});

describe('a region of a map with its own rule (b82f)', () => {
  it('only a pvp region with a known rule has one', () => {
    expect(regionZone({ kind: 'pvp', data: { rule: 'safe' } }, ZONE_RULES)).toEqual({
      rule: 'safe',
      side: null,
    });
    expect(regionZone({ kind: 'pvp', data: { rule: 'home', side: 2 } }, ZONE_RULES)).toEqual({
      rule: 'home',
      side: 2,
    });
    expect(regionZone({ kind: 'music', data: { rule: 'safe' } }, ZONE_RULES)).toBeUndefined();
    expect(regionZone({ kind: 'pvp', data: { rule: 'war' } }, ZONE_RULES)).toBeUndefined();
    expect(regionZone(undefined, ZONE_RULES)).toBeUndefined();
  });
  it('two rules for one pair: the stricter wins', () => {
    expect(strictest('enemy', 'friendly')).toBe('friendly');
    expect(strictest('neutral', 'enemy')).toBe('neutral');
    expect(strictest('friendly', 'neutral')).toBe('friendly');
    expect(strictest('enemy', 'enemy')).toBe('enemy');
  });
});
