import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { connect, type Socket } from 'node:net';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerControl } from './server-control.js';

/**
 * The hub (W0s2, owner, 11 November: "Release doesnt need to happen until I can access game
 * server via web"; "Wait for launch and stop too"). The engine started with SERVER_MODE=hub is
 * the front door of a game that runs on this computer: it holds the accounts, the website, the
 * creator hub and the Server tab, listens on the game's public port and stays up while the game
 * is stopped, and it passes everything else to the game, which listens only on this computer
 * (127.0.0.1) on a port of its own. The pass-through rule, in one place:
 *
 *  - The hub answers its own: the website (`/`, `/site/...`, the website's `/api` requests), the
 *    accounts module's `/api/accounts/...`, the redirects of the website, and `/hub/...`.
 *  - Everything else goes to the game unchanged: `/play` and its files, `/editor/`,
 *    `/painter/`, every `/api/<module>/...` route the hub does not have, `/assets/...`,
 *    `/healthz`, and the WebSocket `/ws`. Cookies, the body (streamed, not read), the response
 *    (streamed), upgrades and the client's address (`X-Forwarded-For`, set by the hub from the
 *    connection it saw, never from the client unless a trusted proxy is in front) all pass.
 *  - Never passed, answered 404 here: the game's local door `/local-admin`, `/metrics` and
 *    `/hub-link` (the hub's private questions to the game).
 *  - While the game is stopped or starting, a page asks get a plain page ("The game is
 *    offline"/"The game is starting", in the website's look) that reloads by itself when the game
 *    is back; any other request gets 503 with the same sentence.
 */

/** The modules the hub loads: the accounts, and nothing of the game's world. */
export const HUB_MODULES: readonly string[] = ['accounts'];

export type GameState = 'running' | 'starting' | 'offline';

/** The hub's own paths: never passed. */
const HUB_OWN = /^\/(hub|site)(\/|$)/;
/** Paths that are never passed and never answered: the game's private doors. */
export const NEVER_PASSED = /^\/(local-admin|metrics|hub-link)(\/|$)/;

/** The path of a request URL, without the query. */
const pathOf = (url: string): string => url.split('?', 1)[0]!;

/** Whether a request goes to the game, given what the hub answers itself. */
export function passesToGame(
  method: string,
  url: string,
  owns: (method: string, path: string) => boolean,
): boolean {
  const path = pathOf(url);
  if (HUB_OWN.test(path)) return false;
  return !owns(method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase(), path);
}

/** The routes the hub itself has, matched by their patterns (`:name` and a closing `*`). */
export class RouteTable {
  private readonly routes: { method: string; segments: string[] }[] = [];

  add(method: string | string[], pattern: string): void {
    // The catch-alls are the web apps' and the module dispatcher's: not "own" routes.
    if (pattern === '/*' || pattern === '*') return;
    for (const m of Array.isArray(method) ? method : [method]) {
      this.routes.push({
        method: m.toUpperCase(),
        segments: pattern.split('/').filter(Boolean),
      });
    }
  }

  has(method: string, path: string): boolean {
    const parts = path.split('/').filter(Boolean);
    return this.routes.some((r) => {
      if (r.method !== method) return false;
      const last = r.segments[r.segments.length - 1];
      const wild = last === '*';
      const fixed = wild ? r.segments.slice(0, -1) : r.segments;
      if (wild ? parts.length < fixed.length : parts.length !== fixed.length) return false;
      return fixed.every((s, i) => s.startsWith(':') || s === parts[i]);
    });
  }
}

/** Where the game is, and what to say when it cannot be reached. */
export interface GameLink {
  /** Where the game listens now, or null when no game is known to be starting or running. */
  target(): Promise<URL | null>;
  /**
   * What the server app says the game is doing: running, starting (a launch, restart, restore or
   * update is going on) or offline (stopped, or being stopped). Null when there is no app to ask
   * or it did not answer: the caller then goes by whether the game answers.
   */
  state(): Promise<GameState | null>;
}

/** Calls `fn` at most once in `ms`; the last answer is kept in between. */
function cached<T>(ms: number, fn: () => Promise<T>): { get(): Promise<T>; drop(): void } {
  let at = 0;
  let value: Promise<T> | undefined;
  return {
    get() {
      if (!value || Date.now() - at > ms) {
        at = Date.now();
        value = fn();
      }
      return value;
    },
    drop() {
      value = undefined;
    },
  };
}

/** What the app is busy with when the game is on its way back (not when it is being stopped). */
const COMING_BACK = /launch|restart|restor|updat|going back/i;

