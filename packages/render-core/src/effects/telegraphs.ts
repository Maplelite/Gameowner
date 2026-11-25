import * as THREE from 'three';
import { ABOVE_GROUND } from '../map-view.js';
import { toWorld } from '../space.js';

/** The ground shapes a telegraph can have (design 9.5), as combat sends them. */
export const TELEGRAPH_SHAPES = ['circle', 'arc', 'rectangle', 'line', 'ring'] as const;
export type TelegraphShape = (typeof TELEGRAPH_SHAPES)[number];

/**
 * A warning area on the ground (design 9.5, 9.8): where a zone will hit and when. `a` and
 * `b` are as combat sends them: a circle's radius; an arc's radius and degrees; a rectangle's
 * or line's length and width, from (x, y) forward; a ring's inner and outer radius. `facing`
 * is radians on the map (0 east, PI/2 south).
 */
export interface TelegraphSpec {
  id: number;
  x: number;
  y: number;
  z: number;
  facing: number;
  shape: TelegraphShape;
  a: number;
  b: number;
  delayMs: number;
  durationMs: number;
}

interface Shown {
  spec: TelegraphSpec;
  group: THREE.Group;
  area: THREE.Mesh;
  grow: THREE.Mesh;
  edge: THREE.LineLoop;
  materials: THREE.Material[];
  geometries: THREE.BufferGeometry[];
  age: number;
}

/** The warning colour, and how long a zone with no duration of its own shows when it hits. */
const RED = 0xff4a3d;
const HIT_MS = 220;
const SEGMENTS = 48;

/** The shape in the telegraph's own frame: forward is +x, its left +y (the world's way up). */
function outline(spec: TelegraphSpec): THREE.Shape {
  const s = new THREE.Shape();
  const { a, b } = spec;
  switch (spec.shape) {
    case 'arc': {
      const half = THREE.MathUtils.degToRad(Math.min(360, Math.max(1, b))) / 2;
      if (half >= Math.PI) s.absarc(0, 0, a, 0, Math.PI * 2, false);
      else {
        s.moveTo(0, 0);
        s.absarc(0, 0, a, -half, half, false);
        s.lineTo(0, 0);
      }
      return s;
    }
    case 'rectangle':
    case 'line': {
      const w = Math.max(2, b) / 2;
      s.moveTo(0, -w);
      s.lineTo(a, -w);
      s.lineTo(a, w);
      s.lineTo(0, w);
      s.lineTo(0, -w);
      return s;
    }
    case 'ring': {
      s.absarc(0, 0, Math.max(a, b), 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, Math.min(a, b), 0, Math.PI * 2, true);
      s.holes.push(hole);
      return s;
    }
    default:
      s.absarc(0, 0, a, 0, Math.PI * 2, false);
      return s;
  }
}

/**
 * Ground telegraphs (B5.9b): each zone's warning area while its delay runs, filling up
 * toward the moment it hits, then the zone itself, pulsing, while it lasts. Plain shapes
 * (owner, engine-drawn-shapes: warning areas yes, pictures no). The client times them from
 * the delays combat sends; it never decides a hit.
 */
export class TelegraphLayer {
  readonly group = new THREE.Group();
  private readonly shown = new Map<number, Shown>();
  private readonly list: Shown[] = [];
  /** Telegraphs shown so far (tests, debugging). */
  started = 0;

  constructor() {
    this.group.name = 'telegraphs';
  }

  /** Telegraphs on the ground now. */
  get size(): number {
    return this.list.length;
  }

  /** Shows a telegraph; one with the same id is replaced. */
  show(spec: TelegraphSpec): void {
    this.remove(spec.id);
    const shape = outline(spec);
    const fill = new THREE.ShapeGeometry(shape, SEGMENTS);
    const line = new THREE.BufferGeometry().setFromPoints(shape.getPoints(SEGMENTS));
    const material = (opacity: number) =>
      new THREE.MeshBasicMaterial({
        color: RED,
        transparent: true,
        opacity,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    const areaMaterial = material(0.18);
    const growMaterial = material(0.32);
    const edgeMaterial = new THREE.LineBasicMaterial({
      color: RED,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const area = new THREE.Mesh(fill, areaMaterial);
    const grow = new THREE.Mesh(fill, growMaterial);
    const edge = new THREE.LineLoop(line, edgeMaterial);
    area.renderOrder = 2;
    grow.renderOrder = 3;
    edge.renderOrder = 4;
    const group = new THREE.Group();
    group.add(area, grow, edge);
    toWorld(spec.x, spec.y, spec.z + ABOVE_GROUND + 0.4, group.position);
    // The map's y runs down and the world's up: an angle on the map turns the other way.
    group.rotation.z = -spec.facing;
    grow.scale.set(0.001, spec.shape === 'rectangle' || spec.shape === 'line' ? 1 : 0.001, 1);
    const s: Shown = {
      spec,
      group,
      area,
      grow,
      edge,
      materials: [areaMaterial, growMaterial, edgeMaterial],
      geometries: [fill, line],
      age: 0,
    };
    this.shown.set(spec.id, s);
    this.list.push(s);
    this.group.add(group);
    this.started++;
  }

  /** Takes a telegraph off the ground. */
  remove(id: number): void {
    const s = this.shown.get(id);
    if (!s) return;
    this.group.remove(s.group);
    for (const m of s.materials) m.dispose();
    for (const g of s.geometries) g.dispose();
    this.shown.delete(id);
    const i = this.list.indexOf(s);
    const last = this.list.pop()!;
    if (last !== s) this.list[i] = last;
  }

  update(dtMs: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i]!;
      s.age += dtMs;
      const { delayMs, durationMs, shape } = s.spec;
      const end = delayMs + Math.max(durationMs, HIT_MS);
      if (s.age >= end) {
        this.remove(s.spec.id);
        continue;
      }
      const area = s.materials[0] as THREE.MeshBasicMaterial;
      if (s.age < delayMs) {
        // The warning fills up toward the hit: the player sees when to step out.
        const k = Math.max(0.001, s.age / Math.max(1, delayMs));
        if (shape === 'rectangle' || shape === 'line') s.grow.scale.set(k, 1, 1);
        else s.grow.scale.set(k, k, 1);
      } else {
        // The zone itself, pulsing while it lasts.
        s.grow.visible = false;
        area.opacity = 0.35 + 0.15 * Math.sin((s.age - delayMs) / 70);
      }
    }
  }

  /** Every telegraph goes (a map change, leaving the world). */
  clear(): void {
    for (let i = this.list.length - 1; i >= 0; i--) this.remove(this.list[i]!.spec.id);
  }

  dispose(): void {
    this.clear();
  }
}
