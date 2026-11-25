import * as THREE from 'three';
import { create } from 'zustand';
import { toWorld, type P2DCamera } from '@mmorpg/render-core';
import type { QuestClient, QuestsState } from '@mmorpg/module-quests/client';
import {
  DEFAULT_QUEST_ARROW,
  QUEST_ARROW_CSS,
  questArrowPath,
  type QuestArrowStyle,
} from '@mmorpg/shared';

/** The quest log, the NPC's offer and the tracker's state (B7.1), apart from the other screens'. */
interface QuestUi {
  /** The connection's quest client; undefined out of the world or without quests. */
  client: QuestClient | undefined;
  state: QuestsState | undefined;
  /** The quest log window is open. */
  open: boolean;
  /** The quest read in the log window. */
  selected: number | null;
  /** The reward the player picked in the offer window, by quest. */
  choice: Record<number, number>;
  use(client: QuestClient | undefined): void;
  setOpen(open: boolean): void;
  select(id: number | null): void;
  pick(quest: number, choice: number): void;
}

let stop: (() => void) | undefined;

export const useQuests = create<QuestUi>((set, get) => ({
  client: undefined,
  state: undefined,
  open: false,
  selected: null,
  choice: {},
  use(client) {
    if (get().client === client) return;
    stop?.();
    stop = client?.onChange((state) => set({ state }));
    set({ client, state: client?.current, open: false, selected: null, choice: {} });
  },
  setOpen(open) {
    if (open) get().client?.open();
    set({ open });
  },
  select(selected) {
    set({ selected });
  },
  pick(quest, choice) {
    set({ choice: { ...get().choice, [quest]: choice } });
  },
}));

/** The arrow hides when the target is this close on screen (pixels). */
const CLOSE = 60;
/** The arrow hides when the target is this near in the world (pixels): the player is there. */
const ARRIVED = 80;

/**
 * The arrow to the next quest target (B8.19, slim): a plain shape drawn in a ring around
 * the player pointing at the spot the server named, while the player is on that map. It
 * follows the camera. Everything about where it points is the server's.
 */
export class QuestPointer {
  readonly el: HTMLDivElement;
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private target: { map: number; x: number; y: number; label: string } | null = null;
  private readonly shape: HTMLDivElement;
  /** Pixels from the player's feet: the quest settings' distance. */
  private ring = DEFAULT_QUEST_ARROW.distance;
  private look = '';
  private lastX = NaN;
  private lastY = NaN;
  private lastAngle = NaN;

  constructor(
    private readonly view: P2DCamera,
    parent: HTMLElement = document.body,
  ) {
    this.el = document.createElement('div');
    this.el.id = 'quest-arrow';
    Object.assign(this.el.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '28px',
      height: '28px',
      marginLeft: '-14px',
      marginTop: '-14px',
      pointerEvents: 'none',
      display: 'none',
      willChange: 'transform',
      zIndex: '2',
    });
    // A shape pointing right; the transform turns it. Its look is the quest settings'.
    this.shape = document.createElement('div');
    this.shape.className = 'quest-arrow-shape';
    this.el.append(this.shape);
    this.style(DEFAULT_QUEST_ARROW);
    if (!document.getElementById('quest-arrow-css')) {
      const css = document.createElement('style');
      css.id = 'quest-arrow-css';
      css.textContent = QUEST_ARROW_CSS;
      document.head.append(css);
    }
    const ui = parent.querySelector('#ui');
    if (ui) ui.before(this.el);
    else parent.append(this.el);
  }

  /** The arrow's look (the quest settings, owner 7 November). */
  style(look: QuestArrowStyle): void {
    const key = JSON.stringify(look);
    if (key === this.look) return;
    this.look = key;
    const size = Math.max(8, look.size);
    this.ring = look.distance;
    Object.assign(this.el.style, {
      width: `${size}px`,
      height: `${size}px`,
      marginLeft: `${-size / 2}px`,
      marginTop: `${-size / 2}px`,
      opacity: String(look.opacity),
    });
    Object.assign(this.shape.style, {
      width: '100%',
      height: '100%',
      background: look.color,
      clipPath: questArrowPath(look.shape),
      // The outline wraps the clipped shape, so it sits on the outer element.
      animation: look.pulse ? 'quest-arrow-pulse 1.2s ease-in-out infinite' : 'none',
    });
    this.el.style.filter = look.outline
      ? 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.9)) drop-shadow(0 1px 1px rgba(0, 0, 0, 0.8))'
      : 'none';
    this.el.dataset.shape = look.shape;
    this.el.dataset.color = look.color;
    this.lastX = NaN;
  }

  /** Where the server points the arrow (null for nowhere), and how it looks. */
  point(
    target:
      ({ map: number; x: number; y: number; label: string } & Partial<QuestArrowStyle>) | null,
  ): void {
    if (target?.color !== undefined && target.shape !== undefined) {
      this.style({ ...DEFAULT_QUEST_ARROW, ...target } as QuestArrowStyle);
    }
    this.target = target;
    this.el.dataset.target = target ? `${target.map}:${target.x}:${target.y}` : '';
    if (!target) this.hide();
  }

  /** One frame: the arrow in its ring around the player, turned to the target. */
  update(
    width: number,
    height: number,
    self: { x: number; y: number; z: number } | undefined,
    mapId: number,
  ): void {
    const t = this.target;
    if (!t || !self || t.map !== mapId) {
      this.hide();
      return;
    }
    if (Math.hypot(t.x - self.x, t.y - self.y) < ARRIVED) {
      this.hide();
      return;
    }
    const from = toWorld(self.x, self.y, self.z, this.a).project(this.view.camera);
    const to = toWorld(t.x, t.y, self.z, this.b).project(this.view.camera);
    const sx = ((from.x + 1) / 2) * width;
    const sy = ((1 - from.y) / 2) * height;
    const dx = ((to.x + 1) / 2) * width - sx;
    const dy = ((1 - to.y) / 2) * height - sy;
    if (Math.hypot(dx, dy) < CLOSE) {
      this.hide();
      return;
    }
    const angle = Math.atan2(dy, dx);
    // Round to a pixel and a few degrees, so a still screen writes nothing.
    const x = Math.round(sx + Math.cos(angle) * this.ring);
    const y = Math.round(sy - 20 + Math.sin(angle) * this.ring);
    const deg = Math.round((angle * 180) / Math.PI / 3) * 3;
    if (x === this.lastX && y === this.lastY && deg === this.lastAngle) return;
    this.lastX = x;
    this.lastY = y;
    this.lastAngle = deg;
    this.el.style.display = 'block';
    this.el.style.transform = `translate(${x}px, ${y}px) rotate(${deg}deg)`;
    this.el.dataset.angle = String(deg);
  }

  private hide(): void {
    if (this.el.style.display === 'none') return;
    this.el.style.display = 'none';
    this.lastX = this.lastY = this.lastAngle = NaN;
  }

  /** The arrow's state (tests, debugging). */
  shown(): { visible: boolean; angle: number } {
    return {
      visible: this.el.style.display !== 'none',
      angle: Number(this.el.dataset.angle ?? NaN),
    };
  }

  dispose(): void {
    this.el.remove();
  }
}
