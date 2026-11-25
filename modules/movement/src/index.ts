import { coreEvents, defineModule, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { MAP_SPACE } from '@mmorpg/module-core-world';
import { moveInput, moveSnapshot } from './messages.js';
import { MovementService, type MovementState } from './movement.js';
import { Replication } from './replication.js';
import { settingsSchema, type MovementSettings } from './settings.js';

export { moveInput, moveSnapshot } from './messages.js';
export type { EntityState, MoveCommand, MoveSnapshot } from './messages.js';
export { MovementService, type Blocker, type Mover, type MovementState } from './movement.js';
export { Replication } from './replication.js';
export {
  MovementClient,
  predictedBody,
  type MovementClientOptions,
  type MovementInputActions,
} from './client.js';
export { settingsSchema as movementSettingsSchema } from './settings.js';

export type MovementApi = MovementService;

interface Runtime {
  service: MovementService;
  replication: Replication;
  settings: MovementSettings;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const service = new MovementService(ctx, () => created.settings);
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service,
      replication: new Replication(ctx, service),
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

export default defineModule<MovementApi, MovementState>({
  manifest: {
    id: 'movement',
    version: '0.1.0',
    layer: 'foundation',
    // Hot reload (design 2.26.5): connections, shapes and other modules' blockers are
    // handed over; movers stay in the ECS.
    stateVersion: 1,
    requires: { 'core-world': '^0.1.0' },
    optional: { p2d: '^0.1.0' },
  },

  register(ctx) {
    const { service, replication } = runtimeOf(ctx);
    ctx.settings.register(settingsSchema);
    ctx.protocol.register(moveInput);
    ctx.protocol.register(moveSnapshot);
    ctx.protocol.on(moveInput, (conn, input) => {
      replication.ack(conn.id, input.ack);
      service.receive(conn, input.commands);
    });
    ctx.events.on(standardEvents.mapChanged, ({ entity, fromSpaceId }) => {
      if (entity !== undefined && fromSpaceId !== null) service.arrived(entity);
    });
    // The return scroll (B6.3; owner, town-travel: return scrolls to the nearest town, no
    // free teleports): the target goes to its map's town. Items check who may use it.
    ctx.effects.registerEffect({
      type: 'movement.return-to-town',
      description: "Takes the target to the nearest town (its map's return map)",
      params: z.object({}),
      apply: (e) => {
        if (e.target !== null) service.returnToTown(e.target);
      },
    });
    ctx.events.on(coreEvents.connectionClosed, ({ connectionId }) => {
      service.detach(connectionId);
      replication.forget(connectionId);
    });
    ctx.scheduler.addSystem({
      name: 'movement.simulate',
      phase: 'simulate',
      spaceKinds: [MAP_SPACE],
      run: (tick, space) => {
        if (space) service.simulate(space, tick.dt * 1000);
      },
    });
    ctx.scheduler.addSystem({
      name: 'movement.history',
      phase: 'post-simulate',
      spaceKinds: [MAP_SPACE],
      run: (tick, space) => {
        if (space) service.record(tick, space);
      },
    });
    ctx.scheduler.addSystem({
      name: 'movement.replicate',
      phase: 'replicate',
      run: (tick) => replication.replicate(tick),
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  serialize: (ctx) => runtimeOf(ctx).service.serialize(),
  restore: (ctx, state) => runtimeOf(ctx).service.takeOver(state),

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    // Settings saved in the editor apply at once.
    ctx.settings.watch(load);
    // Cliffs block only with p2d; without it maps are flat for movement.
    if (ctx.modules.has('p2d')) runtime.service.cliffs = () => true;
  },
});
