import * as THREE from 'three';
import { toWorld, type P2DCamera } from '@mmorpg/render-core';

/**
 * The styles of the numbers over a fight (design 9.2; owner, combat-hit-tiers-display:
 * normal, critical or miss, plus block; heals never crit): what the player deals
 * (`normal`, `critical`), what it takes (`taken`, `taken_critical`), misses and blocks (words), heals, and
 * damage that is not a hit (`dot`: damage over time, a damage effect).
 */
export type NumberStyle =
  'normal' | 'critical' | 'taken' | 'taken_critical' | 'miss' | 'block' | 'heal' | 'dot';

/**
 * The mark after the digits of a critical hit, dealt or taken (B5.1e). The number font
 * (Pixelify Sans) has the exclamation mark; nothing is drawn.
 */
export const CRITICAL_MARK = '!';

/**
 * How a number looks (owner, overhead-and-damage-numbers): font numbers in the game's font
 * with a coloured outline per style now; drawn digits (artist art) can replace them later
 * by giving the layer another face, with nothing else rebuilt.
 */
export interface NumberFace {
  /** Fills a pooled element with a number (or a word) in a style. */
  draw(el: HTMLElement, text: string, style: NumberStyle): void;
}

/** The fill and outline colour of each style: plain shapes, no art. */
const COLOURS: Record<NumberStyle, { fill: string; edge: string; size: number }> = {
  normal: { fill: '#ffc23d', edge: '#5a2a00', size: 22 },
  critical: { fill: '#ff5a36', edge: '#ffe08a', size: 30 },
  taken: { fill: '#c58bff', edge: '#2a0a45', size: 22 },
  // A critical taken: a hotter red-violet on a pale edge, the size of a critical dealt.
  taken_critical: { fill: '#ff4f9a', edge: '#ffd6ea', size: 30 },
  miss: { fill: '#d7dbe6', edge: '#262a35', size: 18 },
  block: { fill: '#8fd3ff', edge: '#0a2a45', size: 18 },
  heal: { fill: '#6ee38a', edge: '#0a3a1a', size: 22 },
  dot: { fill: '#e8b8ff', edge: '#3a1a45', size: 17 },
};

/** The game's font (index.html's Pixelify Sans) with a coloured outline from text shadows. */
export class FontNumbers implements NumberFace {
  draw(el: HTMLElement, text: string, style: NumberStyle): void {
    const c = COLOURS[style];
    el.textContent = text;
    el.dataset.style = style;
    el.style.font = `700 ${c.size}px var(--ui-font-title, system-ui), system-ui, sans-serif`;
    el.style.color = c.fill;
    // Eight shadows one pixel out make the outline; the font has no stroke of its own.
    const e = c.edge;
    el.style.textShadow =
      `-2px 0 ${e}, 2px 0 ${e}, 0 -2px ${e}, 0 2px ${e}, ` +
      `-1px -1px ${e}, 1px -1px ${e}, -1px 1px ${e}, 1px 1px ${e}`;
  }
}

/** One number on screen. */
interface Floater {
  el: HTMLElement;
  /** The entity it is over. */
  target: number;
  /** Where it started, on the map (x, y and the height of the body it came from). */
  x: number;
  y: number;
  z: number;
  /** Its place in the stack over its target: multi-hit skills show a stack of numbers. */
  row: number;
  ageMs: number;
  live: boolean;
  /** Whether it pops as it appears (a critical, with flashes allowed). */
  pop: boolean;
}

/** How long a number shows, how far it rises (CSS pixels), and the stack's row height. */
export const LIFE_MS = 1000;
const RISE_PX = 36;
const ROW_PX = 22;
/** A critical starts this much bigger and settles to its size over `POP_MS` (B5.1e). */
const POP_SCALE = 0.45;
const POP_MS = 180;
/**
 * The most rows over one target: a number takes the lowest row no number on its target
 * still holds, so a burst stacks up and a steady fight stays this high at most.
 */
export const MAX_ROWS = 8;
/** The most numbers at once; the oldest makes room (the frame budget). */
const POOL = 48;
/** The body's middle above its feet, in map pixels: where a number starts. */
const LIFT = 34;

/**
 * Damage and heal numbers over the game (design 9.10, B5.9): one per hit message, so a
 * multi-hit skill shows a stack (each number on the lowest row its target has free, at
 * most `MAX_ROWS`), rising and fading over its target where it is drawn. A
 * pool of plain elements over the canvas and under the HTML overlay, outside its interface
 * scale; they take no clicks. With nothing showing, a frame does nothing.
 */
