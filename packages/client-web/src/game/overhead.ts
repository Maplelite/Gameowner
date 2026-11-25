import * as THREE from 'three';
import { toWorld, type P2DCamera } from '@mmorpg/render-core';

/** One monster's (or NPC's) name tag and HP bar, or marker, over the game. */
interface Tag {
  el: HTMLElement;
  /** The row holding the badges and the name. */
  row: HTMLElement;
  /** The name's box. */
  name: HTMLElement;
  /** The badges beside the name (B7.6b); made when first needed. */
  badges: HTMLElement | null;
  /** The look last applied, as a key, so a frame without a change does nothing. */
  lookKey: string;
  /** The title line right under the name (C5); made when first needed. */
  title: HTMLElement | null;
  titleKey: string;
  /** The second line under the name (a guild, B7.6b); made when first needed. */
  sub: HTMLElement | null;
  subText: string;
  /** The guild symbol beside the second line (a picture's URL, '' none; b77k). */
  subIcon: string;
  subColor: string;
  /** The box colour of the name and the second line. */
  boxCss: string;
  below: boolean;
  nameHidden: boolean;
  /** The marker over an NPC's head (B6.6); made when first needed. */
  mark: HTMLElement | null;
  /** The marker's own offset over the tag, when it stands apart (an NPC's head). */
  markY?: number;
  bar: HTMLElement;
  fill: HTMLElement;
  entity: number;
  /** What it shows now, so the page is only touched on a change. */
  text: string;
  color: string;
  marker: string;
  shown: number;
  barShown: boolean;
  dead: boolean;
  x: number;
  y: number;
  /** Seen this frame (the others go). */
  seen: boolean;
}

/** One badge beside a name: a picture or a short mark. */
export interface BadgeMark {
  text: string;
  icon: string;
  color: string;
  label: string;
}

/**
 * How a player's name box looks (B7.6b): set in the editor, plus a worn label ring's frame.
 * `size` is the text size in pixels, `box` a CSS colour, `frame` a picture drawn as a
 * nine-slice around the name ('' for none), and `badges` sit beside the name.
 */
export interface TagLook {
  size: number;
  box: string;
  subColor: string;
  frame: string;
  badges: readonly BadgeMark[];
}

/** What a tag needs to know of its monster each frame. */
export interface TagState {
  x: number;
  y: number;
  z: number;
  /** The name with its level, as the tag shows it. */
  text: string;
  /** 0 to 1. */
  hp: number;
  /** The bar shows: hurt, targeted or a boss. */
  bar: boolean;
  /** How high the body reaches, in pixels: the bar goes above it. */
  height: number;
  boss: boolean;
  dead: boolean;
  /** The name's colour; a monster's (white, a boss orange) when unset. */
  color?: string;
  /** A marker over the head (an NPC's, B6.6): one of `MARKER_LOOKS`, or empty. */
  marker?: string;
  /**
   * The tag hangs under the point (a player's, B7.6b: MapleStory puts names under the feet)
   * instead of standing over it; `height` is then 0.
   */
  below?: boolean;
  /**
   * With `below`, where a marker stands: this high over the point (an NPC's head), on its own,
   * while the name stays under the feet (owner, 15 November: names fixed to the body).
   */
  markHeight?: number;
  /** The name's box is not drawn (the player turned names off); the bar still is. */
  nameHidden?: boolean;
  /** The title the player shows, right under the name (C5), or empty. */
  title?: string;
  /** Its colour (#rrggbb), or empty for the guild line's colour. */
  titleColor?: string;
  /** A second line under the name (a guild), or empty. */
  sub?: string;
  /** The guild symbol shown before the second line (a picture's URL), or empty. */
  subIcon?: string;
  /** The box, text size, frame and badges (a player's); the monster look when unset. */
  look?: TagLook;
  /** `look`'s key, made by the caller when the look changes, so a frame compares one string. */
  lookKey?: string;
}

/**
 * How each NPC marker looks (B6.6, design 2.12.2): plain shapes and the game's font (owner,
 * engine-drawn-shapes): a speech bubble, and MapleStory's quest marks, `!` for a quest to
 * take, a grey `?` for one in progress and a gold `?` for one to hand in.
 */
