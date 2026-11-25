import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ABOVE_GROUND, GROUND_LAYER_STEP } from '../src/map-view.js';
import { PORTAL_MOTES, PortalLayer } from '../src/portals.js';

/**
 * Portals (owner, 16 November: "a glowing ring- not just the circle they are now, make them
 * have little particle come off of them in a green and blue glow"): each portal is a glowing
 * ring on the ground with its motes, in green and blue, rising from its edge.
 */
describe('portals', () => {
  const marks = [
    { x: 100, y: 200, z: 0, radius: 24 },
    { x: 400, y: 300, z: 16, radius: 32 },
  ];

  it('draws a glowing ring flat on the ground for each portal, centred on it', () => {
    const layer = new PortalLayer(marks);
    expect(layer.size).toBe(2);
    const rings = layer.group.children.filter((c) => c.name === 'portal-ring') as THREE.Mesh[];
    expect(rings[1]!.position.x).toBe(400);
    expect(rings[1]!.position.y).toBe(-300);
    // Above every ground layer (ground2 is 2 steps up): a painted path never covers it
    // (owner, 16 November: the gates' portals could not be seen on the paths).
    expect(rings[1]!.position.z).toBeGreaterThan(16 + 2 * GROUND_LAYER_STEP);
    expect(rings[1]!.position.z).toBeCloseTo(16 + ABOVE_GROUND + 0.1);
    // The plane lies in the ground (x and y), as wide as the portal's reach.
    expect(rings[1]!.scale.x).toBe(32);
    expect(rings[1]!.rotation.x).toBe(0);
    layer.dispose();
  });

  it('gives each portal its motes around the ring, green and blue, starting at different times', () => {
    const layer = new PortalLayer(marks);
    const motes = layer.group.children.filter((c) => c.name === 'portal-motes') as THREE.Points[];
    expect(motes).toHaveLength(2);
    const g = motes[0]!.geometry;
    expect(g.getAttribute('position').count).toBe(PORTAL_MOTES);
    // Every mote starts on the ring (between 0.7 and 0.9 of the reach from the centre).
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const d = Math.hypot(p.getX(i) - 100, p.getY(i) + 200);
      expect(d).toBeGreaterThanOrEqual(24 * 0.7 - 0.01);
      expect(d).toBeLessThanOrEqual(24 * 0.9 + 0.01);
    }
    // Both colours: green (more green than blue) and blue (more blue than green).
    const c = g.getAttribute('colour');
    const kinds = new Set<string>();
    for (let i = 0; i < c.count; i++) kinds.add(c.getY(i) > c.getZ(i) ? 'green' : 'blue');
    expect([...kinds].sort()).toEqual(['blue', 'green']);
    // Their phases differ, so they do not all rise at once.
    const phase = g.getAttribute('phase');
    expect(new Set(Array.from({ length: phase.count }, (_, i) => phase.getX(i))).size).toBe(
      PORTAL_MOTES,
    );
    layer.dispose();
  });

  it('moves the light and the motes on with time', () => {
    const layer = new PortalLayer(marks);
    const ring = layer.group.children.find((c) => c.name === 'portal-ring') as THREE.Mesh;
    const material = ring.material as THREE.ShaderMaterial;
    layer.update(500);
    expect(material.uniforms.time!.value).toBe(500);
    layer.setScale(800, 30);
    const motes = layer.group.children.find((c) => c.name === 'portal-motes') as THREE.Points;
    expect((motes.material as THREE.ShaderMaterial).uniforms.scale!.value).toBeCloseTo(
      800 / (2 * Math.tan(THREE.MathUtils.degToRad(15))),
    );
    layer.dispose();
  });
});
