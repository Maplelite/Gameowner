import { describe, expect, it } from 'vitest';
import {
  AtlasPool,
  PaperdollBaker,
  Raster,
  type AtlasUploader,
  type Look,
  type PartSource,
  type PaperdollLibrary,
  type SpritePreset,
} from '../src/index.js';

/**
 * One-sided character art (the Pixel Heroes rig, design 4): the pack draws a character
 * facing one way, so the preset bakes that side and mirrors it for the other. The baker's
 * UVs are what the sprite batch draws with, so that is what is checked here.
 */

class Pages implements AtlasUploader {
  createPage(): void {}
  write(): void {}
}

/** A part whose one frame is a solid block, so a bake has pixels to write. */
function block(): PartSource {
  const image = new Raster(8, 8);
  image.pixels.fill(255);
  return { layer: 'body', frame: () => ({ image, x: 0, y: 0, w: 8, h: 8 }) };
}

/** A side-scroller preset: 8 px frames, one direction of art, left mirrored from right. */
function preset(): SpritePreset {
  return {
    frameWidth: 8,
    frameHeight: 8,
    columns: 1,
    rows: 1,
    oversizeFrame: 8,
    animations: {
      stand: { row: 0, frames: 2, frameMs: 100, loop: true, directions: 1 },
    },
    layerOrder: () => ['body'],
    mirror: { left: 'right' },
  };
}

const look: Look = { body: { part: 'hero' } };

function baker(): PaperdollBaker {
  const library: PaperdollLibrary = { part: () => block(), palette: () => undefined };
  const pool = new AtlasPool({
    pageSize: 256,
    cell: 8,
    budgetBytes: 1e9,
    uploader: new Pages(),
  });
  return new PaperdollBaker(preset(), library, pool);
}

describe('mirrored directions', () => {
  it('draws a mirrored facing as the baked frame, backwards', () => {
    const bake = baker().bake(look, 'stand');
    for (let frame = 0; frame < 2; frame++) {
      const right = bake.uv('right', frame);
      const left = bake.uv('left', frame);
      expect(left.u0).toBeCloseTo(right.u1, 9);
      expect(left.u1).toBeCloseTo(right.u0, 9);
      expect([left.v0, left.v1]).toEqual([right.v0, right.v1]);
      // Backwards: the sprite's right edge comes first.
      expect(left.u0).toBeGreaterThan(left.u1);
    }
  });

  it('leaves a direction the preset does not mirror alone', () => {
    const bake = baker().bake(look, 'stand');
    const right = bake.uv('right', 0);
    const down = bake.uv('down', 0);
    expect(down).toEqual(right);
  });

  it('writes the mirrored frame into a reused rect without making another', () => {
    const bake = baker().bake(look, 'stand');
    const out = { u0: 0, v0: 0, u1: 1, v1: 1 };
    const right = bake.uv('right', 0);
    expect(bake.uvInto('right', 0, out)).toBe(out);
    expect(bake.uvInto('left', 0, out)).toBe(out);
    expect([out.u0, out.u1]).toEqual([right.u1, right.u0]);
  });

  it('bakes one direction for one-sided art, however the character faces', () => {
    const b = baker();
    const facingRight = b.request(look, 'stand', 'right')!;
    const facingLeft = b.request(look, 'stand', 'left')!;
    // One bake serves both: the art has one side.
    expect(facingLeft.key).toBe(facingRight.key);
    expect(facingLeft.directions).toEqual(['down']);
    expect(b.bakes + b.pending).toBe(1);
  });
});
