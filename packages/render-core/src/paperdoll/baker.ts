import { DIRECTIONS, type Direction, type SpritePreset } from '../sprites/preset.js';
import { Raster } from '../sprites/raster.js';
import type { UvRect } from '../tileset.js';
import type { AtlasEntry, AtlasPool } from './atlas-pool.js';
import { frameComposer, frameSize } from './compose.js';
import { lookHash, type Look, type PaperdollLibrary } from './look.js';

export interface BakedAnimation {
  key: string;
  /** The look's hash and the animation it is a picture of. */
  readonly hash: string;
  readonly animation: string;
  /** Which of the baker's atlases holds it: 0 for the body frame, then bigger frames. */
  readonly atlas: number;
  readonly page: number;
  frames: number;
  directions: readonly Direction[];
  /** Frame size in pixels: the body frame, or a bigger frame for big weapons. */
  size: number;
  /** True when baked on a frame bigger than the body (its own atlas pages). */
  big: boolean;
  /** How far the sprite's pivot sits below the feet: the body is centred in a big frame. */
  lift: number;
  /** Every frame is in the atlas. A bake still in progress is not drawn. */
  readonly ready: boolean;
  /** Sprite UVs of a frame; a bake of one direction draws it whichever way the sprite faces. */
  uv(direction: Direction, frame: number): UvRect;
  /** The same, written into `out` (drawing calls it every frame, so it allocates nothing). */
  uvInto(direction: Direction, frame: number, out: UvRect): UvRect;
}

const ONE_DIRECTION: Record<Direction, readonly Direction[]> = {
  up: ['up'],
  left: ['left'],
  down: ['down'],
  right: ['right'],
};

/** Looks whose frame sizes are remembered before the memo starts over. */
const SIZE_MEMO = 1024;

/**
 * A bake's place among a look's bakes of one animation: 0 for every direction (or the one
 * row of a single-direction animation), 1 to 4 for one way (DIRECTIONS order), -1 for any
 * other set (found by key only).
 */
function slotOf(dirs: readonly Direction[], animationDirections: number): number {
  if (animationDirections === 1 || dirs.length === DIRECTIONS.length) return 0;
  return dirs.length === 1 ? 1 + DIRECTIONS.indexOf(dirs[0]!) : -1;
}

/** One look's animation in the atlas, composed a frame at a time until it is ready. */
class Bake implements BakedAnimation {
  /** Frames composed so far, direction by direction. */
  done = 0;
  readonly total: number;
  private composers: ((frame: number, out?: Raster) => Raster)[] = [];

  constructor(
    readonly key: string,
    /** Where the baker files it: look hash, animation, direction set (-1: by key only). */
    readonly hash: string,
    readonly slot: number,
    readonly atlas: number,
    readonly entry: AtlasEntry,
    private readonly pool: AtlasPool,
    private look: Look | undefined,
    readonly animation: string,
    readonly frames: number,
    readonly directions: readonly Direction[],
    readonly size: number,
    readonly big: boolean,
    readonly lift: number,
    /** Directions drawn with another's frames, flipped (a one-sided sprite, design 4). */
    private readonly mirror: Partial<Record<Direction, Direction>> = {},
  ) {
    this.total = frames * directions.length;
  }

  get page(): number {
    return this.entry.page;
  }

  get ready(): boolean {
    return this.done === this.total;
  }

  /** Composes the next frame into the atlas, with `scratch` as its canvas. */
  step(library: PaperdollLibrary, preset: SpritePreset, scratch: Raster): void {
    const d = Math.floor(this.done / this.frames);
    const composer = (this.composers[d] ??= frameComposer(
      this.look!,
      library,
      preset,
      this.animation,
      this.directions[d]!,
      this.size,
    ));
    this.pool.write(this.entry, this.done, composer(this.done % this.frames, scratch));
    if (++this.done === this.total) {
      this.composers = [];
      this.look = undefined;
    }
  }

  private index(direction: Direction, frame: number): number {
    const d = this.directions.length === 1 ? 0 : this.directions.indexOf(direction);
    if (d < 0) throw new Error(`direction ${direction} was not baked for ${this.animation}`);
    return d * this.frames + (frame % this.frames);
  }

  uv(direction: Direction, frame: number): UvRect {
    return this.uvInto(direction, frame, { u0: 0, v0: 0, u1: 1, v1: 1 });
  }

  uvInto(direction: Direction, frame: number, out: UvRect): UvRect {
    this.pool.uvInto(this.entry, this.index(direction, frame), out);
    // Facing the mirrored way draws the same frame backwards. A direction the art has its
    // own frames for is never flipped, so this changes nothing for four-direction art.
    if (this.mirror[direction] !== undefined && this.directions.length === 1) {
      const u0 = out.u0;
      out.u0 = out.u1;
      out.u1 = u0;
    }
    return out;
  }
}

