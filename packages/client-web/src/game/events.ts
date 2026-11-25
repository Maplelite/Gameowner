import * as THREE from 'three';
import { readLook, savedLooksGeneration } from './saved-looks.js';
import { create } from 'zustand';
import {
  ObjectLayer,
  type PaperdollLibrary,
  type PlacedObject,
  type SheetDef,
} from '@mmorpg/render-core';
import { type MobLook, type Obstacle, type ObjectAtlas } from '@mmorpg/shared';
import {
  gapTo,
  type EventClient,
  type EventState,
  type ObjectArt,
} from '@mmorpg/module-events/client';
import { t } from './api.js';
import { bodyOfLook, type MonsterBody } from './monsters.js';

/** What the HUD offers for the context key: the nearest event the action key reaches. */
interface EventsUi {
  near: { entity: number; label: string } | null;
  /** Uses the event offered (the HUD's button; the key does the same). */
  act: () => void;
}

export const useEvents = create<EventsUi>(() => ({ near: null, act: () => {} }));

/** An event over characters is drawn this much toward the camera (RPG Maker's "above"). */
const ABOVE = 48;
/** Ground pixels around an object event's square that still pick it with a click or a tap. */
const PICK_SLACK = 8;

/** What the events on screen need from the world. */
export interface EventsDeps {
  scene: THREE.Scene;
  pitch(): number;
  tileSize(): number;
  /** The LPC monster sheets once loaded (an event drawn as a sprite may use one). */
  sheets(): Map<string, SheetDef> | undefined;
  /** Where an entity is now (its feet), or undefined before the snapshot has it. */
  where(entity: number): { x: number; y: number; z: number } | undefined;
  /** An image of the asset store, kept on the device. */
  texture(url: string): Promise<THREE.Texture>;
  /** What blocks the player beyond walls (the events solid for them), for prediction. */
  setObstacles(obstacles: readonly Obstacle[]): void;
  /** A short message on the HUD. */
  notice(text: string): void;
}

/** One image's object layer, with the objects learned from it so far. */
interface ArtLayer {
  atlas: ObjectAtlas;
  layer: ObjectLayer | undefined;
  texture: THREE.Texture | undefined;
  loading: boolean;
}

/** An event drawn as an object, and how it was placed. */
interface Placed {
  url: string;
  key: string;
  handle: PlacedObject;
  x: number;
  y: number;
  priority: string;
}

/**
 * The map events on screen (B6.8): which entity is which event and how its active page is
 * for this player (events' client half), drawn with the page's look: an object of an object
 * set on an object layer (flat under characters, among them, or over them), a sprite as an
 * NPC's (the world draws it like a monster), or nothing. Solid ones block the prediction as
 * the server blocks the player; the nearest one the action key reaches is offered on the HUD;
 * the context key, a click or a tap uses it. The server decides everything.
 */
export class Events {
  private client: EventClient | undefined;
  private readonly stops: (() => void)[] = [];
  private readonly parsed = new Map<string, MobLook>();
  private parsedOn = savedLooksGeneration();
  /** Object layers by image URL. */
  private readonly art = new Map<string, ArtLayer>();
  private readonly placed = new Map<number, Placed>();
  /** The obstacles last given to the prediction need working out again. */
  private dirty = true;
  /** Called when an event's sprite look changed: the world draws it again. */
  onLook: (entity: number) => void = () => {};
  /** What was used and refused (tests, debugging). */
  readonly counts = { acts: 0, refused: 0 };

  constructor(private readonly deps: EventsDeps) {
    useEvents.setState({ act: () => this.actNear() });
  }

  /** The connection's event client (a rejoin brings a new one); undefined: no events. */
  use(client: EventClient | undefined): void {
    for (const stop of this.stops.splice(0)) stop();
    this.client = client;
    this.dirty = true;
    if (!client) return;
    this.stops.push(
      client.onChange((entity, now, was) => {
        this.dirty = true;
        if (!was || was.look !== now.look) this.onLook(entity);
        if (this.placed.get(entity)?.key !== now.art?.key) this.unplace(entity);
      }),
      client.onRefused((_entity, key, text) => {
        this.counts.refused++;
        this.deps.notice(text || t(key));
      }),
    );
  }

