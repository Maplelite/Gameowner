import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ObjectAtlas } from '@mmorpg/shared';
import { ObjectLayer, SpriteBatch, casterFootOffset, sunDirection } from '../src/index.js';

/**
 * One sun, one side. Characters, monsters, NPCs and objects all cast through the same
 * SpriteBatch caster, so a rock and a person on the same map must throw their shadows the
 * same way: away from the sun, starting at the sprite's foot line and never in front of it.
 */
const atlas = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../../client-web/public/assets/lpc-objects/demo-objects.json'),
    'utf8',
  ),
) as ObjectAtlas;

/** Driftwood Beach's sun (modules/opening/src/fields/maps.ts) and a low one from the west. */
const SUNS = [
  { azimuth: 110, elevation: 45 },
  { azimuth: 250, elevation: 12 },
  { azimuth: 70, elevation: 30 },
  { azimuth: 180, elevation: 40 },
  { azimuth: 0, elevation: 40 },
];

/** The ground point a card point at `s` across and `up` high shadows, relative to the foot. */
function shadowPoint(az: number, el: number, s: number, up: number) {
  const sun = sunDirection(az, el);
  const base = casterFootOffset(sun, s);
  return { x: base.x - (up * sun.x) / sun.z, y: base.y - (up * sun.y) / sun.z, sun };
}

describe('sprite shadow casters', () => {
  it.each(SUNS)('keeps every shadow behind the foot line (sun $azimuth, $elevation)', (sun) => {
    // A 62 px rock, a 64 px character frame and a 32 px slime frame.
    for (const w of [62, 64, 32]) {
      for (const s of [-w / 2, -w / 4, 0, w / 4, w / 2]) {
        expect(
          casterFootOffset(sunDirection(sun.azimuth, sun.elevation), s).y,
        ).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it.each(SUNS)('throws every height away from the sun (sun $azimuth, $elevation)', (sun) => {
    for (const w of [62, 32]) {
      for (const s of [-w / 2, 0, w / 2]) {
        const top = shadowPoint(sun.azimuth, sun.elevation, s, 50);
        const foot = shadowPoint(sun.azimuth, sun.elevation, s, 0);
        // Toward the shadow side: the top lands on the far side of its foot point.
        const along = (top.x - foot.x) * -top.sun.x + (top.y - foot.y) * -top.sun.y;
        expect(along).toBeGreaterThan(0);
      }
    }
  });

  it('puts a rock and a character on the same side at the beach, not a wedge in front of the rock', () => {
    const rock = [-31, 31].map((s) => shadowPoint(110, 45, s, 45));
    const person = [-15, 15].map((s) => shadowPoint(110, 45, s, 60));
    for (const p of [...rock, ...person]) {
      expect(p.x).toBeLessThan(0); // west: screen left
      expect(p.y).toBeGreaterThan(-1); // never south of the foot line
    }
    // The foot of a wide card used to reach 29 px south of the foot line.
    expect(shadowPoint(110, 45, -31, 0).y).toBeGreaterThanOrEqual(0);
  });

  it('is what the caster shaders run, for objects and any other sprite batch', () => {
    const layer = new ObjectLayer(atlas, new THREE.Texture(), 50);
    const batches = [layer.sprites, new SpriteBatch(new THREE.Texture())];
    for (const b of batches) {
      const src = (b.caster!.material as THREE.ShaderMaterial).vertexShader;
      expect(src).toContain('across.y = max(across.y, 0.0)');
    }
    // Soft (blob and painted) shadows have no caster: they give way to the sun's.
    expect(layer.shadows.caster).toBeUndefined();
    expect(layer.blobs.caster).toBeUndefined();
  });
});
