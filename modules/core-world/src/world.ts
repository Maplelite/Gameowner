import { randomUUID } from 'node:crypto';
import {
  decodeChunks,
  levelOf,
  standardEvents,
  type ComponentType,
  type ConditionContext,
  type ContentSnapshot,
  type EntityId,
  type MapGrid,
  type ModuleContext,
  type PlatformerMap,
  type Space,
} from '@mmorpg/sdk';
import {
  mapChunks,
  maps,
  portals,
  regions,
  type MapRow,
  type PortalRow,
  type RegionRow,
} from './content.js';
import { MapPayloads } from './payload.js';
import { settingsSchema, type WorldSettings } from './settings.js';

/** The kernel space kind of every map space. */
export const MAP_SPACE = 'map';

export interface Position {
  x: number;
  y: number;
  /** Ground height under the entity, for rendering (design 3.2). */
  z: number;
}

/** What core-world knows about a map space. */
export interface MapInstance {
  space: Space;
  mapId: number;
  map: MapRow;
  grid: MapGrid;
  /** The content version the space runs on (design 2.7). */
  snapshot: ContentSnapshot;
  /** A field map shared by everyone, or an instance made for a run. */
  kind: MapRow['kind'];
  /** A newer content version is active; a field switches when it empties (Review D18). */
  stale: boolean;
  /** The private copy of the world the space belongs to (a test play, B4.8b), or null. */
  copy: string | null;
  /**
   * The lane the map runs on: its stored footholds and ropes. Null until the map is painted in
   * the side view, and the space stands on the starter level meanwhile.
   */
  level: PlatformerMap | null;
}

/**
 * A private copy of the world on content of its own (B4.8b: a test play of unpublished
 * drafts). Its maps are spaces apart from the live ones: portals lead to the copy's own
 * spaces, a publish does not switch them, and only its members download its maps.
 */
export interface WorldCopy {
  id: string;
  snapshot: ContentSnapshot;
  /** Accounts that may download the copy's maps. */
  members: Set<number>;
  /** The space each map uses in the copy. */
  fields: Map<number, string>;
}

export type PortalResult =
  | { ok: true; spaceId: string; mapId: number }
  | {
      ok: false;
      /** A refusal of an entry rule is the string key it returned (`factions.side_barred`). */
      reason: 'not_here' | 'too_far' | 'requirement_unmet' | 'no_target' | 'dead' | (string & {});
    }
  /** Refused by a route (dungeons: a full party, no entries left); the key is its own text. */
  | { ok: false; reason: string; messageKey: string };

/**
 * Where a route sends someone (B7.2): a space and a point, or a refusal with its string key.
 * `x` and `y` left out are the portal's target point (or the map's spawn on entering).
 */
export type RouteResult =
  | { ok: true; spaceId: string; x?: number; y?: number }
  | { ok: false; reason: string; messageKey: string };

/**
 * A portal route (B7.2): asked before a portal's default arrival, with the character that
 * uses it. It answers for portals it owns (dungeons: a portal into a dungeon map goes to
 * the party's copy) and passes on the rest with undefined. It may take its time.
 */
export type PortalRoute = (call: {
  entity: EntityId;
  characterId: number | undefined;
  portal: PortalRow;
  from: MapInstance;
}) => RouteResult | undefined | Promise<RouteResult | undefined>;

/**
 * An entry route (B7.2): asked as a character enters the world, with the map it was saved
 * on. A character saved inside a dungeon copy that is still open goes back into it; one
 * saved in a copy that is gone goes to the exit. Undefined passes.
 */
export type EntryRoute = (
  characterId: number,
  mapId: number,
  at: { x: number; y: number },
) => RouteResult | undefined | Promise<RouteResult | undefined>;

/**
 * A rule another module adds to every portal use (factions: a kingdom's maps refuse the
 * other side, B8.1). It gets the entity, the portal and the target map and returns a
 * refusal reason that is a string key of its own module (`factions.side_barred`), or
 * undefined to allow.
 */
export type EntryRule = (
  entity: EntityId,
  portal: PortalRow,
  targetMapId: number,
  /** The character the entity plays; undefined for anything else. */
  characterId: number | undefined,
) => string | undefined;

/**
 * A rule that sends one entity to its own town (factions: a side's capital, B8.1 and the
 * owner's W6). It gets the entity and the space it stands in and returns a map id, or
 * undefined to pass. The first answer that opens wins; none gives the map's `return_map`.
 */
