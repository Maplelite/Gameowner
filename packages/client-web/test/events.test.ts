import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import type { Obstacle } from '@mmorpg/shared';
import type { SheetDef } from '@mmorpg/render-core';
import {
  actMessage,
  EventClient,
  eventInfo,
  type EventInfo,
  type EventNet,
} from '@mmorpg/module-events/client';

// The game's modules read the page's address as they load.
vi.hoisted(() => {
  const g = globalThis as { location?: unknown };
  g.location ??= { search: '', protocol: 'http:', host: 'localhost' };
});

import { Events, useEvents } from '../src/game/events.js';

/**
 * The map events on screen (B6.8): objects drawn on an object layer and swapped when the
 * page changes, sprites left to the world, the obstacles the prediction walks against, the
 * one the context key uses, picking by square, and a map change.
 */

function fakeNet() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const sent: [string, unknown][] = [];
  const net: EventNet = {
    on<T>(def: MessageDef<T>, handler: (payload: T) => void) {
      handlers.set(def.name, handler as (payload: unknown) => void);
      return () => handlers.delete(def.name);
    },
    send<T>(def: MessageDef<T>, payload: T) {
      sent.push([def.name, payload]);
    },
    flush() {},
  };
  return { net, sent, hear: (m: EventInfo) => handlers.get(eventInfo.name)!(m) };
}

const art = (object: string) => ({
  key: `props/${object}`,
  url: '/assets/props.png',
  width: 128,
  height: 64,
  sprite: { x: object === 'chest' ? 0 : 32, y: 0, w: 30, h: 27 },
  foot: { x: 15, y: 27 },
  shadow: undefined,
});

const info = (over: Partial<EventInfo>): EventInfo => ({
  entity: 1,
  event: 1,
  name: 'event.chest',
  size: 32,
  page: 1,
  look: 'object:props/chest',
  art: art('chest'),
  solid: true,
  priority: 1,
  trigger: 1,
  range: 32,
  ...over,
});

async function setup() {
  const { net, sent, hear } = fakeNet();
  const client = new EventClient(net);
  const at = new Map<number, { x: number; y: number; z: number }>();
  const obstacles: (readonly Obstacle[])[] = [];
  const scene = new THREE.Scene();
  const sheet = { frame: 64 } as unknown as SheetDef;
  // No picture: a texture object only (nothing is drawn in a unit test).
  const texture = vi.fn(async () => new THREE.Texture());
  const events = new Events({
    scene,
    pitch: () => 50,
    tileSize: () => 32,
    sheets: () => new Map([['slime', sheet]]),
    where: (entity) => at.get(entity),
    texture,
    setObstacles: (o) => void obstacles.push(o),
    notice: () => {},
  });
  events.use(client);
  return { events, client, hear, sent, at, obstacles, scene, texture };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('map events on screen (B6.8)', () => {
  it('draws an object look once its art is in, and swaps it when the page changes', async () => {
    const { events, hear, at, scene, texture } = await setup();
    hear(info({}));
    at.set(1, { x: 100, y: 100, z: 0 });
    events.update(undefined);
    await settle();
    events.update(undefined);
    expect(texture).toHaveBeenCalledWith('/assets/props.png');
    expect(scene.children).toHaveLength(1);
    expect(events.shown()).toEqual([
      expect.objectContaining({ event: 1, page: 1, drawn: 'props/chest', solid: true }),
    ]);
    // The chest opened for this player: the open one, from the same image (one layer).
    hear(info({ page: 2, look: 'object:props/chest-open', art: art('chest-open'), trigger: 0 }));
    events.update(undefined);
    expect(events.shown()[0]).toMatchObject({ page: 2, drawn: 'props/chest-open' });
    expect(texture).toHaveBeenCalledOnce();
    // No page active: nothing drawn.
    hear(info({ page: 0, look: '', art: undefined, solid: false, trigger: 0 }));
    events.update(undefined);
    expect(events.shown()[0]!.drawn).toBe('');
  });

  it('leaves sprite looks to the world, and is not an event body for anything else', async () => {
    const { events, hear } = await setup();
    hear(info({ entity: 2, look: 'sheet:slime', art: undefined }));
    hear(info({ entity: 3, look: '', art: undefined }));
    expect(events.body(2, undefined)).toMatchObject({ sheet: { frame: 64 } });
    // Objects and nothing are not drawn as characters; another entity is no event.
    expect(events.body(1, undefined)).toBeNull();
    hear(info({}));
    expect(events.body(1, undefined)).toBeUndefined();
    expect(events.body(3, undefined)).toBeUndefined();
    expect(events.body(9, undefined)).toBeNull();
  });

  it('gives the prediction a square for each solid event, once its place is known', async () => {
    const { events, hear, at, obstacles } = await setup();
    hear(info({}));
    hear(info({ entity: 2, event: 2, solid: false }));
    events.update(undefined);
    expect(obstacles.at(-1)).toEqual([]);
    // Its snapshot comes: now it blocks.
    at.set(1, { x: 100, y: 120, z: 0 });
    at.set(2, { x: 200, y: 120, z: 0 });
    events.update(undefined);
    expect(obstacles.at(-1)).toEqual([
      { x: 100, y: 120, shape: { kind: 'aabb', x: -16, y: -16, w: 32, h: 32 } },
    ]);
    // Open for this player: nothing blocks.
    hear(info({ solid: false, page: 2 }));
    events.update(undefined);
    expect(obstacles.at(-1)).toEqual([]);
  });

  it('offers the nearest event the action key reaches, uses it, and picks one by its square', async () => {
    const { events, hear, at, sent } = await setup();
    hear(info({}));
    at.set(1, { x: 100, y: 100, z: 0 });
    events.update({ x: 100, y: 140 });
    expect(useEvents.getState().near).toMatchObject({ entity: 1 });
    useEvents.getState().act();
    expect(sent).toEqual([[actMessage.name, { entity: 1 }]]);
    // Too far: nothing offered.
    events.update({ x: 100, y: 200 });
    expect(useEvents.getState().near).toBeNull();
    // A click on its square (or just beside it) picks it once it is drawn.
    await settle();
    events.update(undefined);
    expect(events.pickAt({ x: 110, y: 95 })).toBe(1);
    expect(events.pickAt({ x: 123, y: 100 })).toBe(1);
    expect(events.pickAt({ x: 130, y: 100 })).toBe(0);
  });

  it('a map change takes the drawing away but keeps what the server said', async () => {
    const { events, hear, at, scene } = await setup();
    hear(info({}));
    at.set(1, { x: 100, y: 100, z: 0 });
    events.update(undefined);
    await settle();
    events.update(undefined);
    expect(scene.children).toHaveLength(1);
    events.clear();
    expect(scene.children).toHaveLength(0);
    // The new map's event, told before its map was on screen, is drawn once it is.
    expect(events.isEvent(1)).toBe(true);
    events.update(undefined);
    await settle();
    events.update(undefined);
    expect(events.shown()[0]!.drawn).toBe('props/chest');
    events.reset();
    expect(events.isEvent(1)).toBe(false);
  });
});