  /** Whether an entity is an event the server named. */
  isEvent(entity: number): boolean {
    return this.client?.has(entity) ?? false;
  }

  get(entity: number): EventState | undefined {
    return this.client?.get(entity);
  }

  private lookOf(text: string): MobLook {
    // Parsed again once the saved looks have changed.
    if (this.parsedOn !== savedLooksGeneration()) {
      this.parsed.clear();
      this.parsedOn = savedLooksGeneration();
    }
    let look = this.parsed.get(text);
    if (!look) {
      look = readLook(text);
      if (this.parsed.size > 256) this.parsed.clear();
      this.parsed.set(text, look);
    }
    return look;
  }

  /**
   * What draws an entity as a character when it is an event: null when it is no event;
   * undefined when it is not drawn that way (an object, nothing, or its art still loading).
   */
  body(entity: number, library: PaperdollLibrary | undefined): MonsterBody | undefined | null {
    const e = this.client?.get(entity);
    if (!e) return null;
    if (e.page === 0 || e.look === '' || e.look.startsWith('object:')) return undefined;
    return bodyOfLook(this.lookOf(e.look), this.deps.sheets(), library);
  }

  /** Asks to use an event (the context key, the HUD's button, a click or a tap). */
  act(entity: number): void {
    if (!this.client) return;
    this.counts.acts++;
    this.client.act(entity);
  }

  private actNear(): void {
    const near = useEvents.getState().near;
    if (near) this.act(near.entity);
  }

  /** The nearest event the action key reaches from (x, y), and how far it is. */
  nearest(x: number, y: number): { entity: number; distance: number } | undefined {
    const entity = this.client?.nearest(x, y, this.deps.where) ?? 0;
    return entity === 0 ? undefined : { entity, distance: this.client!.distance };
  }

  /** The event drawn as an object under a ground point (a click or a tap), or 0. */
  pickAt(point: { x: number; y: number }): number {
    let best = 0;
    let bestGap = Infinity;
    this.client?.forEach((e, entity) => {
      if (e.page === 0 || !this.placed.has(entity)) return;
      const at = this.deps.where(entity);
      if (!at) return;
      const gap = gapTo(point.x, point.y, at, e.size);
      if (gap <= PICK_SLACK && gap < bestGap) {
        best = entity;
        bestGap = gap;
      }
    });
    return best;
  }

  // ---------------------------------------------------------------- object looks

  private layerFor(art: ObjectArt): ArtLayer {
    let a = this.art.get(art.url);
    if (!a) {
      a = {
        atlas: {
          version: 1,
          name: art.url,
          width: art.width,
          height: art.height,
          objects: {},
          packs: {},
        },
        layer: undefined,
        texture: undefined,
        loading: false,
      };
      this.art.set(art.url, a);
    }
    if (!a.atlas.objects[art.key]) {
      a.atlas.objects[art.key] = {
        label: art.key,
        kind: 'prop',
        pack: '',
        sprite: art.sprite,
        foot: art.foot,
        ...(art.shadow ? { shadow: art.shadow } : {}),
      };
    }
    if (!a.layer && !a.loading) {
      a.loading = true;
      const entry = a;
      this.deps
        .texture(art.url)
        .then((texture) => {
          if (this.art.get(art.url) !== entry) {
            texture.dispose();
            return;
          }
          texture.magFilter = THREE.NearestFilter;
          entry.texture = texture;
          entry.layer = new ObjectLayer(
            entry.atlas,
            texture,
            this.deps.pitch(),
            this.deps.tileSize(),
          );
          this.deps.scene.add(entry.layer.group);
        })
        .catch(() => {
          // Left out: the event is not drawn, but works.
        })
        .finally(() => {
          entry.loading = false;
        });
    }
    return a;
  }

  private unplace(entity: number): void {
    const p = this.placed.get(entity);
    if (!p) return;
    this.art.get(p.url)?.layer?.remove(p.handle);
    this.placed.delete(entity);
  }