export type ReturnRule = (
  entity: EntityId,
  spaceId: string,
  /** The character the entity plays; undefined for anything else. */
  characterId: number | undefined,
) => number | undefined;

/** A point of a map space: where someone wakes up (B5.9) or arrives. */
export interface MapPoint {
  spaceId: string;
  mapId: number;
  x: number;
  y: number;
}

/** The condition combat registers for the dead (B5.9); absent without combat: nobody is. */
const DEAD = { condition: 'combat.dead', params: {} };

/** Answers ground heights; p2d's when it is enabled, else the tile's height. */
export type GroundFn = (grid: MapGrid, x: number, y: number) => number;

/**
 * Maps on kernel spaces (design 3, 2.7): one field space per field map, a new space per
 * instance run, entities with positions, portals between maps, region enter and exit
 * events, and the switch of field maps to a newly published version when they empty.
 */
export class WorldService {
  readonly positions: ComponentType<Position>;
  /** The character an entity plays, set by the session layer; region and map events carry it. */
  readonly characters: ComponentType<number>;
  private readonly instances = new Map<string, MapInstance>();
  /** The field space each field map uses now. */
  private readonly fields = new Map<number, string>();
  private readonly located = new Map<EntityId, string>();
  private readonly lastRegion = new Map<EntityId, number>();
  private readonly grids = new Map<string, MapGrid>();
  private readonly copies = new Map<string, WorldCopy>();
  private readonly portalRoutes = new Map<string, PortalRoute>();
  private readonly entryRoutes = new Map<string, EntryRoute>();
  /** What clients download to draw each map, per content version (B3.10b). */
  readonly payloads: MapPayloads;
  /** What other modules added: refusals of portal use, and where an entity returns to. */
  private readonly entryRules = new Map<string, EntryRule>();
  private readonly returnRules = new Map<string, ReturnRule>();
  ground: GroundFn = (grid, x, y) => {
    const ts = grid.size.tileSize;
    return grid.heightAt(Math.floor(x / ts), Math.floor(y / ts));
  };

  constructor(private readonly ctx: ModuleContext) {
    this.positions = ctx.ecs.defineComponent<Position>('core-world.position');
    this.characters = ctx.ecs.defineComponent<number>('core-world.character');
    this.payloads = new MapPayloads(ctx);
  }

  /**
   * Stores core-world settings for a new game (a content module's seed: the map behind the
   * login screen). Fields left out keep what is stored.
   */
  async seedSettings(settings: Partial<WorldSettings>): Promise<void> {
    await this.ctx.settings.set({ ...(await this.ctx.settings.get(settingsSchema)), ...settings });
  }

  /** Adds a rule to every portal use; the function returned takes it away. */
  addEntryRule(name: string, rule: EntryRule): () => void {
    if (this.entryRules.has(name)) throw new Error(`${name} is already registered`);
    this.entryRules.set(name, rule);
    return () => {
      if (this.entryRules.get(name) === rule) this.entryRules.delete(name);
    };
  }

  /** Adds a rule for where an entity returns to; the function returned takes it away. */
  addReturnRule(name: string, rule: ReturnRule): () => void {
    if (this.returnRules.has(name)) throw new Error(`${name} is already registered`);
    this.returnRules.set(name, rule);
    return () => {
      if (this.returnRules.get(name) === rule) this.returnRules.delete(name);
    };
  }

  /** A map's grid on a content version, decoded once per version. */
  private gridFor(snapshot: ContentSnapshot, map: MapRow): MapGrid {
    const key = `${snapshot.versionId}:${map.id}`;
    let grid = this.grids.get(key);
    if (!grid) {
      const blobs = [...snapshot.all(mapChunks).values()].filter((c) => c.map === map.id);
      grid = decodeChunks(
        { width: map.width, height: map.height, tileSize: map.tile_size },
        blobs.map((c) => ({ layer: c.layer as never, cx: c.cx, cy: c.cy, data: c.data })),
      );
      this.grids.set(key, grid);
    }
    return grid;
  }

  private open(mapId: number, kind: MapRow['kind'], copy?: WorldCopy): MapInstance {
    const snapshot = copy?.snapshot ?? this.ctx.content.snapshot();
    const map = snapshot.get(maps, mapId);
    if (!map) throw new Error(`map ${mapId} does not exist`);
    const space = this.ctx.spaces.create(MAP_SPACE, { contentVersion: snapshot.versionId });
    const grid = this.gridFor(snapshot, map);
    const instance: MapInstance = {
      space,
      mapId,
      map,
      grid,
      snapshot,
      kind,
      stale: false,
      copy: copy?.id ?? null,
      level: levelOf(map.level, grid.pixelWidth, grid.pixelHeight),
    };
    this.instances.set(space.id, instance);
    return instance;
  }

