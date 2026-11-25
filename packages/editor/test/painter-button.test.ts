import { describe, expect, it, vi } from 'vitest';
import {
  onPainterSaved,
  PAINTER_URL,
  painterOpenUrl,
  painterSaved,
  showPainterButton,
} from '../src/painter.js';

/** The Painter button in the editor's menu bar (W0x). */
describe('the Painter button in the menu bar', () => {
  it('shows only when the server says Painter is open to the account', () => {
    expect(showPainterButton({ painter: true })).toBe(true);
    expect(showPainterButton({ painter: false })).toBe(false);
    expect(showPainterButton({})).toBe(false);
  });

  it('opens Painter at /painter/', () => {
    expect(PAINTER_URL).toBe('/painter/');
  });
});

/** Edit in Painter, and what Painter saves (p34). */
describe('Edit in Painter', () => {
  it('opens a tileset or an object set by its address, as Painter reads it', () => {
    expect(painterOpenUrl('core-world.tileset', 'meadow')).toBe(
      '/painter/?open=core-world.tileset:meadow',
    );
    expect(painterOpenUrl('core-world.object-set', 'woods')).toBe(
      '/painter/?open=core-world.object-set:woods',
    );
    for (const [type, key] of [
      ['core-world.tileset', 'meadow'],
      ['core-world.object-set', 'woods'],
    ] as const) {
      const open = new URL(painterOpenUrl(type, key), 'https://game.example').searchParams.get(
        'open',
      )!;
      expect(open.split(':')).toEqual([type, key]);
    }
  });
});

const fromPainter = (contentType: string, key = 'meadow', revision = 3) => ({
  type: 'content-saved',
  contentType,
  key,
  revision,
  from: 'painter',
});

describe('what Painter saved', () => {
  it('reads only Painter’s own message', () => {
    expect(painterSaved(fromPainter('core-world.tileset'))).toEqual({
      contentType: 'core-world.tileset',
      key: 'meadow',
      revision: 3,
    });
    for (const bad of [
      { ...fromPainter('core-world.tileset'), from: 'editor' },
      { ...fromPainter('core-world.tileset'), type: 'saved' },
      { type: 'content-saved', key: 'a', revision: 1, from: 'painter' },
      fromPainter(''),
      { ...fromPainter('core-world.tileset'), key: 5 },
      { ...fromPainter('core-world.tileset'), revision: '3' },
      null,
      'content-saved',
      42,
    ]) {
      expect(painterSaved(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('hears Painter’s tab on the channel, only the types asked, until closed', async () => {
    const tilesets: unknown[] = [];
    const every: unknown[] = [];
    let heard!: () => void;
    const both = new Promise<void>((done) => (heard = done));
    const stopTiles = onPainterSaved(['core-world.tileset'], (s) => tilesets.push(s));
    const stopAll = onPainterSaved('*', (s) => {
      every.push(s);
      if (every.length === 2) heard();
    });
    const painter = new BroadcastChannel('kichicreator');
    try {
      painter.postMessage({ ...fromPainter('core-world.tileset'), from: 'editor' });
      painter.postMessage(fromPainter('core-world.object-set', 'woods', 2));
      painter.postMessage(fromPainter('core-world.tileset'));
      await both;
      expect(tilesets).toEqual([{ contentType: 'core-world.tileset', key: 'meadow', revision: 3 }]);
      expect(every).toHaveLength(2);
      // Closed: nothing more arrives (the next message that does is the second listener's).
      stopTiles();
      let last!: () => void;
      const after = new Promise<void>((done) => (last = done));
      const stopLast = onPainterSaved('*', () => last());
      painter.postMessage(fromPainter('core-world.tileset', 'later'));
      await after;
      stopLast();
      expect(tilesets).toHaveLength(1);
    } finally {
      stopAll();
      painter.close();
    }
  });

  it('does nothing, and throws nothing, without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    try {
      const stop = onPainterSaved('*', () => undefined);
      expect(typeof stop).toBe('function');
      expect(() => stop()).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
