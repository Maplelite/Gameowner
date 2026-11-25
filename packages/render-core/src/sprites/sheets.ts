import * as THREE from 'three';
import type { UvRect } from '../tileset.js';
import {
  createBlobShadowTexture,
  SpriteBatch,
  type SpriteProps,
  type SpriteTint,
} from './batch.js';
import type { Direction } from './preset.js';

/** One animation of a sheet: columns `start` on of its direction's row. */
export interface SheetAnimation {
  start: number;
  frames: number;
  frameMs: number;
  loop: boolean;
}

/** A strip of frames read left to right, top to bottom (a death on its own image). */
export interface SheetStrip {
  texture: THREE.Texture;
  /** The image's size, and one frame's (square) in pixels. */
  width: number;
  height: number;
  frame: number;
  columns: number;
  frames: number;
  frameMs: number;
  /** Drawn size on the map in pixels; the frame's by default. */
  size?: number;
  /** Pixels from the frame's bottom to the creature's feet. */
  foot?: number;
}

/**
 * A whole creature on one LPC sheet (B5.9b), such as the LPC monsters: one row per direction
 * and its animations side by side on the row. The textures are images with row 0 at the
 * top (flipY is turned off here).
 */
export interface SheetDef {
  texture: THREE.Texture;
  width: number;
  height: number;
  /** One frame's size (square) in pixels. */
  frame: number;
  rows: Record<Direction, number>;
  /** `idle` and `walk` at least; `attack` and `hurt` when the art has them. */
  animations: Record<string, SheetAnimation>;
  /** Played once by `die`, then its last frame stays. */
  death?: SheetStrip;
  size?: number;
  /** Pixels from the frame's bottom to the creature's feet (LPC monsters stand above it). */
  foot?: number;
}

export interface SheetState {
  sheet: SheetDef;
  /** Map pixels; z is the ground height under the feet. */
  x: number;
  y: number;
  z: number;
  direction: Direction;
  /**
   * Any of the paper-doll animations: an attack (`slash`, `thrust`, `shoot`, `spellcast`)
   * plays the sheet's `attack`, `run` its `walk`, and one the sheet lacks its `idle`.
   * `die` plays its death once and keeps the last frame.
   */
  animation: string;
  opacity?: number;
  tint?: SpriteTint;
  /** `set` only: plays the animation from its first frame again (a new swing, B5.9b). */
  restart?: boolean;
}

interface Creature {
  id: number;
  index: number;
  sheet: SheetDef;
  x: number;
  y: number;
  z: number;
  direction: Direction;
  animation: string;
  /** The sheet's own animation it plays. */
  played: SheetAnimation;
  time: number;
  opacity: number;
  tint: SpriteTint;
  tinted: boolean;
  dying: boolean;
  /** Pixels sunk and the opacity left by the fade-and-sink of a death with no frames. */
  sunk: number;
  fade: number;
  sprite?: { batch: SpriteBatch; id: number };
  shadow: number;
}

const ATTACKS = new Set(['slash', 'thrust', 'shoot', 'spellcast', 'attack']);
const SHADOW = { width: 40, height: 20 };
/**
 * A sheet with no death frames fades out and sinks into the ground over this long once it dies
 * (engine gap 6): a short fade-and-sink instead of holding its last pose.
 */
export const SINK_MS = 700;
/** How far it sinks, as a share of its drawn height. */
export const SINK_DEPTH = 0.35;
const STILL: SheetAnimation = { start: 0, frames: 1, frameMs: 1000, loop: true };

/** The sheet's own animation for one the game asks for. */
function animationOf(sheet: SheetDef, name: string): SheetAnimation {
  const a = sheet.animations;
  if (a[name]) return a[name];
  if (ATTACKS.has(name) && a.attack) return a.attack;
  if (name === 'run' && a.walk) return a.walk;
  return a.idle ?? a.walk ?? STILL;
}