export class DamageNumbers {
  readonly root: HTMLElement;
  private readonly pool: Floater[] = [];
  private live = 0;
  private readonly v = new THREE.Vector3();
  /** Whether a critical pops now; false with the reduce flashes setting (the mark stays). */
  popWhen: () => boolean = () => true;
  /** Numbers shown so far, by style (tests, debugging). */
  readonly shown: Record<NumberStyle, number> = {
    normal: 0,
    critical: 0,
    taken: 0,
    taken_critical: 0,
    miss: 0,
    block: 0,
    heal: 0,
    dot: 0,
  };

  constructor(
    private readonly view: P2DCamera,
    private face: NumberFace = new FontNumbers(),
    parent: HTMLElement = document.body,
  ) {
    this.root = document.createElement('div');
    this.root.id = 'numbers';
    Object.assign(this.root.style, {
      position: 'fixed',
      inset: '0',
      overflow: 'hidden',
      pointerEvents: 'none',
    });
    // Under the HTML overlay (the HUD, the death box, windows), over the game picture.
    const ui = parent.querySelector('#ui');
    if (ui) ui.before(this.root);
    else parent.append(this.root);
    for (let i = 0; i < POOL; i++) {
      const el = document.createElement('span');
      Object.assign(el.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        display: 'none',
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
        willChange: 'transform, opacity',
      });
      this.root.append(el);
      this.pool.push({
        el,
        target: 0,
        x: 0,
        y: 0,
        z: 0,
        row: 0,
        ageMs: 0,
        live: false,
        pop: false,
      });
    }
  }

  /** Another look for the numbers (drawn digits, once the art exists). */
  setFace(face: NumberFace): void {
    this.face = face;
  }

  /** Shows a number over `target`, standing at (x, y) on ground of height z. */
  show(target: number, at: { x: number; y: number; z: number }, text: string, style: NumberStyle) {
    const row = this.freeRow(target);
    const f = this.take();
    f.target = target;
    f.x = at.x;
    f.y = at.y;
    f.z = at.z;
    f.row = row;
    f.ageMs = 0;
    f.pop = this.popWhen() && (style === 'critical' || style === 'taken_critical');
    this.face.draw(f.el, text, style);
    f.el.dataset.row = String(row);
    f.el.style.display = 'block';
    f.el.style.opacity = '1';
    this.shown[style]++;
  }

  /**
   * The lowest row over a target that none of its numbers still showing holds; with every
   * row held, the row of its oldest number (which a new one soon covers as it fades).
   */
  private freeRow(target: number): number {
    let held = 0;
    let oldest: Floater | undefined;
    for (const f of this.pool) {
      if (!f.live || f.target !== target) continue;
      held |= 1 << f.row;
      if (!oldest || f.ageMs > oldest.ageMs) oldest = f;
    }
    for (let row = 0; row < MAX_ROWS; row++) if (!(held & (1 << row))) return row;
    return oldest!.row;
  }

  /** A free floater, or the oldest one. */
  private take(): Floater {
    let oldest = this.pool[0]!;
    for (const f of this.pool) {
      if (!f.live) {
        f.live = true;
        this.live++;
        return f;
      }
      if (f.ageMs > oldest.ageMs) oldest = f;
    }
    return oldest;
  }

  /** How many numbers show now. */
  get count(): number {
    return this.live;
  }

  /** One frame: each number rises and fades, placed where its spot is on screen now. */
  update(dtMs: number, width: number, height: number): void {
    if (this.live === 0) return;
    const camera = this.view.camera;
    for (const f of this.pool) {
      if (!f.live) continue;
      f.ageMs += dtMs;
      if (f.ageMs >= LIFE_MS) {
        f.live = false;
        this.live--;
        f.el.style.display = 'none';
        continue;
      }
      const k = f.ageMs / LIFE_MS;
      const p = toWorld(f.x, f.y, f.z + LIFT, this.v).project(camera);
      const sx = ((p.x + 1) / 2) * width;
      const sy = ((1 - p.y) / 2) * height - RISE_PX * k - f.row * ROW_PX;
      const pop =
        f.pop && f.ageMs < POP_MS
          ? ` scale(${(1 + POP_SCALE * (1 - f.ageMs / POP_MS)).toFixed(2)})`
          : '';
      f.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)${pop}`;
      f.el.style.opacity = k < 0.7 ? '1' : ((1 - k) / 0.3).toFixed(2);
    }
  }

  /** Takes every number off the screen (a map change, leaving the world). */
  clear(): void {
    for (const f of this.pool) {
      if (!f.live) continue;
      f.live = false;
      f.el.style.display = 'none';
    }
    this.live = 0;
  }

  dispose(): void {
    this.clear();
    this.root.remove();
  }
}
