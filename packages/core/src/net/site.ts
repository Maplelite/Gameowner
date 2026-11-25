import { existsSync } from 'node:fs';
import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Http, HttpReply } from '@mmorpg/sdk';
import { z } from 'zod';
import { OWNER_PERMISSION } from './site-server.js';
import { registerRankings } from './site-rankings.js';
import type { WebApp } from './static.js';

/**
 * The game's own website (owner, 14 November: "an all new website"): packages/site at the front of
 * the game's address in the one process that runs the game (`mode` single, `website` on). `/` is
 * its page (one HTML file with a strict Content-Security-Policy, no inline script), its own files
 * are under `/site/web/`, the game is at `/play/`, the editor at `/editor/` and Painter at
 * `/painter/`. Players and the team sign in with the accounts module's own routes
 * (`/api/accounts/...`, the same cookie as the game), and the pages read two routes of their own:
 * `GET /api/site/info` (public: the game's name, the owner's texts and links, news and the
 * server's status) and `GET /api/site/tools` (signed in: Editor and Painter for the team). The
 * owner writes the texts, links and news in the editor's Settings tab, group Website
 * (`siteSettingsSchema`).
 */

/** Where the game is when the website is at `/` (owner, 13 November). */
export const PLAY_PREFIX = '/play/';
/** The website's own files: not a path of the game client's root files, nor the old hub's /site/hub/. */
export const SITE_PREFIX = '/site/web/';
/** Where the website is in the repository and in the release's app folder. */
export const SITE_SOURCE = 'packages/site';
/** What is served of that folder (the page itself only at `/`). */
export const SITE_FILES = ['site.css', 'site.js', 'assets'] as const;
/** The settings group of the website's texts, links and news (the editor shows it as Website). */
export const SITE_SETTINGS = 'website';
/** Who sees the Editor and Painter on the account page: the editor's own permission. */
export const EDITOR_VIEW = 'editor.view';

/** The legal pages the footer links to (the accounts module's). */
export const LEGAL = {
  terms: '/api/accounts/legal/terms',
  privacy: '/api/accounts/legal/privacy',
  delete: '/api/accounts/legal/delete',
} as const;

/**
 * The page's policy: its own scripts, styles, fonts and pictures only, nothing inline, no frame
 * around it, no plugin, forms only to this address.
 */
export const SITE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // The Discord page's server widget.
  'frame-src https://discord.com',
].join('; ');

/** What every answer of the website carries. */
export const SITE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
} as const;

const NO_CACHE = { 'cache-control': 'no-cache' };

/** An https address with a host and no user or password in it. */
export function isHttpsUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && url.hostname !== '' && !url.username && !url.password;
}

/** An optional https address: empty hides what it is for. */
const link = (what: string) =>
  z
    .string()
    .trim()
    .max(500)
    .regex(/^(https:\/\/\S+)?$/, 'An address that starts with https://, or empty')
    .refine((v) => v === '' || isHttpsUrl(v), 'An address that starts with https://, or empty')
    .default('')
    .describe(what);

/** The social links, in the order the page shows them, with their labels. */
export const SOCIAL = [
  ['discord', 'Discord'],
  ['youtube', 'YouTube'],
  ['x', 'X'],
  ['tiktok', 'TikTok'],
  ['instagram', 'Instagram'],
  ['reddit', 'Reddit'],
  ['facebook', 'Facebook'],
  ['twitch', 'Twitch'],
] as const;
type SocialId = (typeof SOCIAL)[number][0];

const socialShape = Object.fromEntries(
  SOCIAL.map(([id, label]) => [
    id,
    link(`Your ${label} address (https://...). Empty: no ${label} button.`),
  ]),
) as Record<SocialId, ReturnType<typeof link>>;

/** A day as YYYY-MM-DD that is a real date. */
const day = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'A real date as YYYY-MM-DD');

/** The most news the front page keeps. */
export const MAX_NEWS = 20;

/**
 * What the owner writes for the website, in the editor's Settings tab (group Website). Every field
 * has a default, so a new game shows its name, the Play button and its status with nothing set.
 */