  /** Opens a private copy of the world on a snapshot (a test play's drafts, B4.8b). */
  openCopy(snapshot: ContentSnapshot): WorldCopy {
    const copy: WorldCopy = { id: randomUUID(), snapshot, members: new Set(), fields: new Map() };
    this.copies.set(copy.id, copy);
    return copy;
  }

  copy(id: string): WorldCopy | undefined {
    return this.copies.get(id);
  }

  /** A map's space in a copy, opened on first use. */
  copyField(copyId: string, mapId: number): Space {
    const copy = this.copies.get(copyId);
    if (!copy) throw new Error(`world copy ${copyId} is closed`);
    const id = copy.fields.get(mapId);
    if (id && this.instances.has(id)) return this.instances.get(id)!.space;
    const opened = this.open(mapId, 'field', copy);
    copy.fields.set(mapId, opened.space.id);
    return opened.space;
  }

  /** Closes a copy with every space in it; entities still inside are dropped with them. */
  closeCopy(copyId: string): void {
    const copy = this.copies.get(copyId);
    if (!copy) return;
    for (const inst of [...this.instances.values()]) {
      if (inst.copy !== copyId) continue;
      for (const e of inst.space.world.query()) this.forget(e);
      this.drop(inst);
    }
    this.copies.delete(copyId);
  }

  /**
   * Whether an account may see a space's map: every live space, and a copy's only for its
   * members (anonymous requests see live ones only).
   */
  canSee(spaceId: string, accountId: number | null): boolean {
    const inst = this.instances.get(spaceId);
    if (!inst) return false;
    if (inst.copy === null) return true;
    return accountId !== null && (this.copies.get(inst.copy)?.members.has(accountId) ?? false);
  }

  /** The shared space of a field map, opened on first use. */
  field(mapId: number): Space {
    const id = this.fields.get(mapId);
    if (id && this.instances.has(id)) return this.instances.get(id)!.space;
    const opened = this.open(mapId, 'field');
    this.fields.set(mapId, opened.space.id);
    return opened.space;
  }

  /** A new instance of a map for one run (dungeons, guild halls); it keeps its version. */
  createInstance(mapId: number): Space {
    return this.open(mapId, 'instance').space;
  }

  /** Closes an instance; refused while entities are inside, unless forced. */
  closeInstance(spaceId: string, options: { force?: boolean } = {}): void {
    const inst = this.instances.get(spaceId);
    if (!inst) return;
    if (inst.space.world.size > 0 && !options.force) {
      throw new Error(`space ${spaceId} still has ${inst.space.world.size} entities`);
    }
    for (const e of inst.space.world.query()) this.forget(e);
    this.drop(inst);
  }

  private drop(inst: MapInstance): void {
    this.instances.delete(inst.space.id);
    const fields = inst.copy === null ? this.fields : this.copies.get(inst.copy)?.fields;
    if (fields?.get(inst.mapId) === inst.space.id) fields.delete(inst.mapId);
    this.ctx.spaces.destroy(inst.space.id);
    // Grids no space uses any more are freed.
    const used = new Set(
      [...this.instances.values()].map((i) => `${i.snapshot.versionId}:${i.mapId}`),
    );
    for (const key of this.grids.keys()) if (!used.has(key)) this.grids.delete(key);
  }

  instance(spaceId: string): MapInstance | undefined {
    return this.instances.get(spaceId);
  }

  /**
   * The lane a map space runs on: its footholds and ropes, built once when the space is made.
   * Null while the map has none painted (the caller falls back to the starter level).
   */
  level(spaceId: string): PlatformerMap | null {
    return this.instances.get(spaceId)?.level ?? null;
  }

  /**
   * The hash of what a client downloads to draw a map space, on the version the space runs
   * on (B3.10b): a client with that hash on its device draws the map without downloading it.
   */
  mapHash(spaceId: string): string {
    const inst = this.must(spaceId);
    return this.payloads.get(inst.snapshot, inst.mapId)!.hash;
  }

  list(): MapInstance[] {
    return [...this.instances.values()];
  }