/**
 * Bakes looks lazily (design 4): the first time a look plays an animation, every frame
 * for the direction set is composited, palettes applied, and written into the shared
 * atlas. Identical looks share the baked frames; each pool evicts the least recently used
 * bakes nothing draws when its budget is full, never one in use.
 *
 * An animation with art bigger than the body frame (an oversize weapon swing, an LPC bow's
 * 128-pixel walk) bakes whole on the smallest bigger frame that holds it, so every layer
 * keeps its depth: a sword drawn partly behind and partly in front of the body. Such frames
 * are 4 to 9 times a body frame and show only around attacks, so `request` bakes only the
 * direction the character faces; body-size animations bake every direction.
 *
 * `request` starts a bake and `work` composes it a frame at a time within the caller's time
 * budget, so a big bake never stalls a frame; `bake` does it all at once.
 */
export class PaperdollBaker {
  /** Bakes finished. */
  bakes = 0;
  /** Bakes released by their last user: something may now fit that did not. */
  releases = 0;
  /** Bakes given up before they were finished (their character changed again). */
  abandoned = 0;
  /** The body-size pool, then the bigger ones from small to large. */
  private readonly pools: AtlasPool[];
  private readonly cache = new Map<string, Bake>();
  /**
   * The same bakes by look hash and animation, each with its direction sets by slot, so
   * asking for a known bake builds no key (characters ask on every animation change).
   */
  private readonly byLook = new Map<string, Map<string, (Bake | undefined)[]>>();
  private readonly jobs: Bake[] = [];
  /** Frame size by look hash and animation. */
  private readonly sizes = new Map<string, Map<string, number>>();
  private readonly scratch = new Map<number, Raster>();

  constructor(
    private readonly preset: SpritePreset,
    private readonly library: PaperdollLibrary,
    pool: AtlasPool,
    oversize?: AtlasPool | readonly AtlasPool[],
  ) {
    const big: AtlasPool[] =
      oversize === undefined ? [] : 'options' in oversize ? [oversize] : [...oversize];
    this.pools = [pool, ...big.sort((a, b) => a.options.cell - b.options.cell)];
    for (const p of this.pools) p.onEvict = (e) => this.forget(this.cache.get(e.key));
  }

  /** Bakes started and not finished yet. */
  get pending(): number {
    return this.jobs.length;
  }

  /** Evictions so far, in every atlas. */
  get evictions(): number {
    return this.pools.reduce((n, p) => n + p.evictions, 0);
  }

  /** The atlases: the body-size one, then the bigger frames (tests and the debug readout). */
  get atlases(): readonly AtlasPool[] {
    return this.pools;
  }

  private dirsFor(animation: string, wanted: readonly Direction[]): readonly Direction[] {
    const a = this.preset.animations[animation];
    if (!a) throw new Error(`unknown animation ${animation}`);
    return a.directions === 1 ? ONE_DIRECTION.down : wanted;
  }

  /** The atlas (by index) for an animation of a look: the smallest frame that holds its art. */
  private atlasFor(look: Look, hash: string, animation: string): number {
    if (this.pools.length === 1) return 0;
    let byAnimation = this.sizes.get(hash);
    if (!byAnimation) {
      if (this.sizes.size >= SIZE_MEMO) this.sizes.clear();
      this.sizes.set(hash, (byAnimation = new Map()));
    }
    let size = byAnimation.get(animation);
    if (size === undefined) {
      size = 0;
      for (const d of this.dirsFor(animation, DIRECTIONS))
        size = Math.max(size, frameSize(look, this.library, this.preset, animation, d));
      byAnimation.set(animation, size);
    }
    if (size <= this.preset.frameWidth) return 0;
    // Art bigger than every atlas is cut to the biggest frame.
    const i = this.pools.findIndex((p, n) => n > 0 && p.options.cell >= size);
    return i > 0 ? i : this.pools.length - 1;
  }

  /**
   * The bake of a look's animation, facing one way. A known bake is returned as it is
   * (ready or still being composed); a new one is started, and `work` composes it. A
   * body-size animation bakes every direction, or only the way it faces when its atlas has
   * no room for all four. Undefined when even that does not fit (every bake in the atlas
   * is in use): ask again later.
   */
  request(
    look: Look,
    animation: string,
    facing: Direction,
    hash = lookHash(look),
  ): BakedAnimation | undefined {
    const atlas = this.atlasFor(look, hash, animation);
    const dirs = this.dirsFor(animation, atlas === 0 ? DIRECTIONS : ONE_DIRECTION[facing]);
    const bake = this.start(look, hash, animation, atlas, dirs);
    if (bake || dirs.length === 1) return bake;
    return this.start(look, hash, animation, atlas, ONE_DIRECTION[facing]);
  }