/**
 * The game as the hub finds it: at a fixed address when one is configured (GAME_URL), else at
 * the port the server app's panel reports for the game it runs.
 */
export function gameLinkFrom(o: { gameUrl?: string; control: ServerControl | null }): GameLink {
  const status = cached(500, async () =>
    o.control ? await o.control.status().catch(() => null) : null,
  );
  return {
    async target() {
      if (o.gameUrl) return new URL(o.gameUrl);
      const s = await status.get();
      if (!s || s.gamePort == null || s.status === 'stopped') return null;
      return new URL(`http://127.0.0.1:${s.gamePort}`);
    },
    async state() {
      const s = await status.get();
      if (!s) return null;
      if (s.status === 'starting' || (s.busy && COMING_BACK.test(s.busy))) return 'starting';
      return s.status === 'running' ? 'running' : 'offline';
    },
  };
}

export const OFFLINE_SENTENCE = 'The game is offline.';
export const STARTING_SENTENCE = 'The game is starting.';
const sentenceOf = (state: GameState): string =>
  state === 'starting' ? STARTING_SENTENCE : OFFLINE_SENTENCE;

/** The plain page a browser gets in place of the game while it is not there. */
export function offlinePage(state: GameState, website = true): string {
  const starting = state === 'starting';
  const title = starting ? 'The game is starting' : 'The game is offline';
  const more = starting
    ? 'It will be here in a moment. This page opens it by itself.'
    : 'Its owner has stopped it for now. This page opens the game by itself when it is back.';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root{--bg:#f3f4f7;--surface:#fff;--ink:#141823;--ink-2:#434b5c;--rule:#d5d9e2;--link:#7f5b0c;--lamp:#e7c35a;--busy:#2f5d86;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0f1218;--surface:#161a23;--ink:#e8ebf2;--ink-2:#b9c0ce;--rule:#282e3a;--link:#e7c35a;--busy:#93bce2;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;padding:16px}
main{max-width:30rem;width:100%;background:var(--surface);border:1px solid var(--rule);border-top:4px solid var(--lamp);border-radius:8px;padding:24px;text-align:center}
h1{font-size:1.4rem;line-height:1.25;margin:.4em 0}
p{margin:0 0 .8em;color:var(--ink-2)}
a{color:var(--link)}
.dot{display:inline-block;width:.6em;height:.6em;border-radius:50%;background:var(--busy);margin-right:.4em;animation:p 1.2s ease-in-out infinite}
@keyframes p{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){.dot{animation:none}}
</style></head>
<body><main data-game-state="${state}">
<h1>${title}</h1>
<p>${more}</p>
<p><span class="dot" aria-hidden="true"></span><span id="s">Checking every few seconds.</span></p>
${website ? '<p><a href="/">Back to the website</a></p>\n' : ''}</main>
<script>
(function(){
function check(){
fetch('/hub/game-state',{cache:'no-store'}).then(function(r){return r.json()}).then(function(j){
if(j&&j.state==='running'){location.reload();return;}
document.title=j&&j.state==='starting'?'The game is starting':'The game is offline';
}).catch(function(){});
}
setInterval(check,3000);
})();
</script>
</body></html>`;
}

const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect',
]);
const FORWARDED = /^(x-forwarded-.*|x-real-ip|forwarded|x-hub-token)$/;

/**
 * The address of the client of a request: the connection's own, or, when `trust` proxies stand in
 * front of this one, the address they report for it. A header from anyone else is not believed.
 */
export function clientAddress(
  headers: IncomingMessage['headers'],
  socketAddress: string | undefined,
  trust: number,
): string {
  const peer = (socketAddress ?? '').replace(/^::ffff:/, '');
  if (trust <= 0) return peer || 'unknown';
  const chain = String(headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  chain.push(peer);
  return (chain[chain.length - 1 - trust] ?? chain[0] ?? peer) || 'unknown';
}

export interface HubOptions {
  link: GameLink;
  /** Proxies in front of the hub whose X-Forwarded-For is believed (config trustProxy). */
  trustProxy: number;
  /** Whether the hub has its own route for this: modules' routes by method and path. */
  ownsApi(method: string, path: string): boolean;
  /** Whether the hub serves the website: without it the offline page has no picture and no link back (default true). */
  website?: boolean;
  /** A database check for /hub/healthz. */
  db(): Promise<boolean>;
}

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cache-control': 'no-store',
};

/** Whether this request is one a browser opens as a page (not an API call or a file). */
function wantsPage(req: IncomingMessage): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (pathOf(req.url ?? '/').startsWith('/api/')) return false;
  return String(req.headers.accept ?? '').includes('text/html');
}

function offline(
  req: IncomingMessage,
  res: ServerResponse,
  asked: GameState | null,
  website: boolean,
): void {
  // The game did not answer: if the app says it runs, it is only just coming up.
  const state: GameState = asked === 'starting' || asked === 'running' ? 'starting' : 'offline';
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const page = wantsPage(req);
  const body = page
    ? offlinePage(state, website)
    : JSON.stringify({ error: sentenceOf(state), code: `game_${state}` });
  res.writeHead(503, {
    ...SECURITY,
    'content-type': page ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
    'retry-after': '3',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

/**
 * Sets the hub up on a server that has not started listening: the pass-through for requests, and
 * for WebSocket upgrades, and `/hub/game-state` and `/hub/healthz`. Call before any route is
 * registered, so the hub knows which routes are its own. Returns the table of the routes it saw.
 */
export function registerHub(app: FastifyInstance, o: HubOptions): RouteTable {
  const table = new RouteTable();
  app.addHook('onRoute', (route) => table.add(route.method, route.url));
  const owns = (method: string, path: string) =>
    table.has(method, path) || (path.startsWith('/api/') && o.ownsApi(method, path));
  const open = new Set<{ destroy(): void }>();
  app.addHook('preClose', async () => {
    for (const c of [...open]) c.destroy();
  });

  const headersFor = (req: IncomingMessage, proto: string): Record<string, string | string[]> => {
    const out: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined || HOP.has(name) || FORWARDED.test(name)) continue;
      out[name] = value;
    }
    out['x-forwarded-for'] = clientAddress(req.headers, req.socket.remoteAddress, o.trustProxy);
    out['x-forwarded-proto'] = proto;
    if (req.headers.host) out['x-forwarded-host'] = req.headers.host;
    return out;
  };
  const protoOf = (req: IncomingMessage): string => {
    const given = String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]!
      .trim();
    if ((req.socket as { encrypted?: boolean }).encrypted) return 'https';
    return o.trustProxy > 0 && (given === 'https' || given === 'http') ? given : 'http';
  };

  async function pass(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const target = await o.link.target();
    if (!target) return offline(req, res, await o.link.state(), o.website !== false);
    const up = httpRequest({
      host: target.hostname,
      port: target.port,
      method: req.method,
      path: req.url,
      headers: headersFor(req, protoOf(req)),
    });
    open.add(up);
    const done = () => open.delete(up);
    up.once('close', done);
    up.once('response', (ur) => {
      if (res.headersSent) return;
      const raw: string[] = [];
      for (let i = 0; i < ur.rawHeaders.length; i += 2) {
        if (!HOP.has(ur.rawHeaders[i]!.toLowerCase()))
          raw.push(ur.rawHeaders[i]!, ur.rawHeaders[i + 1]!);
      }
      res.writeHead(ur.statusCode ?? 502, ur.statusMessage, raw);
      ur.on('error', () => res.destroy());
      ur.pipe(res);
    });
    up.once('error', () => {
      // Nothing came back: the game is not there (yet). Anything already sent is cut.
      void o.link.state().then((state) => offline(req, res, state, o.website !== false));
    });
    res.once('close', () => up.destroy());
    req.on('error', () => up.destroy());
    req.pipe(up);
  }

  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    const path = pathOf(req.url);
    if (NEVER_PASSED.test(path)) {
      return reply.code(404).headers(SECURITY).send({ error: 'not_found' });
    }
    if (!passesToGame(req.method, req.url, owns)) return;
    reply.hijack();
    await pass(req.raw, reply.raw).catch(() => {
      if (!reply.raw.headersSent) offline(req.raw, reply.raw, 'offline', o.website !== false);
      else reply.raw.destroy();
    });
  });

  // The WebSocket of the game, and any other upgrade, goes to the game as it is.
  app.server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    void (async () => {
      if (NEVER_PASSED.test(pathOf(req.url ?? '/'))) {
        socket.end('HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
        return;
      }
      const target = await o.link.target();
      if (!target) {
        socket.end(
          'HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\nretry-after: 3\r\ncontent-length: 0\r\n\r\n',
        );
        return;
      }
      // No Nagle delay on either side: a move or an attack is a small message that must go at once.
      const up = connect({ host: target.hostname, port: Number(target.port), noDelay: true });
      socket.setNoDelay(true);
      open.add(socket);
      open.add(up);
      const end = () => {
        open.delete(socket);
        open.delete(up);
        socket.destroy();
        up.destroy();
      };
      up.once('error', end);
      socket.once('error', end);
      up.once('close', end);
      socket.once('close', end);
      up.once('connect', () => {
        const lines = [`${req.method} ${req.url} HTTP/1.1`];
        const headers = headersFor(req, protoOf(req));
        // The upgrade headers are the point of the request: they go on.
        headers.connection = 'Upgrade';
        headers.upgrade = String(req.headers.upgrade ?? 'websocket');
        for (const [name, value] of Object.entries(headers)) {
          for (const v of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${v}`);
        }
        up.write(`${lines.join('\r\n')}\r\n\r\n`);
        if (head.length > 0) up.write(head);
        socket.pipe(up);
        up.pipe(socket);
      });
    })().catch(() => socket.destroy());
  });

  app.get('/hub/game-state', async (_req, reply) => {
    const target = await o.link.target();
    let state: GameState = 'offline';
    if (target) {
      try {
        const res = await fetch(new URL('/healthz', target), { signal: AbortSignal.timeout(1500) });
        state = res.ok ? 'running' : 'starting';
      } catch {
        state = (await o.link.state()) ?? 'offline';
        if (state === 'running') state = 'starting';
      }
    } else {
      state = (await o.link.state()) ?? 'offline';
      if (state === 'running') state = 'starting';
    }
    return reply.headers(SECURITY).send({ state });
  });
  app.get('/hub/healthz', async (_req, reply) => {
    const db = await o.db().catch(() => false);
    return reply
      .code(db ? 200 : 503)
      .headers(SECURITY)
      .send({ status: db ? 'ok' : 'degraded', mode: 'hub', db: db ? 'ok' : 'down' });
  });
  return table;
}

