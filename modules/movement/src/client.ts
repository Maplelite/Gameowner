import {
  moveCircle,
  newBody,
  PLATFORMER_DEFAULTS,
  starterPlatformerMap,
  stepPlatformer,
  surfaceZ,
  type MapGrid,
  type MessageDef,
  type Obstacle,
  type PlatformerBody,
  type PlatformerMap,
  type PlatformerSettings,
} from '@mmorpg/sdk';
import {
  moveInput,
  moveSnapshot,
  type EntityState,
  type MoveCommand,
  type MoveSnapshot,
} from './messages.js';

export { moveInput, moveSnapshot, type EntityState } from './messages.js';

/** The part of client-core's GameClient this needs. */
export interface MovementNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** Input held this frame beyond the direction: jump, and up/down (ropes, dropping). */
export interface MovementInputActions {
  jump?: boolean;
  up?: boolean;
  down?: boolean;
}

export interface MovementClientOptions {
  /** The map the player is on, as the server has it. */
  grid: MapGrid;
  /** Block cliffs as the server does when p2d is enabled. */
  cliffs: boolean;
  radius?: number;
  maxInputMs?: number;
  /** How far behind the server other entities are drawn (design 2.6: 100 ms). */
  interpolationMs?: number;
  /** The server's tick length. */
  tickMs?: number;
  now?: () => number;
  /** `platformer` predicts gravity and jumps; `p2d` predicts the older flat plane. */
  mode?: 'platformer' | 'p2d';
  /** The footholds the player's map runs on, as the server has them. */
  map?: PlatformerMap;
  /** Physics agreement with the server's settings. */
  physics?: PlatformerSettings;
}

/** Snapshots kept to build deltas on, as the server keeps them. */
const KEEP_TICKS = 64;

/** A rope id of 255 in a snapshot means the body holds none. */
const NO_ROPE = 255;

/**
 * The client half of movement (design 2.6): predicts the player's own moves at once,
 * reconciles with the server's acked position, and draws everyone else 100 ms in the past,
 * interpolated between snapshots. Delta snapshots are rebuilt on the snapshot they name.
 *
 * In the platformer the prediction runs the very same `stepPlatformer` the server runs, so a
 * jump lands where it lands on the server; the snapshot carries the velocity, the ground and
 * the rope the server had, because a replay cannot recover them from a position alone.
 */
export class MovementClient {
  /** The player's entity, once the first snapshot names it. */
  you: number | undefined;
  /** Snapshots that were deltas on an earlier one. */
  deltas = 0;
  private seq = 0;
  private pending: MoveCommand[] = [];
  private predicted: { x: number; y: number } | undefined;
  /** The platformer's predicted body. */
  private body: PlatformerBody | undefined;
  /** The player's depth in the lane, from the server (the platformer only moves x and z). */
  private depth = 0;
  private speed = 0;
  private teleports = -1;
  private readonly snapshots = new Map<number, Map<number, EntityState>>();
  private latestTick = 0;
  private readonly samples = new Map<number, { t: number; s: EntityState }[]>();
  /** Local time minus server time, from the fastest snapshots. */
  private offset: number | undefined;
  private readonly opts: Required<MovementClientOptions>;
  /** Shapes that block only this player (B6.8: events' solid pages), as the server has them. */
  private obstacles: readonly Obstacle[] = [];

  constructor(
    private readonly net: MovementNet,
    options: MovementClientOptions,
  ) {
    this.opts = {
      radius: 8,
      maxInputMs: 100,
      interpolationMs: 100,
      tickMs: 50,
      now: Date.now,
      mode: 'platformer',
      map: starterPlatformerMap(),
      physics: PLATFORMER_DEFAULTS,
      ...options,
    };
    net.on(moveSnapshot, (s) => this.onSnapshot(s));
  }

  /**
   * The player is on another map (a portal): prediction walks its grid from now on. The
   * server's teleport count in the next snapshot drops what was predicted on the old map.
   */
  setGrid(grid: MapGrid): void {
    this.opts.grid = grid;
  }

  /** The footholds of the player's new map, as the server has them. */
  setMap(map: PlatformerMap): void {
    this.opts.map = map;
  }

  /**
   * What blocks the player beyond the map's walls (B6.8: the events solid for this player),
   * so the prediction stops where the server does.
   */
  setObstacles(obstacles: readonly Obstacle[]): void {
    this.obstacles = obstacles;
  }

  /** One client frame of input: applied to the prediction now, sent on the next flush. */
  input(moveX: number, facing: number, dtMs: number, actions: MovementInputActions = {}): void {
    if (this.you === undefined) return;
    if (this.opts.mode === 'p2d' ? !this.predicted : !this.body) return;
    const len = Math.abs(moveX);
    const scale = len > 1 ? 1 / len : 1;
    const cmd: MoveCommand = {
      seq: ++this.seq,
      moveX: Math.fround(moveX * scale),
      moveY: 0,
      dtMs: Math.min(Math.round(dtMs), this.opts.maxInputMs, 255),
      facing,
      actions: 0,
      jump: actions.jump ? 1 : 0,
      up: actions.up ? 1 : 0,
      down: actions.down ? 1 : 0,
    };
    this.pending.push(cmd);
    this.apply(cmd);
  }

  /** Sends the unacked commands and the snapshot ack. Call about once per server tick. */
  flush(): void {
    this.net.send(moveInput, { ack: this.latestTick, commands: this.pending.slice(-30) });
    this.net.flush();
  }

