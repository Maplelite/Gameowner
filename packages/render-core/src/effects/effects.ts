import * as THREE from 'three';
import type { UvRect } from '../tileset.js';
import { SpriteBatch, type SpriteProps } from '../sprites/batch.js';

/**
 * A piece of effect art (B5.9b; owner, effect-style: an artist's sprite for the main shape,
 * with particles, glow and light on top): frames of an image played in order. The texture
 * holds the image with row 0 at the top (flipY is turned off here).
 */
export interface EffectArt {
  texture: THREE.Texture;
  /** The image's size in pixels. */
  width: number;
  height: number;
  /** Each frame's rectangle in the image, in pixels, in the order they play. */
  frames: readonly { x: number; y: number; w: number; h: number }[];
  frameMs: number;
  /** Plays over and over until stopped (a status, a projectile); else once. */
  loop: boolean;
  /** Drawn width on the map in pixels; the height follows the frame's shape. */
  size: number;
  /** How strongly its bright pixels glow with the map's bloom (0 for none). */
  glow: number;
}

interface Playing {
  id: number;
  art: EffectArt;
  uvs: UvRect[];
  batch: SpriteBatch;
  sprite: number;
  time: number;
  frame: number;
}

/** An effect in front of what it plays on: toward the camera by this many pixels. */
const IN_FRONT = 24;

/**
 * Effect sprites on the map (B5.9b): hit sparks and explosions that play once, and
 * projectiles and status effects that loop where they are put until stopped. One draw call
 * per image; a frame moves sprites only when their picture or place changes.
 */
export class EffectLayer {
  readonly group = new THREE.Group();
  private readonly batches = new Map<THREE.Texture, SpriteBatch>();
  private readonly uvs = new Map<EffectArt, UvRect[]>();
  private readonly playing = new Map<number, Playing>();
  private readonly list: Playing[] = [];
  private nextId = 1;
  /** Effects started so far (tests, debugging). */
  started = 0;
  private readonly at: Partial<SpriteProps> = { x: 0, y: 0, z: 0 };
  private readonly frame: Partial<SpriteProps> = { uv: { u0: 0, v0: 0, u1: 1, v1: 1 } };

  constructor(private readonly pitch = 50) {}

  /** Effects playing now. */
  get size(): number {
    return this.list.length;
  }

  private batch(texture: THREE.Texture): SpriteBatch {
    let b = this.batches.get(texture);
    if (!b) {
      texture.flipY = false;
      texture.needsUpdate = true;
      b = new SpriteBatch(texture, 32);
      b.setCamera(this.pitch);
      // Effects show over the bodies they play on and cast no shadow.
      if (b.caster) b.caster.visible = false;
      this.batches.set(texture, b);
      this.group.add(b.mesh);
    }
    return b;
  }

  private uvsOf(art: EffectArt): UvRect[] {
    let uvs = this.uvs.get(art);
    if (!uvs) {
      const iu = 0.5 / art.width;
      const iv = 0.5 / art.height;
      uvs = art.frames.map((f) => ({
        u0: f.x / art.width + iu,
        u1: (f.x + f.w) / art.width - iu,
        v0: (f.y + f.h) / art.height - iv,
        v1: f.y / art.height + iv,
      }));
      this.uvs.set(art, uvs);
    }
    return uvs;
  }

  /**
   * Plays art standing at (x, y) on ground of height z, `lift` pixels up (a hit at the
   * chest, a projectile in the air). Returns its id, to move or stop it.
   */
  play(art: EffectArt, x: number, y: number, z: number, lift = 0): number {
    const uvs = this.uvsOf(art);
    const first = art.frames[0]!;
    const batch = this.batch(art.texture);
    const id = this.nextId++;
    const g = art.glow;
    const sprite = batch.add({
      x,
      y,
      z,
      width: art.size,
      height: (art.size * first.h) / first.w,
      uv: uvs[0]!,
      lift,
      depthBias: IN_FRONT,
      glow: { x0: 0, y0: 0, x1: g > 0 ? 1 : 0, y1: g > 0 ? 1 : 0, strength: g },
    });
    const p: Playing = { id, art, uvs, batch, sprite, time: 0, frame: 0 };
    this.playing.set(id, p);
    this.list.push(p);
    this.started++;
    return id;
  }

  /** Moves a playing effect (a projectile in flight, a status on its walking holder). */
  move(id: number, x: number, y: number, z: number): void {
    const p = this.playing.get(id);
    if (!p) return;
    const at = this.at;
    at.x = x;
    at.y = y;
    at.z = z;
    p.batch.update(p.sprite, at);
  }

  /**
   * `move` with the place in an object (a drawn body, a reused point): a caller every frame
   * hands over fractional pixels this way without making a number object for each.
   */
  moveTo(id: number, at: { readonly x: number; readonly y: number; readonly z: number }): void {
    const p = this.playing.get(id);
    if (p) p.batch.update(p.sprite, at);
  }

  /** Whether an effect still plays (one that played once ends by itself). */
  has(id: number): boolean {
    return this.playing.has(id);
  }

  stop(id: number): void {
    const p = this.playing.get(id);
    if (!p) return;
    p.batch.remove(p.sprite);
    this.playing.delete(id);
    const i = this.list.indexOf(p);
    const last = this.list.pop()!;
    if (last !== p) this.list[i] = last;
  }

  update(dtMs: number): void {
    // Backwards, so an effect that ends can be dropped while walking the list.
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i]!;
      p.time += dtMs;
      const n = Math.floor(p.time / p.art.frameMs);
      if (!p.art.loop && n >= p.art.frames.length) {
        this.stop(p.id);
        continue;
      }
      const f = n % p.art.frames.length;
      if (f === p.frame) continue;
      p.frame = f;
      this.frame.uv = p.uvs[f]!;
      p.batch.update(p.sprite, this.frame);
    }
  }

  /** Stops every effect (a map change, leaving the world). */
  clear(): void {
    for (let i = this.list.length - 1; i >= 0; i--) this.stop(this.list[i]!.id);
  }

  dispose(): void {
    this.clear();
    for (const b of this.batches.values()) b.dispose();
  }
}