  /** Ground height at a point of a map space. */
  groundZ(spaceId: string, x: number, y: number): number {
    const inst = this.must(spaceId);
    return this.ground(inst.grid, x, y);
  }

  private must(spaceId: string): MapInstance {
    const inst = this.instances.get(spaceId);
    if (!inst) throw new Error(`space ${spaceId} is not a map`);
    return inst;
  }

  /** Puts a new entity on a map at a point; with a character id, map events name it. */
  spawn(spaceId: string, at: { x: number; y: number }, characterId?: number): EntityId {
    const inst = this.must(spaceId);
    const entity = inst.space.world.create();
    inst.space.world.add(entity, this.positions, { ...at, z: this.ground(inst.grid, at.x, at.y) });
    if (characterId !== undefined) inst.space.world.add(entity, this.characters, characterId);
    this.located.set(entity, spaceId);
    if (characterId !== undefined) {
      this.ctx.events.emit(standardEvents.mapChanged, {
        characterId,
        entity,
        fromSpaceId: null,
        toSpaceId: spaceId,
        mapId: inst.mapId,
      });
    }
    return entity;
  }

  /** The character an entity plays, or undefined for any other entity. */
  characterOf(entity: EntityId): number | undefined {
    return this.spaceOf(entity)?.world.get(entity, this.characters);
  }

  spaceOf(entity: EntityId): Space | undefined {
    const id = this.located.get(entity);
    return id === undefined ? undefined : this.instances.get(id)?.space;
  }

  position(entity: EntityId): Position | undefined {
    return this.spaceOf(entity)?.world.get(entity, this.positions);
  }

  /** Takes an entity off its map (logout, death of a monster). */
  remove(entity: EntityId): void {
    const space = this.spaceOf(entity);
    this.forget(entity);
    if (!space) return;
    space.world.destroy(entity);
    this.retireIfDone(space.id);
  }

  private forget(entity: EntityId): void {
    this.located.delete(entity);
    this.lastRegion.delete(entity);
  }

  /**
   * Moves an entity to a point of another map space (portals, warps), keeping its id. `z` is
   * the height the caller owns (the platformer's jump); without it, the ground's height.
   */
  moveTo(entity: EntityId, toSpaceId: string, at: { x: number; y: number; z?: number }): void {
    const from = this.spaceOf(entity);
    if (!from) throw new Error(`entity ${entity} is not on a map`);
    const to = this.must(toSpaceId);
    if (from.id !== toSpaceId) from.world.moveTo(entity, to.space.world);
    to.space.world.add(entity, this.positions, {
      x: at.x,
      y: at.y,
      z: at.z ?? this.ground(to.grid, at.x, at.y),
    });
    this.located.set(entity, toSpaceId);
    const characterId = to.space.world.get(entity, this.characters);
    if (from.id !== toSpaceId) {
      // Leaving the map leaves its region too; the next tick finds the new one.
      const last = this.lastRegion.get(entity);
      if (last && characterId !== undefined) {
        this.ctx.events.emit(standardEvents.regionExited, {
          characterId,
          spaceId: from.id,
          regionId: String(last),
        });
      }
      this.lastRegion.delete(entity);
    }
    if (characterId !== undefined && from.id !== toSpaceId) {
      this.ctx.events.emit(standardEvents.mapChanged, {
        characterId,
        entity,
        fromSpaceId: from.id,
        toSpaceId,
        mapId: to.mapId,
      });
    }
    if (from.id !== toSpaceId) this.retireIfDone(from.id);
  }

  /** Portals of the map a space shows, from that space's content version. */
  portalsIn(spaceId: string): PortalRow[] {
    const inst = this.must(spaceId);
    return [...inst.snapshot.all(portals).values()].filter((p) => p.map === inst.mapId);
  }

  /** Registers a portal route (B7.2); the returned function removes it. */
  addPortalRoute(name: string, route: PortalRoute): () => void {
    if (this.portalRoutes.has(name)) throw new Error(`portal route ${name} is already registered`);
    this.portalRoutes.set(name, route);
    return () => void (this.portalRoutes.get(name) === route && this.portalRoutes.delete(name));
  }

  /** Registers an entry route (B7.2); the returned function removes it. */
  addEntryRoute(name: string, route: EntryRoute): () => void {
    if (this.entryRoutes.has(name)) throw new Error(`entry route ${name} is already registered`);
    this.entryRoutes.set(name, route);
    return () => void (this.entryRoutes.get(name) === route && this.entryRoutes.delete(name));
  }

