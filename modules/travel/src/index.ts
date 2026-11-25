import { defineModule, ref, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { travelRoutes } from './content.js';
import { migrations, TABLES } from './migrations.js';
import { TravelFailure, TravelService } from './service.js';
import { TRAVEL_STRINGS } from './strings.js';

export * from './content.js';
export { TravelFailure, TravelService } from './service.js';
export { TRAVEL_STRINGS } from './strings.js';

export type TravelApi = TravelService;

interface Runtime {
  service: TravelService;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) runtimes.set(ctx, (r = { service: new TravelService(ctx), undo: [] }));
  return r;
};

/**
 * travel (owner, 19 November): ferries, airships and carts as routes the owner edits, each with
 * a fee, a level, a deck map and a trip time. A dock's NPC boards a route with the event command
 * `travel.board`, so the dock's own words and its list of routes are the owner's to write.
 */
export default defineModule<TravelApi>({
  manifest: {
    id: 'travel',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0', 'core-world': '^0.1.0', combat: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.strings.register(TRAVEL_STRINGS);
    ctx.content.register(travelRoutes);
    // A deleted character's trip goes with it (B3.2b).
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purged(characterId));
    ctx.content.addValidator('travel.checks', (v) => {
      for (const r of v.rows(travelRoutes)) {
        if (r.deck_map !== null && r.deck_map === r.to_map)
          v.error(`Route ${r.id} ends on its own deck`, String(r.id), travelRoutes.id);
      }
    });
    ctx.commands.register({
      name: 'travel.board',
      description:
        'Boards a travel route: takes the fee, then the deck for its trip time, then the arrival',
      contexts: ['console', 'gm', 'script'],
      permission: 'gm.travel',
      params: z.object({
        route: ref('travel.route', z.number().int().positive()),
        character: z.number().int().positive().optional(),
      }),
      run: async ({ route, character }, caller) => {
        const id = caller.kind === 'script' ? caller.script?.characterId : character;
        if (id === undefined || id === null) throw new Error('character is required');
        try {
          const { arriveAt } = await service.board(id, route);
          return arriveAt === null
            ? 'arrived'
            : `on the way, arriving at ${new Date(arriveAt).toISOString()}`;
        } catch (err) {
          if (err instanceof TravelFailure) {
            throw new Error(ctx.strings.t(err.key, err.params), { cause: err });
          }
          throw err;
        }
      },
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    await runtime.service.load();
    runtime.undo.push(ctx.jobs.every('travel.arrive', 1_000, () => runtime.service.tick()));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
