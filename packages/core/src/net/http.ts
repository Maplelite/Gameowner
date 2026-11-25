import { Transform } from 'node:stream';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  Limiter,
  type Http,
  type HttpReply,
  type HttpRoute,
  type HttpSession,
  type RateLimit,
} from '@mmorpg/sdk';
import type { CoreLogger } from '../logger.js';
import type { Ownership } from '../owner.js';
import type { CorePermissions } from '../platform/permissions.js';
import type { CoreAuth } from './auth.js';

const DEFAULT_BODY = 1_048_576;
/** No route takes more than this, whatever it asks for. */
const MAX_BODY = 32 * 1_048_576;

interface Compiled {
  route: HttpRoute;
  segments: string[];
  /**
   * Requests per account on a route that needs a session (and per address for tries
   * without one); per address on a public route. Only when the route has a limit.
   */
  limiter?: Limiter;
}

/** Rate-limit buckets are swept this often. */
const SWEEP_MS = 60_000;

function split(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function match(segments: string[], parts: string[]): Record<string, string> | undefined {
  if (segments.length !== parts.length) return undefined;
  const params: Record<string, string> = {};
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!;
    if (s.startsWith(':')) params[s.slice(1)] = decodeURIComponent(parts[i]!);
    else if (s !== parts[i]) return undefined;
  }
  return params;
}

/**
 * Fastify host where modules register routes under /api/<module> (design 2.9.1).
 * Module routes go through one dispatcher so they can be removed on hot reload.
 */
export class CoreHttp {
  readonly app: FastifyInstance;
  private readonly routes = new Map<string, Compiled[]>();
  private sweptAt = Date.now();

  constructor(
    private readonly ownership: Ownership,
    private readonly log: CoreLogger,
    private readonly auth: CoreAuth,
    private readonly permissions: CorePermissions,
    /** Trusted proxy hops in front of the server (config `trustProxy`). */
    trustProxy = 0,
    /** Limits that replace a route's own, by `METHOD /api/<module><path>` (config). */
    private readonly limits: Record<string, RateLimit> = {},
  ) {
    this.app = Fastify({
      logger: false,
      bodyLimit: MAX_BODY,
      // The first `trustProxy` hops back from the socket are proxies; the next is the client.
      trustProxy: trustProxy > 0 ? (_address: string, hop: number) => hop < trustProxy : false,
    });
    // Each route has its own body limit (1 MB unless it says more, for uploads), counted
    // while the body streams in, before it is parsed.
    this.app.addHook('preParsing', async (req, _reply, payload) => {
      const limit = this.limitFor(req);
      let seen = 0;
      return payload.pipe(
        new Transform({
          transform(chunk: Buffer, _encoding, done) {
            seen += chunk.length;
            if (seen > limit) {
              done(Object.assign(new Error('request body is too large'), { statusCode: 413 }));
            } else done(null, chunk);
          },
        }),
      );
    });
    // Raw bytes (B4.8b: a game file, sent in parts): the route gets a Buffer.
    this.app.addContentTypeParser(
      ['application/octet-stream', 'application/gzip'],
      { parseAs: 'buffer' },
      (_req, body, done) => done(null, body),
    );
    this.app.all('/api/:module', (req, reply) => this.dispatch(req, reply));
    this.app.all('/api/:module/*', (req, reply) => this.dispatch(req, reply));
  }

  /** The body limit of the module route a request goes to; 1 MB for everything else. */
  private limitFor(req: FastifyRequest): number {
    const path = req.url.split('?')[0]!;
    const parts = split(path);
    if (parts[0] !== 'api' || !parts[1]) return DEFAULT_BODY;
    const rest = parts.slice(2);
    try {
      for (const c of this.routes.get(parts[1]) ?? []) {
        if (c.route.method === req.method && match(c.segments, rest)) {
          return Math.min(c.route.bodyLimit ?? DEFAULT_BODY, MAX_BODY);
        }
      }
    } catch {
      // A malformed path: the dispatcher answers it; its body gets the default limit.
    }
    return DEFAULT_BODY;
  }

  /** Whether a module registered a route for this method and path (`/api/<module>/...`). */
  has(method: string, path: string): boolean {
    const parts = split(path.split('?')[0]!);
    if (parts[0] !== 'api' || !parts[1]) return false;
    const rest = parts.slice(2);
    try {
      return (this.routes.get(parts[1]) ?? []).some(
        (c) => c.route.method === method && match(c.segments, rest) !== undefined,
      );
    } catch {
      return false;
    }
  }

