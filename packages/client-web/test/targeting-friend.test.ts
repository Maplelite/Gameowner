import { describe, expect, it } from 'vitest';
import type { TargetClient, TargetState } from '@mmorpg/module-targeting/client';
import type { Input } from '@mmorpg/client-core';
import type { Stage } from '../src/render/stage.js';
import { Targeting } from '../src/game/targeting.js';

/**
 * A tap on a friendly player the server will not select (too far, down) opens the player
 * menu instead, so the menu stays reachable for any friend on screen (B5.5b).
 */
const state = (over: Partial<TargetState>): TargetState =>
  ({
    target: 0,
    relation: 'none',
    color: 0,
    radius: 0,
    attacking: false,
    messageKey: '',
    ...over,
  }) as TargetState;

function make() {
  let listener: ((s: TargetState) => void) | undefined;
  const asked: number[] = [];
  const client = {
    current: state({}),
    received: 0,
    onChange: (cb: (s: TargetState) => void) => {
      listener = cb;
      return () => undefined;
    },
    select: (e: number) => void asked.push(e),
  } as unknown as TargetClient;
  const targeting = new Targeting(
    { scene: { add: () => undefined } } as unknown as Stage,
    {} as unknown as Input,
    () => undefined,
  );
  const menus: number[] = [];
  targeting.onFriendRefused = (entity) => void menus.push(entity);
  targeting.use(client);
  return { targeting, say: (s: TargetState) => listener!(s), asked, menus };
}

describe('a tap on a friend the server will not select', () => {
  it.each(['targeting.error.far', 'targeting.error.dead'])(
    'opens their player menu when the answer is %s',
    (messageKey) => {
      const { targeting, say, menus } = make();
      targeting.friendTap = { entity: 7, at: { x: 1, y: 2 } };
      say(state({ messageKey }));
      expect(menus).toEqual([7]);
      expect(targeting.friendTap).toBeUndefined();
    },
  );

  it('opens nothing when the friend was selected', () => {
    const { targeting, say, menus } = make();
    targeting.friendTap = { entity: 7, at: { x: 1, y: 2 } };
    say(state({ target: 7, relation: 'friend' as never }));
    expect(menus).toEqual([]);
  });
});