export const MARKER_LOOKS: Record<
  string,
  { text: string; color: string; fill: string; round: boolean }
> = {
  talk: { text: '…', color: '#1b1d24', fill: '#f4f1e8', round: false },
  available: { text: '!', color: '#1b1405', fill: '#ffd23f', round: true },
  in_progress: { text: '?', color: '#1b1d24', fill: '#b9bcc6', round: true },
  ready: { text: '?', color: '#1b1405', fill: '#ffd23f', round: true },
};

/** Changes under this many CSS pixels do not move a tag (a still monster costs nothing). */
const STEP = 0.5;

/** Pixels between the head's point and the tag's bottom edge. */
const TAG_GAP = 4;

/**
 * Monsters' name tags and HP bars over the game (B5.9b; owner, overhead-and-damage-numbers:
 * MapleStory style): the name and level in a dark box under the feet, and a plain bar over
 * the head once it is hurt, targeted, or a boss. Plain shapes and the game's font (owner,
 * engine-drawn-shapes: bars yes). Pooled elements under the HTML overlay; a frame writes to
 * the page only for what moved or changed (a moved tag's new place is the only text made).
 */
export class Overheads {
  readonly root: HTMLElement;
  private readonly tags = new Map<number, Tag>();
  private readonly free: Tag[] = [];
  private readonly v = new THREE.Vector3();
  private bars = 0;

  constructor(
    private readonly view: P2DCamera,
    parent: HTMLElement = document.body,
    /** The layer's element id: `overheads` for monsters, `npc-tags` for NPCs (B6.6). */
    id = 'overheads',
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

  /** HP bars showing now (tests, debugging). */
  get barCount(): number {
    return this.bars;
  }

  /** Name tags showing now. */
  get count(): number {
    return this.tags.size;
  }

  /** The tag over an entity (tests, debugging). */
  tag(entity: number):
    | {
        text: string;
        hp: number;
        bar: boolean;
        color: string;
        marker: string;
        sub: string;
        subIcon: string;
        nameHidden: boolean;
        box: string;
        size: string;
        frame: string;
        badges: string[];
      }
    | undefined {
    const t = this.tags.get(entity);
    return (
      t && {
        text: t.text,
        hp: t.shown,
        bar: t.barShown,
        color: t.color,
        marker: t.marker,
        sub: t.subText,
        subIcon: t.subIcon,
        nameHidden: t.nameHidden,
        box: t.boxCss,
        size: t.name.style.fontSize,
        frame: t.name.dataset?.frame ?? '',
        badges: t.badges
          ? [...t.badges.children].map((b) => (b as HTMLElement).dataset?.badge ?? '')
          : [],
      }
    );
  }

  private make(): Tag {
    const el = document.createElement('div');
    el.className = 'overhead';
    Object.assign(el.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      pointerEvents: 'none',
      whiteSpace: 'nowrap',
      willChange: 'transform',
    });
    const bar = document.createElement('div');
    Object.assign(bar.style, {
      width: '44px',
      height: '6px',
      background: '#1b1d24',
      border: '1px solid #0a0b0f',
      borderRadius: '2px',
      overflow: 'hidden',
      display: 'none',
    });
    const fill = document.createElement('div');
    Object.assign(fill.style, {
      width: '100%',
      height: '100%',
      background: 'linear-gradient(#ff6b5a, #d8352a)',
      transformOrigin: 'left center',
    });
    bar.append(fill);
    const name = document.createElement('span');
    Object.assign(name.style, {
      // The interface size (`--ui-scale`) scales the text too, so it reads at every size.
      font: '600 calc(11px * var(--ui-scale, 1)) var(--ui-font, system-ui), system-ui, sans-serif',
      color: '#f4f1e8',
      background: 'rgba(12, 14, 20, 0.62)',
      borderRadius: '3px',
      padding: '0 calc(5px * var(--ui-scale, 1))',
      lineHeight: 'calc(15px * var(--ui-scale, 1))',
    });
    const row = document.createElement('div');
    Object.assign(row.style, {
      display: 'flex',
      alignItems: 'center',
      gap: 'calc(3px * var(--ui-scale, 1))',
    });
    row.append(name);
    el.append(bar, row);
    this.root.append(el);
    return {
      el,
      row,
      badges: null,
      lookKey: '',
      name,
      title: null,
      titleKey: '',
      sub: null,
      subText: '',
      subIcon: '',
      subColor: '#c9d6ff',
      boxCss: 'rgba(12, 14, 20, 0.62)',
      below: false,
      nameHidden: false,
      mark: null,
      bar,
      fill,
      entity: 0,
      text: '',
      color: '',
      marker: '',
      shown: -1,
      barShown: false,
      dead: false,
      x: NaN,
      y: NaN,
      seen: false,
    };
  }

