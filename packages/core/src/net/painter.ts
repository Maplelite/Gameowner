import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { WebApp } from './static.js';

/**
 * Painter, the art tool, at `/painter/` on the game's own server (W0x, owner, 11 November). It is
 * our own code in packages/painter (W0k), served whether or not the website mode is on, with a
 * `pixel-studio.config.json` generated here that points its KichiCreator menu at this game: it
 * opens the game's tilesets, object sets and pictures and saves drafts with the editor's sign-in
 * (packages/painter/docs/kichicreator-integration.md).
 *
 * Every path to Painter's files is in this file (`PAINTER_SOURCE`, `PAINTER_FILES`,
 * `PAINTER_MARKER`); tools/server-app/build.mjs ships the same files (a test checks it).
 */

/** Where Painter is on the game's server. */
export const PAINTER_PREFIX = '/painter/';
/** Where Painter's files are in the repository (and in the release's app folder). */
export const PAINTER_SOURCE = 'packages/painter';
/** What is served of that folder: not the hub pages, the docs, the examples or the tools. */
export const PAINTER_FILES = [
  'index.html',
  'styles.css',
  'sw.js',
  'manifest.webmanifest',
  'version.json',
  'src',
  'assets',
] as const;
/** A file that tells the folder is Painter's. */
export const PAINTER_MARKER = 'src/app/main.js';
/** Painter's own settings file, which the server generates. */
export const PAINTER_CONFIG = 'pixel-studio.config.json';

/** Painter's folder: the configured one, else the one in this repository or release. */
export function painterDirOf(configured: string): string | undefined {
  if (configured) {
    const dir = resolve(configured);
    return existsSync(join(dir, PAINTER_MARKER)) ? dir : undefined;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(process.cwd(), PAINTER_SOURCE),
    // packages/core/src/net -> the repository root
    resolve(here, '../../../../', PAINTER_SOURCE),
    resolve(here, '../../../', PAINTER_SOURCE),
  ];
  return candidates.find((c) => existsSync(join(c, PAINTER_MARKER)));
}

/** Painter as a web app of the server (the files it serves only). */
export function painterApp(dir: string): WebApp {
  return { prefix: PAINTER_PREFIX, dir, pages: false, only: [...PAINTER_FILES] };
}

/**
 * Painter's settings file: the vendored one (GitHub saving) with this game's KichiCreator
 * connection. `api`, `assets` and `lpc` are paths on the same address, `editor` is the editor.
 */
export function painterConfig(vendored: Record<string, unknown>, gameName: string) {
  return {
    ...vendored,
    kichicreator: {
      api: '/api',
      assets: '/assets',
      lpc: '/assets/lpc',
      editor: '/editor/',
      label: gameName,
    },
  };
}

/** The routes of Painter that are the server's own: its generated settings and its spellings. */
export async function registerPainter(
  app: FastifyInstance,
  dir: string,
  gameName: () => Promise<string>,
): Promise<void> {
  let vendored: Record<string, unknown> = {};
  try {
    vendored = JSON.parse(await readFile(join(dir, PAINTER_CONFIG), 'utf8')) as typeof vendored;
  } catch {
    vendored = {};
  }
  app.get(`${PAINTER_PREFIX}${PAINTER_CONFIG}`, async (_req, reply) =>
    reply
      .code(200)
      .headers({
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
      })
      .type('application/json; charset=utf-8')
      .send(painterConfig(vendored, await gameName())),
  );
  const toPainter = (
    req: { url: string },
    reply: { redirect(url: string, code: number): void },
  ) => {
    const at = req.url.indexOf('?');
    const query = at < 0 ? '' : req.url.slice(at);
    const path = at < 0 ? req.url : req.url.slice(0, at);
    const rest = path.replace(/^\/painter\/?/i, '');
    return reply.redirect(`${PAINTER_PREFIX}${rest}${query}`, 301);
  };
  app.get('/Painter', toPainter);
  app.get('/Painter/*', toPainter);
  app.get('/PAINTER', toPainter);
  app.get('/PAINTER/*', toPainter);
}
