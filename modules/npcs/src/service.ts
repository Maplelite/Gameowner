import {
  circleBlocked,
  moveCircle,
  standardEvents,
  type ComponentType,
  type Connection,
  type ContentSnapshot,
  type EntityId,
  type ModuleContext,
  type Space,
  type TickInfo,
} from '@mmorpg/sdk';
import type { CombatApi } from '@mmorpg/module-combat';
import type { MapInstance, WorldApi } from '@mmorpg/module-core-world';
import type { EventsApi } from '@mmorpg/module-events';
import type { MovementApi } from '@mmorpg/module-movement';
import {
  FACINGS,
  MARKERS,
  npcDefs,
  placements,
  type Marker,
  type NpcDef,
  type PlacementRow,
} from './content.js';
import {
  closedMessage,
  dialogueMessage,
  refusedMessage,
  type NpcInfo,
  type RoleButton,
} from './messages.js';
import { Escorts, type EscortRun } from './escorts.js';
import { Fighting, type FighterRun, type Outlaws } from './fighting.js';
import { Markers, Roles, type NpcRef, type Viewer } from './roles.js';
import type { NpcsSettings } from './settings.js';
import type { NpcError } from './strings.js';
import { facingToward } from './walking.js';

interface Point {
  x: number;
  y: number;
}

/**
 * A live NPC (runtime only): an ECS component, so it moves with the entity when a map is
 * refreshed. Its definition and placement are those of the content version its map runs on.
 */
export interface Npc {
  def: NpcDef;
  placement: PlacementRow;
  /** Its spot: it wanders around it. */
  home: Point;
  /** Where it walks; null stands. */
  goal: Point | null;
  /** When it may walk again (server ms). */
  idleUntil: number;
  /** It stands facing the last player who spoke to it until then (server ms). */
  holdUntil: number;
  /** Characters speaking to it now: it stands while any is. */
  talkers: Set<number>;
  /** It turned to a player and has not turned back to its own facing yet. */
  turned: boolean;
  /** Time a walk made little way, in ms: past `BLOCKED_MS` the walk ends. */
  blockedMs: number;
  /** A path walk: the index of the point it walks to (or waits at), and its way (1 or -1). */
  pathIndex: number;
  pathDir: 1 | -1;
  /** A fighting NPC's state (a town guard, B7.1b); null for one that never fights. */
  fighter: FighterRun | null;
  /** Set while a player escorts it (B7.1b); null for any other NPC. */
  escort: EscortRun | null;
  /** When it next says a line over its head (server ms); 0 until its turn is first set. */
  sayAt: number;
  /** Which of its `say` lines comes next. */
  sayIndex: number;
}

/** A conversation: who speaks to which NPC, from where. */
export interface Talk {
  npc: EntityId;
  spaceId: string;
  /** The player's entity and connection. */
  entity: EntityId;
  connectionId: string;
}

/**
 * What a hot reload hands to the new version: the registries other modules filled, and the
 * conversations (the NPCs, which stay in the ECS, still stand for them).
 */
export interface NpcsState {
  roles: Roles;
  markers: Markers;
  talking: Map<number, Talk>;
  windows?: Map<number, RoleWindow>;
  outlaws?: Outlaws;
  parked?: Escorts['parked'];
}

/** A role's window a player opened at an NPC (storage): it closes when they walk away. */
export interface RoleWindow extends Talk {
  role: string;
}

/** A walk that makes little way for this long ends (a wall in the way). */
const BLOCKED_MS = 1000;
/** Close enough to a point it walks to, in pixels. */
const ARRIVED = 2;
/** Spawns are checked once in this many ticks. */
const SPAWN_EVERY = 4;
/** Conversations are checked once in this many ticks (the player walked away). */
const TALK_EVERY = 5;

export { facingToward };

export type TalkResult =
  { ok: true; buttons: RoleButton[] } | { ok: false; error: NpcError; npc?: EntityId };

/**
 * NPCs (design 2.12.2): puts each placement's NPC on its map while players are there,
 * walks it inside its area, turns it to a player who speaks to it, checks every talk and
 * role choice (the NPC on the player's map, seen by the player, in range, the player
 * alive), answers with the greeting and the role buttons, and emits `npc.interacted`.
 * An NPC with a Fights section is a town guard and one with an Escort section can be escorted
 * by a player (B7.1b: `fighting.ts`, `escorts.ts`); any other NPC is no combatant, so nothing
 * attacks it.
 */
