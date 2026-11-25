import * as THREE from 'three';
import { create } from 'zustand';
import type { Input } from '@mmorpg/client-core';
import { ABOVE_GROUND, lpcSheetFinder, toWorld } from '@mmorpg/render-core';
import { iconUrl, parseIcon, surfaceZ, type MapGrid } from '@mmorpg/shared';
import type { Gained, GroundState, LootClient } from '@mmorpg/module-loot/client';
import type { Stage } from '../render/stage.js';
import { formatNumber, t } from './api.js';

/** What the HUD offers for the pick-up key: the nearest item the player may take. */
export interface NearLoot {
  id: number;
  text: string;
}

interface LootUi {
  near: NearLoot | null;
  /** Picks up the item offered (the HUD's button; the key does the same). */
  pick(): void;
}

/** The pick-up hint's state, apart from the other screens' stores. */
export const useLoot = create<LootUi>(() => ({ near: null, pick: () => {} }));

const ART = `${import.meta.env.BASE_URL}assets/`;
/**
 * Artist art for what has none of its own (owner: no art drawn in code): the LPC
 * Submissions Merged items sheet, 32 px cells (credits in public/assets/lpc-items).
 */
const ITEMS_SHEET = `${ART}lpc-items/items.png`;
const GOLD_CELL = { col: 4, row: 2 };
const BOX_CELL = { col: 10, row: 7 };
/** One frame of the universal LPC sheet: 64 px, row 10 walks facing down (as the bag). */
const LPC_FRAME = { x: 0, y: 640, size: 64 };

/** How big things stand on the ground, in pixels: an icon, a 32 px sheet cell, an LPC frame. */
const ICON_PX = 26;
const CELL_PX = 30;
const LPC_PX = 52;
/** The drop's hop: how long and how high. */
const POP_MS = 420;
const POP_PX = 18;
/**
 * Holding the pick-up key picks up one item after another (MapleStory's Z): this often,
 * and the same item again only after a while (its answer is on its way).
 */
const REPEAT_MS = 150;
const SAME_AGAIN_MS = 800;

/** One item drawn on the ground. */
interface Drawn {
  id: number;
  sprite: THREE.Sprite;
  ring: THREE.Mesh | null;
  size: number;
  /** Ground height under it, for the map it was placed on. */
  z: number;
  grid: MapGrid | undefined;
  /** When its hop began (this page's clock); 0 for no hop. */
  popAt: number;
}

/** The LPC part sheets (the artist's art): each part's front-most plain sheet, by part id. */
const lpcSheet = lpcSheetFinder(`${ART}lpc/`);

/** Where an item's picture comes from: an image, and the part of it (pixels), if not all. */
interface Picture {
  url: string;
  cell?: { x: number; y: number; size: number };
  px: number;
}

function cellOf(c: { col: number; row: number }): Picture {
  return { url: ITEMS_SHEET, cell: { x: c.col * 32, y: c.row * 32, size: 32 }, px: CELL_PX };
}

/** An item's picture: gold's bag, its own icon, a frame of its LPC sheet, or a box. */
async function pictureOf(g: GroundState): Promise<Picture> {
  if (g.item === 0) return cellOf(GOLD_CELL);
  const icon = parseIcon(g.icon);
  if (icon?.cell) {
    // One cell of a sheet (the item creator's pick): drawn like the item sheet's cells.
    return { url: iconUrl(icon, import.meta.env.BASE_URL), cell: icon.cell, px: CELL_PX };
  }
  if (icon) return { url: iconUrl(icon, import.meta.env.BASE_URL), px: ICON_PX };
  const sheet = g.part ? await lpcSheet(g.part) : undefined;
  if (sheet) {
    return {
      url: sheet,
      cell: { x: LPC_FRAME.x, y: LPC_FRAME.y, size: LPC_FRAME.size },
      px: LPC_PX,
    };
  }
  return cellOf(BOX_CELL);
}

/**
 * Items and gold on the ground (B5.7): each drawn with its own art standing on the ground,
 * hopping as it drops; the player's own drops marked with a plain ring until anyone may
 * take them; the pick-up key (Z by default) takes the nearest the player may take, which
 * the HUD offers. The server decides everything.
 */