/**
 * Creatures drawn whole from LPC sheets (B5.9b): monsters such as the LPC slime and bat,
 * which are not paper dolls. One draw call per sheet image, plus their blob shadows; moving
 * and animating them makes no objects.
 */
export class SheetLayer {
  readonly group = new THREE.Group();
  private readonly batches = new Map<THREE.Texture, SpriteBatch>();
  private readonly shadows: SpriteBatch;
  private readonly creatures = new Map<number, Creature>();
  private readonly list: Creature[] = [];
  private nextId = 1;
  private readonly props: SpriteProps = {
    x: 0,
    y: 0,
    z: 0,
    width: 0,
    height: 0,
    uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
    lift: 0,
    opacity: 1,
    tint: undefined,
  };
  private readonly shadowAt: SpriteProps = {
    x: 0,
    y: 0,
    z: 0,
    width: SHADOW.width,
    height: SHADOW.height,
    uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
    lift: 0,
    opacity: 1,
    tint: undefined,
  };

  constructor(private readonly pitch = 50) {
    this.shadows = new SpriteBatch(createBlobShadowTexture(), 64, { soft: true });
    this.shadows.setCamera(pitch);
    this.group.add(this.shadows.mesh);
  }

  get size(): number {
    return this.creatures.size;
  }

  private batch(texture: THREE.Texture): SpriteBatch {
    let b = this.batches.get(texture);
    if (!b) {
      texture.flipY = false;
      texture.needsUpdate = true;
      b = new SpriteBatch(texture, 32);
      b.setCamera(this.pitch);
      this.batches.set(texture, b);
      this.group.add(b.mesh);
    }
    return b;
  }

  add(state: SheetState): number {
    const id = this.nextId++;
    const t = state.tint;
    const c: Creature = {
      id,
      index: this.list.length,
      sheet: state.sheet,
      x: state.x,
      y: state.y,
      z: state.z,
      direction: state.direction,
      animation: state.animation,
      played: animationOf(state.sheet, state.animation),
      time: 0,
      opacity: state.opacity ?? 1,
      tint: { r: t?.r ?? 1, g: t?.g ?? 1, b: t?.b ?? 1, amount: t?.amount ?? 0 },
      tinted: true,
      dying: false,
      sunk: 0,
      fade: 1,
      shadow: this.shadows.add({
        x: state.x,
        y: state.y,
        z: state.z,
        ...SHADOW,
        uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
        mode: 'flat',
      }),
    };
    this.creatures.set(id, c);
    this.list.push(c);
    return id;
  }

  /** A creature as it is drawn now (tests, debugging). */
  get(id: number):
    | Readonly<{
        animation: string;
        direction: Direction;
        dying: boolean;
        opacity: number;
        /** Pixels sunk and opacity left by the fade-and-sink (sheets with no death frames). */
        sunk: number;
        fade: number;
        tint: Readonly<SpriteTint>;
        /** How far into its animation (or death) it is, in milliseconds. */
        time: number;
      }>
    | undefined {
    return this.creatures.get(id);
  }

  /**
   * Moves, turns or changes animation; a new animation (or `restart`) starts at its first
   * frame.
   */
  set(id: number, change: Partial<Omit<SheetState, 'sheet'>>): void {
    const c = this.creatures.get(id);
    if (!c) throw new Error(`creature ${id} does not exist`);
    if (change.x !== undefined) c.x = change.x;
    if (change.y !== undefined) c.y = change.y;
    if (change.z !== undefined) c.z = change.z;
    if (change.direction !== undefined) c.direction = change.direction;
    if (change.opacity !== undefined) c.opacity = change.opacity;
    const t = change.tint;
    if (
      t !== undefined &&
      (t.r !== c.tint.r || t.g !== c.tint.g || t.b !== c.tint.b || t.amount !== c.tint.amount)
    ) {
      c.tint.r = t.r;
      c.tint.g = t.g;
      c.tint.b = t.b;
      c.tint.amount = t.amount;
      c.tinted = true;
    }
    // `die` plays the death once (as `die` does); any other animation after it stands up.
    if (change.animation === 'die') this.die(id);
    else if (
      change.animation !== undefined &&
      (c.dying || change.animation !== c.animation || change.restart === true)
    ) {
      c.dying = false;
      c.sunk = 0;
      c.fade = 1;
      c.animation = change.animation;
      c.played = animationOf(c.sheet, c.animation);
      c.time = 0;
    }
    const at = this.shadowAt;
    at.x = c.x;
    at.y = c.y;
    at.z = c.z;
    this.shadows.update(c.shadow, at);
  }

