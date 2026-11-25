import { defineModule, standardEvents, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { LootApi } from '@mmorpg/module-loot';
import { clashes, hotTimeSlots } from './content.js';
import { stateMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { HotTimeService } from './service.js';
import { settingsSchema, type HotTimeSettings } from './settings.js';
import { HOT_TIME_STRINGS } from './strings.js';

export * from './content.js';
export * from './messages.js';
export { boostsText, HotTimeService, type HotTimeRun } from './service.js';
export { settingsSchema as hotTimeSettingsSchema, type HotTimeSettings } from './settings.js';
export { HOT_TIME_STRINGS } from './strings.js';

export type HotTimeApi = HotTimeService;

interface Runtime {
  service: HotTimeService;
  settings: HotTimeSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new HotTimeService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** hot-time (owner, 18 November): the weekly calendar of boosts. */
export default defineModule<HotTimeApi>({
  manifest: {
    id: 'hot-time',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { loot: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(HOT_TIME_STRINGS);
    ctx.content.register(hotTimeSlots);
    ctx.protocol.register(stateMessage as MessageDef<unknown>);
    // The owner: two hot times with the same boost may not overlap.
    ctx.content.addValidator('hot-time.checks', (v) => {
      const slots = v.rows(hotTimeSlots);
      for (const [a, b, boost] of clashes(slots)) {
        v.error(
          `Hot times ${a.id} and ${b.id} both give ${boost} and their times overlap`,
          String(b.id),
          hotTimeSlots.id,
        );
      }
      for (const s of slots) {
        if (s.exp + s.drops + s.craft + s.gold === 0) {
          v.warning(`Hot time ${s.id} gives no boost`, String(s.id), hotTimeSlots.id);
        }
      }
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ connectionId }) =>
      service.entered(connectionId),
    );
    // The website's Events page lists the week (owner, 18 November).
    ctx.http.route({
      method: 'GET',
      path: '/schedule',
      rateLimit: { perSecond: 1, burst: 10 },
      handler: () => ({ status: 200, body: service.schedule() }),
    });
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    const loot = ctx.modules.api<LootApi>('loot')!;
    runtime.undo.push(
      loot.rates.sources.register('hot-time', (_id, kind) => runtime.service.rate(kind)),
    );
    // What was already on at start is not announced again.
    runtime.service.tick();
    runtime.undo.push(ctx.jobs.every('hot-time.tick', 5_000, () => runtime.service.tick()));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
