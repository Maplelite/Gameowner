import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MapGrid } from '@mmorpg/shared';
import { MapView, OVERHEAD_FADED, SpriteBatch, type SpriteProps } from '../src/index.js';

const uv = { u0: 0, v0: 0, u1: 1, v1: 1 };
const sprite = (x: number): SpriteProps => ({ x, y: 10, z: 0, width: 64, height: 64, uv });

describe('sprite batch', () => {
  it('adds, updates and removes sprites, keeping the others intact', () => {
    const batch = new SpriteBatch(new THREE.Texture(), 2);
    const a = batch.add(sprite(1));
    const b = batch.add(sprite(2));
    const c = batch.add({ ...sprite(3), mode: 'flat', depthBias: 4, opacity: 0.5 }); // grows past capacity 2
    expect(batch.size).toBe(3);
    batch.update(a, { x: 100 });
    batch.remove(a); // c moves into a's slot
    expect(batch.size).toBe(2);
    expect(batch.get(a)).toBeUndefined();
    expect(batch.get(b)?.x).toBe(2);
    expect(batch.get(c)).toMatchObject({ x: 3, mode: 'flat', depthBias: 4, opacity: 0.5 });
    batch.update(c, { y: 77 });
    expect(batch.get(c)?.y).toBe(77);
    expect(() => batch.update(a, { x: 1 })).toThrow(/does not exist/);
    expect((batch.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(2);
  });

  it('points billboards along the camera pitch', () => {
    const batch = new SpriteBatch(new THREE.Texture());
    batch.setCamera(50);
    const up = batch.material.uniforms.billboardUp!.value as THREE.Vector3;
    const view = batch.material.uniforms.viewDir!.value as THREE.Vector3;
    expect(up.dot(view)).toBeCloseTo(0, 9);
    expect(up.z).toBeCloseTo(Math.cos((50 * Math.PI) / 180), 9);
  });
});

describe('overhead fade', () => {
  it('fades roofs to 40 percent while the player is under them and back after', () => {
    const grid = new MapGrid({ width: 8, height: 8, tileSize: 32 });
    grid.setTile('ground0', 0, 0, 1);
    grid.setTile('overhead', 2, 2, 1);
    const view = new MapView(
      grid,
      { columns: 4, rows: 4, cellPx: 32, wallTile: 1, animated: {} },
      new THREE.Texture(),
    );
    for (let i = 0; i < 30; i++) view.updateOverheadFade({ x: 2.5 * 32, y: 2.5 * 32 }, 0.05);
    expect(view.overheadOpacity).toBeCloseTo(OVERHEAD_FADED, 2);
    for (let i = 0; i < 30; i++) view.updateOverheadFade({ x: 6 * 32, y: 6 * 32 }, 0.05);
    expect(view.overheadOpacity).toBeCloseTo(1, 2);
  });
});
