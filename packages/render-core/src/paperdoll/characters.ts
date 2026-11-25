import * as THREE from 'three';
import { WEAPON_LAYERS, type Direction, type SpritePreset } from '../sprites/preset.js';
import {
  createBlobShadowTexture,
  SpriteBatch,
  type SpriteProps,
  type SpriteTint,
} from '../sprites/batch.js';
import { AtlasPool } from './atlas-pool.js';
import { PaperdollBaker, type BakedAnimation } from './baker.js';
import { lookHash, type Look, type PaperdollLibrary } from './look.js';
import { TextureAtlas } from './texture-atlas.js';

export interface CharacterState {
  look: Look;
  /** Map pixels; z is the ground height under the feet. */
  x: number;
  y: number;
  z: number;
  direction: Direction;
  animation: string;
  /** 1 opaque (the default); less fades it: a blink, a stealthed player (B5.9b). */
  opacity?: number;
  /** A colour over the picture: a hit's flash, a status (B5.9b); amount 0 for none. */
  tint?: SpriteTint;
  /**
   * `set` only: plays the animation from its first frame again, even when it is the one
   * playing (a new swing of the same attack, B5.9b).
   */
  restart?: boolean;
}

interface Character extends CharacterState {
  opacity: number;
  /** Its own copy, changed in place. */
  tint: SpriteTint;
  /** The tint changed since it was last drawn. */
  tinted: boolean;
  id: number;
  /** Its place in the layer's list (drawing walks the list, not the map). */
  index: number;
  time: number;
  /** Layer time until which the weapon shows: an attack, then `weaponLingerMs`. */
  armedUntil: number;
  /** The look without weapons, and both looks' hashes, worked out once per look. */
  unarmed: Look;
  hash: string;
  unarmedHash: string;
  /** Every image of the look has loaded (asked once per look). */
  loaded: boolean;
  /** The bake drawn now. */
  baked?: BakedAnimation;
  /** The bake being made for what the character does now; `baked` draws until it is ready. */
  next?: BakedAnimation;
  /** Whether the weapon showed when its bake was asked for: a change asks again. */
  shownArmed?: boolean;
  /** The sprite, in the batch of its bake's atlas and page. */
  sprite?: { batch: SpriteBatch; id: number };
  /** Added with the first drawn frame, so a look still loading casts no shadow. */
  shadow?: number;
}

export interface CharacterLayerOptions {
  pageSize?: number;
  /**
   * Atlas budgets (design 4: 128 MB in all): body-size frames, and the bigger frames of
   * big weapons, shared evenly by their atlases (128 and 192 pixels for LPC).
   */
  budgetBytes?: number;
  oversizeBudgetBytes?: number;
  /** Most milliseconds spent baking per frame; the rest waits for the next frame. */
  bakeBudgetMs?: number;
  pitch?: number;
  /**
   * How many map pixels one frame pixel is drawn at (1 by default). A pack whose art is
   * small inside its frames — the Pixel Heroes rig draws a body about 16 px tall in a 64 px
   * frame — is drawn at 3, so a body reads about a tile and a half tall on a 32 px lane
   * instead of half a tile.
   */
  scale?: number;
  /**
   * When weapons show (design 4, the owner's rule): `when-fighting` (the default) draws
   * none while idle or walking, and shows the weapon from an attack until `weaponLingerMs`
   * after it ends, walking or not. `always` draws them all the time.
   */
  showWeapons?: 'when-fighting' | 'always';
  weaponLingerMs?: number;
}

const MIB = 2 ** 20;

/** The default clock for the bake budget (one function, so a frame makes no closure). */
const performanceNow = () => performance.now();

/**
 * Sprite props reused every frame. Every per-frame update passes props of this one shape,
 * so the batch reads their numbers as they are; a second shape would make it box each one
 * (a new number object per field per character per frame).
 */
function spriteProps(width: number, height: number): SpriteProps {
  return {
    x: 0,
    y: 0,
    z: 0,
    width,
    height,
    uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
    lift: 0,
    opacity: 1,
    tint: undefined,
  };
}