/** What the game tells the hub about itself, with the hub's token, on /hub-link/facts. */
export interface GameFacts {
  playersOnline: number;
  version: string;
  /** False while maintenance lets only staff in. */
  playable: boolean;
  startedAt: string;
  players: { name: string; level: number; map: string; since: string }[];
}

const sameToken = (given: string, token: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** The events a hub passes to the game (the accounts module runs in the hub, the rest in the game). */
export const HUB_EVENTS: readonly string[] = ['account.signed-in', 'account.disconnect'];

/** Tells the game of an event of the hub's accounts module. Best effort: a game that is away has nothing to tell. */
export async function sendEventToGame(
  link: GameLink,
  token: string | undefined,
  name: string,
  payload: unknown,
): Promise<boolean> {
  const target = await link.target();
  if (!target || !token) return false;
  try {
    const res = await fetch(new URL('/hub-link/event', target), {
      method: 'POST',
      headers: { 'x-hub-token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ name, payload }),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The hub's question to the game: who is online, and the facts the website shows. */
export function gameFactsFrom(
  link: GameLink,
  token: string | undefined,
): { get(): Promise<GameFacts | null> } {
  const facts = cached<GameFacts | null>(1500, async () => {
    const target = await link.target();
    if (!target || !token) return null;
    try {
      const res = await fetch(new URL('/hub-link/facts', target), {
        headers: { 'x-hub-token': token },
        signal: AbortSignal.timeout(2000),
      });
      return res.ok ? ((await res.json()) as GameFacts) : null;
    } catch {
      return null;
    }
  });
  return { get: () => facts.get() };
}

/**
 * The game's side (SERVER_MODE=game): answers the hub's facts, to the hub's token only. The hub
 * never passes `/hub-link` on from the outside (NEVER_PASSED), and the game listens only on this
 * computer.
 */
export function registerHubLink(
  app: FastifyInstance,
  token: string | undefined,
  facts: () => Promise<GameFacts>,
  onEvent?: (name: string, payload: unknown) => void,
): void {
  // What the hub's accounts module did that the game must act on (a sign-in, a password reset
  // that closes connections): one event at a time, to the hub's token only.
  app.post('/hub-link/event', async (req, reply) => {
    const given = String(req.headers['x-hub-token'] ?? '');
    if (!token || !given || !sameToken(given, token)) {
      return reply.code(404).send({ error: 'not_found' });
    }
    const body = (req.body ?? {}) as { name?: unknown; payload?: unknown };
    if (typeof body.name !== 'string' || !HUB_EVENTS.includes(body.name) || !onEvent) {
      return reply.code(400).send({ error: 'bad_event' });
    }
    onEvent(body.name, body.payload);
    return reply.code(204).send();
  });
  app.get('/hub-link/facts', async (req, reply) => {
    const given = String(req.headers['x-hub-token'] ?? '');
    if (!token || !given || !sameToken(given, token)) {
      return reply.code(404).send({ error: 'not_found' });
    }
    return reply.headers(SECURITY).send(await facts());
  });
}
