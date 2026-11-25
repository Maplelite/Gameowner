import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { P2DCamera } from '@mmorpg/render-core';
import type { MessageDef } from '@mmorpg/sdk';

// The game's modules read the page's address as they load.
vi.hoisted(() => {
  const g = globalThis as { location?: unknown };
  g.location ??= { search: '', protocol: 'http:', host: 'localhost' };
});

import { FactionClient, sidesMessage, tagMessage } from '@mmorpg/module-factions/client';
import { Factions, rivalSides } from '../src/game/factions.js';

/** The side on the name tag (B8.1): the side's name in its colour over each body that has one. */

interface Fake {
  style: Record<string, string>;
  children: Fake[];
  lastChild?: Fake;
  textContent: string;
  className: string;
  dataset: Record<string, string>;
  append(...nodes: Fake[]): void;
  prepend(...nodes: Fake[]): void;
  before(): void;
  remove(): void;
  querySelector(): null;
}

function element(): Fake {
  const el: Fake = {
    style: {},
    children: [],
    textContent: '',
    className: '',
    dataset: {},
    append(...nodes) {
      el.children.push(...nodes);
      el.lastChild = el.children[el.children.length - 1];
    },
    prepend(...nodes) {
      el.children.unshift(...nodes);
    },
    before() {},
    remove() {},
    querySelector: () => null,
  };
  return el;
}

const handlers = new Map<string, (payload: never) => void>();
const net = {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void) {
    handlers.set(def.name, handler as (payload: never) => void);
    return () => handlers.delete(def.name);
  },
};
const hear = <T>(def: MessageDef<T>, payload: T) => handlers.get(def.name)?.(payload as never);

let view: P2DCamera;
let factions: Factions;
const drawn = new Map<number, { x: number; y: number; z: number }>();

beforeEach(() => {
  vi.stubGlobal('document', { createElement: element, body: element() });
  view = new P2DCamera();
  view.setAspect(960, 600);
  drawn.clear();
  handlers.clear();
  factions = new Factions(view, (e) => drawn.get(e));
});

afterEach(() => vi.unstubAllGlobals());

const frame = () => {
  view.update(0.016);
  view.camera.updateMatrixWorld();
  factions.update(960, 600);
};

describe('the side on the name tag', () => {
  it('shows the side’s name in its colour over a body in view, and takes it away when the body goes', () => {
    factions.use(new FactionClient(net));
    hear(sidesMessage, {
      sides: [{ id: 1, name: 'Aurenhold', color: '#2fa39a', emblem: '' }],
    });
    hear(tagMessage, { entity: 5, faction: 1 });
    hear(tagMessage, { entity: 6, faction: 1 });
    drawn.set(5, { x: 400, y: 300, z: 0 });
    // Body 6 is not drawn (out of the screen): no tag.
    frame();
    expect(factions.tagOf(5)).toMatchObject({ text: 'Aurenhold', color: '#2fa39a' });
    expect(factions.tagOf(6)).toBeUndefined();
    expect(factions.tags.count).toBe(1);
    // The server says the body left view.
    hear(tagMessage, { entity: 5, faction: 0 });
    frame();
    expect(factions.tagOf(5)).toBeUndefined();
    expect(factions.tags.count).toBe(0);
  });

  it('draws nothing without the module, and clears at the end of play', () => {
    frame();
    expect(factions.tags.count).toBe(0);
    factions.use(new FactionClient(net));
    hear(sidesMessage, { sides: [{ id: 2, name: 'Solmara', color: '#e0aa2e', emblem: '' }] });
    hear(tagMessage, { entity: 9, faction: 2 });
    drawn.set(9, { x: 400, y: 300, z: 0 });
    frame();
    expect(factions.tags.count).toBe(1);
    factions.reset();
    expect(factions.tags.count).toBe(0);
    frame();
    expect(factions.tags.count).toBe(0);
  });
});

describe('who a click or tap on another player reaches (owner, 8 November)', () => {
  it('the other side is a rival (targeted); one’s own side, no side and no factions are not (the menu)', () => {
    // Without the module nobody is a rival.
    expect(factions.rivals(5, 6)).toBe(false);
    factions.use(new FactionClient(net));
    hear(sidesMessage, {
      sides: [
        { id: 1, name: 'Aurenhold', color: '#2fa39a', emblem: '' },
        { id: 2, name: 'Solmara', color: '#e0aa2e', emblem: '' },
      ],
    });
    hear(tagMessage, { entity: 5, faction: 1 });
    hear(tagMessage, { entity: 6, faction: 2 });
    hear(tagMessage, { entity: 7, faction: 1 });
    expect(factions.rivals(5, 6)).toBe(true);
    expect(factions.rivals(6, 5)).toBe(true);
    expect(factions.rivals(5, 7)).toBe(false);
    // Body 8 has not chosen a side yet: nobody's rival.
    expect(factions.rivals(5, 8)).toBe(false);
    expect(factions.rivals(8, 6)).toBe(false);
    // A side changes as the server says.
    hear(tagMessage, { entity: 7, faction: 2 });
    expect(factions.rivals(5, 7)).toBe(true);
    expect(rivalSides(undefined, undefined)).toBe(false);
  });
});
