import { defineModule, type ModuleContext } from '@mmorpg/sdk';
import { settingsSchema, type ControlsSettings } from './settings.js';

export { settingsSchema as controlsSettingsSchema, type ControlsSettings } from './settings.js';

/** What `GET /api/controls/layout` answers: the game's slots, '' keeping the engine's. */
export type ControlsLayoutBody = { layout: ControlsSettings };

const current = new WeakMap<ModuleContext, ControlsSettings>();

/**
 * The game's default controller layout (B5.9g). The module keeps one setting group, which
 * the editor's Settings shows as "controls", and serves it to the browser client as it
 * starts to play. It has no content, tables or messages: a setting changed in the editor
 * reaches players as they next enter the game.
 */
export default defineModule({
  manifest: {
    id: 'controls',
    version: '0.1.0',
    layer: 'foundation',
  },

  register(ctx) {
    ctx.settings.register(settingsSchema);
    ctx.http.route({
      method: 'GET',
      path: '/layout',
      handler: () => ({
        status: 200,
        body: { layout: current.get(ctx) ?? settingsSchema.parse({}) } satisfies ControlsLayoutBody,
      }),
    });
  },

  async start(ctx) {
    const load = async () => {
      current.set(ctx, await ctx.settings.get(settingsSchema));
    };
    await load();
    ctx.settings.watch(load);
  },
});
