import { defineModule, standardEvents, z, type ModuleContext } from '@mmorpg/sdk';
import { maps } from '@mmorpg/module-core-world';
import { hintDefs } from './content.js';
import { hintsMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { HintService } from './service.js';
import { settingsSchema, type HintSettings } from './settings.js';
import { HINT_STRINGS } from './strings.js';

export { hintDefs, TRIGGERS, type HintDef, type Trigger } from './content.js';
export { hintsMessage } from './messages.js';
export { HintService, type HintEvent } from './service.js';
export { settingsSchema as hintSettingsSchema, type HintSettings } from './settings.js';
export { HINT_STRINGS } from './strings.js';

export type HintsApi = HintService;

interface Runtime {
  service: HintService;
  settings: HintSettings;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const runtime: Runtime = {
      settings: settingsSchema.parse({}),
      service: undefined as unknown as HintService,
    };
    runtime.service = new HintService(ctx, () => runtime.settings);
    runtimes.set(ctx, (r = runtime));
  }
  return r;
};

/** Logs a failed hint and goes on: a hint never stops the game. */
const quietly = (ctx: ModuleContext, p: Promise<unknown>) =>
  void p.catch((err: unknown) => ctx.log.warn('a hint was not shown', { err: String(err) }));

export default defineModule<HintsApi>({
  manifest: {
    id: 'hints',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { 'core-world': '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.content.register(hintDefs);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(HINT_STRINGS);
    ctx.protocol.register(hintsMessage);

    // A map hint names a map of the game.
    ctx.content.addValidator('hints.maps', (v) => {
      const ids = new Set(v.rows(maps).map((m) => m.id));
      for (const h of v.rows(hintDefs)) {
        if (h.map !== null && !ids.has(h.map)) {
          v.error(`map ${h.map} is not a map`, String(h.id), hintDefs.id);
        }
      }
    });

    ctx.events.on(standardEvents.mapChanged, ({ characterId, mapId }) => {
      service.placed(characterId, mapId);
      quietly(ctx, service.show(characterId, { on: 'map', map: mapId }));
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      quietly(ctx, service.entered(characterId)),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterLeveled, ({ characterId, level }) =>
      quietly(ctx, service.show(characterId, { on: 'level', level })),
    );
    ctx.events.on(standardEvents.itemObtained, ({ characterId, reason }) => {
      if (reason === 'pickup') quietly(ctx, service.show(characterId, { on: 'pickup' }));
    });
    ctx.events.on(standardEvents.itemEquipped, ({ characterId }) =>
      quietly(ctx, service.show(characterId, { on: 'equip' })),
    );
    // A purged character's hints go with it.
    ctx.events.on(standardEvents.characterPurged, async ({ characterId }) => {
      await service.reset(characterId);
    });

    ctx.commands.register({
      name: 'hints.reset',
      description: "Show a character's first-time hints again",
      permission: 'characters.edit',
      params: z.object({ id: z.number().int() }),
      run: async ({ id }) => `${await service.reset(id)} hints will show again for ${id}`,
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
  },
});
