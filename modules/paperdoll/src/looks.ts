import { PAPERDOLL_LAYERS, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { creationLook } from './creation-look.js';
import {
  encodeLook,
  lookMessage,
  type LookData,
  type LookLayer,
  type LookPart,
} from './messages.js';

/** What a look source changes: a part on a layer, or null to empty it (a helmet over hair). */
export type LookPatch = Partial<Record<LookLayer, LookPart | null>>;

export interface LookSource {
  /**
   * Sources apply in rising priority over the creation look, so a higher one draws over a
   * lower one: equipment (inventory) under costumes (items).
   */
  priority: number;
  /** What the source puts on the character now; undefined for nothing. */
  look(characterId: number): LookPatch | undefined | Promise<LookPatch | undefined>;
}

/** Unregisters what was registered; call it from the registering module's stop(). */
export type Unregister = () => void;

const LAYERS = new Set<string>(PAPERDOLL_LAYERS);
const isLayer = (l: string): l is LookLayer => LAYERS.has(l);

export { creationLook };

/** Looks compare equal when every layer has the same part and palette. */
const lookKey = (look: LookData) => JSON.stringify(encodeLook(look));

/** GM looks apply over every other source. */
const DRESS_PRIORITY = 1_000_000;

/**
 * The look-source registry (design 4, 2.9.5): inventory, items and the rest register here,
 * so paperdoll never imports them. A source calls `refresh` when what it shows changes.
 */
export class LookSources {
  private readonly entries: { name: string; source: LookSource }[] = [];

  register(name: string, source: LookSource): Unregister {
    if (this.entries.some((e) => e.name === name)) throw new Error(`${name} is already registered`);
    const entry = { name, source };
    this.entries.push(entry);
    this.entries.sort((a, b) => a.source.priority - b.source.priority);
    return () => {
      const i = this.entries.indexOf(entry);
      if (i >= 0) this.entries.splice(i, 1);
    };
  }

  names(): string[] {
    return this.entries.map((e) => e.name);
  }

  list(): readonly { name: string; source: LookSource }[] {
    return this.entries;
  }
}

interface Worn {
  look: LookData;
  /** Rises on every change, across all characters, so a client is sent each change once. */
  version: number;
}

/**
 * Looks of characters in the world and look sync (design 4): each client is sent the look
 * of every character it can see when it comes into view and again whenever it changes,
 * in the same tick as the movement snapshot that shows it.
 */
export class Looks {
  readonly sources = new LookSources();
  private readonly worn = new Map<number, Worn>();
  private readonly entityOf = new Map<number, EntityId>();
  private readonly characterOf = new Map<EntityId, number>();
  /** Per connection: the look version each visible entity was last sent with. */
  private readonly sent = new Map<string, Map<EntityId, number>>();
  /** The latest build per character, so an older one finishing late is dropped. */
  private readonly builds = new Map<number, number>();
  private readonly dressed = new Map<number, LookPatch>();
  private version = 0;

  constructor(private readonly ctx: ModuleContext) {
    // Looks a GM puts on (paperdoll.dress) last until the character leaves the world.
    this.sources.register('paperdoll.dress', {
      priority: DRESS_PRIORITY,
      look: (id) => this.dressed.get(id),
    });
  }

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  /** The look of a character in the world, or undefined when it is not. */
  look(characterId: number): LookData | undefined {
    return this.worn.get(characterId)?.look;
  }

  /** Builds a character's look: the creation look, then every source in priority order. */
  async build(characterId: number): Promise<LookData> {
    const service = this.chars().service;
    const look = creationLook(service.creationOptions(), await service.appearance(characterId));
    for (const { name, source } of this.sources.list()) {
      let patch: LookPatch | undefined;
      try {
        patch = await source.look(characterId);
      } catch (err) {
        this.ctx.log.error('a look source failed', { source: name, characterId, err: String(err) });
        continue;
      }
      for (const [layer, part] of Object.entries(patch ?? {})) {
        if (!isLayer(layer)) continue;
        if (part)
          look[layer] = part.palette
            ? { part: part.part, palette: part.palette }
            : { part: part.part };
        else delete look[layer];
      }
    }
    return look;
  }

  /**
   * Builds the look of a character in the world again; clients that see it get it within a
   * tick when it changed. Sources call this when what they show changes (an item equipped).
   */
  async refresh(characterId: number): Promise<LookData | undefined> {
    if (!this.entityOf.has(characterId)) return undefined;
    const run = (this.builds.get(characterId) ?? 0) + 1;
    this.builds.set(characterId, run);
    const look = await this.build(characterId);
    // Left the world meanwhile, or a newer build started: that one decides.
    if (!this.entityOf.has(characterId) || this.builds.get(characterId) !== run) {
      return this.look(characterId);
    }
    const was = this.worn.get(characterId);
    if (!was || lookKey(was.look) !== lookKey(look)) {
      this.worn.set(characterId, { look, version: ++this.version });
    }
    return look;
  }

  /** The character is on a map as this entity (entering the world, a portal). */
  async placed(characterId: number, entity: EntityId): Promise<void> {
    const old = this.entityOf.get(characterId);
    if (old !== undefined) this.characterOf.delete(old);
    this.entityOf.set(characterId, entity);
    this.characterOf.set(entity, characterId);
    if (!this.worn.has(characterId)) await this.refresh(characterId);
  }

  left(characterId: number): void {
    const entity = this.entityOf.get(characterId);
    if (entity !== undefined) this.characterOf.delete(entity);
    this.entityOf.delete(characterId);
    this.worn.delete(characterId);
    this.builds.delete(characterId);
    this.dressed.delete(characterId);
  }

  /** Puts a part on a layer over everything else, or empties it with null; undefined undoes it. */
  async dress(
    characterId: number,
    layer: LookLayer,
    part: LookPart | null | undefined,
  ): Promise<LookData | undefined> {
    const patch = { ...this.dressed.get(characterId) };
    if (part === undefined) delete patch[layer];
    else patch[layer] = part;
    if (Object.keys(patch).length > 0) this.dressed.set(characterId, patch);
    else this.dressed.delete(characterId);
    return this.refresh(characterId);
  }

  /** Every look in the world again: a new content version can change creation options. */
  async refreshAll(): Promise<void> {
    await Promise.all([...this.worn.keys()].map((id) => this.refresh(id)));
  }

  /** Sends each client the looks it lacks for what it sees (the replicate phase). */
  replicate(): void {
    for (const conn of this.ctx.connections.list()) {
      if (!conn.view) continue;
      let sent = this.sent.get(conn.id);
      if (!sent) this.sent.set(conn.id, (sent = new Map()));
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      visible.add(conn.view.entity);
      for (const entity of visible) {
        const id = this.characterOf.get(entity);
        const w = id === undefined ? undefined : this.worn.get(id);
        if (!w || sent.get(entity) === w.version) continue;
        conn.send(lookMessage, { entity, layers: encodeLook(w.look) });
        sent.set(entity, w.version);
      }
      for (const entity of sent.keys()) if (!visible.has(entity)) sent.delete(entity);
    }
  }

  forget(connectionId: string): void {
    this.sent.delete(connectionId);
  }
}
