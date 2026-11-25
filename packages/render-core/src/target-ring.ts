import * as THREE from 'three';
import { ABOVE_GROUND } from './map-view.js';
import { toWorld } from './space.js';

/** Who the target is to the player (design 8.2: red enemy, green friend, yellow neutral). */
export type RingRelation = 'enemy' | 'friendly' | 'neutral';

/**
 * The ring styles (owner, effect-comfort-settings: colour-blind styles for target rings):
 * `standard` is one ring in the relation's colour; `patterns` gives each relation its own
 * shape as well, so colour alone never carries the meaning; `high-contrast` is the same
 * shapes in colour-blind-safe colours over a dark edge.
 */
export const RING_STYLES = ['standard', 'patterns', 'high-contrast'] as const;
export type RingStyle = (typeof RING_STYLES)[number];

/** Colour-blind-safe colours (Okabe and Ito) for `high-contrast`. */
export const SAFE_RING_COLORS: Readonly<Record<RingRelation, number>> = {
  enemy: 0xd55e00,
  friendly: 0x56b4e9,
  neutral: 0xf0e442,
};
const EDGE_COLOR = 0x101010;
/** How much wider than the shape its dark edge is, in ring units. */
const EDGE = 0.09;

/** A piece of a ring: from `start` around `length` radians, between two radii (1 is the ring's). */
export interface RingArc {
  inner: number;
  outer: number;
  start: number;
  length: number;
}

const FULL = Math.PI * 2;

/**
 * A ring style's pieces for a relation, as plain shapes (owner, engine-drawn-shapes: shapes
 * yes, pictures no). Under `patterns` and `high-contrast` an enemy's ring has four notches
 * pointing in, a friend's is double and a neutral one is dashed.
 */
export function ringPieces(style: RingStyle, relation: RingRelation): RingArc[] {
  if (style === 'standard') return [{ inner: 0.72, outer: 1, start: 0, length: FULL }];
  if (relation === 'enemy') {
    const notches = [0, 1, 2, 3].map((k) => ({
      inner: 0.42,
      outer: 0.75,
      start: Math.PI / 4 + (k * Math.PI) / 2 - 0.14,
      length: 0.28,
    }));
    return [{ inner: 0.75, outer: 1, start: 0, length: FULL }, ...notches];
  }
  if (relation === 'friendly') {
    return [
      { inner: 0.86, outer: 1, start: 0, length: FULL },
      { inner: 0.58, outer: 0.72, start: 0, length: FULL },
    ];
  }
  const dashes = 12;
  return Array.from({ length: dashes }, (_, k) => ({
    inner: 0.74,
    outer: 1,
    start: (k * FULL) / dashes,
    length: (FULL / dashes) * 0.55,
  }));
}

/** Flat triangles for ring pieces in the ground plane (x, y), `grow` wider on both sides. */
function pieceGeometry(pieces: readonly RingArc[], grow = 0): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const p of pieces) {
    const inner = Math.max(0, p.inner - grow);
    const outer = p.outer + grow;
    // A full ring keeps its round shape; a grown piece reaches a little past its ends.
    const pad = p.length >= FULL ? 0 : grow / Math.max(0.1, outer);
    const start = p.start - pad;
    const length = Math.min(FULL, p.length + pad * 2);
    const segments = Math.max(2, Math.ceil((length / FULL) * 48));
    for (let i = 0; i < segments; i++) {
      const a = start + (length * i) / segments;
      const b = start + (length * (i + 1)) / segments;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const cb = Math.cos(b);
      const sb = Math.sin(b);
      positions.push(
        inner * ca,
        inner * sa,
        0,
        outer * ca,
        outer * sa,
        0,
        outer * cb,
        outer * sb,
        0,
      );
      positions.push(
        inner * ca,
        inner * sa,
        0,
        outer * cb,
        outer * sb,
        0,
        inner * cb,
        inner * sb,
        0,
      );
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/**
 * The selection oval under the player's target (design 8.2): a ring flat on the ground,
 * which the tilted P2D camera shows as an oval, in the relation's colour and the player's
 * ring style. One ring for the one target; the shapes are built once per style and
 * relation, and placing and pulsing it each frame builds nothing new.
 */
export class TargetRing {
  readonly group = new THREE.Group();
  /** Where it was last placed, in map pixels (the target's feet and ground height). */
  readonly at = { x: 0, y: 0, z: 0 };
  private readonly fill = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly edgeFill = new THREE.MeshBasicMaterial({
    color: EDGE_COLOR,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly main: THREE.Mesh;
  private readonly edge: THREE.Mesh;
  private readonly shapes = new Map<string, THREE.BufferGeometry>();
  private current: RingStyle = 'standard';
  private relation: RingRelation = 'enemy';
  private color = 0xffffff;
  private time = 0;

  constructor() {
    this.group.name = 'target-ring';
    this.group.visible = false;
    this.edge = new THREE.Mesh(this.shape('standard', 'enemy', true), this.edgeFill);
    this.main = new THREE.Mesh(this.shape('standard', 'enemy', false), this.fill);
    // Just above the ground (and the portal rings) so it never fights the tiles for depth.
    this.edge.renderOrder = 2;
    this.main.renderOrder = 3;
    this.group.add(this.edge, this.main);
    this.apply();
  }

  private shape(style: RingStyle, relation: RingRelation, edge: boolean): THREE.BufferGeometry {
    // The standard ring is one shape for every relation.
    const key = `${style}:${style === 'standard' ? 'any' : relation}:${edge ? 'edge' : 'fill'}`;
    let g = this.shapes.get(key);
    if (!g) {
      g = pieceGeometry(ringPieces(style, relation), edge ? EDGE : 0);
      this.shapes.set(key, g);
    }
    return g;
  }

  private apply(): void {
    this.main.geometry = this.shape(this.current, this.relation, false);
    this.edge.geometry = this.shape(this.current, this.relation, true);
    this.edge.visible = this.current === 'high-contrast';
    this.fill.color.setHex(
      this.current === 'high-contrast' ? SAFE_RING_COLORS[this.relation] : this.color,
    );
  }

  /** The style drawn now. */
  get style(): RingStyle {
    return this.current;
  }

  get visible(): boolean {
    return this.group.visible;
  }

  /** The player's ring style (`comfort.target_rings`); a name this build does not know is `standard`. */
  setStyle(style: string): void {
    const next = (RING_STYLES as readonly string[]).includes(style)
      ? (style as RingStyle)
      : 'standard';
    if (next === this.current) return;
    this.current = next;
    this.apply();
  }

  /**
   * Shows the ring for a target: its relation, the game's colour for it (0xrrggbb, from the
   * server) and its size in pixels.
   */
  show(relation: RingRelation, color: number, radius: number): void {
    this.relation = relation;
    this.color = color;
    const r = Math.max(14, radius * 1.6);
    this.group.scale.set(r, r, 1);
    this.apply();
    this.group.visible = true;
  }

  hide(): void {
    this.group.visible = false;
  }

  /** Puts the ring under the target, at its ground height: called every frame. */
  place(x: number, y: number, z: number): void {
    this.at.x = x;
    this.at.y = y;
    this.at.z = z;
    toWorld(x, y, z + ABOVE_GROUND + 0.2, this.group.position);
  }

  /** A gentle pulse, so the ring reads against busy ground. */
  update(dtMs: number): void {
    this.time += dtMs;
    this.fill.opacity = 0.75 + 0.2 * Math.sin(this.time / 250);
  }

  dispose(): void {
    for (const g of this.shapes.values()) g.dispose();
    this.shapes.clear();
    this.fill.dispose();
    this.edgeFill.dispose();
  }
}
