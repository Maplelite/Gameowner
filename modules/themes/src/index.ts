import { defineModule, standardEvents, type ModuleContext } from '@mmorpg/sdk';
import { themeChoice, themeDefs } from './content.js';
import { migrations, TABLES } from './migrations.js';
import { ThemeService } from './service.js';
import { themeChoose, themeChosen } from './messages.js';
import { THEME_STRINGS } from './strings.js';
import { PREMADE } from './premade.js';

export { CHOICE_KEY, themeChoice, themeDefs } from './content.js';
export type { ThemeChoice, ThemeDef } from './content.js';
export { ThemeService, type PlayerChoice, type ThemePayload } from './service.js';
export { COLOUR_CHOICES, themeChoose, themeChosen } from './messages.js';
export * from './colours.js';
export * from './fonts.js';
export * from './premade.js';
export * from './vars.js';
export { THEME_STRINGS } from './strings.js';

export type ThemesApi = ThemeService;

const services = new WeakMap<ModuleContext, ThemeService>();
const serviceOf = (ctx: ModuleContext): ThemeService => {
  let s = services.get(ctx);
  if (!s) services.set(ctx, (s = new ThemeService(ctx)));
  return s;
};

/** Logs a failed save and goes on: a theme never stops the game. */
const quietly = (ctx: ModuleContext, p: Promise<unknown>) =>
  void p.catch((err: unknown) => ctx.log.warn('a theme choice failed', { err: String(err) }));

export default defineModule<ThemesApi>({
  manifest: {
    id: 'themes',
    version: '0.1.0',
    layer: 'foundation',
    tables: TABLES,
  },

  register(ctx) {
    const service = serviceOf(ctx);
    ctx.db.registerMigrations(migrations);
    ctx.content.register(themeDefs);
    ctx.content.register(themeChoice);
    ctx.strings.register(THEME_STRINGS);
    ctx.protocol.register(themeChosen);
    ctx.protocol.register(themeChoose);

    // The game's theme, and each theme players may pick, is a premade theme or one of the
    // game's own.
    ctx.content.addValidator('themes.choice', (v) => {
      const own = new Set(v.rows(themeDefs).map((d) => d.id));
      const known = (id: string) => PREMADE.some((p) => p.id === id) || own.has(id);
      for (const c of v.rows(themeChoice)) {
        if (!known(c.theme))
          v.error(`${c.theme} is not a theme of this game`, c.key, themeChoice.id);
        for (const id of c.available) {
          if (!known(id)) v.error(`${id} is not a theme of this game`, c.key, themeChoice.id);
        }
      }
    });

    // A character's pick comes from the settings window and follows it to every device.
    ctx.protocol.on(themeChoose, (conn, m) => {
      const id = conn.session.characterId;
      if (id !== null) quietly(ctx, service.choose(id, m));
    });
    ctx.events.on(standardEvents.characterEnteredWorld, ({ characterId }) =>
      quietly(ctx, service.send(characterId)),
    );
    // Returned, so the character purge waits for the delete (B3.2b), as every module's purge does.
    ctx.events.on(standardEvents.characterPurged, ({ characterId }) => service.forget(characterId));

    // What the game styles itself with; it asks again when new content is published.
    ctx.http.route({
      method: 'GET',
      path: '/theme',
      handler: () => ({
        status: 200,
        headers: { 'cache-control': 'no-cache' },
        body: service.payload(),
      }),
    });
  },

  api: (ctx) => serviceOf(ctx),
});
