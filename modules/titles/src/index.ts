import { defineModule, standardEvents, z, type MessageDef, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { MobsApi } from '@mmorpg/module-mobs';
import { titleDefs } from './content.js';
import { showMessage, stateMessage } from './messages.js';
import { migrations, TABLES } from './migrations.js';
import { TitlesService } from './service.js';
import { settingsSchema, type TitlesSettings } from './settings.js';
import { TITLES_STRINGS } from './strings.js';

export * from './content.js';
export * from './messages.js';
export { TitlesService } from './service.js';
export { settingsSchema as titlesSettingsSchema, type TitlesSettings } from './settings.js';
export { TITLES_STRINGS } from './strings.js';

export type TitlesApi = TitlesService;

interface Runtime {
  service: TitlesService;
  settings: TitlesSettings;
  undo: (() => void)[];
}

const runtimes = new WeakMap<ModuleContext, Runtime>();
const runtimeOf = (ctx: ModuleContext): Runtime => {
  let r = runtimes.get(ctx);
  if (!r) {
    const created: Runtime = {
      settings: settingsSchema.parse({}),
      service: undefined as unknown as TitlesService,
      undo: [],
    };
    created.service = new TitlesService(ctx, () => created.settings);
    runtimes.set(ctx, (r = created));
  }
  return r;
};

/**
 * titles (C5, owner, 18 November): titles earned from the top of a board (checked daily, lost
 * on dropping out), from achievements (kept), or given; each title's rule is made in the editor.
 * A character picks one to show under its name, or none.
 */
export default defineModule<TitlesApi>({
  manifest: {
    id: 'titles',
    version: '0.1.0',
    layer: 'gameplay',
    requires: { characters: '^0.1.0' },
    optional: {
      crafting: '^0.1.0',
      mobs: '^0.1.0',
      pvp: '^0.1.0',
      quests: '^0.1.0',
    },
    tables: TABLES,
  },

  register(ctx) {
    const { service } = runtimeOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.settings.register(settingsSchema);
    ctx.strings.register(TITLES_STRINGS);
    ctx.content.register(titleDefs);
    ctx.protocol.register(stateMessage as MessageDef<unknown>);
    ctx.protocol.register(showMessage as MessageDef<unknown>);
    ctx.content.addValidator('titles.checks', (v) => {
      for (const d of v.rows(titleDefs)) {
        if (d.rule === 'board' && d.board === 'class' && d.job === null) {
          v.error(
            `Title ${d.id} is for the class board but names no job`,
            String(d.id),
            titleDefs.id,
          );
        }
        if (['level', 'quests', 'quest', 'boss'].includes(d.rule) && d.value <= 0) {
          v.error(
            `Title ${d.id} needs a value for its rule (${d.rule})`,
            String(d.id),
            titleDefs.id,
          );
        }
      }
    });
    ctx.protocol.on(showMessage, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) void service.show(id, m.title);
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      service.entered(characterId),
    );
    ctx.events.on(standardEvents.characterLeftWorld, ({ characterId }) =>
      service.left(characterId),
    );
    ctx.events.on(standardEvents.characterLeveled, ({ characterId, level }) =>
      service.leveled(characterId, level),
    );
    ctx.events.on(standardEvents.questCompleted, ({ characterId, questId }) =>
      service.questsChanged(characterId, questId),
    );
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.purge(characterId));
    // A title given by an item, an event or a game master.
    ctx.effects.registerEffect({
      type: 'titles.grant',
      description: 'Gives the character a title (kept for good)',
      params: z.object({ title: z.number().int().positive() }),
      apply: async (e, p) => {
        const id = e.data?.characterId;
        if (typeof id === 'number') await service.grant(id, p.title);
      },
    });
    ctx.commands.register({
      name: 'titles.grant',
      description: 'Gives a character a title, or takes it back (take: true)',
      permission: 'titles.grant',
      params: z.object({
        character: z.string(),
        title: z.number().int().positive(),
        take: z.boolean().default(false),
      }),
      run: async ({ character, title, take }) => {
        const c = await ctx.modules.api<CharactersApi>('characters')!.service.findByName(character);
        if (!c) return `no character ${character}`;
        if (take) await service.revoke(c.id, title);
        else await service.grant(c.id, title);
        return `${c.name}: ${(await service.earned(c.id)).join(', ') || 'no titles'}`;
      },
    });
    ctx.commands.register({
      name: 'titles.check-boards',
      description: 'Checks the board titles now instead of at the next daily reset',
      permission: 'titles.grant',
      params: z.object({}),
      run: async () => {
        await service.checkBoards();
        return 'board titles checked';
      },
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
    const mobs = ctx.modules.api<MobsApi>('mobs');
    if (mobs) {
      const onKill = (k: { mob: number; characters: number[] }) =>
        runtime.service.killed(k.mob, k.characters);
      mobs.onKilled.add(onKill);
      runtime.undo.push(() => void mobs.onKilled.delete(onKill));
    }
    runtime.undo.push(ctx.jobs.every('titles.daily', 60_000, () => runtime.service.daily()));
  },

  stop(ctx) {
    for (const undo of runtimeOf(ctx).undo.splice(0)) undo();
  },
});
