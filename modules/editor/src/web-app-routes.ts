import type { HttpReply, ModuleContext } from '@mmorpg/sdk';
import {
  buildManifest,
  coloursOf,
  defaultIconBytes,
  FALLBACK_NAME,
  iconKey,
  iconProblem,
  isIconFile,
  readPicture,
  renderIcon,
  type AppColours,
  type AppKind,
  type IconFile,
  type Picture,
} from './web-app.js';
import { pngSize } from './assets.js';
import { settingsSchema } from './settings.js';

/** What this reads of the accounts module (the game's name) and the themes module. */
interface AccountsLike {
  service: { settings(): Promise<{ legal: { gameName: string } }> };
}
interface ThemesLike {
  payload(): {
    chosen: string;
    themes: { id: string; dark: { panel: string; field: string } }[];
  };
}

/** Icons are made on the first ask and kept while the picture and colour stay the same. */
const MAX_KEPT_ICONS = 32;

/**
 * The manifests and icons of the game and the editor (B9.3), public and served under
 * /api/editor/app/. They follow the game's settings: the names, the icon picture and the
 * colours, which are the UI theme's (dark) until set. The pages link them from their
 * index.html; the manifest is checked again on each load, and an icon's address carries
 * what makes it (`?v=`), so a changed icon shows at once and is kept for good otherwise.
 */
export function registerWebAppRoutes(ctx: ModuleContext): void {
  // Read once here: a release that lacks the file fails at start, not on every request.
  const defaultBytes = defaultIconBytes();
  const fallback: Picture = readPicture(defaultBytes)!;
  // Icons in flight or made share one promise, so a burst of asks makes each icon once.
  const kept = new Map<string, Promise<Buffer>>();
  // The decoded picked picture, by hash: the four files are made from one decode.
  const decoded = new Map<string, Promise<Picture>>();

  const look = async () => {
    const settings = await ctx.settings.get(settingsSchema);
    const accounts = ctx.modules.api<AccountsLike>('accounts');
    const gameName = accounts ? (await accounts.service.settings()).legal.gameName : FALLBACK_NAME;
    const themes = ctx.modules.api<ThemesLike>('themes')?.payload();
    const dark = themes?.themes.find((t) => t.id === themes.chosen)?.dark;
    const theme: AppColours | undefined = dark && {
      themeColour: dark.field,
      backgroundColour: dark.panel,
    };
    return { settings, gameName, theme, colours: coloursOf(settings, theme) };
  };

  /** The picked picture when it is a PNG that can be an icon (size read before decoding). */
  const pictureOf = (hash: string): Promise<Picture> => {
    if (!hash) return Promise.resolve(fallback);
    let p = decoded.get(hash);
    if (!p) {
      p = (async () => {
        const stored = await ctx.assets.get(hash);
        const size = stored && pngSize(stored.data);
        if (!stored || !size || iconProblem(size.width, size.height) !== undefined) return fallback;
        return readPicture(stored.data) ?? fallback;
      })();
      if (decoded.size >= 2) decoded.delete(decoded.keys().next().value!);
      decoded.set(hash, p);
      p.catch(() => decoded.delete(hash));
    }
    return p;
  };

  for (const kind of ['game', 'editor'] as const satisfies readonly AppKind[]) {
    ctx.http.route({
      method: 'GET',
      path: `/app/${kind}.webmanifest`,
      rateLimit: { perSecond: 10, burst: 60 },
      handler: async (): Promise<HttpReply> => {
        const { settings, gameName, theme } = await look();
        return {
          status: 200,
          headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' },
          body: JSON.stringify(
            buildManifest({ kind, settings, gameName, theme, website: ctx.website }),
          ),
        };
      },
    });
  }

  // The default picture as it is, for the editor's preview of an icon not picked yet.
  ctx.http.route({
    method: 'GET',
    path: '/app/default-icon.png',
    rateLimit: { perSecond: 10, burst: 60 },
    handler: (): HttpReply => ({
      status: 200,
      headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
      body: defaultBytes,
    }),
  });

  ctx.http.route({
    method: 'GET',
    path: '/app/icon/:file',
    rateLimit: { perSecond: 10, burst: 60 },
    handler: async (req): Promise<HttpReply> => {
      const file = req.params.file!;
      if (!isIconFile(file)) return { status: 404, body: { error: 'not_found' } };
      const { settings, colours } = await look();
      const key = `${settings.appIcon}|${colours.backgroundColour}|${file}`;
      let made = kept.get(key);
      if (!made) {
        const background = colours.backgroundColour;
        made = pictureOf(settings.appIcon).then((pic) =>
          renderIcon(pic, file as IconFile, background),
        );
        if (kept.size >= MAX_KEPT_ICONS) kept.delete(kept.keys().next().value!);
        kept.set(key, made);
        made.catch(() => kept.delete(key));
      }
      const png = await made;
      // The address names the icon it was made for: kept for good when it still is that one.
      const current = req.query.v === iconKey(settings, colours);
      return {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'cache-control': current ? 'public, max-age=31536000, immutable' : 'no-cache',
        },
        body: png,
      };
    },
  });
}