export class GroundLoot {
  readonly group = new THREE.Group();
  private client: LootClient | undefined;
  private stops: (() => void)[] = [];
  private stopKey: (() => void) | undefined;
  private readonly drawn = new Map<number, Drawn>();
  private readonly images = new Map<string, Promise<THREE.Texture | null>>();
  private readonly owned: THREE.Texture[] = [];
  private readonly ringGeometry = new THREE.RingGeometry(7, 9.5, 32);
  private readonly ringMaterial = new THREE.MeshBasicMaterial({
    color: 0xffd23f,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private clock = 0;
  /** The pick-up key is held down, and the last item it asked for and when. */
  private holding = false;
  private asked = { id: 0, at: -Infinity };
  /** Bumped whenever the ground changes, so sprites made for an old ground are dropped. */
  private version = 0;
  private dirty = false;

  constructor(
    private readonly stage: Stage,
    private readonly input: Input,
    private readonly grid: () => MapGrid | undefined,
    private readonly notice: (text: string) => void,
  ) {
    this.group.name = 'loot';
    stage.scene.add(this.group);
    useLoot.setState({ pick: () => this.pickUp() });
  }

  /** The connection's loot client; undefined out of the world or without loot. */
  use(client: LootClient | undefined): void {
    if (client === this.client) return;
    for (const stop of this.stops.splice(0)) stop();
    this.clear();
    this.client = client;
    if (!client) return;
    this.stops.push(
      client.onChange(() => (this.dirty = true)),
      client.onGained((g) => this.gained(g)),
      client.onRefused((key) => this.notice(t(key))),
    );
    this.dirty = true;
  }

  /**
   * The pick-up key (rebindable; keys typed in a text box do nothing): a press picks up the
   * nearest, and held down it goes on to the next.
   */
  bind(): void {
    this.stopKey?.();
    const stops = [
      this.input.onPress('pickup', () => {
        this.holding = true;
        this.pickUp();
      }),
      this.input.onRelease('pickup', () => (this.holding = false)),
    ];
    this.stopKey = () => {
      for (const stop of stops) stop();
      this.holding = false;
    };
  }

  /** Picks up the nearest item the player may take, if one is in reach. */
  pickUp(): void {
    const near = useLoot.getState().near;
    if (!near || !this.client) return;
    this.asked = { id: near.id, at: performance.now() };
    this.client.pickup(near.id);
  }

  private gained(g: Gained): void {
    if (g.exp > 0) this.notice(t('loot.ui.gained_exp', { amount: formatNumber(g.exp) }));
    else if (g.gold > 0) this.notice(t('loot.ui.gained_gold', { amount: formatNumber(g.gold) }));
    else if (g.item > 0) {
      const name = t(g.name) || `#${g.item}`;
      this.notice(
        g.quantity > 1
          ? t('loot.ui.gained_items', { name, quantity: formatNumber(g.quantity) })
          : t('loot.ui.gained_item', { name }),
      );
    }
  }

  /** One frame: the ground follows the client, hops and rings move, the hint follows. */
  update(dtMs: number, self: { x: number; y: number } | undefined): void {
    this.clock += dtMs;
    const client = this.client;
    if (!client) return;
    const now = performance.now();
    if (this.dirty) this.sync(client, now);
    const grid = this.grid();
    // Each frame: no entry arrays (the frame budget, B2.19).
    for (const d of this.drawn.values()) {
      const g = client.get(d.id);
      if (!g) continue;
      if (d.grid !== grid) {
        d.grid = grid;
        d.z = grid ? surfaceZ(grid, g.x, g.y) : 0;
      }
      let lift = 0;
      let scale = 1;
      if (d.popAt > 0) {
        const k = (now - d.popAt) / POP_MS;
        if (k >= 1) d.popAt = 0;
        else {
          lift = POP_PX * Math.sin(Math.PI * k);
          scale = 0.5 + 0.5 * Math.min(1, k * 1.6);
        }
      }
      d.sprite.scale.set(d.size * scale, d.size * scale, 1);
      toWorld(g.x, g.y, d.z + (d.size * scale) / 2 + lift, d.sprite.position);
      if (d.ring) {
        const marked = client.marked(g, now);
        d.ring.visible = marked;
        if (marked) toWorld(g.x, g.y, d.z + ABOVE_GROUND + 0.2, d.ring.position);
      }
    }
    this.ringMaterial.opacity = 0.55 + 0.25 * Math.sin(this.clock / 260);
    this.offer(self ? client.nearest(self.x, self.y, now) : undefined);
    const near = useLoot.getState().near;
    if (this.holding && near && now - this.asked.at >= REPEAT_MS) {
      if (near.id !== this.asked.id || now - this.asked.at >= SAME_AGAIN_MS) this.pickUp();
    }
  }

  /** The HUD's hint changes only when the item offered does. */
  private offer(g: GroundState | undefined): void {
    const near = useLoot.getState().near;
    if ((near?.id ?? 0) === (g?.id ?? 0)) return;
    useLoot.setState({ near: g ? { id: g.id, text: this.nameOf(g) } : null });
  }

  private nameOf(g: GroundState): string {
    if (g.item === 0) return t('loot.ui.gold', { amount: formatNumber(g.quantity) });
    const name = t(g.name) || `#${g.item}`;
    return g.quantity > 1 ? `${name} (${formatNumber(g.quantity)})` : name;
  }

  /** Sprites for new items, none for gone ones. */
  private sync(client: LootClient, now: number): void {
    this.dirty = false;
    for (const [id, d] of this.drawn) {
      if (!client.get(id)) {
        this.remove(d);
        this.drawn.delete(id);
      }
    }
    for (const g of client.values()) {
      if (this.drawn.has(g.id)) continue;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true }));
      sprite.visible = false;
      sprite.renderOrder = 2;
      const ring = g.mine ? new THREE.Mesh(this.ringGeometry, this.ringMaterial) : null;
      if (ring) {
        ring.renderOrder = 1;
        this.group.add(ring);
      }
      this.group.add(sprite);
      const d: Drawn = {
        id: g.id,
        sprite,
        ring,
        size: ICON_PX,
        z: 0,
        grid: undefined,
        popAt: g.fresh && now - g.seenAt < POP_MS ? g.seenAt : 0,
      };
      this.drawn.set(g.id, d);
      const version = this.version;
      void this.dress(g, d, version);
    }
  }

  /** Puts the item's art on its sprite once it has loaded. */
  private async dress(g: GroundState, d: Drawn, version: number): Promise<void> {
    const picture = await pictureOf(g);
    const image = await this.image(picture.url);
    if (!image || version !== this.version || this.drawn.get(g.id) !== d) return;
    let map = image;
    if (picture.cell) {
      // One cell of a sheet: a copy of the texture that shows only that part.
      map = image.clone();
      const w = (image.image as { width: number }).width;
      const h = (image.image as { height: number }).height;
      const c = picture.cell;
      map.repeat.set(c.size / w, c.size / h);
      map.offset.set(c.x / w, 1 - (c.y + c.size) / h);
      map.needsUpdate = true;
      this.owned.push(map);
    }
    (d.sprite.material as THREE.SpriteMaterial).map = map;
    (d.sprite.material as THREE.SpriteMaterial).needsUpdate = true;
    d.size = picture.px;
    d.sprite.visible = true;
  }

  private image(url: string): Promise<THREE.Texture | null> {
    let p = this.images.get(url);
    if (!p) {
      p = new THREE.TextureLoader()
        .loadAsync(url)
        .then((tex) => {
          tex.magFilter = THREE.NearestFilter;
          tex.colorSpace = THREE.SRGBColorSpace;
          this.owned.push(tex);
          return tex;
        })
        .catch(() => null);
      this.images.set(url, p);
    }
    return p;
  }

  private remove(d: Drawn): void {
    this.group.remove(d.sprite);
    (d.sprite.material as THREE.SpriteMaterial).dispose();
    if (d.ring) this.group.remove(d.ring);
  }

  /** Items drawn now (tests, debugging): id, where, whether marked and drawn with art. */
  shown(): { id: number; item: number; x: number; y: number; marked: boolean; art: boolean }[] {
    const out = [];
    for (const [id, d] of this.drawn) {
      const g = this.client?.get(id);
      if (!g) continue;
      out.push({
        id,
        item: g.item,
        x: g.x,
        y: g.y,
        marked: d.ring?.visible ?? false,
        art: d.sprite.visible,
      });
    }
    return out;
  }

  /** Nothing on the ground any more (a new connection, leaving the world). */
  clear(): void {
    this.version++;
    for (const d of this.drawn.values()) this.remove(d);
    this.drawn.clear();
    useLoot.setState({ near: null });
  }

  /** Leaves the world: the key stops, the ground empties. */
  reset(): void {
    this.stopKey?.();
    this.stopKey = undefined;
    this.use(undefined);
  }

  dispose(): void {
    this.reset();
    this.stage.scene.remove(this.group);
    for (const tex of this.owned.splice(0)) tex.dispose();
    this.images.clear();
    this.ringGeometry.dispose();
    this.ringMaterial.dispose();
  }
}
