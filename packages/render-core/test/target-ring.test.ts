import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  ABOVE_GROUND,
  GROUND_LAYER_STEP,
  ringPieces,
  SAFE_RING_COLORS,
  TargetRing,
  toWorld,
  type RingRelation,
  type RingStyle,
} from '../src/index.js';

const RELATIONS: RingRelation[] = ['enemy', 'friendly', 'neutral'];

/** A style's pieces for a relation, as text, to compare shapes. */
const shape = (style: RingStyle, relation: RingRelation) =>
  JSON.stringify(ringPieces(style, relation));

describe('target ring (B5.5)', () => {
  it('the standard ring is one shape for every relation; the colour-blind styles give each relation its own', () => {
    expect(new Set(RELATIONS.map((r) => shape('standard', r))).size).toBe(1);
    for (const style of ['patterns', 'high-contrast'] as const) {
      expect(new Set(RELATIONS.map((r) => shape(style, r))).size).toBe(3);
    }
    // Enemy: a ring with four notches; friend: a double ring; neutral: dashes.
    expect(ringPieces('patterns', 'enemy')).toHaveLength(5);
    expect(ringPieces('patterns', 'friendly')).toHaveLength(2);
    expect(ringPieces('patterns', 'neutral').length).toBeGreaterThan(6);
  });

  it('draws in the colour the server sends, or the colour-blind-safe one, and a dark edge only in high contrast', () => {
    const ring = new TargetRing();
    expect(ring.visible).toBe(false);
    ring.show('enemy', 0xe5484d, 12);
    const [edge, main] = ring.group.children as unknown as {
      visible: boolean;
      geometry: unknown;
      material: { color: { getHex(): number } };
    }[];
    expect([ring.visible, main!.material.color.getHex(), edge!.visible]).toEqual([
      true,
      0xe5484d,
      false,
    ]);
    const standard = main!.geometry;
    ring.setStyle('patterns');
    expect([ring.style, main!.material.color.getHex(), edge!.visible]).toEqual([
      'patterns',
      0xe5484d,
      false,
    ]);
    expect(main!.geometry).not.toBe(standard);
    ring.setStyle('high-contrast');
    ring.show('friendly', 0x46a758, 8);
    expect([main!.material.color.getHex(), edge!.visible]).toEqual([
      SAFE_RING_COLORS.friendly,
      true,
    ]);
    // A style this build does not know is the standard one.
    ring.setStyle('sparkles');
    expect(ring.style).toBe('standard');
    expect(main!.geometry).toBe(standard);
    ring.hide();
    expect(ring.visible).toBe(false);
    ring.dispose();
  });

  it('places and pulses without building anything again', () => {
    const ring = new TargetRing();
    ring.show('neutral', 0xffc53d, 10);
    const main = ring.group.children[1] as unknown as { geometry: unknown };
    const geometry = main.geometry;
    const position = ring.group.position;
    for (let i = 0; i < 100; i++) {
      ring.place(100 + i, 200, 0);
      ring.update(16);
    }
    expect(main.geometry).toBe(geometry);
    expect(ring.group.position).toBe(position);
    expect(ring.group.scale.x).toBeCloseTo(16);
    // Under the target's feet, above all its ground layers (a painted path never covers it).
    ring.place(320, 96, 8);
    expect(ring.at).toEqual({ x: 320, y: 96, z: 8 });
    expect(ring.group.position.z).toBeGreaterThan(8 + 2 * GROUND_LAYER_STEP);
    const feet = toWorld(320, 96, 8 + ABOVE_GROUND + 0.2, new THREE.Vector3());
    expect(ring.group.position.distanceTo(feet)).toBeLessThan(1e-6);
    expect(
      ring.group.position.distanceTo(toWorld(200, 96, 8 + ABOVE_GROUND + 0.2, new THREE.Vector3())),
    ).toBeGreaterThan(1);
    ring.dispose();
  });
});
