import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ObjectAtlas } from '@mmorpg/shared';
import { ObjectLayer } from '../src/index.js';

/** The game's LPC object atlas (B2.13): trees, props and a bridge, as committed. */
const atlas = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../../client-web/public/assets/lpc-objects/demo-objects.json'),
    'utf8',
  ),
) as ObjectAtlas;
const oak = atlas.objects.oak!;
const lamp = atlas.objects['lamp-post']!;
const bridge = atlas.objects.bridge!;

describe('object layer', () => {
  it('takes off what it placed, and places an object flat, over characters or with no light (B6.8)', () => {
    const layer = new ObjectLayer(atlas, new THREE.Texture(), 50);
    const chest = layer.add('chest', 100, 100, 0);
    const door = layer.add('door', 200, 100, 0, { depthBias: 48 });
    const lampPost = layer.add('lamp-post', 300, 100, 0, { lights: false });
    expect(layer.size).toBe(3);
    expect(layer.sprites.get(door.sprite)?.depthBias).toBe(48);
    expect(layer.lights.size).toEqual({ pools: 0, beams: 0 });
    // A chest drawn below characters lies flat, with no shadow under it.
    const flat = layer.add('chest-open', 400, 100, 0, { flat: true });
    expect(layer.sprites.get(flat.sprite)?.mode).toBe('flat');
    expect(flat.shadow ?? flat.blob).toBeUndefined();
    layer.remove(chest);
    layer.remove(lampPost);
    expect(layer.size).toBe(2);
    expect(layer.sprites.get(chest.sprite)).toBeUndefined();
    if (chest.shadow !== undefined) expect(layer.shadows.get(chest.shadow)).toBeUndefined();
    if (chest.blob !== undefined) expect(layer.blobs.get(chest.blob)).toBeUndefined();
    // What stays is where it was.
    expect(layer.sprites.get(door.sprite)).toMatchObject({ y: 100, depthBias: 48 });
  });

  it('stands objects on their foot with their shadow flat on the ground', () => {
    const layer = new ObjectLayer(atlas, new THREE.Texture(), 50);
    layer.add('oak', 500, 300, 16);
    // The oak's trunk is off its image's middle: the image shifts so the foot is on the point.
    const cx = 500 + oak.sprite.w / 2 - oak.foot.x;
    expect(cx).not.toBe(500);
    expect(layer.sprites.get(1)).toMatchObject({
      x: cx,
      y: 300,
      z: 16,
      width: oak.sprite.w,
      height: oak.sprite.h,
    });
    expect(layer.sprites.get(1)?.mode).toBe('billboard');
    // Its baked shadow lies flat with the foot row on the point.
    expect(layer.shadows.get(1)).toMatchObject({
      x: cx,
      y: 300 + oak.shadow!.h / 2 - oak.foot.y,
      width: oak.shadow!.w,
      height: oak.shadow!.h,
      mode: 'flat',
    });
    expect(layer.blobs.size).toBe(0);
  });

  it('gives objects without a baked shadow a blob, and lays flat objects on the ground', () => {
    const layer = new ObjectLayer(atlas, new THREE.Texture(), 50);
    layer.add('lamp-post', 100, 100, 0);
    layer.add('bridge', 200, 200, 0);
    expect(lamp.shadow).toBeUndefined();
    // A blob four fifths of its width; sizes are stored as 32-bit floats.
    const blob = layer.blobs.get(1)!;
    expect([blob.x, blob.y]).toEqual([100, 100]);
    expect(blob.width).toBeCloseTo(lamp.sprite.w * 0.8, 5);
    expect(blob.height).toBeCloseTo(lamp.sprite.w * 0.4, 5);
    expect(layer.sprites.get(2)).toMatchObject({
      x: 200,
      y: 200,
      mode: 'flat',
      height: bridge.sprite.h,
    });
    expect(layer.shadows.size).toBe(0);
    expect(layer.size).toBe(2);
    expect(() => layer.add('unicorn', 0, 0, 0)).toThrow(/no object unicorn/);
  });

  it('samples the atlas with row 0 at the top', () => {
    const texture = new THREE.Texture();
    const layer = new ObjectLayer(atlas, texture, 50);
    layer.add('lamp-post', 0, 0, 0);
    const uv = layer.sprites.get(1)!.uv;
    const { x, y, h } = lamp.sprite;
    // The feet (v0) are at the bottom row of the lamp post's cell.
    expect(uv.v0).toBeCloseTo((y + h) / atlas.height - 0.5 / atlas.height, 6);
    expect(uv.u0).toBeCloseTo(x / atlas.width + 0.5 / atlas.width, 6);
    expect(texture.flipY).toBe(false);
  });
});