export const siteSettingsSchema = z.object({
  tagline: z
    .string()
    .trim()
    .max(140)
    .default('')
    .describe('One short line under the game name on the front page. Empty: none.'),
  description: z
    .string()
    .trim()
    .max(2000)
    .default('')
    .describe(
      'A few sentences about the game on the front page; line breaks are kept. Empty: none.',
    ),
  social: z
    .object(socialShape)
    .prefault({})
    .describe(
      'Your community links, shown as buttons on the front page and in the footer. Each starts with https://; an empty one is hidden.',
    ),
  news: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(120).describe('The headline.'),
        date: day.describe('The day it was posted, as YYYY-MM-DD. The newest shows first.'),
        text: z
          .string()
          .trim()
          .max(2000)
          .default('')
          .describe('The news itself; line breaks are kept.'),
        link: link('Optional: an https:// address to read more.'),
      }),
    )
    .max(MAX_NEWS)
    .default([])
    .describe(`News on the front page, newest first (up to ${MAX_NEWS}). Empty: no news section.`),
  newsletter: link(
    'Optional: the https:// address of your newsletter sign-up page. Set, the front page shows a Newsletter button.',
  ),
  discordServerId: z
    .string()
    .trim()
    .regex(/^(\d{15,22})?$/, 'Your Discord server ID (digits only), or empty')
    .default('')
    .describe(
      'Your Discord server ID, for the Discord page’s live widget (in Discord: Server Settings, Widget, Enable Server Widget, then copy the Server ID). Empty: the page shows only the Join button.',
    ),
});

export type SiteSettings = z.output<typeof siteSettingsSchema>;

/** What the server says of the game: its name (the accounts setting legal.gameName) and its state. */
export interface SiteFacts {
  name: string;
  version: string;
  playersOnline: number;
  /** Maintenance lets only staff in. */
  maintenance: boolean;
  /** Whether the game answers (the front process says no while the game is stopped). Default true. */
  online?: boolean;
}

/** What the page reads at `GET /api/site/info`. */
export interface SiteInfo {
  name: string;
  tagline: string;
  description: string;
  social: { id: SocialId; label: string; url: string }[];
  news: { title: string; date: string; text: string; link: string | null }[];
  newsletter: string | null;
  /** The Discord page (owner, 16 November: the server widget and a Join button). */
  discord: { invite: string | null; serverId: string | null };
  status: { online: boolean; maintenance: boolean; playersOnline: number; version: string };
  play: string;
  editor: boolean;
  painter: boolean;
  legal: typeof LEGAL;
}

/** The website's info: the owner's settings over the server's facts, empty fields left out. */
export function siteInfo(
  facts: SiteFacts,
  settings: SiteSettings,
  apps: { editor: boolean; painter: boolean },
): SiteInfo {
  const news = settings.news
    .map((n, i) => ({ n, i }))
    // Newest first; the owner's order for the same day.
    .sort((a, b) => (a.n.date === b.n.date ? a.i - b.i : a.n.date < b.n.date ? 1 : -1))
    .map(({ n }) => ({ title: n.title, date: n.date, text: n.text, link: n.link || null }));
  return {
    name: facts.name,
    tagline: settings.tagline,
    description: settings.description,
    social: SOCIAL.filter(([id]) => settings.social[id]).map(([id, label]) => ({
      id,
      label,
      url: settings.social[id],
    })),
    news,
    newsletter: settings.newsletter || null,
    discord: {
      invite: settings.social.discord || null,
      serverId: settings.discordServerId || null,
    },
    status: {
      online: facts.online !== false && !facts.maintenance,
      maintenance: facts.maintenance,
      playersOnline: facts.playersOnline,
      version: facts.version,
    },
    play: PLAY_PREFIX,
    editor: apps.editor,
    painter: apps.painter,
    legal: LEGAL,
  };
}

/** The website's folder: the configured one, else packages/site of this repository or release. */
export function siteDirOf(configured: string): string {
  if (configured) return resolve(configured);
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(process.cwd(), SITE_SOURCE),
    // packages/core/src/net -> the repository root
    resolve(here, '../../../../', SITE_SOURCE),
    resolve(here, '../../../', SITE_SOURCE),
  ];
  return candidates.find((c) => existsSync(join(c, 'index.html'))) ?? candidates[0]!;
}

/** The website's files as a web app: its stylesheet, script and art, under /site/web/. */
export function siteApp(dir: string): WebApp {
  return { prefix: SITE_PREFIX, dir, pages: false, only: [...SITE_FILES] };
}