  /** Starts a frame: tags not shown again by `end` go. */
  begin(): void {
    this.tags.forEach(this.unsee);
  }

  /** Callbacks made once: a frame walks the tags with no iterator. */
  private readonly unsee = (t: Tag): void => {
    t.seen = false;
  };

  private readonly releaseUnseen = (t: Tag, entity: number): void => {
    if (!t.seen) this.release(entity, t);
  };

  /** Shows or moves an entity's tag this frame. */
  show(entity: number, s: TagState, width: number, height: number): void {
    let t = this.tags.get(entity);
    if (!t) {
      t = this.free.pop() ?? this.make();
      t.entity = entity;
      t.el.style.display = 'flex';
      this.tags.set(entity, t);
    }
    t.seen = true;
    const color = s.color ?? (s.boss ? '#ffb347' : '#f4f1e8');
    if (t.text !== s.text || t.color !== color) {
      t.text = s.text;
      t.color = color;
      t.name.textContent = s.text;
      t.name.style.color = color;
      t.bar.style.width = s.boss ? '88px' : '44px';
    }
    const nameHidden = s.nameHidden === true;
    if (t.nameHidden !== nameHidden) {
      t.nameHidden = nameHidden;
      t.row.style.display = nameHidden ? 'none' : 'flex';
    }
    const lookKey = s.lookKey ?? '';
    if (t.lookKey !== lookKey) {
      t.lookKey = lookKey;
      this.setLook(t, s.look);
    }
    const titleKey = s.title ? `${s.title}|${s.titleColor ?? ''}` : '';
    if (t.titleKey !== titleKey) {
      t.titleKey = titleKey;
      this.setTitle(t, s.title ?? '', s.titleColor ?? '');
    }
    const sub = s.sub ?? '';
    const subIcon = sub ? (s.subIcon ?? '') : '';
    if (t.subText !== sub || t.subIcon !== subIcon) {
      t.subText = sub;
      t.subIcon = subIcon;
      this.setSub(t, sub, subIcon);
    }
    const below = s.below === true;
    if (t.below !== below) {
      t.below = below;
      t.x = NaN;
    }
    const marker = s.marker ?? '';
    if (t.marker !== marker) {
      t.marker = marker;
      this.setMarker(t, marker);
    }
    const bar = s.bar && !s.dead;
    if (bar !== t.barShown) {
      t.barShown = bar;
      t.bar.style.display = bar ? 'block' : 'none';
      this.bars += bar ? 1 : -1;
    }
    const hp = Math.max(0, Math.min(1, s.hp));
    if (Math.abs(hp - t.shown) > 0.001) {
      t.shown = hp;
      t.fill.style.transform = `scaleX(${hp.toFixed(3)})`;
    }
    if (s.dead !== t.dead) {
      t.dead = s.dead;
      t.el.style.opacity = s.dead ? '0.4' : '1';
    }
    // The tag stands on a fixed spot over the head: its bottom edge is a fixed number of
    // pixels over the head's point, whatever the zoom, distance or tilt. Its size is CSS
    // pixels, so it never scales with the camera.
    const head = toWorld(s.x, s.y, s.z + s.height, this.v).project(this.view.camera);
    const hx = ((head.x + 1) / 2) * width;
    const hy = ((1 - head.y) / 2) * height;
    // A marker over the head of a body whose name hangs under its feet: placed on its own.
    let my = NaN;
    if (below && t.mark && t.marker && s.markHeight) {
      const top = toWorld(s.x, s.y, s.z + s.markHeight, this.v).project(this.view.camera);
      my = ((1 - top.y) / 2) * height - hy - TAG_GAP;
    }
    if (
      Math.abs(hx - t.x) < STEP &&
      Math.abs(hy - t.y) < STEP &&
      (Number.isNaN(my) ? t.markY === undefined : Math.abs(my - (t.markY ?? NaN)) < STEP)
    )
      return;
    t.x = hx;
    t.y = hy;
    if (t.mark) {
      if (Number.isNaN(my)) {
        if (t.markY !== undefined) {
          t.markY = undefined;
          Object.assign(t.mark.style, { position: '', left: '', top: '', transform: '' });
        }
      } else {
        t.markY = my;
        Object.assign(t.mark.style, {
          position: 'absolute',
          left: '50%',
          top: `${(my - TAG_GAP).toFixed(1)}px`,
          transform: 'translate(-50%, -100%)',
        });
      }
    }
    t.el.style.transform = below
      ? `translate(${hx.toFixed(1)}px, ${(hy + TAG_GAP).toFixed(1)}px) translate(-50%, 0)`
      : `translate(${hx.toFixed(1)}px, ${(hy - TAG_GAP).toFixed(1)}px) translate(-50%, -100%)`;
  }