/** A character's blob shadow on the ground, in map pixels. */
const SHADOW = { width: 40, height: 20 };

/** Without weapons: what a character shows outside a fight. */
function withoutWeapons(look: Look): Look {
  const out = { ...look };
  for (const l of WEAPON_LAYERS) delete out[l];
  return out;
}

/**
 * Paper-doll characters on screen (design 4): bakes looks lazily, plays animations, and
 * draws every character on an atlas page with one sprite batch per page. Changing a look
 * rebakes it; the old picture draws until the new one is baked (a few frames), so a live
 * equipment change never flickers. Baking runs within a time budget per frame, a frame of
 * a bake at a time, and a bake a character draws is never evicted.
 */
export class CharacterLayer {
  readonly group = new THREE.Group();
  readonly baker: PaperdollBaker;
  /** One atlas per frame size: the body frame, then the bigger ones. */
  private readonly atlases: TextureAtlas[] = [];
  /** Sprite batches by atlas, one per page. */
  private readonly batches: SpriteBatch[][] = [];
  private readonly shadows: SpriteBatch;
  private readonly characters = new Map<number, Character>();
  /** The same characters in a list: walking it every frame makes no iterator objects. */
  private readonly list: Character[] = [];
  /** Characters whose bake to ask for (a new look, animation, armed state or direction). */
  private readonly queue = new Set<number>();
  /** Characters whose bake did not fit (every bake in its atlas in use): asked again later. */
  private readonly blocked = new Set<number>();
  private blockedAt = -1;
  /** Characters with a bake in progress. */
  private readonly waiting = new Set<number>();
  private nextId = 1;
  private readonly pitch: number;
  /** Map pixels per frame pixel (see `CharacterLayerOptions.scale`). */
  private readonly scale: number;
  private readonly bakeBudgetMs: number;
  private readonly showWeapons: 'when-fighting' | 'always';
  private readonly weaponLingerMs: number;
  /** Milliseconds since the layer started, advanced by update(). */
  private clock = 0;
  /** This frame's clock and the time its baking started, for the budget check. */
  private now: () => number = performanceNow;
  private bakeStart = 0;
  /** Asked before each frame of a bake: the frame's budget is spent. Made once. */
  private readonly spent = () => this.now() - this.bakeStart > this.bakeBudgetMs;
  /** Reused every frame, so drawing and moving allocate nothing. */
  private readonly props = spriteProps(0, 0);
  private readonly shadowAt = spriteProps(SHADOW.width, SHADOW.height);

  constructor(
    private readonly preset: SpritePreset,
    private readonly library: PaperdollLibrary,
    options: CharacterLayerOptions = {},
  ) {
    const pageSize = options.pageSize ?? 2048;
    this.pitch = options.pitch ?? 50;
    this.scale = options.scale ?? 1;
    this.bakeBudgetMs = options.bakeBudgetMs ?? 4;
    this.showWeapons = options.showWeapons ?? 'when-fighting';
    this.weaponLingerMs = options.weaponLingerMs ?? 1000;
    this.shadows = new SpriteBatch(createBlobShadowTexture(), 256, { soft: true });
    this.shadows.setCamera(this.pitch);
    this.group.add(this.shadows.mesh);
    // LPC art comes in 64-pixel frames, 128-pixel bows and 192-pixel oversize swings.
    const big = preset.oversizeFrame > preset.frameWidth ? [preset.oversizeFrame] : [];
    if (big.length > 0 && preset.frameWidth * 2 < preset.oversizeFrame)
      big.unshift(preset.frameWidth * 2);
    const pool = (cell: number, budgetBytes: number) => {
      const atlas = new TextureAtlas();
      const index = this.atlases.length;
      this.atlases.push(atlas);
      this.batches.push([]);
      atlas.onPage = (page, texture) => this.addBatch(index, page, texture);
      return new AtlasPool({ pageSize, cell, budgetBytes, uploader: atlas });
    };
    const body = pool(preset.frameWidth, options.budgetBytes ?? 64 * MIB);
    const bigBudget = (options.oversizeBudgetBytes ?? 64 * MIB) / Math.max(1, big.length);
    this.baker = new PaperdollBaker(
      preset,
      library,
      body,
      big.map((cell) => pool(cell, bigBudget)),
    );
  }