/** What the website needs from the server. */
export interface SiteHost {
  app: FastifyInstance;
  /** The kernel's routes under /api/site, with its sessions, permissions and rate limits. */
  http: Http;
  /** The website's folder (packages/site). */
  dir: string;
  facts(): Promise<SiteFacts>;
  settings(): Promise<SiteSettings>;
  /** Whether roles hold a permission (the game's roles, from its config). */
  can(roles: readonly string[], permission: string): boolean;
  /** Whether this server serves the editor and Painter. */
  editor: boolean;
  painter: boolean;
  /** The kernel's database, for the creator applications (site_creator_applications). */
  query<R extends Record<string, unknown>>(sql: string, params?: unknown[]): Promise<R[]>;
  /** The names of a content type's rows by id, for the rankings (site-rankings.ts). */
  names(typeId: string): Map<string, string>;
  hasTable(name: string): Promise<boolean>;
  /** The published game content for the wiki (`GET /api/site/content`). */
  content(): ContentExport;
}

/**
 * The released game content (owner, 19 November: the wiki reads it, refreshed by every publish):
 * each content type's published rows, and the English text of the keys they name. No players,
 * no settings, nothing of accounts, security or the cash shop.
 */
export interface ContentExport {
  version: number;
  types: Record<string, unknown[]>;
  text: Record<string, string>;
}

/** Content types the export leaves out: never game knowledge for a wiki. */
export const EXPORT_HIDDEN = ['accounts.', 'security.', 'cash-shop.', 'sessions.'];

/** The longest name, text and links an application may carry. */
const APPLY_LIMITS = { name: 60, about: 2000, links: 500 } as const;

/** The path and query of a request, apart. */
function split(url: string): [path: string, query: string] {
  const at = url.indexOf('?');
  return at < 0 ? [url, ''] : [url.slice(0, at), url.slice(at)];
}

/**
 * Registers the website's page, its two routes and the old addresses that lead to the game and
 * the editor. Called before the web apps' catch-all, so these win over it.
 */
