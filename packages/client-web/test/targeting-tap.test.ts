import { describe, expect, it } from 'vitest';
import type { TargetClient, TargetState } from '@mmorpg/module-targeting/client';
import type { Input } from '@mmorpg/client-core';
import type { Stage } from '../src/render/stage.js';
import { Targeting } from '../src/game/targeting.js';

/**
 * A tap on the game (owner, 14 November): on a body it asks for that body; on the target
 * already chosen it clears it; where there is nothing it asks for empty ground (0), which the
 * server clears by default. Nothing else: no walking there.
 */
const state = (over: Partial<TargetState>): TargetState =>
  ({
    target: 0,
    relation: 'none',
    color: 0,
    radius: 0,
    attacking: false,
    level: 0,
    hp: 0,
    maxHp: 0,
    panel: false,
    messageKey: '',
    ...over,
  }) as TargetState;

function make(current: TargetState) {
  const asked: number[] = [];
  let cleared = 0;
  const client = {
    current,
    received: 0,
    onChange: () => () => undefined,
    select: (e: number) => void asked.push(e),
    clear: () => void cleared++,
  } as unknown as TargetClient;
  // The tap lands on the ground point (100, 100) wherever it is on the page.
  const stage = {
    scene: { add: () => undefined },
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) },
    view: { pick: () => ({ x: 100, y: 100 }) },
  } as unknown as Stage;
  const targeting = new Targeting(stage, {} as unknown as Input, () => undefined);
  targeting.use(client);
  return { targeting, asked, cleared: () => cleared };
}

/** A slime standing where the tap lands (its middle is drawn 20 px north of its feet). */
const slime = new Map([[5, { x: 100, y: 120 }]]);

describe('a tap on the game', () => {
  it('on the target already chosen clears it', () => {
    const { targeting, asked, cleared } = make(state({ target: 5, relation: 'enemy' }));
    expect(targeting.tap(10, 10, slime, 0)).toBe(5);
    expect(cleared()).toBe(1);
    expect(asked).toEqual([]);
  });

  it('on another body selects it, and on empty ground asks for 0', () => {
    const { targeting, asked, cleared } = make(state({ target: 9, relation: 'enemy' }));
    targeting.tap(10, 10, slime, 0);
    targeting.tap(10, 10, new Map(), 0);
    expect(asked).toEqual([5, 0]);
    expect(cleared()).toBe(0);
  });
});