  /** Applies a player's tag look: text size, box colour, frame picture and badges. */
  private setLook(t: Tag, look: TagLook | undefined): void {
    const size = look?.size ?? 11;
    const scale = 'var(--ui-scale, 1)';
    t.name.style.fontSize = `calc(${size}px * ${scale})`;
    t.name.style.lineHeight = `calc(${size + 4}px * ${scale})`;
    t.boxCss = look?.box ?? 'rgba(12, 14, 20, 0.62)';
    t.name.style.background = t.boxCss;
    if (t.sub) t.sub.style.background = t.boxCss;
    if (t.title) t.title.style.background = t.boxCss;
    // A label ring: a picture stretched in nine slices around the name (B6.13 gives the art).
    if (look?.frame) {
      const url = look.frame.replace(/["\\()\s]/g, encodeURIComponent);
      t.name.style.borderImage = `url("${url}") 8 fill / 8px stretch`;
      t.name.style.borderWidth = '8px';
      t.name.style.borderStyle = 'solid';
      t.name.style.background = 'transparent';
      t.name.dataset.frame = look.frame;
    } else {
      t.name.style.borderImage = '';
      t.name.style.borderWidth = '';
      t.name.style.borderStyle = '';
      delete t.name.dataset.frame;
    }
    if (t.sub) t.sub.style.color = look?.subColor ?? '#c9d6ff';
    t.subColor = look?.subColor ?? '#c9d6ff';
    this.setBadges(t, look?.badges ?? [], size);
  }

  /** Puts the badges before the name, or takes them away. */
  private setBadges(t: Tag, marks: readonly BadgeMark[], size: number): void {
    if (marks.length === 0) {
      if (t.badges) {
        t.badges.replaceChildren();
        t.badges.style.display = 'none';
      }
      return;
    }
    if (!t.badges) {
      t.badges = document.createElement('span');
      t.badges.className = 'overhead-badges';
      Object.assign(t.badges.style, { display: 'inline-flex', gap: '2px', alignItems: 'center' });
      t.row.prepend(t.badges);
    }
    t.badges.style.display = 'inline-flex';
    t.badges.replaceChildren(
      ...marks.map((m) => {
        const el = document.createElement(m.icon ? 'img' : 'span');
        el.className = 'overhead-badge';
        el.title = m.label;
        if (m.icon && el instanceof HTMLImageElement) {
          el.src = m.icon;
          el.alt = m.label;
          el.style.height = `calc(${size + 3}px * var(--ui-scale, 1))`;
          el.style.imageRendering = 'pixelated';
        } else {
          el.textContent = m.text;
          el.style.cssText = `font: 700 calc(${size}px * var(--ui-scale, 1)) var(--ui-font, system-ui); color: ${m.color}; text-shadow: 0 0 2px #000; padding: 0 2px`;
        }
        el.dataset.badge = m.text || m.label;
        return el;
      }),
    );
  }

  /** Shows the second line (a guild name) under the name, or takes it away. */
  /** The title line under the name (C5): the shown title in its colour, or none. */
  private setTitle(t: Tag, text: string, color: string): void {
    if (!text) {
      if (t.title) t.title.style.display = 'none';
      return;
    }
    if (!t.title) {
      t.title = document.createElement('span');
      t.title.className = 'overhead-title';
      Object.assign(t.title.style, {
        font: 'italic 600 calc(10px * var(--ui-scale, 1)) var(--ui-font, system-ui), system-ui, sans-serif',
        background: t.boxCss,
        borderRadius: '3px',
        padding: '0 calc(5px * var(--ui-scale, 1))',
        lineHeight: 'calc(13px * var(--ui-scale, 1))',
        marginTop: '1px',
      });
      t.row.after(t.title);
    }
    t.title.textContent = text;
    t.title.style.color = color || t.subColor;
    t.title.style.display = '';
  }

  private setSub(t: Tag, text: string, icon = ''): void {
    if (!text) {
      if (t.sub) t.sub.style.display = 'none';
      return;
    }
    if (!t.sub) {
      t.sub = document.createElement('span');
      t.sub.className = 'overhead-sub';
      Object.assign(t.sub.style, {
        font: '600 calc(10px * var(--ui-scale, 1)) var(--ui-font, system-ui), system-ui, sans-serif',
        color: t.subColor,
        background: t.boxCss,
        borderRadius: '3px',
        padding: '0 calc(5px * var(--ui-scale, 1))',
        lineHeight: 'calc(13px * var(--ui-scale, 1))',
        marginTop: '1px',
      });
      t.el.append(t.sub);
    }
    t.sub.textContent = text;
    if (icon) {
      // The 16x16 symbol at whole-number size, never smoothed (design 16.4).
      const img = document.createElement('img');
      img.className = 'overhead-symbol';
      img.src = icon;
      img.alt = '';
      Object.assign(img.style, {
        width: 'calc(16px * max(1, round(down, var(--ui-scale, 1), 1)))',
        height: 'calc(16px * max(1, round(down, var(--ui-scale, 1), 1)))',
        imageRendering: 'pixelated',
        verticalAlign: 'middle',
        marginRight: '3px',
      });
      t.sub.prepend(img);
    }
    t.sub.style.display = '';
  }

  /** Shows a marker over the head (a plain shape with a sign), or none. */
  private setMarker(t: Tag, marker: string): void {
    const look = MARKER_LOOKS[marker];
    if (!look) {
      if (t.mark) t.mark.style.display = 'none';
      return;
    }
    if (!t.mark) {
      t.mark = document.createElement('div');
      t.mark.className = 'marker';
      Object.assign(t.mark.style, {
        minWidth: '18px',
        height: '18px',
        boxSizing: 'border-box',
        padding: '0 4px',
        font: '800 13px var(--ui-font, system-ui), system-ui, sans-serif',
        lineHeight: '16px',
        textAlign: 'center',
        border: '1px solid #0a0b0f',
        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.5)',
      });
      t.el.prepend(t.mark);
    }
    t.mark.dataset.marker = marker;
    t.mark.textContent = look.text;
    Object.assign(t.mark.style, {
      display: 'block',
      color: look.color,
      background: look.fill,
      borderRadius: look.round ? '50%' : '6px',
    });
  }

  /** Ends a frame: tags of monsters not shown this frame go back to the pool. */
  end(): void {
    this.tags.forEach(this.releaseUnseen);
  }

  private release(entity: number, t: Tag): void {
    t.el.style.display = 'none';
    if (t.barShown) this.bars--;
    t.barShown = false;
    t.bar.style.display = 'none';
    t.dead = false;
    t.el.style.opacity = '1';
    t.text = '';
    t.color = '';
    t.below = false;
    if (t.nameHidden) t.row.style.display = 'flex';
    t.nameHidden = false;
    if (t.lookKey) this.setLook(t, undefined);
    t.lookKey = '';
    t.titleKey = '';
    if (t.title) t.title.style.display = 'none';
    t.subText = '';
    t.subIcon = '';
    if (t.sub) t.sub.style.display = 'none';
    if (t.marker) this.setMarker(t, '');
    t.marker = '';
    t.shown = -1;
    t.x = NaN;
    t.y = NaN;
    this.tags.delete(entity);
    this.free.push(t);
  }

  clear(): void {
    for (const [entity, t] of this.tags) this.release(entity, t);
  }

  dispose(): void {
    this.clear();
    this.root.remove();
  }
}
