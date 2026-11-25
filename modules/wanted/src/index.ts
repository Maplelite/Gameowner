import { defineModule, standardEvents, z, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { NpcsApi } from '@mmorpg/module-npcs';
import type { PvpApi } from '@mmorpg/module-pvp';
import { boardMessage, closeMessage, noticeMessage, postMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { WantedService } from './service.js';
import { settingsSchema, type WantedSettings } from './settings.js';
import { WANTED_STRINGS } from './strings.js';

export * from './messages.js';
export { WantedFailure, WantedService } from './service.js';
export { settingsSchema as wantedSettingsSchema, type WantedSettings } from './settings.js';
export { WANTED_STRINGS } from './strings.js';

export type WantedApi = WantedService;

interface Runtime {
  service: WantedService;
  settings: WantedSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: new WantedService(ctx, () => created.settings),
      undo: [],
    };
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/** wanted (B8.2c): the wanted board at board NPCs (the `wanted` role). */
export default defineModule<WantedApi>({
  manifest: {
    id: 'wanted',
    version: '0.1.0',
    layer: 'social',
    requires: { characters: '^0.1.0', pvp: '^0.1.0', mail: '^0.1.0', npcs: '^0.1.0' },
    optional: { parties: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(WANTED_STRINGS);
    for (const m of [boardMessage, noticeMessage, postMessage, closeMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    ctx.protocol.on(postMessage, (conn, m) => {
      const me = conn.session.characterId;
      if (me !== null) void service.handle(me, () => service.post(me, m.name, m.gold));
    });
    ctx.protocol.on(closeMessage, (conn) => {
      const me = conn.session.characterId;
      if (me !== null) service.closed(me);
    });
    ctx.events.on(standardEvents.npcInteracted, ({ characterId, role }) => {
      if (role === 'wanted') void service.handle(characterId, () => service.opened(characterId));
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purged(characterId));
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    const pvp = ctx.modules.api<PvpApi>('pvp')!;
    runtime.undo.push(
      pvp.onKill((killer, victim) => {
        void runtime.service
          .killed(killer, victim)
          .catch((err: unknown) =>
            ctx.log.error('wanted: a kill was not paid', { err: String(err) }),
          );
      }),
    );
    const npcs = ctx.modules.api<NpcsApi>('npcs');
    if (npcs) {
      runtime.undo.push(
        npcs.roles.register({
          role: 'wanted',
          module: 'wanted',
          label: 'wanted.role.board',
          params: z.object({}).strict(),
          closed: (characterId) => runtime.service.closed(characterId),
        }),
      );
    }
    runtime.undo.push(ctx.jobs.every('wanted.sweep', 60_000, () => runtime.service.sweep()));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