  /** The bake is still in its atlas (not evicted, nor given up). */
  holds(baked: BakedAnimation): boolean {
    return this.cache.get(baked.key) === baked;
  }

  /** Bakes every frame at once, for every direction given (the editor, tools and tests). */
  bake(
    look: Look,
    animation: string,
    directions: readonly Direction[] = DIRECTIONS,
  ): BakedAnimation {
    const hash = lookHash(look);
    const atlas = this.atlasFor(look, hash, animation);
    const bake = this.start(look, hash, animation, atlas, this.dirsFor(animation, directions));
    if (!bake) throw new Error('atlas budget too small: every bake in it is in use');
    while (!bake.ready) this.step(bake);
    return bake;
  }

  private start(
    look: Look,
    hash: string,
    animation: string,
    atlas: number,
    dirs: readonly Direction[],
  ): Bake | undefined {
    const pool = this.pools[atlas]!;
    const a = this.preset.animations[animation]!;
    const slot = slotOf(dirs, a.directions);
    const size = atlas === 0 ? this.preset.frameWidth : pool.options.cell;
    const key = slot >= 0 ? undefined : this.keyOf(atlas, size, hash, animation, dirs);
    const known = key ? this.cache.get(key) : this.byLook.get(hash)?.get(animation)?.[slot];
    if (known) {
      pool.get(known.key);
      return known;
    }
    const full = key ?? this.keyOf(atlas, size, hash, animation, dirs);
    const entry = pool.allocate(full, a.frames * dirs.length);
    if (!entry) return undefined;
    const bake = new Bake(
      full,
      hash,
      slot,
      atlas,
      entry,
      pool,
      look,
      animation,
      a.frames,
      dirs,
      size,
      atlas > 0,
      -(size - this.preset.frameHeight) / 2,
      this.preset.mirror ?? {},
    );
    this.cache.set(full, bake);
    if (slot >= 0) {
      let byAnimation = this.byLook.get(hash);
      if (!byAnimation) this.byLook.set(hash, (byAnimation = new Map()));
      let slots = byAnimation.get(animation);
      if (!slots) byAnimation.set(animation, (slots = []));
      slots[slot] = bake;
    }
    this.jobs.push(bake);
    return bake;
  }

  private keyOf(
    atlas: number,
    size: number,
    hash: string,
    animation: string,
    dirs: readonly Direction[],
  ): string {
    return `${atlas === 0 ? '' : `${size}|`}${hash}|${animation}|${dirs.join(',')}`;
  }

  /** Drops a bake from the indexes (evicted, or given up). */
  private forget(bake: Bake | undefined): void {
    if (!bake) return;
    this.cache.delete(bake.key);
    const byAnimation = this.byLook.get(bake.hash);
    const slots = byAnimation?.get(bake.animation);
    if (!slots || slots[bake.slot] !== bake) return;
    slots[bake.slot] = undefined;
    if (slots.every((b) => b === undefined)) byAnimation!.delete(bake.animation);
    if (byAnimation!.size === 0) this.byLook.delete(bake.hash);
  }

  private step(bake: Bake): void {
    let scratch = this.scratch.get(bake.size);
    if (!scratch) this.scratch.set(bake.size, (scratch = new Raster(bake.size, bake.size)));
    bake.step(this.library, this.preset, scratch);
    if (!bake.ready) return;
    this.jobs.splice(this.jobs.indexOf(bake), 1);
    this.bakes++;
  }

  /**
   * Composes frames of the started bakes, oldest first, one at a time while `stop` says
   * no (it is asked before each frame). Returns the frames composed.
   */
  work(stop: () => boolean): number {
    let n = 0;
    while (this.jobs.length > 0 && !stop()) {
      this.step(this.jobs[0]!);
      n++;
    }
    return n;
  }

  /** A character draws (or waits for) the bake: it stays in the atlas until released. */
  retain(baked: BakedAnimation): void {
    const bake = baked as Bake;
    this.pools[bake.atlas]!.retain(bake.entry);
  }

  /** A character stops using the bake. A bake nobody waits for any more is given up. */
  release(baked: BakedAnimation): void {
    const bake = baked as Bake;
    const pool = this.pools[bake.atlas]!;
    pool.release(bake.entry);
    if (bake.entry.users > 0) return;
    this.releases++;
    if (bake.ready) return;
    this.abandoned++;
    this.jobs.splice(this.jobs.indexOf(bake), 1);
    this.forget(bake);
    pool.free(bake.entry);
  }
}
