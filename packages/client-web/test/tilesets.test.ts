import { describe, expect, it } from 'vitest';
import { mergeTilesets, tileUv, type Tileset } from '@mmorpg/render-core';
import { tileRef } from '@mmorpg/shared';
import { drawAtlas, payloadTilesets } from '../src/game/tilesets.js';
import type { MapPayload } from '../src/game/content.js';

const a: Tileset = { columns: 2, rows: 2, cellPx: 16, wallTile: 1, animated: {} };
const b: Tileset = { columns: 4, rows: 1, cellPx: 32, wallTile: 1, animated: {} };

describe('a map with several tilesets in the game client', () => {
  it('draws each tileset image at its place in the shared atlas', () => {
    const { tileset, places } = mergeTilesets([a, b]);
    const imageA = { name: 'a' } as unknown as CanvasImageSource;
    const imageB = { name: 'b' } as unknown as CanvasImageSource;
    const calls: unknown[][] = [];
    const ctx = {
      imageSmoothingEnabled: true,
      drawImage: (...args: unknown[]) => calls.push(args),
    };
    drawAtlas(
      ctx,
      [
        { image: imageA, width: 32, height: 32 },
        { image: imageB, width: 128, height: 32 },
      ],
      places,
    );
    expect(ctx.imageSmoothingEnabled).toBe(false);
    // The first image fills the top 2 rows (scaled to 32 pixel cells), the second the row under.
    expect(calls).toEqual([
      [imageA, 0, 0, 32, 32, 0, 0, 64, 64],
      [imageB, 0, 0, 128, 32, 0, 64, 128, 32],
    ]);
    // A tile of the second set reads the row the second image was drawn on.
    const uv = tileUv(tileset, tileRef(1, 2));
    expect(uv.v1).toBeCloseTo(1 - 2 / 3 - 0.5 / 96, 9);
  });

  it('reads the tilesets of a map kept before maps had several', () => {
    const set = { url: '/assets/x.png' } as never;
    expect(payloadTilesets({ tilesets: [null, set] } as unknown as MapPayload)).toEqual([
      null,
      set,
    ]);
    expect(payloadTilesets({ tileset: set } as unknown as MapPayload)).toEqual([set]);
    expect(payloadTilesets({ tileset: null } as unknown as MapPayload)).toEqual([null]);
  });
});
