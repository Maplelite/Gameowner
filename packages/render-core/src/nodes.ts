import * as THREE from 'three';
import { ABOVE_GROUND } from './map-view.js';
import { toWorld } from './space.js';

/** A gathering node on the ground: where it stands, its reach and whether it has anything now. */
export interface NodeMark {
  id: number;
  x: number;
  y: number;
  /** Ground height under it, in pixel units. */
  z: number;
  radius: number;
  ready: boolean;
}

/**
 * Gathering nodes drawn as rings flat on the ground (B6.10): bright and gently pulsing while
 * the node has something to give, dim and still while it is empty. The ring is the reach
 * within which the context button appears. One mesh per node.
 */
export class NodeLayer {
  readonly group = new THREE.Group();
  private readonly full = new THREE.MeshBasicMaterial({
    color: 0xa6e86f,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  private readonly empty = new THREE.MeshBasicMaterial({
    color: 0x7a808c,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly rings = new Map<number, THREE.Mesh>();
  private time = 0;

  constructor(marks: readonly NodeMark[]) {
    this.group.name = 'nodes';
    for (const m of marks) {
      const geometry = new THREE.RingGeometry(m.radius * 0.78, m.radius, 32);
      this.geometries.push(geometry);
      const ring = new THREE.Mesh(geometry, m.ready ? this.full : this.empty);
      toWorld(m.x, m.y, m.z + ABOVE_GROUND + 0.1, ring.position);
      ring.renderOrder = 1;
      this.rings.set(m.id, ring);
      this.group.add(ring);
    }
  }

  get size(): number {
    return this.rings.size;
  }

  /** The ids of the nodes drawn, to tell whether a new list is the same map's. */
  ids(): number[] {
    return [...this.rings.keys()];
  }

  /** Whether a node is drawn as full. */
  isReady(id: number): boolean | undefined {
    const ring = this.rings.get(id);
    return ring && ring.material === this.full;
  }

  setReady(id: number, ready: boolean): void {
    const ring = this.rings.get(id);
    if (ring) ring.material = ready ? this.full : this.empty;
  }

  update(dtMs: number): void {
    this.time += dtMs;
    this.full.opacity = 0.4 + 0.2 * Math.sin(this.time / 400);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.full.dispose();
    this.empty.dispose();
  }
}
