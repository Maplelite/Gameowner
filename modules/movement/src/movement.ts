import {
  floorAt,
  moveCircle,
  newBody,
  ontoLane,
  stepPlatformer,
  starterPlatformerMap,
  type ComponentType,
  type Connection,
  type EntityId,
  type MapGrid,
  type ModuleContext,
  type Obstacle,
  type PlatformerBody,
  type PlatformerInput,
  type PlatformerMap,
  type PlatformerSettings,
  type Space,
  type TickInfo,
} from '@mmorpg/sdk';
import type { Position, WorldApi } from '@mmorpg/module-core-world';
import type { MoveCommand } from './messages.js';
import type { MovementSettings } from './settings.js';

/** A moving entity: speed, size, queued input and what the client was last told. */
export interface Mover {
  /** Pixels per second. */
  speed: number;
  radius: number;
  facing: number;
  actions: number;
  /** The last input sequence applied, acked to the client (B3.9). */
  seq: number;
  queue: MoveCommand[];
  /** Input time the client may still spend; it grows with real time (the speed check). */
  creditMs: number;
  creditAt: number;
  /** Bumped by teleports so the client drops its prediction. */
  teleports: number;
  /** Server time of the last input batch: the idle timeout reads it. */
  lastInputAt: number;
  /**
   * Commands applied that walked (a vector, not held still); a resent command is applied
   * once. targeting tells the player's own walking from a push or a teleport (B5.5).
   */
  walks: number;
  /** The platformer's simulated state: position, velocity, ground, rope and drop. */
  body: PlatformerBody;
}

interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Conditions that hold a mover still (its input is dropped), asked when their module is on:
 * a stun or root, a hit's flinch, and death until the player wakes up (B5.9).
 */
const HOLDS = [
  { condition: 'status-effects.blocked', params: { action: 'move' } },
  { condition: 'combat.flinching', params: {} },
  { condition: 'combat.dead', params: {} },
];

/** Whether a space's map blocks cliffs: set by the module when p2d is enabled. */
export type CliffRule = () => boolean;

/**
 * Collision shapes that depend on who moves (B6.8: an event's solid page, which differs
 * per player). Asked for each step of an entity; undefined or empty adds nothing.
 */
export type Blocker = (entity: EntityId, spaceId: string) => readonly Obstacle[] | undefined;

/** What a hot reload hands to the new version. */
export interface MovementState {
  controlled: Map<string, EntityId>;
  obstacles: Map<string, Obstacle[]>;
  blockers: Set<Blocker>;
}

/**
 * Server movement (design 2.6, 3.2): clients send input, the server moves their entity
 * at its own speed with collision, cliffs and ramps, refuses input time beyond what really
 * passed (a speed hack), and keeps 250 ms of positions for lag compensation.
 */
