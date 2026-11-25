import { c, coreEvents, defineMessage, defineModule, type EntityId } from '@mmorpg/sdk';

/**
 * Test fixture, not the real movement module (that is M3): one entity per connection
 * in a single lobby space, moved by input and replicated through interest management.
 */
export const walkerInput = defineMessage(
  'walker.input',
  c.object({ seq: c.u32, moveX: c.f32, moveY: c.f32 }),
  { direction: 'client', rateLimit: { perSecond: 40, burst: 40 } },
);

export const walkerState = defineMessage(
  'walker.state',
  c.object({
    ackSeq: c.u32,
    you: c.u32,
    entities: c.array(c.object({ id: c.u32, x: c.position, y: c.position })),
  }),
  { direction: 'server' },
);

export const SPEED = 100; // pixels per second

export const walkerModule = defineModule({
  manifest: { id: 'walker', version: '0.1.0', layer: 'foundation' },
  register(ctx) {
    const position = ctx.ecs.defineComponent<{ x: number; y: number }>('position');
    const intent = ctx.ecs.defineComponent<{ x: number; y: number; seq: number }>('intent');
    const owners = new Map<string, EntityId>();
    const lobby = ctx.spaces.create('lobby');

    ctx.protocol.register(walkerInput);
    ctx.protocol.register(walkerState);
    ctx.interest.trackPositions(position, (p) => p);

    ctx.events.on(coreEvents.connectionOpened, ({ connectionId }) => {
      const conn = ctx.connections.get(connectionId)!;
      const e = lobby.world.create();
      lobby.world.add(e, position, { x: 100, y: 100 });
      lobby.world.add(e, intent, { x: 0, y: 0, seq: 0 });
      owners.set(connectionId, e);
      conn.view = { spaceId: lobby.id, entity: e };
    });
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => {
      const e = owners.get(connectionId);
      if (e !== undefined) lobby.world.destroy(e);
      owners.delete(connectionId);
    });
    ctx.protocol.on(walkerInput, (conn, input) => {
      const e = owners.get(conn.id);
      if (e === undefined) return;
      // The owning module validates its own messages (design 2.9.3).
      const len = Math.hypot(input.moveX, input.moveY);
      const scale = len > 1 ? 1 / len : 1;
      if (!Number.isFinite(len)) return;
      lobby.world.add(e, intent, {
        x: input.moveX * scale,
        y: input.moveY * scale,
        seq: input.seq,
      });
    });
    ctx.scheduler.addSystem({
      name: 'walker.move',
      phase: 'simulate',
      spaceKinds: ['lobby'],
      run: (tick, space) => {
        for (const e of space!.world.query(position, intent)) {
          const p = space!.world.get(e, position)!;
          const i = space!.world.get(e, intent)!;
          space!.world.add(e, position, {
            x: p.x + i.x * SPEED * tick.dt,
            y: p.y + i.y * SPEED * tick.dt,
          });
        }
      },
    });
    ctx.scheduler.addSystem({
      name: 'walker.replicate',
      phase: 'replicate',
      run: () => {
        for (const conn of ctx.connections.list()) {
          const me = owners.get(conn.id);
          if (me === undefined) continue;
          const entities = ctx.interest
            .visibleTo(conn.id)
            .map((id) => ({ id, ...lobby.world.get(id, position)! }));
          conn.send(walkerState, { ackSeq: lobby.world.get(me, intent)!.seq, you: me, entities });
        }
      },
    });
  },
});
