import { describe, expect, it } from 'vitest';
import { Progress } from '../src/game/content.js';

describe('loading screen progress (B3.10b)', () => {
  it('moves with each step and the running download, and ends at 1', () => {
    const seen: number[] = [];
    const p = new Progress(0, (f) => seen.push(f));
    // Entering: connecting, entering and the characters, then the map's own steps.
    p.add(3);
    p.step();
    p.step();
    p.add(1);
    p.partly(0.5);
    p.step();
    // The map's data says what it draws with: a tileset and two object sets.
    p.add(3);
    for (let i = 0; i < 3; i++) {
      p.partly(0.5);
      p.step();
    }
    p.step();
    expect(p.fraction).toBe(1);
    expect(seen.at(-1)).toBe(1);
    // Never back, never past the end.
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]!);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
    expect(seen.filter((f) => f > 0 && f < 1).length).toBeGreaterThan(5);
  });

  it('holds the bar when steps are found, and stays at 1 for a step too many', () => {
    const p = new Progress(2, () => {});
    p.step();
    expect(p.fraction).toBe(0.5);
    p.add(2);
    expect(p.fraction).toBe(0.5);
    p.step();
    p.step();
    p.step();
    p.step();
    p.partly(2);
    expect(p.fraction).toBe(1);
  });
});
