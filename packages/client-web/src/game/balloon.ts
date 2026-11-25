import * as THREE from 'three';
import { toWorld, type P2DCamera } from '@mmorpg/render-core';

/** One NPC's chat balloon: the line it says, over its head, until `until`. */
interface Balloon {
  el: HTMLElement;
  /** The line inside it. */
  text: HTMLElement;
  /** What it says now, so a frame writes only on a change. */
  said: string;
  /** When it goes (ms); 0 when it is not showing. */
  until: number;
  x: number;
  y: number;
}

/** The widest a balloon gets before its line wraps, in CSS pixels (v83's is about this). */
const MAX_WIDTH = 132;

/** Pixels between the top of the head and the balloon's tail tip. */
const HEAD_GAP = 6;

/** Changes under this many CSS pixels do not move a balloon. */
const STEP = 0.5;

/**
 * An NPC's chat balloon over its head (owner, reference MapleStory v83): the line it says in a
 * cream box with a dark border and a tail pointing down at its head, as MapleStory's NPCs
 * say theirs. Plain shapes and the game's font, like the markers (owner, engine-drawn-shapes);
 * pooled elements under the HTML overlay, and a frame writes to the page only for a balloon
 * that moved, changed or went.
 */
export class SpeechBalloons {
  readonly root: HTMLElement;
  private readonly balloons = new Map<number, Balloon>();
  private readonly free: Balloon[] = [];
  private readonly v = new THREE.Vector3();
  /** What a frame works with, set before walking the balloons. */
  private width = 0;
  private height = 0;
  private now = 0;
  private at: (entity: number) => { x: number; y: number; z: number } | undefined = () => undefined;
  private headOf: (entity: number) => number = () => 0;

  constructor(
    private readonly view: P2DCamera,
    parent: HTMLElement = document.body,
    /** The layer's element id (`npc-balloons`). */
    id = 'npc-balloons',
  ) {
    this.root = document.createElement('div');
    this.root.id = id;
    Object.assign(this.root.style, {
      position: 'fixed',
      inset: '0',
      overflow: 'hidden',
      pointerEvents: 'none',
    });
    const ui = parent.querySelector('#ui');
    if (ui) ui.before(this.root);
    else parent.append(this.root);
  }

  /** Balloons showing now (tests, debugging). */
  get count(): number {
    return this.balloons.size;
  }

  /** What an entity's balloon says now, or undefined when it shows none (tests). */
  textOf(entity: number): string | undefined {
    return this.balloons.get(entity)?.said;
  }

  /** Where an entity's balloon's bottom edge is, in CSS pixels (tests). */
  placeOf(entity: number): { x: number; y: number } | undefined {
    const b = this.balloons.get(entity);
    return b && { x: b.x, y: b.y };
  }

  /** An NPC says a line: its balloon shows it over its head for `ms`. */
  say(entity: number, text: string, ms: number, now = Date.now()): void {
    let b = this.balloons.get(entity);
    if (!text) {
      if (b) this.release(entity, b);
      return;
    }
    if (!b) {
      b = this.free.pop() ?? this.make();
      this.balloons.set(entity, b);
    }
    b.said = text;
    b.until = now + Math.max(0, ms);
    b.text.textContent = text;
    b.el.style.display = 'flex';
    // A new line is placed again, wherever the head is now.
    b.x = NaN;
    b.y = NaN;
  }

  /**
   * One frame: each balloon stands over its NPC's head, and goes when its time is up or the
   * NPC is no longer drawn. `headOf` is how high the NPC's body reaches, in pixels.
   */
  update(
    width: number,
    height: number,
    at: (entity: number) => { x: number; y: number; z: number } | undefined,
    headOf: (entity: number) => number,
    now = Date.now(),
  ): void {
    if (this.balloons.size === 0) return;
    this.width = width;
    this.height = height;
    this.at = at;
    this.headOf = headOf;
    this.now = now;
    this.balloons.forEach(this.place);
  }

  /** Placed once: a frame walks the balloons with no new function. */
  private readonly place = (b: Balloon, entity: number): void => {
    const p = this.at(entity);
    if (this.now >= b.until || !p) {
      this.release(entity, b);
      return;
    }
    // The tail hangs just over the head, whatever the zoom, distance or tilt.
    const head = toWorld(p.x, p.y, p.z + this.headOf(entity) + HEAD_GAP, this.v).project(
      this.view.camera,
    );
    const x = ((head.x + 1) / 2) * this.width;
    const y = ((1 - head.y) / 2) * this.height;
    if (Math.abs(x - b.x) < STEP && Math.abs(y - b.y) < STEP) return;
    b.x = x;
    b.y = y;
    b.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  };

  private release(entity: number, b: Balloon): void {
    b.el.style.display = 'none';
    b.said = '';
    b.until = 0;
    b.text.textContent = '';
    b.x = NaN;
    b.y = NaN;
    this.balloons.delete(entity);
    this.free.push(b);
  }

  private make(): Balloon {
    const el = document.createElement('div');
    el.className = 'npc-balloon';
    Object.assign(el.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      textAlign: 'center',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'break-word',
      maxWidth: `${MAX_WIDTH}px`,
      padding: 'calc(3px * var(--ui-scale, 1)) calc(7px * var(--ui-scale, 1))',
      font: '600 calc(11px * var(--ui-scale, 1)) var(--ui-font, system-ui), system-ui, sans-serif',
      lineHeight: 'calc(14px * var(--ui-scale, 1))',
      color: '#22242b',
      background: '#f7f4ec',
      border: '2px solid #22242b',
      borderRadius: 'calc(8px * var(--ui-scale, 1))',
      boxShadow: '0 2px 3px rgba(0, 0, 0, 0.35)',
      willChange: 'transform',
    });
    const text = document.createElement('span');
    // The tail: a small diamond of the same cream, edged in the same dark, pointing down.
    const tail = document.createElement('span');
    tail.className = 'npc-balloon-tail';
    Object.assign(tail.style, {
      position: 'absolute',
      left: '50%',
      bottom: 'calc(-5px * var(--ui-scale, 1))',
      width: 'calc(8px * var(--ui-scale, 1))',
      height: 'calc(8px * var(--ui-scale, 1))',
      marginLeft: 'calc(-4px * var(--ui-scale, 1))',
      background: '#f7f4ec',
      borderRight: '2px solid #22242b',
      borderBottom: '2px solid #22242b',
      transform: 'rotate(45deg)',
    });
    el.append(tail, text);
    this.root.append(el);
    return { el, text, said: '', until: 0, x: NaN, y: NaN };
  }

  /** Everything goes (a map change, leaving the world). */
  clear(): void {
    for (const [entity, b] of this.balloons) this.release(entity, b);
  }

  dispose(): void {
    this.clear();
    this.root.remove();
  }
}
