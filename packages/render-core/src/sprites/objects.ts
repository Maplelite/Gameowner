import * as THREE from 'three';
import type { ObjectAtlas, PixelRect } from '@mmorpg/shared';
import { ObjectLights } from '../atmosphere/lights.js';
import type { UvRect } from '../tileset.js';
import { rasterUv } from './atlas.js';
import { createBlobShadowTexture, SpriteBatch, type SpriteGlow } from './batch.js';

const WHOLE: UvRect = { u0: 0, v0: 0, u1: 1, v1: 1 };

/** One object put on the layer: its sprites in the batches, so it can be taken off. */
export interface PlacedObject {
  sprite: number;
  shadow?: number;
  blob?: number;
}

export interface PlaceOptions {
  /** Lay it flat on the ground, whatever its art says (an event drawn below characters). */
  flat?: boolean;
  /** Its light pool and beam (B2.17); false for objects that come and go (events, B6.8). */
  lights?: boolean;
  /** Toward the camera by this many pixels: drawn over characters near it (an event above them). */
  depthBias?: number;
}

/**
 * Map objects from an object atlas (B2.13). Each stands upright on its foot with its baked
 * shadow flat on the ground under it, or a blob shadow when it has none; flat objects
 * (bridges) lie on the ground. Three draw calls for any number of objects. Objects that
 * glow, light the ground or send a beam (B2.17) add two more while the map's lights are on.
 */
export class ObjectLayer {
  readonly group = new THREE.Group();
  readonly sprites: SpriteBatch;
  readonly shadows: SpriteBatch;
  readonly blobs: SpriteBatch;
  readonly lights = new ObjectLights();
  private readonly pitch: number;

  /**
   * `texture` holds the atlas image with row 0 at the top: a raster texture, or an image
   * texture before its first upload (flipY is turned off here).
   */
  /** `tileSize` turns object beams' lengths (in tiles) into pixels. */
  constructor(
    readonly atlas: ObjectAtlas,
    texture: THREE.Texture,
    pitch: number,
    private readonly tileSize = 32,
  ) {
    texture.flipY = false;
    texture.needsUpdate = true;
    this.pitch = pitch;
    this.sprites = new SpriteBatch(texture);
    // The same image with its own filtering: shadows blend, the objects stay crisp.
    this.shadows = new SpriteBatch(texture.clone(), 64, { soft: true });
    this.blobs = new SpriteBatch(createBlobShadowTexture(), 64, { soft: true });
    for (const b of [this.blobs, this.shadows, this.sprites]) {
      b.setCamera(pitch);
      this.group.add(b.mesh);
    }
    this.group.add(this.lights.group);
  }

  get size(): number {
    return this.sprites.size;
  }

  private uv(r: PixelRect): UvRect {
    return rasterUv(this.atlas, r.x, r.y, r.w, r.h);
  }

  /**
   * Puts object `id` with its foot at map pixel (x, y), on ground of height z. Gives what
   * `remove` takes off again.
   */
  add(id: string, x: number, y: number, z: number, options: PlaceOptions = {}): PlacedObject {
    const o = this.atlas.objects[id];
    if (!o) throw new Error(`no object ${id} in ${this.atlas.name}`);
    const { w, h } = o.sprite;
    const flat = o.flat === true || options.flat === true;
    const lights = options.lights !== false;
    // The image's middle sits off the foot by as much as the foot is off the middle; a
    // flat object lies centred on its position.
    const cx = flat ? x : x + w / 2 - o.foot.x;
    // The glowing part as fractions of the sprite, from its bottom-left.
    const g = o.glow;
    const glow: SpriteGlow | undefined = g && {
      x0: (g.x - o.sprite.x) / w,
      x1: (g.x + g.w - o.sprite.x) / w,
      y0: 1 - (g.y + g.h - o.sprite.y) / h,
      y1: 1 - (g.y - o.sprite.y) / h,
      strength: g.strength,
    };
    const placed: PlacedObject = {
      sprite: this.sprites.add({
        x: cx,
        y,
        z,
        width: w,
        height: h,
        uv: this.uv(o.sprite),
        glow,
        ...(flat ? { mode: 'flat' as const } : {}),
        ...(options.depthBias ? { depthBias: options.depthBias } : {}),
      }),
    };
    // Flat objects (a brazier in the floor, a glowing rug) light the ground the same way.
    if (o.light && lights) this.lights.addPool({ x, y: -y, z, ...o.light });
    if (o.shaft && glow && lights) {
      // From the middle of the glow: up the sprite as it leans back toward the camera, or
      // across a flat one.
      const p = THREE.MathUtils.degToRad(this.pitch);
      const up = ((glow.y0 + glow.y1) / 2) * h;
      this.lights.addBeam({
        x: cx + ((glow.x0 + glow.x1) / 2 - 0.5) * w,
        y: flat ? -y + up - h / 2 : -y + up * Math.sin(p),
        z: flat ? z + 2 : z + up * Math.cos(p),
        ground: z,
        length: o.shaft.length * this.tileSize,
        width: o.shaft.width,
        intensity: o.shaft.intensity,
      });
    }
    if (flat) return placed;
    if (o.shadow) {
      const s = o.shadow;
      const sy = y + s.h / 2 - o.foot.y;
      placed.shadow = this.shadows.add({
        x: cx,
        y: sy,
        z,
        width: s.w,
        height: s.h,
        uv: this.uv(s),
        mode: 'flat',
      });
    } else {
      const bw = w * 0.8;
      placed.blob = this.blobs.add({ x, y, z, width: bw, height: bw / 2, uv: WHOLE, mode: 'flat' });
    }
    return placed;
  }

  /** Takes an object `add` put there off the layer (its lights, if any, stay). */
  remove(placed: PlacedObject): void {
    this.sprites.remove(placed.sprite);
    if (placed.shadow !== undefined) this.shadows.remove(placed.shadow);
    if (placed.blob !== undefined) this.blobs.remove(placed.blob);
  }

  dispose(): void {
    for (const b of [this.sprites, this.shadows, this.blobs]) {
      b.dispose();
      (b.material.uniforms.map!.value as THREE.Texture).dispose();
    }
    this.lights.dispose();
  }
}

/** An object set as content stores it (core-world.object-set), as far as drawing needs it. */
export interface ObjectSetData {
  key: string;
  name: string;
  width: number;
  height: number;
  objects: {
    id: string;
    label: string;
    kind: string;
    sprite: PixelRect;
    foot: { x: number; y: number };
    shadow: PixelRect | null;
    flat: boolean;
    /** Missing in object sets saved before B2.17. */
    glow?: (PixelRect & { strength: number }) | null;
    light?: { radius: number; color: string; intensity: number } | null;
    shaft?: { length: number; width: number; intensity: number } | null;
  }[];
}

/** The object atlas ObjectLayer draws for a content object set. */
export function objectAtlasFromData(data: ObjectSetData): ObjectAtlas {
  return {
    version: 1,
    name: data.name || data.key,
    width: data.width,
    height: data.height,
    objects: Object.fromEntries(
      data.objects.map((o) => [
        o.id,
        {
          label: o.label,
          kind: o.kind,
          pack: data.key,
          sprite: o.sprite,
          foot: o.foot,
          ...(o.shadow ? { shadow: o.shadow } : {}),
          ...(o.flat ? { flat: true } : {}),
          ...(o.glow ? { glow: o.glow } : {}),
          ...(o.light ? { light: o.light } : {}),
          ...(o.shaft ? { shaft: o.shaft } : {}),
        },
      ]),
    ),
    packs: {},
  };
}