export class MovementService {
  readonly movers: ComponentType<Mover>;
  readonly history: ComponentType<Sample[]>;
  private controlled = new Map<string, EntityId>();
  private obstacles = new Map<string, Obstacle[]>();
  /** Modules' per-entity collision (events' solid pages); see `addBlocker`. */
  private blockers = new Set<Blocker>();
  private latest = 0;
  cliffs: CliffRule = () => false;
  /** The footholds each map space runs on, and the ones content supplied for it. */
  private readonly platformerMaps = new Map<string, PlatformerMap>();
  /** What each cached map was made from: the map's own level object, or none at all. */
  private readonly platformerFrom = new Map<string, PlatformerMap | null>();
  /** Levels set here (a test play, the editor's Play from here): they win over the map's own. */
  private readonly platformerSet = new Set<string>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => MovementSettings,
    private readonly now: () => number = Date.now,
  ) {
    this.movers = ctx.ecs.defineComponent<Mover>('movement.mover');
    this.history = ctx.ecs.defineComponent<Sample[]>('movement.history');
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private located(entity: EntityId): { space: Space; position: Position; grid: MapGrid } {
    const world = this.world();
    const space = world.spaceOf(entity);
    const position = space && world.position(entity);
    if (!space || !position) throw new Error(`entity ${entity} is not on a map`);
    return { space, position, grid: world.instance(space.id)!.grid };
  }

  /**
   * Makes an entity on a map movable. `lastInputAt` carries the idle time over when the
   * entity is a character coming back after a drop (B3.10b); otherwise it starts now.
   */
  makeMover(
    entity: EntityId,
    options: { speed?: number; radius?: number; lastInputAt?: number } = {},
  ): void {
    const { space, position } = this.located(entity);
    const s = this.settings();
    // A body lives in the lane. Spawned with a top-down map's coordinates (any depth, its
    // feet at the tile's height) it lands in the walkway, on its floor, not under it.
    const map = s.mode === 'platformer' ? this.platformerMap(space.id) : undefined;
    const at = map ? ontoLane(map, position.x, position.y, position.z) : position;
    if (map && (at.y !== position.y || at.z !== position.z)) {
      this.world().moveTo(entity, space.id, { x: position.x, y: at.y, z: at.z });
    }
    space.world.add(entity, this.movers, {
      speed: options.speed ?? s.baseSpeed,
      radius: options.radius ?? s.radius,
      facing: 2,
      actions: 0,
      seq: 0,
      queue: [],
      creditMs: s.slackMs,
      creditAt: this.now(),
      teleports: 0,
      lastInputAt: options.lastInputAt ?? this.now(),
      walks: 0,
      body: newBody(position.x, at.z),
    });
    space.world.add(entity, this.history, []);
  }

  mover(entity: EntityId): Mover | undefined {
    return this.world().spaceOf(entity)?.world.get(entity, this.movers);
  }

  /**
   * The footholds a map space runs on. Content supplies a map's own; until a map has any
   * (the map editor paints them), the starter level keeps the space standable.
   */
  platformerMap(spaceId: string): PlatformerMap {
    // A level set here wins; then the map's own lane when it has one painted; then the
    // starter level until the map is painted.
    if (this.platformerSet.has(spaceId)) return this.platformerMaps.get(spaceId)!;
    const own = this.world().level(spaceId);
    const cached = this.platformerMaps.get(spaceId);
    if (cached && this.platformerFrom.get(spaceId) === own) return cached;
    const map = own ?? starterPlatformerMap();
    this.platformerMaps.set(spaceId, map);
    this.platformerFrom.set(spaceId, own);
    return map;
  }

  /** Sets a space's footholds (content, or the editor's Play from here). */
  setPlatformerMap(spaceId: string, map: PlatformerMap): void {
    this.platformerMaps.set(spaceId, map);
    this.platformerFrom.delete(spaceId);
    this.platformerSet.add(spaceId);
  }

  /** The physics a mover walks with: its own speed, the game's gravity and jump. */
  private physics(m: Mover): PlatformerSettings {
    const s = this.settings();
    return {
      gravity: s.gravity,
      walkSpeed: m.speed,
      jumpSpeed: s.jumpSpeed,
      maxFall: s.maxFall,
      climbSpeed: s.climbSpeed,
      grabRange: s.grabRange,
      footEpsilon: 0.5,
      dropClearance: s.dropClearance,
    };
  }

  /** Sets a mover's speed (characters' move_speed stat, slows and hastes). */
  setSpeed(entity: EntityId, speed: number): void {
    const m = this.mover(entity);
    if (!m) throw new Error(`entity ${entity} is not a mover`);
    m.speed = Math.max(0, speed);
  }

  /** Turns a mover (0 up, 1 left, 2 down, 3 right): monsters, which mobs walks (B5.6). */
  setFacing(entity: EntityId, facing: number): void {
    const m = this.mover(entity);
    if (m) m.facing = facing;
  }

  /** Input from this connection moves this entity (the session layer binds them). */
  attach(conn: Connection, entity: EntityId): void {
    this.controlled.set(conn.id, entity);
  }

  detach(connectionId: string): void {
    this.controlled.delete(connectionId);
  }

  controlledBy(connectionId: string): EntityId | undefined {
    return this.controlled.get(connectionId);
  }

  /** Every connection that controls an entity, with its entity. */
  controlledEntities(): IterableIterator<[string, EntityId]> {
    return this.controlled.entries();
  }

  /** Static collision shapes of a map space (map objects). */
  setObstacles(spaceId: string, obstacles: Obstacle[]): void {
    this.obstacles.set(spaceId, obstacles);
  }

  /** A map space's collision shapes, for steering that looks ahead (mobs, B5.6). */
  obstaclesOf(spaceId: string): readonly Obstacle[] {
    return this.obstacles.get(spaceId) ?? [];
  }

  /**
   * Adds shapes that block one entity and not another (B6.8: a door shut for a player
   * without its key). Every step of every mover asks each blocker, so it must be cheap.
   * Returns the function that removes it (call it from the module's stop).
   */
  addBlocker(blocker: Blocker): () => void {
    this.blockers.add(blocker);
    return () => void this.blockers.delete(blocker);
  }

  /** The shapes an entity collides with on a space: the map's, and the blockers' for it. */
  obstaclesFor(entity: EntityId, spaceId: string): readonly Obstacle[] | undefined {
    let out: readonly Obstacle[] | undefined = this.obstacles.get(spaceId);
    for (const blocker of this.blockers) {
      const extra = blocker(entity, spaceId);
      if (!extra || extra.length === 0) continue;
      out = out && out.length > 0 ? [...out, ...extra] : extra;
    }
    return out;
  }

  serialize(): MovementState {
    return { controlled: this.controlled, obstacles: this.obstacles, blockers: this.blockers };
  }

  /** Takes over the version before's connections, shapes and blockers (design 2.26.5). */
  takeOver(state: MovementState): void {
    this.controlled = state.controlled;
    this.obstacles = state.obstacles;
    this.blockers = state.blockers;
  }

  /**
   * Queues a client's input batch. Each command is checked: vectors longer than 1 are cut
   * to 1, frames longer than the limit are cut, and input time past what really passed
   * (plus slack for lag) is refused.
   *
   * Honest lag is never a violation (owner, 13 November 2026: a phone was disconnected for
   * "invalid network traffic" after less than a minute of play). A client resends every
   * command the server has not acked, so on a slow link or a 120 Hz screen a message holds
   * more than maxCommands commands, most of them repeats; and after a network stall its
   * messages arrive together, holding more input time than the server's credit allows.
   * So: repeats never count; refused input is dropped without a violation when the message
   * comes after a pause (a catch-up) or the refused time is under one frame's limit (jitter);
   * a client that keeps claiming more time than passes, message after message, still gets a
   * violation per message and is closed. At most one violation of each kind per message.
   */
  receive(conn: Connection, batch: readonly MoveCommand[]): void {
    const entity = this.controlled.get(conn.id);
    const m = entity === undefined ? undefined : this.mover(entity);
    if (!m) return;
    const s = this.settings();
    const now = this.now();
    const gap = now - m.creditAt;
    const catchUp = gap >= s.slackMs;
    // Only commands the server does not have yet are new input; the rest are resent repeats.
    // A refused command moves m.seq past the queue's last one: it is not new either.
    const applied = Math.max(m.queue.at(-1)?.seq ?? 0, m.seq);
    let fresh = batch.filter((c) => c.seq > applied);
    if (fresh.length > s.maxCommands) {
      // No honest client makes four messages' worth of new frames between two messages.
      if (!catchUp && fresh.length > s.maxCommands * 4) {
        conn.reportViolation('movement: too many commands');
      }
      fresh = fresh.slice(-s.maxCommands);
    }
    m.creditMs = Math.min(s.slackMs + s.maxInputMs, m.creditMs + gap);
    m.creditAt = now;
    if (fresh.some((c) => c.moveX !== 0 || c.moveY !== 0 || c.actions !== 0)) m.lastInputAt = now;
    let refusedMs = 0;
    let invalid = false;
    for (const cmd of fresh) {
      if (cmd.seq <= Math.max(m.queue.at(-1)?.seq ?? 0, m.seq)) continue; // out of order or repeated
      if (!Number.isFinite(cmd.moveX) || !Number.isFinite(cmd.moveY) || cmd.facing > 3) {
        invalid = true;
        continue;
      }
      const dtMs = Math.min(cmd.dtMs, s.maxInputMs);
      if (dtMs > m.creditMs) {
        // More input time than real time: a speed hack, a client far ahead, or a catch-up.
        refusedMs += dtMs;
        m.seq = Math.max(m.seq, cmd.seq);
        continue;
      }
      m.creditMs -= dtMs;
      const len = Math.hypot(cmd.moveX, cmd.moveY);
      const scale = len > 1 ? 1 / len : 1;
      m.queue.push({ ...cmd, moveX: cmd.moveX * scale, moveY: cmd.moveY * scale, dtMs });
    }
    if (invalid) conn.reportViolation('movement: invalid input');
    if (refusedMs > 0) {
      this.ctx.log.debug('input refused: too fast', { entity, refusedMs, catchUp });
      if (!catchUp && refusedMs > s.maxInputMs) {
        conn.reportViolation('movement: input faster than real time');
      }
    }
  }

  /**
   * Applies queued input for every mover of a space (the simulate phase). `tickMs` is the
   * time this tick covers: input frames spend it, and the rest runs as no input at all, so a
   * jump keeps its arc and a fall keeps falling while the client sends nothing.
   */
  simulate(space: Space, tickMs = 0): void {
    const instance = this.world().instance(space.id);
    if (!instance) return;
    const s = this.settings();
    // Stuns and roots (status-effects), a hit's flinch (combat, B5.1c) and death (combat,
    // B5.9) hold an entity still; without those modules, nothing does.
    const holds = HOLDS.filter((h) => this.ctx.conditions.has(h.condition));
    const platformer = s.mode === 'platformer';
    const map = platformer ? this.platformerMap(space.id) : undefined;
    for (const entity of space.world.query(this.movers)) {
      const m = space.world.get(entity, this.movers)!;
      // Nothing queued (a monster, which mobs walks, or a player standing still): no input
      // to hold, so the hold conditions are not asked.
      const still =
        m.queue.length > 0 && holds.some((h) => this.ctx.conditions.evaluate(h, entity));
      let covered = 0;
      for (const cmd of m.queue.splice(0)) {
        if (still) {
          // The input is used up and acked, so the client snaps back to where it stands.
          m.seq = Math.max(m.seq, cmd.seq);
          covered += cmd.dtMs;
          continue;
        }
        if (platformer && map) {
          this.stepBody(
            entity,
            space,
            m,
            { moveX: cmd.moveX, up: cmd.up !== 0, down: cmd.down !== 0, jump: cmd.jump !== 0 },
            cmd.dtMs,
            map,
          );
          m.actions = cmd.actions;
          if (cmd.moveX !== 0) {
            m.walks++;
            m.facing = cmd.moveX > 0 ? 3 : 1;
          }
        } else {
          if (cmd.moveX !== 0 || cmd.moveY !== 0) {
            const d = (m.speed * cmd.dtMs) / 1000;
            this.step(entity, cmd.moveX * d, cmd.moveY * d);
            m.walks++;
          }
          m.facing = cmd.facing;
          m.actions = cmd.actions;
        }
        covered += cmd.dtMs;
        // Never back past a refused command (receive moved m.seq past it): the ack would go
        // back and the client would resend input the server already refused.
        m.seq = Math.max(m.seq, cmd.seq);
      }
      // Gravity does not wait for input: the rest of the tick keeps a jump in the air and
      // lands a fall, so a client that sends nothing mid-air does not freeze there.
      if (platformer && map && tickMs - covered > 0.1) {
        this.stepBody(
          entity,
          space,
          m,
          { moveX: 0, up: false, down: false, jump: false },
          tickMs - covered,
          map,
        );
      }
    }
  }

  /**
   * One command through the platformer (gravity, jump, walls, ropes), with the result
   * written as the entity's position: x and z are its own now, not the ground's height.
   */
  private stepBody(
    entity: EntityId,
    space: Space,
    m: Mover,
    input: PlatformerInput,
    dtMs: number,
    map: PlatformerMap,
  ): void {
    const position = this.world().position(entity);
    if (!position) return;
    const next = stepPlatformer(
      map,
      // The position is authoritative for x (a teleport or a dash moves it); the body
      // carries the velocity, the ground and the rope.
      { ...m.body, x: position.x },
      input,
      dtMs,
      this.physics(m),
    );
    // The lane's floor is a wall to a body under it: a fall into nothing never takes a body
    // through the map, whatever put it there.
    const floor = floorAt(map, next.x);
    const body =
      floor !== null && next.z < floor ? { ...next, z: floor, vz: 0, grounded: true } : next;
    m.body = body;
    this.world().moveTo(entity, space.id, { x: body.x, y: position.y, z: body.z });
  }

  private step(
    entity: EntityId,
    dx: number,
    dy: number,
    radius?: number,
  ): { x: number; y: number; blocked: boolean } {
    const { space, position, grid } = this.located(entity);
    const m = space.world.get(entity, this.movers);
    const result = moveCircle(grid, position, dx, dy, {
      radius: m?.radius ?? radius ?? this.settings().radius,
      cliffs: this.cliffs(),
      obstacles: this.obstaclesFor(entity, space.id),
    });
    this.world().moveTo(entity, space.id, { x: result.x, y: result.y });
    return result;
  }

  /**
   * Walks an entity along the lane through the platformer, as a body walks: a wall or the
   * map's edge stops it, and gravity keeps it on the footholds (monsters walk with this, so
   * they stand on the same ledges a player does). Returns where it got to; `blocked` when it
   * went less than half the way asked. Walking is along x only: the lane's depth is not a
   * direction a body moves in.
   */
  walk(entity: EntityId, dx: number): { x: number; y: number; blocked: boolean } {
    const space = this.world().spaceOf(entity);
    const m = space?.world.get(entity, this.movers);
    const position = this.world().position(entity);
    if (!space || !m || !position || dx === 0) {
      return { x: position?.x ?? 0, y: position?.y ?? 0, blocked: false };
    }
    const map = this.platformerMap(space.id);
    const input = { moveX: Math.sign(dx), up: false, down: false, jump: false };
    const settings = this.physics(m);
    // Walking time for that distance, in slices: the platformer takes at most 250 ms a
    // call (a frame's worth), and a walk may be longer than that.
    let left = (Math.abs(dx) / Math.max(1, m.speed)) * 1000;
    let next = { ...m.body, x: position.x };
    do {
      next = stepPlatformer(map, next, input, Math.min(left, 250), settings);
      left -= 250;
    } while (left > 0);
    // Walking never sinks a body under the lane's floor either.
    const floor = floorAt(map, next.x);
    const body =
      floor !== null && next.z < floor ? { ...next, z: floor, vz: 0, grounded: true } : next;
    m.body = body;
    this.world().moveTo(entity, space.id, { x: body.x, y: position.y, z: body.z });
    return {
      x: next.x,
      y: position.y,
      blocked: Math.abs(next.x - position.x) < Math.abs(dx) * 0.5,
    };
  }

  /**
   * Moves an entity by an offset with collision (dashes, knockback): it stops at walls and
   * cliffs and slides along them. `radius` sizes an entity that is not a mover (a mover
   * uses its own); `radius` in the settings when neither is given.
   */
  tryMove(
    entity: EntityId,
    dx: number,
    dy: number,
    radius?: number,
  ): { x: number; y: number; blocked: boolean } {
    return this.step(entity, dx, dy, radius);
  }

  /**
   * The entity arrived on another map (a portal, a warp): what it was walking is dropped and
   * the client told to drop its prediction, as for a teleport.
   */
  arrived(entity: EntityId): void {
    const space = this.world().spaceOf(entity);
    const m = space?.world.get(entity, this.movers);
    if (!space || !m) return;
    m.queue.length = 0;
    m.teleports++;
    const p = this.world().position(entity);
    if (p) m.body = newBody(p.x, p.z);
    space.world.add(entity, this.history, []);
  }

  /** Puts an entity somewhere with no path (warps): clears its queue and history. */
  teleport(entity: EntityId, x: number, y: number): void {
    const { space } = this.located(entity);
    const map = this.settings().mode === 'platformer' ? this.platformerMap(space.id) : undefined;
    // A warp goes to a place in the lane too: its depth inside the walkway, its feet on
    // the floor there.
    const at = map ? ontoLane(map, x, y, 0) : { y, z: 0 };
    this.world().moveTo(entity, space.id, map ? { x, y: at.y, z: at.z } : { x, y });
    const m = space.world.get(entity, this.movers);
    if (m) {
      m.queue.length = 0;
      m.teleports++;
      const p = this.world().position(entity);
      if (p) m.body = newBody(p.x, p.z);
    }
    space.world.add(entity, this.history, []);
  }

  /**
   * Takes an entity to the nearest town (B6.3: the return scroll; owner, town-travel): the
   * spawn point of its map's return map (core-world's `returnPoint`, in the same copy of the
   * world during a test play), or its own map's spawn point when it is a town. Another map
   * is a map change (sessions and the client follow `map.changed`); the same map is a warp.
   * False when it is not on a map.
   */
  returnToTown(entity: EntityId): boolean {
    const world = this.world();
    const space = world.spaceOf(entity);
    if (!space) return false;
    const to = world.returnPoint(space.id, entity);
    if (to.spaceId === space.id) this.teleport(entity, to.x, to.y);
    else world.moveTo(entity, to.spaceId, { x: to.x, y: to.y });
    return true;
  }

  /** Records every mover's position (the post-simulate phase). */
  record(tick: TickInfo, space: Space): void {
    this.latest = tick.time;
    const keep = this.settings().historyMs;
    for (const entity of space.world.query(this.history)) {
      const p = this.world().position(entity);
      if (!p) continue;
      const h = space.world.get(entity, this.history)!;
      h.push({ t: tick.time, x: p.x, y: p.y, z: p.z });
      // Keep one sample older than the window, so a rewind to its edge can interpolate.
      while (h.length > 2 && h[1]!.t < tick.time - keep) h.shift();
    }
  }

  /**
   * Where an entity was `ms` ago (design 2.6: lag compensation up to the history length),
   * interpolated between ticks. Combat calls this and never keeps history itself.
   */
  rewind(entity: EntityId, ms: number): Position | undefined {
    const space = this.world().spaceOf(entity);
    const now = this.world().position(entity);
    if (!space || !now) return undefined;
    const h = space.world.get(entity, this.history) ?? [];
    if (h.length === 0) return { ...now };
    const t = this.latest - Math.min(Math.max(0, ms), this.settings().historyMs);
    if (t >= h.at(-1)!.t) return { x: h.at(-1)!.x, y: h.at(-1)!.y, z: h.at(-1)!.z };
    if (t <= h[0]!.t) return { x: h[0]!.x, y: h[0]!.y, z: h[0]!.z };
    for (let i = h.length - 1; i > 0; i--) {
      const a = h[i - 1]!;
      const b = h[i]!;
      if (t >= a.t && t <= b.t) {
        const k = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
      }
    }
    return { ...now };
  }
}