  /** The first route that answers for a character entering on a saved map (sessions). */
  async routeEntry(
    characterId: number,
    mapId: number,
    at: { x: number; y: number },
  ): Promise<RouteResult | undefined> {
    for (const route of [...this.entryRoutes.values()]) {
      const answer = await route(characterId, mapId, at);
      if (answer) return answer;
    }
    return undefined;
  }

  /**
   * The checks every portal use passes: the entity is on the portal's map, within its
   * radius, alive, and meets its requirement.
   */
  private checkPortal(
    entity: EntityId,
    portalId: number,
    context: ConditionContext,
  ): { inst: MapInstance; portal: PortalRow; characterId: number | undefined } | PortalResult {
    const from = this.spaceOf(entity);
    const inst = from && this.instances.get(from.id);
    const portal = inst?.snapshot.get(portals, portalId);
    if (!inst || !portal || portal.map !== inst.mapId) return { ok: false, reason: 'not_here' };
    const at = inst.space.world.get(entity, this.positions)!;
    if (Math.hypot(at.x - portal.x, at.y - portal.y) > portal.radius) {
      return { ok: false, reason: 'too_far' };
    }
    // The dead stay where they fell until they wake up (B5.9).
    if (this.ctx.conditions.has(DEAD.condition) && this.ctx.conditions.evaluate(DEAD, entity)) {
      return { ok: false, reason: 'dead' };
    }
    const characterId = inst.space.world.get(entity, this.characters);
    const data = { ...context.data, ...(characterId !== undefined ? { characterId } : {}) };
    if (
      portal.requirement !== null &&
      !this.ctx.conditions.evaluate(portal.requirement, entity, { ...context, data })
    ) {
      return { ok: false, reason: 'requirement_unmet' };
    }
    for (const rule of this.entryRules.values()) {
      const reason = rule(entity, portal, portal.target_map, characterId);
      if (reason) return { ok: false, reason };
    }
    return { inst, portal, characterId };
  }

  /** The default arrival: the target map's field, or the copy's own space of it (B4.8b). */
  private arrive(entity: EntityId, inst: MapInstance, portal: PortalRow): PortalResult {
    let target: Space;
    try {
      target =
        inst.copy === null
          ? this.field(portal.target_map)
          : this.copyField(inst.copy, portal.target_map);
    } catch {
      return { ok: false, reason: 'no_target' };
    }
    this.moveTo(entity, target.id, { x: portal.target_x, y: portal.target_y });
    return { ok: true, spaceId: target.id, mapId: portal.target_map };
  }

  /**
   * Uses a portal: the entity must be on the portal's map, within its radius, and meet its
   * requirement. It arrives in the target map's field space at the target point; in a
   * private copy, in the copy's space of the target map (B4.8b), never a live one. Portal
   * routes are not asked: `usePortalRouted` does that.
   */
  usePortal(entity: EntityId, portalId: number, context: ConditionContext = {}): PortalResult {
    const checked = this.checkPortal(entity, portalId, context);
    if ('ok' in checked) return checked;
    return this.arrive(entity, checked.inst, checked.portal);
  }

  /**
   * `usePortal` with the portal routes asked first (B7.2): a route that owns the portal
   * (a dungeon) says where the entity goes or why it may not. The entity may have moved or
   * left while a route made up its mind: then it is not here any more and nothing happens.
   */
  async usePortalRouted(
    entity: EntityId,
    portalId: number,
    context: ConditionContext = {},
  ): Promise<PortalResult> {
    const checked = this.checkPortal(entity, portalId, context);
    if ('ok' in checked) return checked;
    const { inst, portal, characterId } = checked;
    // A test play's copy has its own world: routes make live copies only.
    if (inst.copy === null) {
      for (const route of [...this.portalRoutes.values()]) {
        const answer = await route({ entity, characterId, portal, from: inst });
        if (!answer) continue;
        if (!answer.ok) return answer;
        if (this.spaceOf(entity)?.id !== inst.space.id || !this.instances.has(answer.spaceId)) {
          return { ok: false, reason: 'not_here' };
        }
        const to = this.must(answer.spaceId);
        this.moveTo(entity, answer.spaceId, {
          x: answer.x ?? portal.target_x,
          y: answer.y ?? portal.target_y,
        });
        return { ok: true, spaceId: answer.spaceId, mapId: to.mapId };
      }
      if (this.spaceOf(entity)?.id !== inst.space.id) return { ok: false, reason: 'not_here' };
    }
    return this.arrive(entity, inst, portal);
  }