  private apply(cmd: MoveCommand): void {
    if (this.opts.mode === 'platformer') {
      if (!this.body) return;
      this.body = stepPlatformer(
        this.opts.map,
        this.body,
        { moveX: cmd.moveX, up: cmd.up !== 0, down: cmd.down !== 0, jump: cmd.jump !== 0 },
        cmd.dtMs,
        { ...this.opts.physics, walkSpeed: this.speed || this.opts.physics.walkSpeed },
      );
      return;
    }
    if (!this.predicted || (cmd.moveX === 0 && cmd.moveY === 0)) return;
    // The server cuts the vector after the f32 round trip; do the same so both agree.
    const len = Math.hypot(cmd.moveX, cmd.moveY);
    const scale = len > 1 ? 1 / len : 1;
    const d = (this.speed * cmd.dtMs) / 1000;
    const r = moveCircle(
      this.opts.grid,
      this.predicted,
      cmd.moveX * scale * d,
      cmd.moveY * scale * d,
      { radius: this.opts.radius, cliffs: this.opts.cliffs, obstacles: this.obstacles },
    );
    this.predicted = { x: r.x, y: r.y };
  }

  private onSnapshot(s: MoveSnapshot): void {
    let state: Map<number, EntityState>;
    if (s.base === 0) state = new Map();
    else {
      const base = this.snapshots.get(s.base);
      if (!base) return; // never happens: the server bases deltas on acked snapshots
      state = new Map(base);
      this.deltas++;
    }
    for (const id of s.removed) state.delete(id);
    for (const e of s.entities) state.set(e.id, e);
    this.snapshots.set(s.tick, state);
    for (const t of this.snapshots.keys()) if (t <= s.tick - KEEP_TICKS) this.snapshots.delete(t);
    this.latestTick = Math.max(this.latestTick, s.tick);

    // Server time from the tick; the offset follows the fastest arrivals, drifting up
    // slowly so a slower link catches up.
    const serverMs = s.tick * this.opts.tickMs;
    const seen = this.opts.now() - serverMs;
    this.offset = this.offset === undefined ? seen : Math.min(this.offset + 0.25, seen);
    for (const [id, e] of state) {
      const list = this.samples.get(id) ?? [];
      list.push({ t: serverMs, s: e });
      while (list.length > 2 && list[1]!.t < serverMs - 1000) list.shift();
      this.samples.set(id, list);
    }
    for (const id of this.samples.keys()) if (!state.has(id)) this.samples.delete(id);

    // Reconcile: start from the server's position and replay what it has not applied yet.
    this.you = s.you;
    this.speed = s.speed;
    const me = state.get(s.you);
    if (!me) return;
    if (s.teleports !== this.teleports) {
      this.pending = [];
      this.teleports = s.teleports;
    }
    this.pending = this.pending.filter((c) => c.seq > s.ack);
    this.seq = Math.max(this.seq, s.ack);
    this.predicted = { x: me.x, y: me.y };
    this.depth = me.y;
    if (this.opts.mode === 'platformer') {
      this.body = {
        x: me.x,
        z: me.z,
        vx: 0,
        vz: s.vz,
        grounded: s.grounded !== 0,
        rope: s.rope === NO_ROPE ? null : s.rope,
        dropped: null,
      };
    }
    for (const c of this.pending) this.apply(c);
  }

  /** The newest snapshot this client holds. */
  get tick(): number {
    return this.latestTick;
  }

  /** The player's own position, predicted ahead of the server. */
  self(): { x: number; y: number; z: number } | undefined {
    if (this.opts.mode === 'platformer') {
      const body = this.body;
      return body ? { x: body.x, y: this.depth, z: body.z } : undefined;
    }
    if (!this.predicted) return undefined;
    const { x, y } = this.predicted;
    const g = this.opts.grid;
    const ts = g.size.tileSize;
    const z = this.opts.cliffs
      ? surfaceZ(g, x, y)
      : g.heightAt(Math.floor(x / ts), Math.floor(y / ts));
    return { x, y, z };
  }

  /** Every entity in the newest snapshot. */
  entities(): number[] {
    return [...(this.snapshots.get(this.latestTick)?.keys() ?? [])];
  }

  /** Where another entity is drawn: 100 ms behind the server, between two snapshots. */
  remote(id: number): EntityState | undefined {
    const list = this.samples.get(id);
    if (!list?.length || this.offset === undefined) return undefined;
    const t = this.opts.now() - this.offset - this.opts.interpolationMs;
    if (t <= list[0]!.t) return list[0]!.s;
    const last = list.at(-1)!;
    if (t >= last.t) return last.s;
    for (let i = list.length - 1; i > 0; i--) {
      const a = list[i - 1]!;
      const b = list[i]!;
      if (t >= a.t && t <= b.t) {
        const k = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
        return {
          id,
          x: a.s.x + (b.s.x - a.s.x) * k,
          y: a.s.y + (b.s.y - a.s.y) * k,
          z: a.s.z + (b.s.z - a.s.z) * k,
          facing: k < 0.5 ? a.s.facing : b.s.facing,
        };
      }
    }
    return last.s;
  }
}

/** A body standing at a point, for a caller that wants one without a snapshot. */
export function predictedBody(x: number, z: number): PlatformerBody {
  return newBody(x, z);
}
