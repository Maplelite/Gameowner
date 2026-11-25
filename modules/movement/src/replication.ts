import type { Connection, EntityId, ModuleContext, TickInfo } from '@mmorpg/sdk';
import type { WorldApi } from '@mmorpg/module-core-world';
import { moveSnapshot, type EntityState } from './messages.js';
import type { MovementService } from './movement.js';

/** Snapshots kept per client to base deltas on: a little over three seconds. */
const KEEP_TICKS = 64;

interface ClientState {
  /** What each recent snapshot showed, by tick. */
  sent: Map<number, Map<EntityId, EntityState>>;
  /** The newest snapshot the client said it holds. */
  acked: number;
}

/** Positions quantized like the wire (1/8 pixel), so unchanged entities compare equal. */
const q = (v: number) => Math.round(v * 8) / 8;

const same = (a: EntityState | undefined, b: EntityState) =>
  a !== undefined && a.x === b.x && a.y === b.y && a.z === b.z && a.facing === b.facing;

/**
 * Delta snapshots with acknowledgement (design 2.6). Each tick every controlled client gets
 * the entities it can see (interest management) that changed since the newest snapshot it
 * acked, and the ones gone since. A client that acked nothing recent gets everything.
 */
export class Replication {
  private readonly clients = new Map<string, ClientState>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly movement: MovementService,
  ) {}

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  /** The client holds snapshot `tick`; later deltas build on it. */
  ack(connectionId: string, tick: number): void {
    const c = this.clients.get(connectionId);
    if (c && tick > c.acked && c.sent.has(tick)) c.acked = tick;
  }

  forget(connectionId: string): void {
    this.clients.delete(connectionId);
  }

  /** Builds and queues each controlled client's snapshot (the replicate phase). */
  replicate(tick: TickInfo): void {
    const world = this.world();
    for (const [connectionId, entity] of this.movement.controlledEntities()) {
      const conn = this.ctx.connections.get(connectionId);
      const space = world.spaceOf(entity);
      if (!conn || !space) continue;
      // Interest follows the entity through portals.
      conn.view = { spaceId: space.id, entity };
      this.send(conn, entity, tick.tick);
    }
  }

  private send(conn: Connection, you: EntityId, tick: number): void {
    const world = this.world();
    let client = this.clients.get(conn.id);
    if (!client) this.clients.set(conn.id, (client = { sent: new Map(), acked: 0 }));
    const space = world.spaceOf(you)!;
    const current = new Map<EntityId, EntityState>();
    const visible = new Set(this.ctx.interest.visibleTo(conn.id));
    visible.add(you);
    for (const id of visible) {
      const p = space.world.get(id, world.positions);
      if (!p) continue;
      const m = space.world.get(id, this.movement.movers);
      current.set(id, { id, x: q(p.x), y: q(p.y), z: q(p.z), facing: m?.facing ?? 2 });
    }
    const base = client.acked ? client.sent.get(client.acked) : undefined;
    const me = space.world.get(you, this.movement.movers);
    conn.send(moveSnapshot, {
      tick,
      base: base ? client.acked : 0,
      ack: me?.seq ?? 0,
      you,
      speed: me?.speed ?? 0,
      teleports: (me?.teleports ?? 0) % 256,
      // The body, so the client's replay of a jump starts where the server's was.
      vz: me?.body.vz ?? 0,
      grounded: me?.body.grounded ? 1 : 0,
      rope: me?.body.rope === null || me?.body.rope === undefined ? 255 : me.body.rope & 255,
      entities: [...current.values()].filter((s) => !same(base?.get(s.id), s)),
      removed: base ? [...base.keys()].filter((id) => !current.has(id)) : [],
    });
    client.sent.set(tick, current);
    for (const t of client.sent.keys()) if (t <= tick - KEEP_TICKS) client.sent.delete(t);
    if (client.acked && !client.sent.has(client.acked)) client.acked = 0;
  }
}