  /** The map's own spawn point (`spawn_x`, `spawn_y`) in a space. */
  spawnPoint(spaceId: string): MapPoint {
    const inst = this.must(spaceId);
    return { spaceId, mapId: inst.mapId, x: inst.map.spawn_x, y: inst.map.spawn_y };
  }

  /**
   * The nearest town of a space (B5.9: where a dead player wakes up): the spawn point of
   * its map's `return_map`, in the same copy of the world for a test play (B4.8b). A map
   * with no return map (a town itself), or whose return map cannot open, gives its own
   * spawn point. One step only: the return map is the town, so there is no chain to loop.
   * With an `entity`, a return rule may name another town for it first (its side's
   * capital, B8.1); a map that cannot open is passed over.
   */
  returnPoint(spaceId: string, entity?: EntityId): MapPoint {
    const inst = this.must(spaceId);
    const open = (town: number): MapPoint | undefined => {
      try {
        const space = inst.copy === null ? this.field(town) : this.copyField(inst.copy, town);
        return this.spawnPoint(space.id);
      } catch {
        // The map is gone from this version.
        return undefined;
      }
    };
    if (entity !== undefined) {
      for (const rule of this.returnRules.values()) {
        const town = rule(entity, spaceId, this.characterOf(entity));
        const point = town === undefined ? undefined : open(town);
        if (point) return point;
      }
    }
    const town = inst.map.return_map;
    if (town !== null && town !== inst.mapId) {
      const point = open(town);
      if (point) return point;
    }
    return this.spawnPoint(spaceId);
  }

  /** The region at a point of a map space, from that space's content version. */
  regionAt(spaceId: string, x: number, y: number): RegionRow | undefined {
    const inst = this.must(spaceId);
    const ts = inst.grid.size.tileSize;
    const id = inst.grid.regionAt(Math.floor(x / ts), Math.floor(y / ts));
    return id ? inst.snapshot.get(regions, id) : undefined;
  }

  /** Emits region entered and exited for characters that crossed a region border (a tick system). */
  updateRegions(space: Space): void {
    const inst = this.instances.get(space.id);
    if (!inst) return;
    const ts = inst.grid.size.tileSize;
    for (const e of space.world.query(this.positions, this.characters)) {
      const p = space.world.get(e, this.positions)!;
      const region = inst.grid.regionAt(Math.floor(p.x / ts), Math.floor(p.y / ts));
      const last = this.lastRegion.get(e) ?? 0;
      if (region === last) continue;
      const characterId = space.world.get(e, this.characters)!;
      if (last) {
        this.ctx.events.emit(standardEvents.regionExited, {
          characterId,
          spaceId: space.id,
          regionId: String(last),
        });
      }
      if (region) {
        this.ctx.events.emit(standardEvents.regionEntered, {
          characterId,
          spaceId: space.id,
          regionId: String(region),
        });
      }
      this.lastRegion.set(e, region);
    }
  }

  /**
   * A new content version is active (Review D18): instances keep their version; a field
   * map that is empty switches now, and one with players switches when it empties. A
   * private copy keeps its own content (B4.8b).
   */
  onContentActivated(): void {
    for (const inst of [...this.instances.values()]) {
      if (inst.kind !== 'field' || inst.copy !== null) continue;
      inst.stale = true;
      this.retireIfDone(inst.space.id);
    }
  }

  private retireIfDone(spaceId: string): void {
    const inst = this.instances.get(spaceId);
    if (inst?.kind === 'field' && inst.stale && inst.space.world.size === 0) this.drop(inst);
  }

  /**
   * Forces a field map onto the active version (a GM command, Review D18): a fresh space
   * opens and every entity moves into it at the same position.
   */
  refresh(mapId: number): Space {
    const oldId = this.fields.get(mapId);
    const old = oldId === undefined ? undefined : this.instances.get(oldId);
    if (old) this.fields.delete(mapId);
    const fresh = this.field(mapId);
    if (old && old.space.id !== fresh.id) {
      for (const e of old.space.world.query()) {
        const p = old.space.world.get(e, this.positions) ?? { x: 0, y: 0, z: 0 };
        // Entities other modules made in the space (monsters) move along too.
        this.located.set(e, old.space.id);
        this.moveTo(e, fresh.id, { x: p.x, y: p.y });
      }
      old.stale = true;
      this.retireIfDone(old.space.id);
    }
    return fresh;
  }
}