  private addBatch(atlas: number, page: number, texture: THREE.Texture): void {
    const batch = new SpriteBatch(texture, 128);
    batch.setCamera(this.pitch);
    // Frames baked since the page last drew go up just before it draws (its shadow caster
    // draws first when the map has a sun).
    const upload = (renderer: THREE.WebGLRenderer) => this.atlases[atlas]!.upload(renderer, page);
    batch.mesh.onBeforeRender = upload;
    if (batch.caster) batch.caster.onBeforeRender = upload;
    this.batches[atlas]![page] = batch;
    this.group.add(batch.mesh);
  }

  get size(): number {
    return this.characters.size;
  }

  /** Characters still waiting for a picture of what they do now. */
  get pendingBakes(): number {
    return this.queue.size + this.blocked.size + this.waiting.size;
  }

  add(state: CharacterState): number {
    const id = this.nextId++;
    const unarmed = withoutWeapons(state.look);
    const t = state.tint;
    const c: Character = {
      ...state,
      opacity: state.opacity ?? 1,
      tint: { r: t?.r ?? 1, g: t?.g ?? 1, b: t?.b ?? 1, amount: t?.amount ?? 0 },
      tinted: true,
      id,
      index: this.list.length,
      time: 0,
      armedUntil: -1,
      unarmed,
      hash: lookHash(state.look),
      unarmedHash: lookHash(unarmed),
      loaded: false,
    };
    this.characters.set(id, c);
    this.list.push(c);
    this.queue.add(id);
    return id;
  }

  get(id: number): Readonly<CharacterState> | undefined {
    return this.characters.get(id);
  }

  /**
   * Moves, turns, changes animation or look. A new animation restarts at frame 0. Called
   * for every character every frame, so moving allocates nothing.
   */
  set(id: number, change: Partial<CharacterState>): void {
    const c = this.characters.get(id);
    if (!c) throw new Error(`character ${id} does not exist`);
    const look = change.look !== undefined && change.look !== c.look;
    const animation = change.animation !== undefined && change.animation !== c.animation;
    // The same animation again from its start: no new picture, only its first frame.
    const again = animation || change.restart === true;
    const turned = change.direction !== undefined && change.direction !== c.direction;
    if (again) c.time = 0;
    // Field by field: called for every character every frame, so no generic copy.
    if (change.x !== undefined) c.x = change.x;
    if (change.y !== undefined) c.y = change.y;
    if (change.z !== undefined) c.z = change.z;
    if (change.direction !== undefined) c.direction = change.direction;
    if (change.animation !== undefined) c.animation = change.animation;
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
    if (look) {
      c.look = change.look!;
      c.unarmed = withoutWeapons(c.look);
      c.hash = lookHash(c.look);
      c.unarmedHash = lookHash(c.unarmed);
      c.loaded = false;
    }
    // An attack arms at once, not on the next update.
    if (again && this.attacking(c)) c.armedUntil = this.clock + this.weaponLingerMs;
    // A big frame is baked for the direction it faces only: turning bakes the new one.
    const shown = c.next ?? c.baked;
    const oneWay =
      turned &&
      shown !== undefined &&
      shown.directions.length === 1 &&
      this.preset.animations[c.animation]?.directions === 4;
    if (look || animation || oneWay) this.queue.add(id);
    if (c.shadow !== undefined) {
      const at = this.shadowAt;
      at.x = c.x;
      at.y = c.y;
      at.z = c.z;
      this.shadows.update(c.shadow, at);
    }
  }