export class NpcsService {
  readonly npcs: ComponentType<Npc>;
  /** Replaced only by a hot reload, with the registries the old version had. */
  roles = new Roles();
  markers = new Markers();
  /** Town guards (B7.1b); its `outlaws` registry is handed over by a hot reload too. */
  readonly fighting: Fighting;
  /** Escorts (B7.1b). */
  readonly escorts: Escorts;
  /** Conversations, by character. */
  private talking = new Map<number, Talk>();
  /** Role windows open after a talk (storage), by character: the NPC must stay near. */
  private windows = new Map<number, RoleWindow>();
  private readonly cache = new Map<string, unknown>();
  /** Told when what a player sees of NPCs may have changed (`npcs.info` again). */
  onRefresh: (characterId: number | undefined) => void = () => {};

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => NpcsSettings,
    // Read at each call, so a test can fix the rolls and move the clock.
    readonly random: () => number = () => Math.random(),
    private readonly clock: () => number = () => Date.now(),
  ) {
    this.npcs = ctx.ecs.defineComponent<Npc>('npcs.npc');
    this.fighting = new Fighting(ctx, this);
    this.escorts = new Escorts(ctx, this);
    this.markers.onChanged = (id) => this.onRefresh(id);
  }

  // ---------------------------------------------------------------- hot reload

  serialize(): NpcsState {
    return {
      roles: this.roles,
      markers: this.markers,
      talking: this.talking,
      windows: this.windows,
      outlaws: this.fighting.outlaws,
      parked: this.escorts.parked,
    };
  }

  /** Takes over the registries and conversations of the version before (design 2.26.5). */
  takeOver(state: NpcsState): void {
    this.roles = state.roles;
    this.markers = state.markers;
    this.talking = state.talking;
    if (state.windows) this.windows = state.windows;
    if (state.outlaws) this.fighting.outlaws = state.outlaws;
    if (state.parked) this.escorts.parked = state.parked;
    this.markers.onChanged = (id) => this.onRefresh(id);
  }

  world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  movement(): MovementApi {
    return this.ctx.modules.api<MovementApi>('movement')!;
  }

  now(): number {
    return this.clock();
  }

  /** The module's settings now. */
  config(): NpcsSettings {
    return this.settings();
  }

  /** A live NPC's runtime state (its fighter and escort too); undefined for anything else. */
  dataOf(entity: EntityId): Npc | undefined {
    return this.world().spaceOf(entity)?.world.get(entity, this.npcs);
  }

  /** Turns an NPC towards a direction. */
  face(entity: EntityId, dx: number, dy: number): void {
    this.movement().setFacing(entity, facingToward(dx, dy));
  }

  /** The NPCs on a map space that fight or are escorted and live: what monsters may attack. */
  fightersIn(spaceId: string): EntityId[] {
    const space = this.world().instance(spaceId)?.space;
    if (!space) return [];
    return space.world.query(this.npcs).filter((e) => {
      const n = space.world.get(e, this.npcs);
      return !!n && (n.def.fight !== null || n.escort !== null) && !this.fighting.dead(e);
    });
  }

  // ---------------------------------------------------------------- reads

  /** A live NPC: who it is and where it stands; undefined for anything else. */
  npcOf(entity: EntityId): NpcRef | undefined {
    const space = this.world().spaceOf(entity);
    const n = space?.world.get(entity, this.npcs);
    return n && space && { entity, spaceId: space.id, def: n.def, placement: n.placement };
  }

  /** The NPC entities on a map space. */
  npcsIn(spaceId: string): EntityId[] {
    return this.world().instance(spaceId)?.space.world.query(this.npcs) ?? [];
  }

  /**
   * The NPCs on a map space that have a role, whether or not a module offers it now: town
   * guards (B7.1b) are NPCs with a `guard` role that a module makes fight.
   */
  withRole(spaceId: string, role: string): EntityId[] {
    return this.npcsIn(spaceId).filter((e) =>
      this.npcOf(e)?.def.roles.some((r) => r.role === role),
    );
  }

  /** The NPCs placed on a map, on the published version (the world map's info cards). */
  npcsOnMap(mapId: number): NpcDef[] {
    const snapshot = this.ctx.content.snapshot();
    const ids = new Set(
      [...snapshot.all(placements).values()].filter((p) => p.map === mapId).map((p) => p.npc),
    );
    return [...ids].flatMap((id) => snapshot.get(npcDefs, id) ?? []);
  }

  /** The NPC a character is speaking to, or undefined. */
  talkingTo(characterId: number): NpcRef | undefined {
    const talk = this.talking.get(characterId);
    return talk && this.npcOf(talk.npc);
  }

  /**
   * Whether a player is still near an NPC: on its map, within its talk range and the leave
   * slack. For a window that stays open after the talk ended (shops, B6.7).
   */
  inReach(characterId: number, npc: EntityId): boolean {
    const w = this.who(characterId);
    const ref = this.npcOf(npc);
    if (!w || !ref || ref.spaceId !== w.spaceId) return false;
    const world = this.world();
    const a = world.position(w.entity);
    const b = world.position(npc);
    return (
      !!a &&
      !!b &&
      Math.hypot(a.x - b.x, a.y - b.y) <= this.rangeOf(ref.def) + this.settings().leaveSlack
    );
  }

  /** How near a player must stand to speak to an NPC. */
  rangeOf(def: NpcDef): number {
    return def.talk_range > 0 ? def.talk_range : this.settings().talkRange;
  }

  /** Whether a player sees an NPC: its placement's `show_if` holds for them. */
  shownTo(viewer: Viewer, npc: NpcRef): boolean {
    // An escort is seen only by the player who escorts it.
    const escort = this.dataOf(npc.entity)?.escort;
    if (escort && escort.owner !== viewer.characterId) return false;
    const node = npc.placement.show_if;
    if (node === null) return true;
    try {
      return this.ctx.conditions.evaluate(node, viewer.entity, {
        spaceId: npc.spaceId,
        data: {
          characterId: viewer.characterId,
          npc: npc.def.id,
          placement: npc.placement.id,
        },
      });
    } catch (err) {
      this.ctx.log.warn('an NPC condition failed: it is hidden', {
        placement: npc.placement.id,
        err: String(err),
      });
      return false;
    }
  }

  /** What one player is told of an NPC (`npcs.info`). */
  infoFor(viewer: Viewer, npc: NpcRef): NpcInfo {
    const shown = this.shownTo(viewer, npc);
    const marker: Marker = shown ? this.markers.markerFor(viewer, npc) : 'none';
    const health = this.ctx.modules.api<CombatApi>('combat')?.health(npc.entity);
    return {
      entity: npc.entity,
      npc: npc.def.id,
      name: npc.def.name,
      look: npc.def.sprite,
      radius: npc.def.radius,
      range: this.rangeOf(npc.def),
      marker: MARKERS.indexOf(marker),
      shown,
      idle: npc.placement.idle_animation,
      hp: health?.hp ?? 0,
      maxHp: health?.max ?? 0,
      talk: npc.def.talk,
    };
  }

  /**
   * What players see of NPCs is worked out again and sent where it changed: for one
   * character, or everyone. A module whose conditions or markers changed for a player (a
   * quest step, B7.1b) calls it.
   */
  refresh(characterId?: number): void {
    this.onRefresh(characterId);
  }

  // ---------------------------------------------------------------- spawning

  private cached<T>(key: string, make: () => T): T {
    if (!this.cache.has(key)) {
      if (this.cache.size > 256) this.cache.clear();
      this.cache.set(key, make());
    }
    return this.cache.get(key) as T;
  }

  /** The placements of a space's map, on the content version it runs on. */
  private placementsOf(snapshot: ContentSnapshot, mapId: number): PlacementRow[] {
    return this.cached(`p:${snapshot.versionId}:${mapId}`, () =>
      [...snapshot.all(placements).values()]
        .filter((p) => p.map === mapId)
        .sort((a, b) => a.id - b.id),
    );
  }

  /**
   * Puts the NPCs of a space's map there that are not there yet (its version's placements;
   * a test play's copy uses the drafts, B4.8b).
   */
  private spawnMissing(inst: MapInstance): void {
    const list = this.placementsOf(inst.snapshot, inst.mapId);
    if (list.length === 0) return;
    const have = new Set<number>();
    for (const e of inst.space.world.query(this.npcs)) {
      have.add(inst.space.world.get(e, this.npcs)!.placement.id);
    }
    for (const p of list) {
      if (have.has(p.id)) continue;
      const def = inst.snapshot.get(npcDefs, p.npc);
      if (def) this.spawn(inst, p, def);
    }
  }

  /** Puts an NPC on a map space (its placements, and escorts that a quest asks for). */
  spawn(inst: MapInstance, placement: PlacementRow, def: NpcDef): EntityId {
    const world = this.world();
    const movement = this.movement();
    const at = { x: placement.x, y: placement.y };
    const entity = world.spawn(inst.space.id, at);
    inst.space.world.add(entity, this.npcs, {
      def,
      placement,
      home: at,
      goal: null,
      idleUntil: this.idleTime(this.now()),
      holdUntil: -Infinity,
      talkers: new Set<number>(),
      turned: false,
      blockedMs: 0,
      pathIndex: 0,
      pathDir: 1,
      fighter: null,
      escort: null,
      sayAt: 0,
      sayIndex: 0,
    });
    movement.makeMover(entity, { speed: def.speed, radius: def.radius });
    // Guards and escorts are combatants; with combat off they stay peaceful.
    inst.space.world.get(entity, this.npcs)!.fighter = this.fighting.attach(entity, def);
    movement.setFacing(entity, FACINGS.indexOf(placement.facing));
    return entity;
  }

  /** Takes an NPC off its map; whoever spoke to it is told the conversation ended. */
  despawn(entity: EntityId): void {
    for (const [characterId, talk] of this.talking) {
      if (talk.npc === entity) this.end(characterId, true);
    }
    for (const [characterId, w] of this.windows) {
      if (w.npc === entity) this.closeWindow(characterId);
    }
    this.fighting.detach(entity);
    this.world().remove(entity);
  }

  /**
   * A new content version is active: field maps nobody is on lose their NPCs, so they can
   * switch to it (core-world drops a stale field only once it is empty, Review D18).
   */
  contentActivated(): void {
    const world = this.world();
    for (const inst of world.list()) {
      if (!inst.stale || inst.space.world.query(world.characters).length > 0) continue;
      this.clear(inst);
    }
    this.onRefresh(undefined);
  }

  /** Takes every NPC off a map that is being replaced; an escort on it fails as left behind. */
  private clear(inst: MapInstance): void {
    const now = this.now();
    for (const e of inst.space.world.query(this.npcs)) {
      const n = inst.space.world.get(e, this.npcs);
      if (n?.escort) this.escorts.forsake(e, n, now);
      if (this.dataOf(e)) this.despawn(e);
    }
  }

  /** A space closed with NPCs inside (an instance, a test play): their conversations end. */
  spaceClosed(spaceId: string): void {
    for (const [characterId, talk] of this.talking) {
      if (talk.spaceId === spaceId) this.end(characterId, true);
    }
    for (const [characterId, w] of this.windows) {
      if (w.spaceId === spaceId) this.closeWindow(characterId);
    }
  }

  // ---------------------------------------------------------------- ticks

  private idleTime(now: number): number {
    const s = this.settings();
    const min = Math.min(s.idleMinMs, s.idleMaxMs);
    return now + min + this.random() * (Math.max(s.idleMinMs, s.idleMaxMs) - min);
  }

  /**
   * The main tick of a map space: with no player on it nothing happens (a stale map loses
   * its NPCs so it can switch versions); else missing NPCs are put there and each walks,
   * stands or turns.
   */
  step(tick: TickInfo, space: Space): void {
    const world = this.world();
    const inst = world.instance(space.id);
    if (!inst) return;
    if (space.world.query(world.characters).length === 0) {
      // A map nobody is on sleeps, but an escort still notices that its player went away.
      const now = this.now();
      for (const e of space.world.query(this.npcs)) {
        const n = space.world.get(e, this.npcs);
        if (n?.escort) this.act(inst, e, n, now, tick.dt);
      }
      if (inst.stale) this.clear(inst);
      return;
    }
    if (tick.tick % SPAWN_EVERY === 0) this.spawnMissing(inst);
    const now = this.now();
    for (const entity of space.world.query(this.npcs)) {
      const n = space.world.get(entity, this.npcs);
      if (!n) continue;
      this.act(inst, entity, n, now, tick.dt);
      this.say(entity, n, now);
    }
  }

  /**
   * Lines said over NPCs' heads this tick, as string keys, with how long each balloon stays:
   * `NpcSight` sends them to the players who see the NPC (MapleStory's chat balloon).
   */
  readonly said: { entity: EntityId; text: string; ms: number }[] = [];

  /**
   * An NPC says one of its `say` lines when its turn comes (design 2.12, as v83 does): in
   * order, one every `say_every_ms`, never on a map nobody is on (the caller runs only there).
   */
  private say(entity: EntityId, n: Npc, now: number): void {
    const lines = n.def.say;
    if (lines.length === 0 || n.def.say_every_ms <= 0) return;
    if (n.sayAt === 0) {
      // Its first line comes at its own moment, so a row of NPCs does not speak at once.
      n.sayAt = now + this.random() * n.def.say_every_ms;
      return;
    }
    if (now < n.sayAt) return;
    const text = lines[n.sayIndex % lines.length]!;
    n.sayIndex = (n.sayIndex + 1) % lines.length;
    n.sayAt = now + n.def.say_every_ms;
    this.said.push({ entity, text, ms: n.def.say_ms });
  }

  private act(inst: MapInstance, entity: EntityId, n: Npc, now: number, dt: number): void {
    // A guard that fights, and an escort that walks with its player, do not wander.
    if (n.fighter || n.escort) {
      const busy = n.fighter ? this.fighting.step(inst, entity, n, now, dt) : false;
      if (n.escort) {
        this.escorts.step(inst, entity, n, now, dt, busy);
        return;
      }
      if (busy) return;
    }
    // It stands for whoever speaks to it, and a moment after.
    if (n.talkers.size > 0 || now < n.holdUntil) return;
    if (n.goal) {
      this.walk(inst, entity, n, now, dt);
      return;
    }
    if (n.placement.movement === 'path' && n.placement.path.length > 0) {
      if (now >= n.idleUntil) {
        n.goal = n.placement.path[n.pathIndex] ?? null;
        n.blockedMs = 0;
      }
      return;
    }
    if (n.placement.movement === 'wander' && n.placement.wander_radius > 0) {
      if (now >= n.idleUntil) {
        n.goal = this.wanderPoint(inst, n) ?? null;
        if (!n.goal) n.idleUntil = this.idleTime(now);
        n.blockedMs = 0;
      }
      return;
    }
    // One that stands still turns back to its own facing after a conversation.
    if (n.turned) {
      n.turned = false;
      this.movement().setFacing(entity, FACINGS.indexOf(n.placement.facing));
    }
  }

  /**
   * One step towards its goal with movement's collision. It never steps out of its area:
   * a step that would (sliding along a wall) ends the walk instead.
   */
  private walk(inst: MapInstance, entity: EntityId, n: Npc, now: number, dt: number): void {
    const at = this.world().position(entity);
    const goal = n.goal!;
    if (!at) return;
    const dx = goal.x - at.x;
    const dy = goal.y - at.y;
    const dist = Math.hypot(dx, dy);
    const step = Math.min(n.def.speed * dt, dist);
    if (dist <= ARRIVED || step <= 0.01) {
      this.stopWalking(n, now);
      return;
    }
    const path = n.placement.movement === 'path';
    const movement = this.movement();
    const sx = (dx / dist) * step;
    const sy = (dy / dist) * step;
    const ahead = moveCircle(inst.grid, at, sx, sy, {
      radius: n.def.radius,
      cliffs: movement.cliffs(),
      obstacles: movement.obstaclesOf(inst.space.id),
    });
    if (
      !path &&
      Math.hypot(ahead.x - n.home.x, ahead.y - n.home.y) > n.placement.wander_radius + 0.5
    ) {
      this.stopWalking(n, now);
      return;
    }
    const to = movement.tryMove(entity, sx, sy);
    movement.setFacing(entity, facingToward(dx, dy));
    if (Math.hypot(to.x - at.x, to.y - at.y) < step * 0.25) {
      n.blockedMs += dt * 1000;
      if (n.blockedMs >= BLOCKED_MS) this.stopWalking(n, now);
    } else n.blockedMs = 0;
  }

  private stopWalking(n: Npc, now: number): void {
    const wasGoal = n.goal;
    n.goal = null;
    n.blockedMs = 0;
    if (n.placement.movement === 'path' && n.placement.path.length > 0) {
      // It reached a point of its path (or could not): it waits there, then takes the next.
      const point = n.placement.path[n.pathIndex];
      n.idleUntil = now + (wasGoal && point ? point.wait_ms : 0);
      this.nextPoint(n);
      return;
    }
    n.idleUntil = this.idleTime(now);
  }

  /** Points the walker at the next point of its path: round again, or turned round. */
  private nextPoint(n: Npc): void {
    const last = n.placement.path.length - 1;
    if (last <= 0) {
      n.pathIndex = 0;
    } else if (n.placement.path_mode === 'loop') {
      n.pathIndex = (n.pathIndex + 1) % (last + 1);
    } else {
      if (n.pathIndex + n.pathDir > last || n.pathIndex + n.pathDir < 0)
        n.pathDir = -n.pathDir as 1 | -1;
      n.pathIndex += n.pathDir;
    }
  }

  /** A random open point of its area, within the map. */
  private wanderPoint(inst: MapInstance, n: Npc): Point | undefined {
    const grid = inst.grid;
    const obstacles = this.movement().obstaclesOf(inst.space.id);
    for (let i = 0; i < 4; i++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * n.placement.wander_radius;
      const p = { x: n.home.x + Math.cos(a) * r, y: n.home.y + Math.sin(a) * r };
      if (p.x < 0 || p.y < 0 || p.x >= grid.pixelWidth || p.y >= grid.pixelHeight) continue;
      if (!circleBlocked(grid, p.x, p.y, n.def.radius, obstacles)) return p;
    }
    return undefined;
  }

  // ---------------------------------------------------------------- talking

  /**
   * The connection of a character in the world, with its entity and the map space it is on
   * now (the world's word: a connection's view follows only at the next replicate).
   */
  who(characterId: number): { conn: Connection; entity: EntityId; spaceId: string } | undefined {
    for (const conn of this.ctx.connections.list()) {
      if (conn.session.characterId !== characterId || !conn.view) continue;
      const space = this.world().spaceOf(conn.view.entity);
      return space && { conn, entity: conn.view.entity, spaceId: space.id };
    }
    return undefined;
  }

  /**
   * Checks that a player may speak to an NPC now: it is an NPC on the player's map that
   * the player sees, the player is alive, and it stands within its talk range.
   */
  private check(
    characterId: number,
    entity: EntityId,
    spaceId: string,
    npc: EntityId,
  ): { ok: true; ref: NpcRef } | { ok: false; error: NpcError } {
    const ref = this.npcOf(npc);
    if (!ref || ref.spaceId !== spaceId) return { ok: false, error: 'not_here' };
    if (!this.shownTo({ characterId, entity }, ref)) return { ok: false, error: 'not_here' };
    // An animal (`talk: false`) has no dialogue, whatever the client sends.
    if (!ref.def.talk) return { ok: false, error: 'silent' };
    const dead = { condition: 'combat.dead', params: {} };
    if (this.ctx.conditions.has(dead.condition) && this.ctx.conditions.evaluate(dead, entity)) {
      return { ok: false, error: 'dead' };
    }
    // A guard or an escort that fell cannot speak.
    if (this.fighting.dead(npc)) return { ok: false, error: 'fallen' };
    const world = this.world();
    const a = world.position(entity);
    const b = world.position(npc);
    if (!a || !b || Math.hypot(a.x - b.x, a.y - b.y) > this.rangeOf(ref.def)) {
      return { ok: false, error: 'too_far' };
    }
    return { ok: true, ref };
  }

  /** The role buttons an NPC shows now: its roles that an enabled module offers. */
  buttonsOf(def: NpcDef): RoleButton[] {
    const out: RoleButton[] = [];
    for (const r of def.roles) {
      const role = this.roles.get(r.role);
      if (role && role.button !== false) out.push({ role: r.role, label: role.label });
    }
    return out;
  }

  /**
   * A player speaks to an NPC (a click, a tap or the context key): after the checks, the
   * NPC turns to them and stands, the player gets its greeting and role buttons
   * (`npcs.dialogue`), and `npc.interacted` goes out with the roles it offers. A talk to
   * another NPC ends the one before.
   */
  talk(characterId: number, npc: EntityId): TalkResult {
    const w = this.who(characterId);
    if (!w) return { ok: false, error: 'not_here' };
    const checked = this.check(characterId, w.entity, w.spaceId, npc);
    if (!checked.ok) {
      w.conn.send(refusedMessage, { entity: npc, messageKey: `npcs.error.${checked.error}` });
      return checked;
    }
    const { ref } = checked;
    const before = this.talking.get(characterId);
    if (before && before.npc !== npc) this.end(characterId, false);
    // Speaking to another NPC leaves the window of the one before.
    const open = this.windows.get(characterId);
    if (open && open.npc !== npc) this.closeWindow(characterId);
    if (this.runEvent(characterId, w.entity, w.spaceId, ref)) return { ok: true, buttons: [] };
    this.talking.set(characterId, {
      npc,
      spaceId: w.spaceId,
      entity: w.entity,
      connectionId: w.conn.id,
    });
    // It turns to the player and stands while they talk.
    const space = this.world().spaceOf(npc)!;
    const n = space.world.get(npc, this.npcs)!;
    const world = this.world();
    const a = world.position(w.entity)!;
    const b = world.position(npc)!;
    n.talkers.add(characterId);
    n.goal = null;
    n.blockedMs = 0;
    n.turned = true;
    n.holdUntil = this.now() + this.settings().faceMs;
    this.movement().setFacing(npc, facingToward(a.x - b.x, a.y - b.y));
    const buttons = this.buttonsOf(ref.def);
    w.conn.send(dialogueMessage, {
      entity: npc,
      npc: ref.def.id,
      name: ref.def.name,
      look: ref.def.sprite,
      text: ref.def.greeting,
      buttons,
    });
    this.ctx.events.emit(standardEvents.npcInteracted, {
      characterId,
      entity: w.entity,
      spaceId: w.spaceId,
      npcId: ref.def.id,
      placementId: String(ref.placement.id),
      roles: ref.def.roles.filter((r) => this.roles.has(r.role)).map((r) => r.role),
      params: {},
    });
    return { ok: true, buttons };
  }

  /**
   * An NPC whose placement names an event (B6.8, design 2.12.2): events runs it for the
   * player in place of the greeting, and the NPC turns to them. False when events is off or
   * has nothing to run for this player (no active page, a run of theirs going): the greeting
   * shows as usual.
   */
  private runEvent(characterId: number, entity: EntityId, spaceId: string, ref: NpcRef): boolean {
    const { placement } = ref;
    if (placement.event === null && placement.common_event === null) return false;
    const events = this.ctx.modules.api<EventsApi>('events');
    const link = { event: placement.event, common: placement.common_event };
    if (!events?.runForNpc(characterId, link, ref.entity)) return false;
    const world = this.world();
    const n = world.spaceOf(ref.entity)?.world.get(ref.entity, this.npcs);
    const a = world.position(entity);
    const b = world.position(ref.entity);
    if (n && a && b) {
      n.goal = null;
      n.blockedMs = 0;
      n.turned = true;
      n.holdUntil = this.now() + this.settings().faceMs;
      this.movement().setFacing(ref.entity, facingToward(a.x - b.x, a.y - b.y));
    }
    this.ctx.events.emit(standardEvents.npcInteracted, {
      characterId,
      entity,
      spaceId,
      npcId: ref.def.id,
      placementId: String(placement.id),
      roles: ref.def.roles.filter((r) => this.roles.has(r.role)).map((r) => r.role),
      params: {},
    });
    return true;
  }

  /**
   * The player chose a role button of the NPC they speak to: checked again (still there,
   * seen, in range, alive, a role it offers that a module offers), then `npc.interacted`
   * goes out with the role and its parameters, and the module that offers it opens its
   * window (inventory's storage). The conversation ends: the window takes its place, and
   * lasts while the player stays near the NPC as a talk does (the role's `closed` is called
   * when they walk away, change maps, die, or the NPC goes). A refusal ends the talk too
   * (`npcs.closed`), as the client's box closed when the button was chosen; the player
   * speaks to the NPC again.
   */
  chooseRole(characterId: number, npc: EntityId, role: string): TalkResult {
    const w = this.who(characterId);
    if (!w) return { ok: false, error: 'not_here' };
    const refuse = (error: NpcError): TalkResult => {
      w.conn.send(refusedMessage, { entity: npc, messageKey: `npcs.error.${error}` });
      return { ok: false, error, npc };
    };
    const talk = this.talking.get(characterId);
    if (!talk || talk.npc !== npc) return refuse('not_talking');
    const checked = this.check(characterId, w.entity, w.spaceId, npc);
    if (!checked.ok) {
      this.end(characterId, true);
      return refuse(checked.error);
    }
    const { ref } = checked;
    const entry = ref.def.roles.find((r) => r.role === role);
    const offered = this.roles.get(role);
    if (!entry || !offered || offered.button === false) {
      this.end(characterId, true);
      return refuse('no_role');
    }
    this.end(characterId, false);
    if (this.windows.has(characterId)) this.closeWindow(characterId);
    this.windows.set(characterId, {
      npc,
      spaceId: w.spaceId,
      entity: w.entity,
      connectionId: w.conn.id,
      role,
    });
    this.ctx.events.emit(standardEvents.npcInteracted, {
      characterId,
      entity: w.entity,
      spaceId: w.spaceId,
      npcId: ref.def.id,
      placementId: String(ref.placement.id),
      roles: [role],
      role,
      params: { ...entry.params },
    });
    return { ok: true, buttons: [] };
  }

  /** The role window a player has open at an NPC, if any (tests, tools). */
  windowOf(characterId: number): { npc: EntityId; role: string } | undefined {
    const w = this.windows.get(characterId);
    return w && { npc: w.npc, role: w.role };
  }

  /** A role window closes: its module is told, so it closes the window (storage). */
  closeWindow(characterId: number): void {
    const w = this.windows.get(characterId);
    if (!w) return;
    this.windows.delete(characterId);
    try {
      this.roles.get(w.role)?.closed?.(characterId);
    } catch (err) {
      this.ctx.log.error('closing a role window failed', { role: w.role, err: String(err) });
    }
  }

  /** The player closed the dialogue box. */
  close(characterId: number, npc: EntityId): void {
    if (this.talking.get(characterId)?.npc === npc) this.end(characterId, false);
  }

  /**
   * Ends a character's conversation: the NPC keeps facing them for `faceMs`, then walks on.
   * With `notify` the client is told (`npcs.closed`), so its dialogue box closes.
   */
  end(characterId: number, notify: boolean): void {
    const talk = this.talking.get(characterId);
    if (!talk) return;
    this.talking.delete(characterId);
    const n = this.world().spaceOf(talk.npc)?.world.get(talk.npc, this.npcs);
    if (n) {
      n.talkers.delete(characterId);
      n.holdUntil = this.now() + this.settings().faceMs;
    }
    if (notify)
      this.ctx.connections.get(talk.connectionId)?.send(closedMessage, { entity: talk.npc });
  }

  /**
   * Conversations end, and the dialogue box closes, when the player walked away (past the
   * talk range and `leaveSlack`), changed maps, died, or the NPC went.
   */
  checkTalks(tick: TickInfo): void {
    if (this.talking.size + this.windows.size === 0 || tick.tick % TALK_EVERY !== 0) return;
    for (const [characterId, talk] of this.talking) {
      if (this.walkedAway(talk)) this.end(characterId, true);
    }
    // A window opened at an NPC (storage) is used there, not across the map.
    for (const [characterId, w] of this.windows) {
      if (this.walkedAway(w)) this.closeWindow(characterId);
    }
  }

  /** The player is past the talk range and its slack, on another map or dead, or the NPC went. */
  private walkedAway(talk: Talk): boolean {
    const world = this.world();
    const ref = this.npcOf(talk.npc);
    const a = world.position(talk.entity);
    const b = world.position(talk.npc);
    const dead = { condition: 'combat.dead', params: {} };
    return (
      !ref ||
      !a ||
      !b ||
      world.spaceOf(talk.entity)?.id !== talk.spaceId ||
      Math.hypot(a.x - b.x, a.y - b.y) > this.rangeOf(ref.def) + this.settings().leaveSlack ||
      (this.ctx.conditions.has(dead.condition) && this.ctx.conditions.evaluate(dead, talk.entity))
    );
  }

  /** A character changed maps or left the world: its conversation and window end. */
  left(characterId: number): void {
    this.end(characterId, true);
    this.closeWindow(characterId);
  }

  /** A character left the world: the escorts it had go (the asker starts them again). */
  gone(characterId: number): void {
    this.escorts.drop(characterId);
  }

  /**
   * Something died (combat's `entity.killed`): a guard lies still for its respawn time, and
   * an escort that fell fails its step.
   */
  killed(target: EntityId): void {
    const n = this.dataOf(target);
    if (!n) return;
    const now = this.now();
    if (n.fighter) n.fighter.deadAt ??= now;
    this.escorts.died(target, n, now);
  }

  /**
   * A connection closed: the talks on it end, so the NPC walks on. Its character may stay
   * in the world a while (sessions keeps one in combat), and a new connection shows no box.
   */
  dropped(connectionId: string): void {
    for (const [characterId, talk] of this.talking) {
      if (talk.connectionId === connectionId) this.end(characterId, false);
    }
    for (const [characterId, w] of this.windows) {
      if (w.connectionId === connectionId) this.closeWindow(characterId);
    }
  }
}