  /** Puts an event's object where it stands (again when its look or place changed). */
  private readonly placeOne = (e: EventState, entity: number): void => {
    const art = e.page === 0 ? undefined : e.art;
    const was = this.placed.get(entity);
    const at = this.deps.where(entity);
    if (!art || !at) {
      if (was && !art) this.unplace(entity);
      return;
    }
    if (
      was &&
      was.key === art.key &&
      was.priority === e.priority &&
      Math.abs(was.x - at.x) < 0.5 &&
      Math.abs(was.y - at.y) < 0.5
    ) {
      return;
    }
    if (was) this.unplace(entity);
    const a = this.layerFor(art);
    if (!a.layer) return;
    const handle = a.layer.add(art.key, at.x, at.y, at.z, {
      lights: false,
      flat: e.priority === 'below',
      depthBias: e.priority === 'above' ? ABOVE : 0,
    });
    this.placed.set(entity, {
      url: art.url,
      key: art.key,
      handle,
      x: at.x,
      y: at.y,
      priority: e.priority,
    });
  };

  // ---------------------------------------------------------------- frames

  private obstacles: Obstacle[] = [];
  /** A solid event whose place is not known yet: the obstacles are worked out again. */
  private unplaced = false;
  private readonly addObstacle = (e: EventState, entity: number): void => {
    if (!e.solid || e.page === 0) return;
    const at = this.deps.where(entity);
    if (!at) {
      this.unplaced = true;
      return;
    }
    const half = e.size / 2;
    this.obstacles.push({
      x: at.x,
      y: at.y,
      shape: { kind: 'aabb', x: -half, y: -half, w: 2 * half, h: 2 * half },
    });
  };

  /**
   * One frame: objects placed, the obstacles the prediction walks against (when they
   * changed), and the event the context key would use (`self` is where the player stands;
   * undefined while it cannot).
   */
  update(self: { x: number; y: number } | undefined): void {
    const client = this.client;
    if (!client) return;
    client.forEach(this.placeOne);
    if (this.dirty) {
      this.unplaced = false;
      this.obstacles = [];
      client.forEach(this.addObstacle);
      this.deps.setObstacles(this.obstacles);
      // An event whose snapshot has not come yet blocks once it has.
      this.dirty = this.unplaced;
    }
    const near = self ? client.nearest(self.x, self.y, this.deps.where) : 0;
    const was = useEvents.getState().near;
    if (near !== (was?.entity ?? 0)) {
      const e = near === 0 ? undefined : client.get(near);
      useEvents.setState({
        near: e
          ? {
              entity: e.entity,
              label: e.name
                ? t('events.ui.check', { name: t(e.name) })
                : t('events.ui.check_plain'),
            }
          : null,
      });
    }
  }

  /** About once a second: events that stayed off the screen are forgotten. */
  sweep(present: (entity: number) => boolean): void {
    const gone = this.client?.sweep(present) ?? [];
    for (const entity of gone) this.unplace(entity);
    if (gone.length > 0) this.dirty = true;
  }

  /**
   * A map change: what the old map drew goes. What the client knows stays: the new map's
   * events can come before its map is on screen, and the old map's are swept as they leave
   * the snapshot.
   */
  clear(): void {
    for (const a of this.art.values()) {
      if (a.layer) {
        this.deps.scene.remove(a.layer.group);
        a.layer.dispose();
      } else a.texture?.dispose();
    }
    this.art.clear();
    this.placed.clear();
    this.dirty = true;
    this.deps.setObstacles([]);
    useEvents.setState({ near: null });
  }

  /** Leaving the world: everything goes. */
  reset(): void {
    this.clear();
    this.client?.clear();
    this.use(undefined);
  }

  /** The events known and how each shows (tests, debugging). */
  shown(): {
    entity: number;
    event: number;
    page: number;
    look: string;
    solid: boolean;
    drawn: string;
  }[] {
    const out: ReturnType<Events['shown']> = [];
    this.client?.forEach((e) => {
      out.push({
        entity: e.entity,
        event: e.event,
        page: e.page,
        look: e.look,
        solid: e.solid,
        drawn: this.placed.get(e.entity)?.key ?? '',
      });
    });
    return out;
  }
}
