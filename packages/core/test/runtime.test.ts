import { describe, expect, it } from 'vitest';
import type { ComponentType } from '@mmorpg/sdk';
import { ComponentRegistry, EntityIds } from '../src/ecs.js';
import { CoreEventBus } from '../src/events.js';
import { CoreInterest } from '../src/interest.js';
import { CoreLogger } from '../src/logger.js';
import { MetricsRegistry } from '../src/metrics.js';
import { Ownership } from '../src/owner.js';
import { TickScheduler } from '../src/scheduler.js';
import { CoreSpaces } from '../src/spaces.js';

const silent = new CoreLogger('test', 'silent');

function setup() {
  const ids = new EntityIds();
  const spaces = new CoreSpaces(ids, () => 7);
  const scheduler = new TickScheduler(20, spaces, silent, new MetricsRegistry());
  return { ids, spaces, scheduler, components: new ComponentRegistry() };
}

describe('ECS and spaces', () => {
  it('stores components per space and queries by component set', () => {
    const { spaces, components } = setup();
    const pos = components.define<{ x: number; y: number }>('movement.position');
    const hp = components.define<number>('combat.hp');
    const a = spaces.create('map');
    const b = spaces.create('map');
    expect(a.id).not.toBe(b.id);
    expect(a.contentVersion).toBe(7);
    const e1 = a.world.create();
    const e2 = a.world.create();
    a.world.add(e1, pos, { x: 1, y: 2 });
    a.world.add(e1, hp, 10);
    a.world.add(e2, pos, { x: 0, y: 0 });
    expect(a.world.query(pos, hp)).toEqual([e1]);
    expect(b.world.query(pos)).toEqual([]);
    a.world.destroy(e1);
    expect(a.world.query(pos)).toEqual([e2]);
    expect(components.define('movement.position')).toBe(pos);
  });

  it('moves an entity with its components to another space, keeping its id', () => {
    const { spaces, components } = setup();
    const pos = components.define<{ x: number; y: number }>('movement.position');
    const hp = components.define<number>('combat.hp');
    const a = spaces.create('map');
    const b = spaces.create('map');
    const e = a.world.create();
    a.world.add(e, pos, { x: 3, y: 4 });
    a.world.add(e, hp, 9);
    a.world.moveTo(e, b.world);
    expect(a.world.exists(e)).toBe(false);
    expect(a.world.query(pos)).toEqual([]);
    expect(b.world.query(pos, hp)).toEqual([e]);
    expect(b.world.get(e, hp)).toBe(9);
    expect(() => a.world.moveTo(e, b.world)).toThrow(/does not exist/);
  });
});

describe('tick scheduler', () => {
  it('runs phases in order, systems by order, per space when asked', () => {
    const { spaces, scheduler } = setup();
    spaces.create('map');
    spaces.create('lobby');
    const calls: string[] = [];
    scheduler.addSystem({ name: 'r', phase: 'replicate', run: () => void calls.push('replicate') });
    scheduler.addSystem({
      name: 's2',
      phase: 'simulate',
      order: 2,
      run: () => void calls.push('sim2'),
    });
    scheduler.addSystem({
      name: 's1',
      phase: 'simulate',
      order: 1,
      spaceKinds: ['map'],
      run: (_t, s) => void calls.push(`sim1:${s!.kind}`),
    });
    scheduler.addSystem({ name: 'i', phase: 'input', run: () => void calls.push('input') });
    const remove = scheduler.addSystem({
      name: 'p',
      phase: 'post-simulate',
      spaceKinds: 'all',
      run: () => void calls.push('post'),
    });
    const info = scheduler.runTick(1000);
    expect(info).toEqual({ tick: 1, dt: 0.05, time: 1000 });
    expect(calls).toEqual(['input', 'sim1:map', 'sim2', 'post', 'post', 'replicate']);
    remove();
    calls.length = 0;
    scheduler.runTick();
    expect(calls).not.toContain('post');
  });

  it('keeps ticking when a system throws', () => {
    const { scheduler } = setup();
    let ran = false;
    scheduler.addSystem({
      name: 'bad',
      phase: 'simulate',
      run: () => {
        throw new Error('x');
      },
    });
    scheduler.addSystem({ name: 'good', phase: 'simulate', run: () => void (ran = true) });
    scheduler.runTick();
    expect(ran).toBe(true);
  });
});

describe('event bus', () => {
  it('delivers to every handler despite failures and removes handlers by owner', () => {
    const ownership = new Ownership();
    const bus = new CoreEventBus(silent, ownership);
    const got: number[] = [];
    bus.on('a', 'x', () => {
      throw new Error('nope');
    });
    bus.on('b', 'x', (p) => void got.push(p as number));
    bus.emit('x', 1);
    ownership.release('b');
    bus.emit('x', 2);
    expect(got).toEqual([1]);
  });

  it('waits for every handler in turn and rejects when one failed (emitAndWait)', async () => {
    const bus = new CoreEventBus(silent, new Ownership());
    const got: string[] = [];
    bus.on('a', 'x', async () => {
      await new Promise((r) => setTimeout(r, 5));
      got.push('slow');
    });
    bus.on('b', 'x', () => Promise.reject(new Error('disk full')));
    bus.on('c', 'x', () => void got.push('after'));
    await expect(bus.emitAndWait('x', 1)).rejects.toThrow(
      /1 handler\(s\) of x failed: .*disk full/,
    );
    // The failing one does not stop the next, and each ran after the one before finished.
    expect(got).toEqual(['slow', 'after']);
    await expect(bus.emitAndWait('nobody', 1)).resolves.toBeUndefined();
  });
});

describe('interest management', () => {
  it('finds entities within the cell radius and by distance', () => {
    const { spaces, components, scheduler } = setup();
    const pos = components.define<{ x: number; y: number }>('movement.position') as ComponentType<{
      x: number;
      y: number;
    }>;
    const space = spaces.create('map');
    const view = { spaceId: space.id, entity: 0 };
    const interest = new CoreInterest(
      100,
      1,
      spaces,
      () => scheduler.currentTick,
      () => view,
      new Ownership(),
    );
    interest.forOwner('movement').trackPositions(pos, (p) => p);
    const me = space.world.create();
    view.entity = me;
    const near = space.world.create();
    const far = space.world.create();
    space.world.add(me, pos, { x: 50, y: 50 });
    space.world.add(near, pos, { x: 180, y: 120 });
    space.world.add(far, pos, { x: 450, y: 50 });
    expect(interest.visibleTo('c1').sort()).toEqual([me, near].sort());
    expect(interest.near(space.id, { x: 50, y: 50 }, 20)).toEqual([me]);
    // The index is rebuilt on the next tick, not mid-tick.
    space.world.add(far, pos, { x: 60, y: 60 });
    expect(interest.visibleTo('c1')).not.toContain(far);
    scheduler.runTick();
    expect(interest.visibleTo('c1')).toContain(far);
  });
});
