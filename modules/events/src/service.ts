import {
  circleHitsObstacle,
  type ComponentType,
  type Connection,
  type ContentSnapshot,
  type EntityId,
  type ModuleContext,
  type Obstacle,
  type Space,
  type TickInfo,
  standardEvents,
} from '@mmorpg/sdk';
import { objectSets, type MapInstance, type WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import {
  commonEvents,
  eventPages,
  mapEvents,
  parseLook,
  PRIORITIES,
  switchDefs,
  TRIGGERS,
  variableDefs,
  type MapEventRow,
  type PageRow,
} from './content.js';
import {
  CommandFailure,
  EventCommands,
  Interpreter,
  type EndReason,
  type Run,
  type RunSpec,
} from './interpreter.js';
import {
  dialogCloseMessage,
  dialogMessage,
  screenMessage,
  type ScreenMessage,
  refusedMessage,
  type EventDialog,
  type EventInfo,
  type ObjectArt,
} from './messages.js';
import { Pages, type LiveEvent, type Viewer } from './pages.js';
import type { EventsSettings } from './settings.js';
import { EventState, selfKey, switchKey, variableKey, type Owner, type Realm } from './state.js';
import type { EventError } from './strings.js';
import { RunValues } from './values.js';

/** A live event (runtime only): an ECS component, so it moves with the entity on a refresh. */
export interface EventEntity {
  live: LiveEvent;
  /** The content version it was made from: one from another version is made again. */
  version: number;
  /** It has a touch page, or an autorun or parallel page (checked only then). */
  touch: boolean;
  auto: boolean;
}

/** A live event as other modules see it. */
export interface EventRef {
  entity: EntityId;
  spaceId: string;
  row: MapEventRow;
}

/** A look a run set (`events.look`): for one player or the whole map, while its page lasts. */
interface LookOverride {
  look: string;
  solid: boolean | null;
  /** The page it was set from: once another page is active it no longer applies. */
  pageId: number | null;
}

/** What a hot reload hands to the new version. */
export interface EventsState {
  commands: EventCommands;
  state: EventState;
  interpreter: Interpreter;
  online: Map<number, string>;
  touching: Map<number, Set<EntityId>>;
  overrides: Map<string, LookOverride>;
  realms: Map<string, Realm>;
}

/** Spawns and auto pages are checked once in this many ticks. */
const SPAWN_EVERY = 4;
const AUTO_EVERY = 5;
/** What players see of events is worked out again once in this many ticks (a key picked up). */
const SIGHT_EVERY = 5;

/** The condition combat registers for the dead (B5.9); absent without combat: nobody is. */
const DEAD = { condition: 'combat.dead', params: {} };

/** Who can use an event now: a character in the world with its connection and entity. */
interface Who {
  conn: Connection;
  entity: EntityId;
  spaceId: string;
  realm: Realm;
}

export type ActResult = { ok: true; run?: Run } | { ok: false; error: EventError };

/**
 * Map events (design 2.11): puts each map's events on it while players are there, works out
 * each one's active page for each player (and for the map), starts runs on their triggers
 * (the action key, a touch, autorun, parallel, an NPC that names the event), carries the runs
 * out within the tick budget, blocks players at solid pages, and tells each player what each
 * event looks like for them.
 */
export class EventsService {
  readonly events: ComponentType<EventEntity>;
  /** Replaced only by a hot reload, with what the old version had. */
  commands = new EventCommands();
  state: EventState;
  readonly pages: Pages;
  /** The values a run reads and writes (its scope and realm). */
  readonly values: RunValues;
  interpreter: Interpreter;
  /** Characters in the world, with their connection. */
  private online = new Map<number, string>();
  /** The events each character stands in or against now (a touch starts once per entry). */
  private touching = new Map<number, Set<EntityId>>();
  /** Looks runs set: `<space>|<character or map>|<event>`. */
  private overrides = new Map<string, LookOverride>();
  /** The realm of each space events were put in, to forget a test play's values with it. */
  private realms = new Map<string, Realm>();
  /** Each character's active page per event entity, as last worked out (null: none). */
  private seen = new Map<number, Map<EntityId, PageRow | null>>();
  private readonly cache = new Map<string, unknown>();
  /** Told when what a player sees of events may have changed (`events.info` again). */
  onRefresh: (characterId: number | undefined) => void = () => {};

  constructor(
    private readonly ctx: ModuleContext,
    readonly settings: () => EventsSettings,
    private readonly clock: () => number = () => Date.now(),
  ) {
    this.events = ctx.ecs.defineComponent<EventEntity>('events.event');
    this.state = new EventState(ctx);
    this.state.onChange = (characterId, realm) => {
      this.refresh(characterId ?? undefined);
      // npcs shows an NPC only while a switch is on (B7.1b); a test play's values are its own.
      if (realm === null) {
        ctx.events.emit(
          standardEvents.eventValueChanged,
          characterId === null ? {} : { characterId },
        );
      }
    };
    this.pages = new Pages(ctx, this.state);
    this.values = new RunValues(ctx, this.state, this.pages, () => this.world());
    this.interpreter = new Interpreter(
      ctx,
      () => this.commands,
      settings,
      {
        check: (run) => this.check(run),
        ended: (run, reason, text) => this.ended(run, reason, text),
      },
      clock,
    );
  }

  // ---------------------------------------------------------------- hot reload

  serialize(): EventsState {
    return {
      commands: this.commands,
      state: this.state,
      interpreter: this.interpreter,
      online: this.online,
      touching: this.touching,
      overrides: this.overrides,
      realms: this.realms,
    };
  }

  takeOver(old: EventsState): void {
    this.commands = old.commands;
    this.state.takeOver(old.state);
    this.interpreter.takeOver(old.interpreter);
    this.online = old.online;
    this.touching = old.touching;
    this.overrides = old.overrides;
    this.realms = old.realms;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private movement(): MovementApi {
    return this.ctx.modules.api<MovementApi>('movement')!;
  }

  now(): number {
    return this.clock();
  }

  // ---------------------------------------------------------------- reads

  /** A live event: which one and where; undefined for any other entity. */
  eventOf(entity: EntityId): EventRef | undefined {
    const space = this.world().spaceOf(entity);
    const e = space?.world.get(entity, this.events);
    return e && space && { entity, spaceId: space.id, row: e.live.row };
  }

  private liveOf(entity: EntityId): { space: Space; e: EventEntity } | undefined {
    const space = this.world().spaceOf(entity);
    const e = space?.world.get(entity, this.events);
    return e && space ? { space, e } : undefined;
  }

  /** The event entities on a map space. */
  eventsIn(spaceId: string): EntityId[] {
    return this.world().instance(spaceId)?.space.world.query(this.events) ?? [];
  }

  /** The entity of an event on a map space, if it is there. */
  entityOf(spaceId: string, eventId: number): EntityId | undefined {
    const space = this.world().instance(spaceId)?.space;
    return space?.world
      .query(this.events)
      .find((e) => space.world.get(e, this.events)!.live.row.id === eventId);
  }

  private realmOf(spaceId: string): Realm {
    return this.world().instance(spaceId)?.copy ?? null;
  }

  /** The viewer a character in the world is, or undefined. */
  private viewerOf(characterId: number): (Viewer & { conn: Connection }) | undefined {
    const w = this.who(characterId);
    return w && { characterId, entity: w.entity, spaceId: w.spaceId, realm: w.realm, conn: w.conn };
  }

  /**
   * A character's active page of an event (worked out now), or undefined when none is active
   * or the character is not on the event's map.
   */
  pageOf(characterId: number, entity: EntityId): PageRow | undefined {
    const v = this.viewerOf(characterId);
    const l = this.liveOf(entity);
    if (!v || !l || l.space.id !== v.spaceId) return undefined;
    return this.pages.active(l.e.live, v);
  }

  /** The active page of an event for its map (everyone's values only). */
  mapPageOf(entity: EntityId): PageRow | undefined {
    const l = this.liveOf(entity);
    if (!l) return undefined;
    return this.pages.active(l.e.live, this.mapViewer(l.space.id));
  }

  private mapViewer(spaceId: string): Viewer {
    return { characterId: null, entity: null, spaceId, realm: this.realmOf(spaceId) };
  }

  /**
   * What players see of events is worked out again (on the next replicate) for one character,
   * or for everyone: after a value changed, or when a module's condition changed (quests).
   */
  refresh(characterId?: number): void {
    if (characterId === undefined) this.seen.clear();
    else this.seen.delete(characterId);
    this.onRefresh(characterId);
  }

  // ---------------------------------------------------------------- values (the API)

  private ownerOf(scope: 'player' | 'global', characterId?: number): Owner {
    if (scope === 'global') return { characterId: null, realm: null };
    if (characterId === undefined) throw new Error('this value belongs to each player: name one');
    return { characterId, realm: null };
  }

  /** Whether a switch is on, for a character when it is theirs (the published definitions). */
  switchOn(id: number, characterId?: number): boolean {
    const def = this.ctx.content.snapshot().get(switchDefs, id);
    if (!def) return false;
    return (this.state.read(switchKey(id), this.ownerOf(def.scope, characterId)) ?? 0) !== 0;
  }

  /** Sets a switch: the whole server's, or a character's (GM commands; B6.9's commands). */
  async setSwitch(id: number, on: boolean, characterId?: number): Promise<void> {
    const def = this.ctx.content.snapshot().get(switchDefs, id);
    if (!def) throw new Error(`switch ${id} does not exist`);
    await this.state.write(switchKey(id), on ? 1 : 0, this.ownerOf(def.scope, characterId));
  }

  variable(id: number, characterId?: number): number {
    const def = this.ctx.content.snapshot().get(variableDefs, id);
    if (!def) return 0;
    return this.state.read(variableKey(id), this.ownerOf(def.scope, characterId)) ?? def.initial;
  }

  async setVariable(id: number, value: number, characterId?: number): Promise<void> {
    const def = this.ctx.content.snapshot().get(variableDefs, id);
    if (!def) throw new Error(`variable ${id} does not exist`);
    if (!Number.isSafeInteger(value)) throw new Error('a variable holds whole numbers');
    await this.state.write(variableKey(id), value, this.ownerOf(def.scope, characterId));
  }

  /** An event's self switch, for a character when its self switches are each player's. */
  selfSwitchOn(eventId: number, letter: string, characterId?: number): boolean {
    const row = this.ctx.content.snapshot().get(mapEvents, eventId);
    if (!row) return false;
    return (
      (this.state.read(selfKey(eventId, letter), this.ownerOf(row.self_scope, characterId)) ??
        0) !== 0
    );
  }

  async setSelfSwitch(
    eventId: number,
    letter: string,
    on: boolean,
    characterId?: number,
  ): Promise<void> {
    const row = this.ctx.content.snapshot().get(mapEvents, eventId);
    if (!row) throw new Error(`event ${eventId} does not exist`);
    await this.state.write(
      selfKey(eventId, letter),
      on ? 1 : 0,
      this.ownerOf(row.self_scope, characterId),
    );
  }

  // ---------------------------------------------------------------- spawning

  private cached<T>(key: string, make: () => T): T {
    if (!this.cache.has(key)) {
      if (this.cache.size > 512) this.cache.clear();
      this.cache.set(key, make());
    }
    return this.cache.get(key) as T;
  }

  /** The events of a map on a content version, with their pages (highest first). */
  private eventsOfMap(snapshot: ContentSnapshot, mapId: number): LiveEvent[] {
    return this.cached(`m:${snapshot.versionId}:${mapId}`, () => {
      const pages = new Map<number, PageRow[]>();
      for (const p of snapshot.all(eventPages).values()) {
        pages.set(p.event, [...(pages.get(p.event) ?? []), p]);
      }
      return [...snapshot.all(mapEvents).values()]
        .filter((e) => e.map === mapId)
        .sort((a, b) => a.id - b.id)
        .map((row) => ({
          row,
          pages: (pages.get(row.id) ?? []).sort((a, b) => b.page - a.page || b.id - a.id),
          snapshot,
        }));
    });
  }

  /** Puts a space's events there that are not yet (and makes again those of another version). */
  private spawnMissing(inst: MapInstance): void {
    const version = inst.snapshot.versionId;
    const have = new Set<number>();
    for (const e of inst.space.world.query(this.events)) {
      const ev = inst.space.world.get(e, this.events)!;
      if (ev.version !== version) this.despawn(e);
      else have.add(ev.live.row.id);
    }
    for (const live of this.eventsOfMap(inst.snapshot, inst.mapId)) {
      if (have.has(live.row.id)) continue;
      const entity = this.world().spawn(inst.space.id, { x: live.row.x, y: live.row.y });
      inst.space.world.add(entity, this.events, {
        live,
        version,
        touch: live.pages.some((p) => p.trigger === 'touch'),
        auto: live.pages.some((p) => p.trigger === 'autorun' || p.trigger === 'parallel'),
      });
      this.realms.set(inst.space.id, inst.copy);
    }
  }

  /** Takes an event off its map; its map runs end on the next tick. */
  despawn(entity: EntityId): void {
    for (const set of this.touching.values()) set.delete(entity);
    this.world().remove(entity);
  }

  /**
   * A new content version is active: field maps nobody is on lose their events, so they can
   * switch to it (core-world drops a stale field only once it is empty, Review D18).
   */
  contentActivated(): void {
    const world = this.world();
    for (const inst of world.list()) {
      if (!inst.stale || inst.space.world.query(world.characters).length > 0) continue;
      for (const e of inst.space.world.query(this.events)) this.despawn(e);
    }
    this.cache.clear();
    this.refresh();
  }

  /** A space closed: its runs end, its looks go, and a test play's values with its last space. */
  spaceClosed(spaceId: string): void {
    for (const run of this.interpreter.list()) {
      if (run.spaceId === spaceId) this.interpreter.end(run, 'gone');
    }
    for (const key of this.overrides.keys()) {
      if (key.startsWith(`${spaceId}|`)) this.overrides.delete(key);
    }
    const realm = this.realms.get(spaceId);
    this.realms.delete(spaceId);
    if (realm && ![...this.realms.values()].includes(realm)) this.state.dropCopy(realm);
  }

  // ---------------------------------------------------------------- ticks

  /**
   * The main tick of a map space: with no player on it nothing happens (a stale map loses its
   * events so it can switch); else missing events are put there, and autorun and parallel
   * pages start their runs.
   */
  step(tick: TickInfo, space: Space): void {
    const world = this.world();
    const inst = world.instance(space.id);
    if (!inst) return;
    const players = space.world.query(world.characters);
    if (players.length === 0) {
      if (inst.stale) for (const e of space.world.query(this.events)) this.despawn(e);
      return;
    }
    if (tick.tick % SPAWN_EVERY === 0) this.spawnMissing(inst);
    if (tick.tick % AUTO_EVERY === 0) this.startAuto(space, players);
  }

  /** Starts the autorun and parallel pages that are active and not running. */
  private startAuto(space: Space, players: EntityId[]): void {
    const world = this.world();
    const realm = this.realmOf(space.id);
    for (const entity of space.world.query(this.events)) {
      const ev = space.world.get(entity, this.events)!;
      if (!ev.auto) continue;
      const { row } = ev.live;
      const mapKey = `map:${space.id}:${row.id}`;
      if (!this.interpreter.byKey(mapKey)) {
        const page = this.pages.active(ev.live, this.mapViewer(space.id));
        if (page && isAuto(page) && page.runs_for === 'map' && page.commands.length > 0) {
          this.begin(page, ev.live, entity, {
            key: mapKey,
            characterId: null,
            entity: null,
            spaceId: space.id,
            realm,
            foreground: false,
            trigger: page.trigger,
          });
        }
      }
      for (const player of players) {
        const characterId = space.world.get(player, world.characters)!;
        if (!this.state.loaded(characterId) || !this.online.has(characterId)) continue;
        const viewer = { characterId, entity: player, spaceId: space.id, realm };
        const page = this.pages.active(ev.live, viewer);
        if (!page || !isAuto(page) || page.runs_for !== 'player' || page.commands.length === 0) {
          continue;
        }
        // An autorun holds the player's other events; a parallel page runs beside them.
        const foreground = page.trigger === 'autorun';
        const key = foreground ? `fg:${characterId}` : `par:${characterId}:${row.id}`;
        if (this.interpreter.byKey(key) || this.dead(player)) continue;
        this.begin(page, ev.live, entity, {
          key,
          characterId,
          entity: player,
          spaceId: space.id,
          realm,
          foreground,
          trigger: page.trigger,
        });
      }
    }
  }

  private begin(
    page: PageRow,
    live: LiveEvent,
    eventEntity: EntityId | null,
    run: Pick<
      RunSpec,
      'key' | 'characterId' | 'entity' | 'spaceId' | 'realm' | 'foreground' | 'trigger'
    > & { npc?: EntityId },
  ): Run {
    return this.interpreter.start({
      ...run,
      npc: run.npc ?? null,
      eventId: live.row.id,
      eventEntity,
      pageId: page.id,
      selfScope: live.row.self_scope,
      commands: page.commands,
      source: `event ${live.row.id} page ${page.page}`,
    });
  }

  /**
   * Touches (a tick system after movement): a player who steps into an event's square, or
   * against it when it is solid for them, starts its touch page once per entry.
   */
  checkTouches(): void {
    const world = this.world();
    const movement = this.movement();
    for (const inst of world.list()) {
      const space = inst.space;
      const touchable = space.world.query(this.events).filter((e) => {
        return space.world.get(e, this.events)!.touch;
      });
      if (touchable.length === 0) continue;
      for (const player of space.world.query(world.characters)) {
        const characterId = space.world.get(player, world.characters)!;
        const at = world.position(player);
        if (!at) continue;
        const radius = movement.mover(player)?.radius ?? 8;
        let inside = this.touching.get(characterId);
        for (const entity of touchable) {
          const ev = space.world.get(entity, this.events)!;
          const p = world.position(entity)!;
          const page = this.cachedPage(characterId, entity, ev.live, {
            characterId,
            entity: player,
            spaceId: space.id,
            realm: inst.copy,
          });
          const reach =
            ev.live.row.size / 2 +
            (this.solidFor(page, characterId, ev, space.id) ? radius + 2 : 0);
          const touches = Math.abs(at.x - p.x) <= reach && Math.abs(at.y - p.y) <= reach;
          if (!touches) {
            inside?.delete(entity);
            continue;
          }
          if (inside?.has(entity)) continue;
          if (!inside) this.touching.set(characterId, (inside = new Set()));
          inside.add(entity);
          this.touched(characterId, player, entity, ev, space.id, inst.copy);
        }
      }
    }
  }

  private touched(
    characterId: number,
    player: EntityId,
    entity: EntityId,
    ev: EventEntity,
    spaceId: string,
    realm: Realm,
  ): void {
    if (!this.state.loaded(characterId) || !this.online.has(characterId)) return;
    const page = this.pages.active(ev.live, { characterId, entity: player, spaceId, realm });
    if (!page || page.trigger !== 'touch' || page.commands.length === 0) return;
    const key = `fg:${characterId}`;
    if (this.interpreter.byKey(key) || this.dead(player)) return;
    this.begin(page, ev.live, entity, {
      key,
      characterId,
      entity: player,
      spaceId,
      realm,
      foreground: true,
      trigger: 'touch',
    });
  }

  // ---------------------------------------------------------------- the action key

  /** The connection of a character in the world, with its entity and map space now. */
  private who(characterId: number): Who | undefined {
    const id = this.online.get(characterId);
    const conn = id === undefined ? undefined : this.ctx.connections.get(id);
    const entity = conn?.view?.entity;
    if (!conn || entity === undefined) return undefined;
    const space = this.world().spaceOf(entity);
    if (!space || space.world.get(entity, this.world().characters) !== characterId)
      return undefined;
    return { conn, entity, spaceId: space.id, realm: this.realmOf(space.id) };
  }

  private dead(entity: EntityId): boolean {
    return this.ctx.conditions.has(DEAD.condition) && this.ctx.conditions.evaluate(DEAD, entity);
  }

  /** How far a player stands from an event's square (0 inside it). */
  private gap(player: EntityId, entity: EntityId, size: number): number {
    const world = this.world();
    const a = world.position(player);
    const b = world.position(entity);
    if (!a || !b) return Infinity;
    const dx = Math.max(0, Math.abs(a.x - b.x) - size / 2);
    const dy = Math.max(0, Math.abs(a.y - b.y) - size / 2);
    return Math.hypot(dx, dy);
  }

  /** How far outside its square a page answers the action key. */
  rangeOf(page: PageRow | undefined): number {
    return page && page.range > 0 ? page.range : this.settings().actRange;
  }

  /**
   * A player uses an event (the action key, a click or a tap): it must be on the player's map,
   * its active page for this player must answer the action key, the player within its range
   * and alive, with no other event running for them. The page's commands then run.
   */
  act(characterId: number, entity: EntityId): ActResult {
    const w = this.who(characterId);
    if (!w) return { ok: false, error: 'not_here' };
    const refuse = (error: EventError): ActResult => {
      w.conn.send(refusedMessage, { entity, messageKey: `events.error.${error}`, text: '' });
      return { ok: false, error };
    };
    const l = this.liveOf(entity);
    if (!l || l.space.id !== w.spaceId) return refuse('not_here');
    if (!this.state.loaded(characterId)) return refuse('busy');
    const viewer = { characterId, entity: w.entity, spaceId: w.spaceId, realm: w.realm };
    const page = this.pages.active(l.e.live, viewer);
    if (!page || page.trigger !== 'action') return refuse('not_here');
    if (this.dead(w.entity)) return refuse('dead');
    if (this.gap(w.entity, entity, l.e.live.row.size) > this.rangeOf(page)) {
      return refuse('too_far');
    }
    const key = `fg:${characterId}`;
    if (this.interpreter.byKey(key)) return refuse('busy');
    // A page with nothing to do (an open chest) answers with nothing.
    if (page.commands.length === 0) return { ok: true };
    const run = this.begin(page, l.e.live, entity, {
      key,
      characterId,
      entity: w.entity,
      spaceId: w.spaceId,
      realm: w.realm,
      foreground: true,
      trigger: 'action',
    });
    return { ok: true, run };
  }

  /**
   * An NPC that names an event was spoken to (Review D44: npcs' optional dependency): the
   * map event's active page for the player runs, whatever its trigger, or the common event.
   * False when there is nothing to run (no page active, no commands) or the player is busy
   * with another event: npcs shows its greeting instead.
   */
  runForNpc(
    characterId: number,
    link: { event: number | null; common: number | null },
    npc: EntityId,
  ): boolean {
    const w = this.who(characterId);
    if (!w || !this.state.loaded(characterId)) return false;
    const key = `fg:${characterId}`;
    if (this.interpreter.byKey(key)) return false;
    const base = {
      key,
      characterId,
      entity: w.entity,
      spaceId: w.spaceId,
      realm: w.realm,
      foreground: true,
      trigger: 'npc' as const,
      npc,
    };
    if (link.event !== null) {
      const entity = this.entityOf(w.spaceId, link.event);
      const l = entity === undefined ? undefined : this.liveOf(entity);
      if (!l || entity === undefined) return false;
      const viewer = { characterId, entity: w.entity, spaceId: w.spaceId, realm: w.realm };
      const page = this.pages.active(l.e.live, viewer);
      if (!page || page.commands.length === 0) return false;
      this.begin(page, l.e.live, entity, base);
      return true;
    }
    if (link.common !== null) {
      return this.runCommon(characterId, link.common, npc) !== undefined;
    }
    return false;
  }

  /** Runs a common event for a character in the world (an NPC; B6.9's calls and switches). */
  runCommon(characterId: number, id: number, npc: EntityId | null = null): Run | undefined {
    const w = this.who(characterId);
    if (!w || !this.state.loaded(characterId)) return undefined;
    const key = `fg:${characterId}`;
    if (this.interpreter.byKey(key)) return undefined;
    const snapshot = this.world().instance(w.spaceId)?.snapshot ?? this.ctx.content.snapshot();
    const common = snapshot.get(commonEvents, id);
    if (!common || common.commands.length === 0) return undefined;
    return this.interpreter.start({
      key,
      characterId,
      entity: w.entity,
      spaceId: w.spaceId,
      realm: w.realm,
      eventId: null,
      eventEntity: null,
      pageId: null,
      selfScope: 'player',
      trigger: 'npc',
      foreground: true,
      npc,
      commands: common.commands,
      source: `common event ${id}`,
    });
  }

  // ---------------------------------------------------------------- runs

  /** Why a run cannot go on now, or null (asked before each of its ticks). */
  private check(run: Run): EndReason | null {
    const world = this.world();
    if (!world.instance(run.spaceId)) return 'gone';
    if (run.characterId === null) {
      // A map run lasts while its event stands on the map.
      const at = run.eventEntity === null ? undefined : this.eventOf(run.eventEntity);
      return at?.spaceId === run.spaceId ? null : 'gone';
    }
    if (!this.online.has(run.characterId) || run.entity === null) return 'left';
    const space = world.spaceOf(run.entity);
    if (space?.id !== run.spaceId) return 'left';
    if (space.world.get(run.entity, world.characters) !== run.characterId) return 'left';
    if (this.dead(run.entity)) return 'dead';
    return null;
  }

  private ended(run: Run, reason: EndReason, text: string): void {
    if (run.characterId === null) return;
    const w = this.who(run.characterId);
    if (!w) return;
    // The dialogue box of a run that ends closes with it, however it ended.
    if (run.dialog) w.conn.send(dialogCloseMessage, { run: run.id });
    if (reason !== 'failed') return;
    w.conn.send(refusedMessage, {
      entity: run.eventEntity ?? 0,
      messageKey: 'events.error.failed',
      text,
    });
  }

  /** A screen effect for a run's player (`events.screen`). */
  screen(run: Readonly<Run>, message: ScreenMessage): void {
    const w = run.characterId === null ? undefined : this.who(run.characterId);
    if (!w) throw new CommandFailure('there is no player to show this to');
    w.conn.send(screenMessage, message);
  }

  /** Shows a run's player a message (B6.9's message commands). */
  dialog(run: Readonly<Run>, message: Omit<EventDialog, 'run'>): void {
    const w = run.characterId === null ? undefined : this.who(run.characterId);
    if (!w) throw new CommandFailure('there is no player to show this to');
    w.conn.send(dialogMessage, { run: run.id, ...message });
  }

  /** The runs going, for one character or all. */
  runs(characterId?: number): Run[] {
    return this.interpreter
      .list()
      .filter((r) => characterId === undefined || r.characterId === characterId);
  }

  /** The player's answer to the run waiting for it (`events.answer`). */
  answer(characterId: number, runId: number, answer: number): boolean {
    return this.interpreter.answer(characterId, runId, answer);
  }

  // ---------------------------------------------------------------- looks (`events.look`)

  private overrideKey(spaceId: string, characterId: number | null, eventId: number): string {
    return `${spaceId}|${characterId ?? 'map'}|${eventId}`;
  }

  /** A run changes its event's look (and whether it blocks) for its player, or the map. */
  setLook(run: Readonly<Run>, look: string, solid: boolean | null, forMap: boolean): void {
    if (run.eventId === null) throw new Error('a common event has no look');
    const owner = forMap ? null : run.characterId;
    this.overrides.set(this.overrideKey(run.spaceId, owner, run.eventId), {
      look,
      solid,
      pageId: run.pageId,
    });
    this.refresh(owner ?? undefined);
  }

  private overrideFor(
    spaceId: string,
    characterId: number | null,
    eventId: number,
    page: PageRow | null | undefined,
  ): LookOverride | undefined {
    const own = this.overrides.get(this.overrideKey(spaceId, characterId, eventId));
    const map = this.overrides.get(this.overrideKey(spaceId, null, eventId));
    const o = own ?? map;
    return o && page && o.pageId === page.id ? o : undefined;
  }

  // ---------------------------------------------------------------- what players see

  /** A character's active page of an event as last worked out (worked out when unknown). */
  private cachedPage(
    characterId: number,
    entity: EntityId,
    live: LiveEvent,
    viewer: Viewer,
  ): PageRow | null {
    let mine = this.seen.get(characterId);
    if (!mine) this.seen.set(characterId, (mine = new Map()));
    let page = mine.get(entity);
    if (page === undefined) {
      page = this.pages.active(live, viewer) ?? null;
      mine.set(entity, page);
    }
    return page;
  }

  private solidFor(
    page: PageRow | null,
    characterId: number,
    ev: EventEntity,
    spaceId: string,
  ): boolean {
    if (!page) return false;
    const o = this.overrideFor(spaceId, characterId, ev.live.row.id, page);
    return o?.solid ?? page.solid;
  }

  /** The art of an object look, from the event's content version (cached). */
  private artOf(look: string, snapshot: ContentSnapshot): ObjectArt | undefined {
    return this.cached(`a:${snapshot.versionId}:${look}`, () => {
      const parsed = parseLook(look);
      if ('error' in parsed || parsed.look.kind !== 'object') return undefined;
      const { set: key, object } = parsed.look;
      const set = snapshot.get(objectSets, key);
      const o = set?.objects.find((x) => x.id === object);
      if (!set || !o) return undefined;
      return {
        key: `${key}/${object}`,
        url: this.ctx.assets.url(set.image, set.image_mime),
        width: set.width,
        height: set.height,
        sprite: o.sprite,
        foot: o.foot,
        shadow: o.shadow ?? undefined,
      };
    });
  }

  /**
   * What one player is told of an event (`events.info`), worked out again when `fresh` (else
   * from the active page last worked out).
   */
  infoFor(
    characterId: number,
    viewer: Viewer,
    entity: EntityId,
    fresh: boolean,
  ): EventInfo | undefined {
    const l = this.liveOf(entity);
    if (!l) return undefined;
    const { live } = l.e;
    let page: PageRow | null;
    if (fresh) {
      page = this.pages.active(live, viewer) ?? null;
      let mine = this.seen.get(characterId);
      if (!mine) this.seen.set(characterId, (mine = new Map()));
      mine.set(entity, page);
    } else page = this.cachedPage(characterId, entity, live, viewer);
    const o = this.overrideFor(l.space.id, characterId, live.row.id, page);
    const look = page ? (o?.look ?? page.look) : '';
    const art = this.artOf(look, live.snapshot);
    return {
      entity,
      event: live.row.id,
      name: live.row.name,
      size: live.row.size,
      page: page?.page ?? 0,
      look,
      art,
      solid: page ? (o?.solid ?? page.solid) : false,
      priority: PRIORITIES.indexOf(page?.priority ?? 'same'),
      // A page with nothing to run answers no key (an open chest): the client offers nothing.
      trigger: TRIGGERS.indexOf(page && page.commands.length > 0 ? page.trigger : 'none'),
      range: this.rangeOf(page ?? undefined),
    };
  }

  /** The viewer a connection is (for `events.info`), once its character's values are in. */
  viewerFor(conn: Connection): (Viewer & { characterId: number }) | undefined {
    const characterId = conn.session.characterId;
    const entity = conn.view?.entity;
    if (characterId === null || entity === undefined || !this.state.loaded(characterId)) {
      return undefined;
    }
    const space = this.world().spaceOf(entity);
    if (!space) return undefined;
    return { characterId, entity, spaceId: space.id, realm: this.realmOf(space.id) };
  }

  /** Whether `tick` is one on which every player's pages are worked out again. */
  sightTick(tick: TickInfo): boolean {
    return tick.tick % SIGHT_EVERY === 0;
  }

  // ---------------------------------------------------------------- blocking

  /**
   * movement's blocker (B6.8): the events solid for this player, as squares. One the player
   * stands in already does not block, so a page that turns solid around them never traps them.
   */
  readonly blocker = (entity: EntityId, spaceId: string): readonly Obstacle[] | undefined => {
    const world = this.world();
    const space = world.instance(spaceId)?.space;
    if (!space) return undefined;
    const characterId = space.world.get(entity, world.characters);
    if (characterId === undefined) return undefined;
    const list = space.world.query(this.events);
    if (list.length === 0) return undefined;
    const at = world.position(entity);
    const radius = this.movement().mover(entity)?.radius ?? 8;
    const viewer = { characterId, entity, spaceId, realm: this.realmOf(spaceId) };
    let out: Obstacle[] | undefined;
    for (const e of list) {
      const ev = space.world.get(e, this.events)!;
      const page = this.cachedPage(characterId, e, ev.live, viewer);
      if (!this.solidFor(page, characterId, ev, spaceId)) continue;
      const p = world.position(e)!;
      const half = ev.live.row.size / 2;
      const o: Obstacle = {
        x: p.x,
        y: p.y,
        shape: { kind: 'aabb', x: -half, y: -half, w: 2 * half, h: 2 * half },
      };
      if (at && circleHitsObstacle(at.x, at.y, radius, o)) continue;
      (out ??= []).push(o);
    }
    return out;
  };

  // ---------------------------------------------------------------- comings and goings

  /**
   * A character entered the world: its values load, then its events show. A resumed
   * connection (sessions kept the character in the world) keeps the values in memory: they
   * are as new as the table or newer, and a read would race the writes made meanwhile.
   */
  entered(characterId: number, connectionId: string, resumed = false): Promise<void> {
    this.online.set(characterId, connectionId);
    this.seen.delete(characterId);
    if (resumed && this.state.loaded(characterId)) {
      this.refresh(characterId);
      return Promise.resolve();
    }
    return this.state.load(characterId);
  }

  /** A character left the world: its runs end (next tick), its values leave memory. */
  left(characterId: number): void {
    this.online.delete(characterId);
    this.touching.delete(characterId);
    this.seen.delete(characterId);
    for (const key of this.overrides.keys()) {
      if (key.split('|')[1] === String(characterId)) this.overrides.delete(key);
    }
    this.state.unload(characterId);
  }

  /** A character changed maps: what it touched and saw there goes. */
  moved(characterId: number): void {
    this.touching.delete(characterId);
    this.seen.delete(characterId);
  }

  /** A connection closed: its character's runs end, though sessions may keep it a while. */
  dropped(connectionId: string): void {
    for (const [characterId, id] of this.online) {
      if (id === connectionId) this.online.delete(characterId);
    }
  }
}

function isAuto(page: PageRow): boolean {
  return page.trigger === 'autorun' || page.trigger === 'parallel';
}