  remove(id: number): void {
    const c = this.characters.get(id);
    if (!c) return;
    if (c.sprite) c.sprite.batch.remove(c.sprite.id);
    if (c.shadow !== undefined) this.shadows.remove(c.shadow);
    if (c.baked) this.baker.release(c.baked);
    if (c.next) this.baker.release(c.next);
    // The last character takes its place in the list.
    const last = this.list.pop()!;
    if (last !== c) {
      this.list[c.index] = last;
      last.index = c.index;
    }
    this.characters.delete(id);
    this.queue.delete(id);
    this.blocked.delete(id);
    this.waiting.delete(id);
  }

  /**
   * Characters drawn with a picture of something they no longer do (another animation, the
   * weapon shown or not, another way for a one-way bake), or not drawn at all yet: each
   * waits for a bake (tests and debugging).
   */
  get stale(): number {
    let n = 0;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i]!;
      const b = c.baked;
      const oneWay = b !== undefined && b.directions.length === 1;
      if (
        !b ||
        b.animation !== c.animation ||
        b.hash !== (this.isArmed(c) ? c.hash : c.unarmedHash) ||
        (oneWay &&
          this.preset.animations[c.animation]?.directions === 4 &&
          b.directions[0] !== c.direction)
      )
        n++;
    }
    return n;
  }

  /** The bake a character is drawn with now (tests and debugging). */
  drawnBake(id: number): BakedAnimation | undefined {
    return this.characters.get(id)?.baked;
  }

  /** Whether a character's weapon shows now. */
  armed(id: number): boolean {
    const c = this.characters.get(id);
    return c !== undefined && this.isArmed(c);
  }

  /** The look being drawn: the character's own, without weapons outside a fight. */
  shownLook(id: number): Look | undefined {
    const c = this.characters.get(id);
    return c && (this.isArmed(c) ? c.look : c.unarmed);
  }

  /** Playing an attack that has not finished yet. */
  private attacking(c: Character): boolean {
    const a = this.preset.animations[c.animation];
    return a?.armed === true && (a.loop || c.time < a.frames * a.frameMs);
  }

  private isArmed(c: Character): boolean {
    return this.showWeapons === 'always' || this.clock < c.armedUntil;
  }

  /**
   * Advances animations by dtMs, asks for the bakes characters need, composes bakes within
   * the per-frame budget, and draws every character with the picture it has.
   */
  update(dtMs: number, now: () => number = performanceNow): void {
    this.clock += dtMs;
    const list = this.list;
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!;
      // While an attack plays the weapon stays for the linger time after its last frame.
      if (this.attacking(c)) c.armedUntil = this.clock + this.weaponLingerMs;
      // The weapon appearing or going changes the picture; look, animation and direction
      // changes were queued by set(). A cheap check per frame, no look hash.
      if (c.shownArmed !== undefined && c.shownArmed !== this.isArmed(c)) this.queue.add(c.id);
    }
    this.now = now;
    this.bakeStart = now();
    // Bakes that did not fit are asked for again once something was released.
    if (this.blocked.size > 0 && this.baker.releases !== this.blockedAt) {
      for (const id of this.blocked) this.queue.add(id);
      this.blocked.clear();
    }
    // The sets are walked only when they hold something: a steady frame makes no iterator.
    if (this.queue.size > 0) {
      for (const id of this.queue) {
        const c = this.characters.get(id);
        if (c) this.bind(id, c);
      }
      this.queue.clear();
    }
    if (this.baker.pending > 0) this.baker.work(this.spent);
    if (this.waiting.size > 0) this.showReady();
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!;
      c.time += dtMs;
      if (c.baked) this.draw(c);
    }
  }

  /** Characters whose new bake is complete draw it from now on. */
  private showReady(): void {
    for (const id of this.waiting) {
      const c = this.characters.get(id);
      if (!c?.next) this.waiting.delete(id);
      else if (c.next.ready) {
        this.show(c);
        this.waiting.delete(id);
      }
    }
  }

  /** Asks for the bake of what the character does now, or loads its images first. */
  private bind(id: number, c: Character): void {
    // Weapons are loaded with the rest, so drawing one later never waits.
    if (!c.loaded && this.library.ready && !this.library.ready(c.look)) {
      void this.library.prepare?.(c.look).then(() => {
        if (this.characters.has(id)) this.queue.add(id);
      });
      return;
    }
    c.loaded = true;
    const armed = this.isArmed(c);
    const look = armed ? c.look : c.unarmed;
    const hash = armed ? c.hash : c.unarmedHash;
    const bake =
      this.baker.request(look, c.animation, c.direction, hash) ?? this.makeRoom(c, look, hash);
    if (!bake) {
      this.blocked.add(id);
      this.blockedAt = this.baker.releases;
      return;
    }
    c.shownArmed = armed;
    if (bake === c.next) return;
    if (c.next) this.baker.release(c.next);
    c.next = undefined;
    // The same picture (a look with no weapon, armed or not): nothing new to draw.
    if (bake === c.baked) return;
    this.baker.retain(bake);
    c.next = bake;
    if (bake.ready) this.show(c);
    else this.waiting.add(id);
  }

  /**
   * Every bake in the atlas is in use, so waiting for room could wait for ever (nothing
   * frees any while everyone stays). The character makes room itself: the bake it waited
   * for is out of date, and its own picture goes for the new one when nothing else would
   * fit (it shows nothing for the frames the new bake takes). Its picture stays when the
   * new bake found room elsewhere, and when even that does not fit.
   */
  private makeRoom(c: Character, look: Look, hash: string): BakedAnimation | undefined {
    if (c.next) {
      this.baker.release(c.next);
      c.next = undefined;
      const bake = this.baker.request(look, c.animation, c.direction, hash);
      if (bake) return bake;
    }
    const old = c.baked;
    if (!old) return undefined;
    const releases = this.baker.releases;
    this.baker.release(old);
    const bake = this.baker.request(look, c.animation, c.direction, hash);
    if (!bake || this.baker.holds(old)) {
      this.baker.retain(old);
      // Nothing was freed in the end: the characters waiting for room need not ask again.
      if (!bake) this.baker.releases = releases;
      return bake;
    }
    // Its cells are the new bake's now: nothing may draw them until it is ready.
    c.baked = undefined;
    if (c.sprite) c.sprite.batch.remove(c.sprite.id);
    c.sprite = undefined;
    return bake;
  }

  /** The character's new bake is ready: draw it from now on. */
  private show(c: Character): void {
    if (c.baked) this.baker.release(c.baked);
    c.baked = c.next;
    c.next = undefined;
  }

  private frameIndex(c: Character): number {
    const a = this.preset.animations[c.animation]!;
    const f = Math.floor(c.time / a.frameMs);
    return a.loop ? f % a.frames : Math.min(f, a.frames - 1);
  }

  private draw(c: Character): void {
    const baked = c.baked!;
    const p = this.props;
    p.x = c.x;
    p.y = c.y;
    p.z = c.z;
    p.width = baked.size * this.scale;
    p.height = baked.size * this.scale;
    p.lift = baked.lift * this.scale;
    p.opacity = c.opacity;
    baked.uvInto(c.direction, this.frameIndex(c), p.uv);
    // A bake may land in another atlas or on another page: the sprite moves there.
    const batch = this.batches[baked.atlas]![baked.page]!;
    if (c.sprite && c.sprite.batch !== batch) {
      c.sprite.batch.remove(c.sprite.id);
      c.sprite = undefined;
    }
    // The tint goes up only when it changed (or with a new sprite).
    p.tint = c.tinted || !c.sprite ? c.tint : undefined;
    c.tinted = false;
    if (c.sprite) batch.update(c.sprite.id, p);
    else c.sprite = { batch, id: batch.add(p) };
    // The shadow goes under a body, not under its frame: it keeps the size it always had.
    c.shadow ??= this.shadows.add({
      x: c.x,
      y: c.y,
      z: c.z,
      ...SHADOW,
      uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
      mode: 'flat',
    });
  }

  dispose(): void {
    for (const b of [...this.batches.flat(), this.shadows]) b?.dispose();
    for (const a of this.atlases) for (const t of a.textures) t.dispose();
  }
}