  forOwner(owner: string): Http {
    return {
      route: (route) => {
        if (!route.path.startsWith('/'))
          throw new Error(`route path must start with '/': ${route.path}`);
        const list = this.routes.get(owner) ?? [];
        const segments = split(route.path);
        if (
          list.some(
            (c) => c.route.method === route.method && c.segments.join('/') === segments.join('/'),
          )
        ) {
          throw new Error(`route ${route.method} /api/${owner}${route.path} is already registered`);
        }
        const limit = this.limits[`${route.method} /api/${owner}${route.path}`] ?? route.rateLimit;
        const compiled: Compiled = {
          route,
          segments,
          ...(limit && { limiter: new Limiter(limit) }),
        };
        list.push(compiled);
        this.routes.set(owner, list);
        this.ownership.add(owner, () => {
          const current = this.routes.get(owner) ?? [];
          this.routes.set(
            owner,
            current.filter((c) => c !== compiled),
          );
        });
      },
    };
  }

  /** Drops refilled rate-limit buckets about once a minute. */
  private sweep(): void {
    const now = Date.now();
    if (now - this.sweptAt < SWEEP_MS) return;
    this.sweptAt = now;
    for (const list of this.routes.values()) for (const c of list) c.limiter?.sweep();
  }

  /** Without an auth hook (or one with no HTTP support) every request is anonymous. */
  private async session(req: FastifyRequest): Promise<HttpSession | null> {
    const hook = this.auth.hook;
    if (!hook?.authenticateHttp) return null;
    return hook.authenticateHttp({
      headers: req.headers,
      ip: req.ip,
      path: req.url.split('?')[0]!,
    });
  }

  /** Takes one request from the route's limit for the key; a 429 when none is left. */
  private overLimit(c: Compiled, key: string, reply: FastifyReply): FastifyReply | undefined {
    if (!c.limiter) return undefined;
    this.sweep();
    if (c.limiter.take(key)) return undefined;
    const wait = Math.max(1, Math.ceil(c.limiter.waitMs(key) / 1000));
    return reply
      .code(429)
      .header('retry-after', String(wait))
      .send({ error: 'rate_limited', messageKey: 'core.http.rate_limited' });
  }

  private async dispatch(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
    const { module } = req.params as { module: string };
    const rest = (req.params as Record<string, string | undefined>)['*'] ?? '';
    const parts = split(rest.split('?')[0]!);
    for (const c of this.routes.get(module) ?? []) {
      if (c.route.method !== req.method) continue;
      const params = match(c.segments, parts);
      if (!params) continue;
      try {
        const needsSession =
          c.route.access === 'signed-in' ||
          c.route.permission !== undefined ||
          c.route.mfa === true;
        const address = `address:${req.ip}`;
        // A public route counts per address whatever cookies come with it (one client
        // holding many accounts' cookies gets no more), before the session is looked up.
        if (!needsSession) {
          const refused = this.overLimit(c, address, reply);
          if (refused) return refused;
        }
        const session = await this.session(req);
        if (needsSession && !session) {
          // Tries without a valid session count per address, so made-up cookies get 429 too.
          return (
            this.overLimit(c, address, reply) ?? reply.code(401).send({ error: 'unauthenticated' })
          );
        }
        if (c.route.permission && !this.permissions.can(session!.roles, c.route.permission)) {
          return reply.code(403).send({ error: 'forbidden', permission: c.route.permission });
        }
        if (c.route.mfa && session!.mfa !== true) {
          return reply.code(403).send({ error: 'mfa_required' });
        }
        if (needsSession) {
          const refused = this.overLimit(c, `account:${session!.accountId}`, reply);
          if (refused) return refused;
        }
        const out: HttpReply = await c.route.handler({
          params,
          query: req.query as Record<string, string | string[] | undefined>,
          body: req.body,
          headers: req.headers,
          ip: req.ip,
          session,
        });
        if (out.headers) reply.headers(out.headers);
        return reply.code(out.status).send(out.body ?? null);
      } catch (err) {
        this.log.error('route failed', { module, path: c.route.path, err: String(err) });
        return reply.code(500).send({ error: 'internal_error' });
      }
    }
    return reply.code(404).send({ error: 'not_found' });
  }
}
