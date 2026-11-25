import { createReadStream, existsSync, type Stats } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, posix, resolve, sep } from 'node:path';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const gzipAsync = promisify(gzip);

/**
 * A built web app (`vite build` output) the server serves on its own port (B9.0b): the
 * game client at `/`, the editor at `/editor/`. One origin for the apps, the API and the
 * WebSocket, so cookies, the same-origin checks and `wss://<host>/ws` work behind one
 * HTTPS proxy with nothing more to set up.
 */
export interface WebApp {
  /** Where it is served: `/` or a folder such as `/editor/`. */
  prefix: string;
  /** The folder with its index.html. */
  dir: string;
  /**
   * Whether a path with no file and no extension gets the app's index.html (default true: a
   * page of the app). False: only the files that exist are served, as for the website's
   * stylesheets and pictures (W0w).
   */
  pages?: boolean;
  /**
   * The top-level files and folders of `dir` that are served (Painter's folder also holds the
   * hub pages, the docs and tools, which are not). Everything else is a 404. Default: all.
   */
  only?: string[];
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

/** Text is sent gzipped to browsers that take it; images and sound are packed already. */
const COMPRESS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.txt', '.md', '.svg']);
/** Larger files go as they are. */
const MAX_COMPRESS = 16 * 1_048_576;

/**
 * Vite names the bundle's files after their content (`assetsDir`, both vite configs): they
 * never change, so browsers keep them. Everything else is checked again each load.
 */
const BUNDLE_DIR = '/bundle/';

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
  // Only this site may frame the game or the editor, and no plugins or foreign base address
  // (security audit, 19 November). Scripts are left to the apps: the game runs workers and wasm.
  'content-security-policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
};

/** Paths that are the server's own: never an app page, even where no route answers. */
const SERVER_PATHS = /^\/(api|ws|healthz|metrics|local-admin)(\/|$)/;

/** Whether an Accept-Encoding header takes gzip (a q of 0 refuses it). */
function takesGzip(header: string | string[] | undefined): boolean {
  return String(header ?? '')
    .split(',')
    .some((part) => {
      const [name, ...params] = part.split(';').map((p) => p.trim().toLowerCase());
      if (name !== 'gzip' && name !== '*') return false;
      const q = params.find((p) => p.startsWith('q='));
      return q === undefined || Number(q.slice(2)) > 0;
    });
}

/** A path inside `dir`, or undefined for one that leaves it or names a hidden file. */
function inside(dir: string, path: string): string | undefined {
  if (path.includes('\0')) return undefined;
  const clean = posix.normalize(path);
  if (clean.split('/').some((part) => part.startsWith('.'))) return undefined;
  const full = resolve(dir, `.${clean}`);
  return full === dir || full.startsWith(dir + sep) ? full : undefined;
}

/** Checks the folders at start: a missing build stops the server instead of serving 404s. */
export function checkWebApps(apps: WebApp[]): WebApp[] {
  return apps.map(({ prefix, dir, ...rest }) => {
    const full = resolve(dir);
    if (!existsSync(resolve(full, 'index.html'))) {
      throw new Error(`${full} has no index.html: build the web app first (vite build)`);
    }
    return { prefix, dir: full, ...rest };
  });
}

/**
 * Serves the apps' files for GET and HEAD under every path no other route has (registered
 * last, so /api, /assets/<hash>, /healthz, /metrics and the /ws upgrade keep theirs). A
 * page path with no file (the client's /account/verify, links into the editor) gets the
 * app's index.html; a missing file with an extension is a 404. `/editor` goes to
 * `/editor/`, where the editor's own links start.
 */
export function serveWebApps(app: FastifyInstance, apps: WebApp[]): void {
  // The longest prefix first, so /editor/ wins over /.
  const ordered = [...apps].sort((a, b) => b.prefix.length - a.prefix.length);
  const packed = new Map<string, { mtimeMs: number; size: number; body: Buffer }>();

  const notFound = (reply: FastifyReply) =>
    reply.code(404).headers(HEADERS).send({ error: 'not_found' });

  async function send(
    req: FastifyRequest,
    reply: FastifyReply,
    file: string,
    info: Stats,
    path: string,
  ): Promise<FastifyReply> {
    const ext = extname(file).toLowerCase();
    const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    reply
      .headers(HEADERS)
      .header('content-type', TYPES[ext] ?? 'application/octet-stream')
      .header('etag', etag)
      .header('last-modified', info.mtime.toUTCString())
      .header(
        'cache-control',
        path.startsWith(BUNDLE_DIR) ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    if (!COMPRESS.has(ext) || info.size > MAX_COMPRESS) {
      return reply.header('content-length', info.size).send(createReadStream(file));
    }
    reply.header('vary', 'accept-encoding');
    if (!takesGzip(req.headers['accept-encoding']))
      return reply.header('content-length', info.size).send(await readFile(file));
    let cached = packed.get(file);
    if (!cached || cached.mtimeMs !== info.mtimeMs || cached.size !== info.size) {
      cached = {
        mtimeMs: info.mtimeMs,
        size: info.size,
        body: await gzipAsync(await readFile(file)),
      };
      packed.set(file, cached);
    }
    return reply
      .header('content-encoding', 'gzip')
      .header('content-length', cached.body.length)
      .send(cached.body);
  }

  async function fileAt(full: string): Promise<Stats | undefined> {
    try {
      const info = await stat(full);
      return info.isFile() ? info : undefined;
    } catch {
      return undefined;
    }
  }

  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    const [rawPath, query] = req.url.split('?', 2) as [string, string | undefined];
    let path: string;
    try {
      path = decodeURIComponent(rawPath);
    } catch {
      return reply.code(400).headers(HEADERS).send({ error: 'bad_path' });
    }
    if (SERVER_PATHS.test(path)) return notFound(reply);
    for (const web of ordered) {
      const folder = web.prefix.replace(/\/$/, '');
      if (folder && path === folder) {
        return reply.redirect(`${web.prefix}${query === undefined ? '' : `?${query}`}`, 301);
      }
      if (!path.startsWith(web.prefix)) continue;
      const rest = `/${path.slice(web.prefix.length)}`;
      const asked = rest.endsWith('/') ? `${rest}index.html` : rest;
      const full = inside(web.dir, asked);
      if (!full) return notFound(reply);
      if (web.only && !web.only.includes(asked.split('/')[1] ?? '')) return notFound(reply);
      const info = await fileAt(full);
      if (info) return send(req, reply, full, info, rest);
      // A page of the app (no extension): its index.html, which reads the path itself.
      if (extname(asked) !== '' || web.pages === false) return notFound(reply);
      const index = resolve(web.dir, 'index.html');
      const page = await fileAt(index);
      return page ? send(req, reply, index, page, '/index.html') : notFound(reply);
    }
    return notFound(reply);
  };
  app.get('/*', handler);
}