  /** Plays the sheet's death once and keeps its last frame (or stands still without one). */
  die(id: number): void {
    const c = this.creatures.get(id);
    if (!c || c.dying) return;
    c.dying = true;
    c.time = 0;
    c.sunk = 0;
    c.fade = 1;
    if (!c.sheet.death) c.played = STILL;
  }

  /** Whether it plays its death. */
  dying(id: number): boolean {
    return this.creatures.get(id)?.dying ?? false;
  }

  remove(id: number): void {
    const c = this.creatures.get(id);
    if (!c) return;
    if (c.sprite) c.sprite.batch.remove(c.sprite.id);
    this.shadows.remove(c.shadow);
    const last = this.list.pop()!;
    if (last !== c) {
      this.list[c.index] = last;
      last.index = c.index;
    }
    this.creatures.delete(id);
  }

  update(dtMs: number): void {
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i]!;
      c.time += dtMs;
      this.draw(c);
    }
  }

  private draw(c: Creature): void {
    const p = this.props;
    const death = c.dying ? c.sheet.death : undefined;
    let texture: THREE.Texture;
    if (death) {
      const f = Math.min(Math.floor(c.time / death.frameMs), death.frames - 1);
      const col = f % death.columns;
      const row = Math.floor(f / death.columns);
      uvOf(death, col * death.frame, row * death.frame, death.frame, p.uv);
      p.width = p.height = death.size ?? death.frame;
      p.lift = -(death.foot ?? 0) * (p.width / death.frame);
      texture = death.texture;
    } else {
      const s = c.sheet;
      const a = c.played;
      const n = Math.floor(c.time / a.frameMs);
      const f = a.loop ? n % a.frames : Math.min(n, a.frames - 1);
      const row = s.rows[c.direction];
      uvOf(s, (a.start + f) * s.frame, row * s.frame, s.frame, p.uv);
      p.width = p.height = s.size ?? s.frame;
      p.lift = -(s.foot ?? 0) * (p.width / s.frame);
      texture = s.texture;
    }
    // No death frames: the last pose fades out and sinks.
    if (c.dying && !c.sheet.death) {
      const k = Math.min(1, c.time / SINK_MS);
      c.fade = 1 - k;
      c.sunk = k * SINK_DEPTH * p.height;
      p.lift -= c.sunk;
    }
    p.x = c.x;
    p.y = c.y;
    p.z = c.z;
    p.opacity = c.opacity * c.fade;
    const batch = this.batch(texture);
    if (c.sprite && c.sprite.batch !== batch) {
      c.sprite.batch.remove(c.sprite.id);
      c.sprite = undefined;
    }
    p.tint = c.tinted || !c.sprite ? c.tint : undefined;
    c.tinted = false;
    if (c.sprite) batch.update(c.sprite.id, p);
    else c.sprite = { batch, id: batch.add(p) };
  }

  dispose(): void {
    for (const b of this.batches.values()) b.dispose();
    this.shadows.dispose();
  }
}

/** UVs of a frame of an image with row 0 at the top, written into `out`, inset half a texel. */
function uvOf(
  image: { width: number; height: number },
  x: number,
  y: number,
  size: number,
  out: UvRect,
): void {
  const iu = 0.5 / image.width;
  const iv = 0.5 / image.height;
  out.u0 = x / image.width + iu;
  out.u1 = (x + size) / image.width - iu;
  out.v0 = (y + size) / image.height - iv;
  out.v1 = y / image.height + iv;
}