export async function registerSite(host: SiteHost): Promise<void> {
  const { app, dir } = host;
  // The page is read from disk at each request, like the website's other files: a website
  // update (a new version in the website's own folder, owner 16 November) shows at once, and a
  // page that cannot be read says so instead of hiding it (17 November: a version folder at
  // 0644 kept serving the page read at start while site.css and site.js answered 404).
  const file = join(dir, 'index.html');
  // At start, every file the page needs must be readable, or the start fails saying which.
  for (const needed of ['index.html', 'site.js', 'site.css']) {
    try {
      await access(join(dir, needed), constants.R_OK);
    } catch (err) {
      throw new Error(
        `The website's ${needed} in ${dir} cannot be read (${(err as Error).message}). Every folder of the website needs mode 755 and every file 644.`,
        { cause: err },
      );
    }
  }
  const current = async (): Promise<string | null> => {
    try {
      return await readFile(file, 'utf8');
    } catch (err) {
      app.log.error({ err, file }, 'the website page cannot be read');
      return null;
    }
  };
  const front = async (_req: FastifyRequest, reply: FastifyReply) => {
    const page = await current();
    if (page === null) {
      return reply
        .code(503)
        .headers({ ...SITE_HEADERS, ...NO_CACHE })
        .type('text/plain; charset=utf-8')
        .send('The website cannot be read on this server right now.');
    }
    return reply
      .headers({ ...SITE_HEADERS, ...NO_CACHE, 'content-security-policy': SITE_CSP })
      .type('text/html; charset=utf-8')
      .send(page);
  };
  app.get('/', front);
  // The page is served only at /, where its hash routes and its sign-in belong.
  const toFront = (_req: FastifyRequest, reply: FastifyReply) => reply.redirect('/', 302);
  app.get(SITE_PREFIX, toFront);
  app.get(`${SITE_PREFIX}index.html`, toFront);

  // The game is at /play (owner, 13 November). Its other spellings and every link sent with the old
  // /client (bookmarks, mails) go to the same place under /play, for good (301).
  const toGame = (req: FastifyRequest, reply: FastifyReply) => {
    const [path, query] = split(req.url);
    const rest = path.replace(/^\/(?:client|play)\/?/i, '');
    return reply.redirect(`${PLAY_PREFIX}${rest}${query}`, 301);
  };
  for (const spelling of ['client', 'Client', 'CLIENT', 'Play', 'PLAY']) {
    app.get(`/${spelling}`, toGame);
    app.get(`/${spelling}/*`, toGame);
  }
  // The editor stays at /editor/; its capitalised spellings go there too.
  const toEditor = (req: FastifyRequest, reply: FastifyReply) => {
    const [path, query] = split(req.url);
    const rest = path.replace(/^\/editor\/?/i, '');
    return reply.redirect(`/editor/${rest}${query}`, 301);
  };
  for (const spelling of ['Editor', 'EDITOR']) {
    app.get(`/${spelling}`, toEditor);
    app.get(`/${spelling}/*`, toEditor);
  }
  // The game's pages that mails linked before the website (confirm, reset, a provider's return).
  app.get('/account/*', (req, reply) =>
    reply.redirect(`${PLAY_PREFIX.slice(0, -1)}${req.url}`, 301),
  );

  const json = (body: unknown): HttpReply => ({
    status: 200,
    body,
    headers: { ...SITE_HEADERS, 'cache-control': 'no-store' },
  });
  host.http.route({
    method: 'GET',
    path: '/info',
    rateLimit: { perSecond: 10, burst: 60 },
    handler: async () =>
      json(
        siteInfo(await host.facts(), await host.settings(), {
          editor: host.editor,
          painter: host.painter,
        }),
      ),
  });
  // The released content for the game's wiki (owner, 19 November): changes with each publish.
  host.http.route({
    method: 'GET',
    path: '/content',
    rateLimit: { perSecond: 1, burst: 5 },
    handler: async () => ({
      status: 200,
      body: host.content(),
      headers: { ...SITE_HEADERS, 'cache-control': 'public, max-age=60' },
    }),
  });
  registerRankings(host);
  // "Apply to be a creator" (owner, 17 November): one application per signed-in account, kept
  // in site_creator_applications and read by the owner; resending replaces it.
  host.http.route({
    method: 'GET',
    path: '/apply',
    access: 'signed-in',
    rateLimit: { perSecond: 2, burst: 20 },
    handler: async (req) => {
      const [row] = await host.query<{ name: string; about: string; links: string; at: Date }>(
        `SELECT name, about, links, updated_at AS at FROM site_creator_applications
         WHERE account_id = $1`,
        [req.session!.accountId],
      );
      return json({ application: row ?? null });
    },
  });
  host.http.route({
    method: 'POST',
    path: '/apply',
    access: 'signed-in',
    bodyLimit: 4096,
    rateLimit: { perSecond: 0.2, burst: 5 },
    handler: async (req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const text = (v: unknown, max: number) =>
        typeof v === 'string' ? v.replace(/\s+$/u, '').trim().slice(0, max) : '';
      const name = text(body.name, APPLY_LIMITS.name);
      const about = text(body.about, APPLY_LIMITS.about);
      const links = text(body.links, APPLY_LIMITS.links);
      if (!name || about.length < 20) {
        return {
          status: 400,
          body: {
            error: 'Give your name and at least a few words about what you would make.',
            code: 'apply_short',
          },
          headers: { ...SITE_HEADERS, 'cache-control': 'no-store' },
        };
      }
      await host.query(
        `INSERT INTO site_creator_applications (account_id, name, about, links)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (account_id) DO UPDATE
           SET name = EXCLUDED.name, about = EXCLUDED.about, links = EXCLUDED.links,
               updated_at = now()`,
        [req.session!.accountId, name, about, links],
      );
      return json({ ok: true });
    },
  });
  // The owner reads them in the Admin panel.
  host.http.route({
    method: 'GET',
    path: '/applications',
    permission: OWNER_PERMISSION,
    rateLimit: { perSecond: 2, burst: 20 },
    handler: async () =>
      json({
        applications: await host.query(
          `SELECT account_id AS "accountId", name, about, links, updated_at AS at
           FROM site_creator_applications ORDER BY updated_at DESC LIMIT 200`,
        ),
      }),
  });
  // Editor and Painter for the team: the accounts whose role opens the editor.
  host.http.route({
    method: 'GET',
    path: '/tools',
    access: 'signed-in',
    rateLimit: { perSecond: 5, burst: 30 },
    handler: (req) => {
      const team = host.can(req.session!.roles, EDITOR_VIEW);
      return json({
        editor: team && host.editor,
        painter: team && host.painter,
        // The owner runs the live server from the website (site-server.ts).
        server: host.can(req.session!.roles, OWNER_PERMISSION),
      });
    },
  });
}
