import { defineModule, standardEvents, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { MobsApi } from '@mmorpg/module-mobs';
import { passQuests, rewards, seasons, seasonSpan } from './content.js';
import { buyMessage, openMessage, stateMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { PassFailure, SeasonPassService } from './service.js';
import { settingsSchema, type SeasonPassSettings } from './settings.js';
import { SEASON_PASS_STRINGS } from './strings.js';

export * from './content.js';
export * from './messages.js';
export { PassFailure, SeasonPassService } from './service.js';
export { settingsSchema as seasonPassSettingsSchema, type SeasonPassSettings } from './settings.js';
export { SEASON_PASS_STRINGS } from './strings.js';

export type SeasonPassApi = SeasonPassService;

interface Runtime {
  service: SeasonPassService;
  settings: SeasonPassSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: undefined as unknown as SeasonPassService,
      undo: [],
    };
    created.service = new SeasonPassService(ctx, () => created.settings);
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * season-pass (owner, 18 November): a free pass each season (two months, its own theme); pass
 * EXP from the season's quests and a little from play; each level gives points to spend on the
 * season's rewards.
 */
export default defineModule<SeasonPassApi>({
  manifest: {
    id: 'season-pass',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { inventory: '^0.1.0', quests: '^0.1.0' },
    optional: { mobs: '^0.1.0' },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(SEASON_PASS_STRINGS);
    ctx.content.register(seasons);
    ctx.content.register(rewards);
    ctx.content.register(passQuests);
    for (const m of [stateMessage, openMessage, buyMessage]) {
      ctx.protocol.register(m as MessageDef<unknown>);
    }
    // Seasons may not overlap; a reward is on a season that exists.
    ctx.content.addValidator('season-pass.checks', (v) => {
      const list = v.rows(seasons).sort((a, b) => seasonSpan(a).from - seasonSpan(b).from);
      for (let i = 1; i < list.length; i++) {
        if (seasonSpan(list[i]!).from < seasonSpan(list[i - 1]!).to) {
          v.error(
            `Seasons ${list[i - 1]!.id} and ${list[i]!.id} overlap`,
            String(list[i]!.id),
            seasons.id,
          );
        }
      }
      const ids = new Set(list.map((s) => s.id));
      for (const r of v.rows(rewards)) {
        if (!ids.has(r.season)) {
          v.error(
            `Reward ${r.id} is for season ${r.season}, which does not exist`,
            String(r.id),
            rewards.id,
          );
        }
      }
    });
    ctx.protocol.on(openMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) void service.setOpen(id, m.open);
    });
    ctx.protocol.on(buyMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id === null) return;
      service.buy(id, m.reward, m.request).catch((err: unknown) => {
        if (err instanceof PassFailure) void service.send(id, `season-pass.error.${err.code}`);
        else ctx.log.error('season pass purchase failed', { err: String(err) });
      });
    });
    ctx.events.on(standardEvents.questCompleted, ({ characterId, questId }) =>
      service.questDone(characterId, questId),
    );
    ctx.events.on(standardEvents.itemCrafted, async ({ characterId }) => {
      await service.gain(characterId, runtimeOf(ctx).settings.craftExp, true);
    });
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purge(characterId));
  },

  api: (ctx) => runtimeOf(ctx).service,

  async start(ctx) {
    const runtime = runtimeOf(ctx);
    const load = async () => {
      runtime.settings = await ctx.settings.get(settingsSchema);
    };
    await load();
    ctx.settings.watch(load);
    const mobs = ctx.modules.api<MobsApi>('mobs');
    if (mobs) {
      const onKill = (k: { characters: number[] }) => {
        for (const id of k.characters)
          void runtime.service.gain(id, runtime.settings.killExp, true);
      };
      mobs.onKilled.add(onKill);
      runtime.undo.push(() => void mobs.onKilled.delete(onKill));
    }
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
