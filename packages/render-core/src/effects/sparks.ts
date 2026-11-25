import * as THREE from 'three';
import { toWorld } from '../space.js';

/**
 * Particles and light flashes on top of effect art (B5.9b; owner, effect-style): soft dots
 * that burst from a hit and fall, and a short glow where it lands. Plain shapes drawn by the
 * shader (as the atmosphere's motes and fireflies), never pictures.
 *
 * One draw call for all of them. The budget is fixed (design 18.6): when it is full a new
 * particle takes the place of the oldest, so a big fight drops the oldest first.
 */
export class Sparks {
  readonly points: THREE.Points;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly position: THREE.BufferAttribute;
  private readonly colour: THREE.BufferAttribute;
  private readonly size: THREE.BufferAttribute;
  /** Per particle: velocity (x, y, z per second), life left and life in all (ms), size. */
  private readonly velocity: Float32Array;
  private readonly life: Float32Array;
  private readonly span: Float32Array;
  private readonly base: Float32Array;
  private readonly rgb: Float32Array;
  /** How fast each falls, pixels a second per second: sparks fall, a flash stands. */
  private readonly fall: Float32Array;
  private next = 0;
  private alive = 0;
  /** Particles started so far (tests, debugging). */
  started = 0;
  private readonly v = new THREE.Vector3();

  constructor(readonly capacity = 384) {
    this.position = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
    this.colour = new THREE.BufferAttribute(new Float32Array(capacity * 4), 4);
    this.size = new THREE.BufferAttribute(new Float32Array(capacity), 1);
    for (const a of [this.position, this.colour, this.size]) a.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.position);
    this.geometry.setAttribute('colour', this.colour);
    this.geometry.setAttribute('size', this.size);
    this.velocity = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.span = new Float32Array(capacity);
    this.base = new Float32Array(capacity);
    this.rgb = new Float32Array(capacity * 3);
    this.fall = new Float32Array(capacity);
    const material = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute vec4 colour;
        attribute float size;
        uniform float scale;
        varying vec4 vColour;
        void main() {
          vColour = colour;
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = size > 0.0 ? size * scale / -view.z : 0.0;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec4 vColour;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = clamp(1.0 - d, 0.0, 1.0);
          gl_FragColor = vec4(vColour.rgb * vColour.a * a * a, 1.0);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  /** Particles alive now. */
  get count(): number {
    return this.alive;
  }

  /**
   * How big a pixel-sized point looks: the drawing buffer's height over twice the tangent of
   * half the field of view. Call when the view's size changes.
   */
  setScale(heightPx: number, fovDegrees: number): void {
    const t = Math.tan(THREE.MathUtils.degToRad(fovDegrees) / 2);
    (this.points.material as THREE.ShaderMaterial).uniforms.scale!.value = heightPx / (2 * t);
  }

  private take(): number {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    if (this.life[i]! <= 0) this.alive++;
    this.started++;
    return i;
  }

  private place(i: number, x: number, y: number, z: number): void {
    toWorld(x, y, z, this.v);
    this.position.setXYZ(i, this.v.x, this.v.y, this.v.z);
  }

  /**
   * `count` dots bursting from (x, y), `height` pixels above ground z, in a colour
   * (0xrrggbb), flying out at up to `speed` pixels a second and falling, for `lifeMs`.
   */
  burst(
    x: number,
    y: number,
    z: number,
    count: number,
    colour: number,
    speed = 160,
    lifeMs = 420,
    size = 5,
  ): void {
    const r = ((colour >> 16) & 255) / 255;
    const g = ((colour >> 8) & 255) / 255;
    const b = (colour & 255) / 255;
    for (let k = 0; k < count; k++) {
      const i = this.take();
      this.place(i, x, y, z);
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.velocity[i * 3] = Math.cos(a) * s;
      this.velocity[i * 3 + 1] = Math.sin(a) * s * 0.6;
      this.velocity[i * 3 + 2] = s * (0.4 + Math.random() * 0.8);
      const life = lifeMs * (0.6 + Math.random() * 0.4);
      this.life[i] = life;
      this.span[i] = life;
      this.base[i] = size * (0.6 + Math.random() * 0.8);
      this.fall[i] = 480;
      this.rgb[i * 3] = r;
      this.rgb[i * 3 + 1] = g;
      this.rgb[i * 3 + 2] = b;
    }
  }

  /** A short soft light where something lands: one big glow that fades in `lifeMs`. */
  flash(x: number, y: number, z: number, colour: number, size = 64, lifeMs = 220): void {
    const i = this.take();
    this.place(i, x, y, z);
    this.velocity[i * 3] = 0;
    this.velocity[i * 3 + 1] = 0;
    this.velocity[i * 3 + 2] = 0;
    this.life[i] = lifeMs;
    this.span[i] = lifeMs;
    this.base[i] = size;
    this.fall[i] = 0;
    this.rgb[i * 3] = ((colour >> 16) & 255) / 255;
    this.rgb[i * 3 + 1] = ((colour >> 8) & 255) / 255;
    this.rgb[i * 3 + 2] = (colour & 255) / 255;
  }

  /** Moves and fades every particle; nothing to do when none is alive. */
  update(dtMs: number): void {
    if (this.alive === 0) return;
    const dt = dtMs / 1000;
    const p = this.position.array as Float32Array;
    const c = this.colour.array as Float32Array;
    const s = this.size.array as Float32Array;
    for (let i = 0; i < this.capacity; i++) {
      const life = this.life[i]!;
      if (life <= 0) continue;
      const left = life - dtMs;
      this.life[i] = left;
      if (left <= 0) {
        this.alive--;
        s[i] = 0;
        c[i * 4 + 3] = 0;
        continue;
      }
      this.velocity[i * 3 + 2] = this.velocity[i * 3 + 2]! - this.fall[i]! * dt;
      p[i * 3] = p[i * 3]! + this.velocity[i * 3]! * dt;
      // World y is minus map y (render-core's space).
      p[i * 3 + 1] = p[i * 3 + 1]! - this.velocity[i * 3 + 1]! * dt;
      p[i * 3 + 2] = p[i * 3 + 2]! + this.velocity[i * 3 + 2]! * dt;
      const k = left / this.span[i]!;
      s[i] = this.base[i]! * (0.5 + 0.5 * k);
      c[i * 4] = this.rgb[i * 3]!;
      c[i * 4 + 1] = this.rgb[i * 3 + 1]!;
      c[i * 4 + 2] = this.rgb[i * 3 + 2]!;
      c[i * 4 + 3] = k;
    }
    this.position.needsUpdate = true;
    this.colour.needsUpdate = true;
    this.size.needsUpdate = true;
  }

  /** Every particle goes (a map change). */
  clear(): void {
    this.life.fill(0);
    (this.size.array as Float32Array).fill(0);
    this.size.needsUpdate = true;
    this.alive = 0;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
