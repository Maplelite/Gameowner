import { describe, expect, it } from 'vitest';
import { FOURSEASONS_CELLS, FOURSEASONS_ATLAS, laneArt } from '@mmorpg/render-core';
import { skyLayers } from '../src/render/lane-art.js';

describe('the lane’s art in the client', () => {
  it('turns a map’s sky into layers the side view scrolls', () => {
    const sky = skyLayers([
      { color: '#8fb8d8', parallax: 0.02, distance: 0 },
      { color: '#5d7f93', parallax: 0.38, distance: 260 },
    ])!;
    expect(sky).toEqual([
      { color: 0x8fb8d8, parallax: 0.02, distance: 0 },
      { color: 0x5d7f93, parallax: 0.38, distance: 260 },
    ]);
  });

  it('leaves the side view its own sky when a map has none', () => {
    expect(skyLayers(undefined)).toBeUndefined();
    expect(skyLayers([])).toBeUndefined();
  });

  it('cuts the fourSeasons sheet into the four cells a lane is drawn with', () => {
    const art = laneArt({ texture: {} as never, ...FOURSEASONS_ATLAS }, FOURSEASONS_CELLS);
    expect(art.surface).toBeDefined();
    expect(art.plate).toBeDefined();
    expect(art.under).toBeDefined();
    expect(art.wall).toBeDefined();
    expect(art.plate).not.toEqual(art.surface);
  });
});
