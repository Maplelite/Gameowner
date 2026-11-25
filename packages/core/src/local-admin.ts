import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { LocalSecrets } from './local-secrets.js';

/**
 * The server app's way to talk to a running game (H1): a tiny admin door for the manager
 * that starts it. It is closed unless ADMIN_TOKEN is set, and even then it answers only
 *  - a request that comes from this machine (a loopback address), and
 *  - that carries no proxy header (a tunnel such as cloudflared also connects from this
 *    machine, but it adds X-Forwarded-For or Cf-* headers; a reverse proxy adds X-Real-IP and
 *    the like), and a Host of 127.0.0.1, localhost or [::1] (a tunnel passes the public name,
 *    and a browser fooled by DNS rebinding sends the attacker's name). A raw TCP tunnel adds
 *    nothing at all, so there the door rests on the token alone, and
 *  - that presents the token in `Authorization: Bearer <token>`.
 * Anything else gets a plain 404, as if the door were not there (the check runs before the
 * body is read, so even a too big body from a stranger gets the 404). It does a few things:
 *  - POST /local-admin/announce: a line to everyone online, as the editor's publish does;
 *  - POST /local-admin/save-game and /local-admin/game-zip (H4b): save the published game to
 *    GitHub or hand it over as a zip, through the editor's own console commands;
 *  - GET /local-admin/secrets: the game's secret fields and their state (set or not, when
 *    last changed). Never a value;
 *  - POST /local-admin/secrets/set {group, path, value}: sets or replaces a secret; a null
 *    value removes it. The same store and audit log as the editor's Settings screen, with
 *    "server app" as the author. The answer holds the field's state, never the value;
 *  - GET /local-admin/sign-in and POST /local-admin/sign-in/settings: the sign-in providers'
 *    plain settings (on or off, client id, Apple's team and key id, the game's public
 *    address) and their redirect addresses, through the same settings as the editor;
 *  - POST /local-admin/secrets/test {group, path}: tries a secret where that is possible
 *    (a sign-in provider's client) and answers a sentence.
 * The secret routes take a small body (20 KB) and a limited number of calls.
 */

export const LOCAL_ADMIN_MIN_TOKEN = 24;

const LOOPBACK =
  /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+|::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4})$/i;

/** Headers a proxy or a tunnel adds; a direct call from the manager has none of them. */
const PROXY_HEADERS = new Set([
  'forwarded',
  'via',
  'x-real-ip',
  'true-client-ip',
  'x-client-ip',
  'x-cluster-client-ip',
  'fastly-client-ip',
  'cdn-loop',
  'x-original-forwarded-for',
]);
function hasProxyHeader(headers: FastifyRequest['headers']): boolean {
  return Object.keys(headers).some(
    (h) =>
      PROXY_HEADERS.has(h) ||
      h.startsWith('x-forwarded-') ||
      h.startsWith('cf-') ||
      h.startsWith('x-envoy-') ||
      h.startsWith('x-arr-'),
  );
}

/**
 * The only Host the manager sends. A tunnel or a reverse proxy passes the public name
 * (cloudflared, ngrok), and a browser tricked by DNS rebinding sends the attacker's name, so
 * both are refused even when they come from this machine with the token.
 */
function hostOk(host: string | undefined, port: number | undefined): boolean {
  const m = /^(127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i.exec(host ?? '');
  if (!m) return false;
  return !m[2] || !port || Number(m[2]) === port;
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The biggest body of a secret route: the longest secret (16 KB) with room for its names. */
export const LOCAL_SECRETS_BODY_LIMIT = 20_000;

/** At most `max` calls in any `windowMs`; the door is for one app, so one counter per route. */
function limiter(max: number, windowMs: number): () => boolean {
  const at: number[] = [];
  return () => {
    const now = Date.now();
    while (at.length > 0 && now - at[0]! > windowMs) at.shift();
    if (at.length >= max) return false;
    at.push(now);
    return true;
  };
}

/** What the door can do; each is a console command of the game, run as the server itself. */
export interface LocalAdminActions {
  announce(text: string): Promise<unknown>;
  /** Save the published game to GitHub (H4b); resolves to the save's result as JSON text. */
  saveGame(message: string): Promise<{ ok: true; output: string } | { ok: false; error: string }>;
  /** The published game as readable files in a zip (H4b), as `{ name, data }` JSON with base64 data. */
  gameZip(): Promise<{ ok: true; output: string } | { ok: false; error: string }>;
  /** The owner's account of a game the hub made (K2): confirmed, with the admin role and this password. */
  createAdmin?(
    email: string,
    password: string,
    gameName?: string,
  ): Promise<{ ok: true; output: string } | { ok: false; error: string }>;
}

export function registerLocalAdmin(
  app: FastifyInstance,
  token: string,
  actions: LocalAdminActions,
  secrets?: LocalSecrets,
): void {
  if (token.length < LOCAL_ADMIN_MIN_TOKEN) {
    throw new Error(`ADMIN_TOKEN must be at least ${LOCAL_ADMIN_MIN_TOKEN} characters`);
  }
  // Runs before the body is read: a stranger gets the 404 whatever they send.
  const door = async (req: FastifyRequest, reply: FastifyReply) => {
    const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1];
    if (
      !LOOPBACK.test(req.socket.remoteAddress ?? '') ||
      hasProxyHeader(req.headers) ||
      !hostOk(req.headers.host, req.socket.localPort) ||
      !bearer ||
      !sameToken(bearer, token)
    ) {
      return reply.code(404).send({ error: 'not_found' });
    }
  };
  app.post('/local-admin/announce', { onRequest: door }, async (req, reply) => {
    const parsed = z.object({ text: z.string().trim().min(1).max(500) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    await actions.announce(parsed.data.text);
    return { ok: true };
  });
  // Save to GitHub (H4b): the Save token and the repository are the editor's settings, so
  // the door carries only the message. A refusal is a sentence for the owner.
  // The owner of a game the hub made (K2): the hub shows the creator the password once.
  app.post('/local-admin/create-admin', { onRequest: door }, async (req, reply) => {
    const parsed = z
      .object({
        email: z.string().trim().min(3).max(200),
        password: z.string().min(10).max(200),
        // The name the creator gave the game on the hub.
        gameName: z.string().trim().min(1).max(60).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success || !actions.createAdmin)
      return reply.code(400).send({ error: 'invalid_request' });
    const r = await actions.createAdmin(
      parsed.data.email,
      parsed.data.password,
      parsed.data.gameName,
    );
    if (!r.ok) return reply.code(409).send({ error: 'not_made' });
    return { ok: true };
  });
  app.post('/local-admin/save-game', { onRequest: door }, async (req, reply) => {
    const parsed = z.object({ message: z.string().max(500).default('') }).safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const result = await actions.saveGame(parsed.data.message);
    if (!result.ok) return reply.code(422).send({ error: 'refused', message: result.error });
    return JSON.parse(result.output) as unknown;
  });
  app.post('/local-admin/game-zip', { onRequest: door }, async (_req, reply) => {
    const result = await actions.gameZip();
    if (!result.ok) return reply.code(422).send({ error: 'refused', message: result.error });
    const file = JSON.parse(result.output) as { name: string; data: string };
    return reply
      .type('application/zip')
      .header('content-disposition', `attachment; filename="${file.name}"`)
      .header('cache-control', 'no-store')
      .send(Buffer.from(file.data, 'base64'));
  });
  if (!secrets) return;
  const reads = limiter(60, 10_000);
  const writes = limiter(20, 10_000);
  const tests = limiter(10, 60_000);
  const busy = (reply: FastifyReply) => reply.code(429).send({ error: 'too_many_requests' });
  const target = z.object({ group: z.string().min(1).max(100), path: z.string().min(1).max(200) });
  const refusal = { not_found: 404, secrets_unavailable: 409, invalid: 400 } as const;

  app.get('/local-admin/secrets', { onRequest: door }, async (_req, reply) => {
    if (!reads()) return busy(reply);
    return { available: secrets.available, fields: await secrets.list() };
  });
  app.post(
    '/local-admin/secrets/set',
    { onRequest: door, bodyLimit: LOCAL_SECRETS_BODY_LIMIT },
    async (req, reply) => {
      if (!writes()) return busy(reply);
      const parsed = target
        .extend({ value: z.string().max(16_384).nullable() })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
      const { group, path, value } = parsed.data;
      const result = await secrets.set(group, path, value);
      if (!result.ok) return reply.code(refusal[result.error]).send({ error: result.error });
      const s = result.secret;
      return {
        ok: true,
        action: result.action,
        secret: { path: s.path, set: s.set, updatedAt: s.updatedAt?.toISOString() ?? null },
      };
    },
  );
  app.post(
    '/local-admin/secrets/test',
    { onRequest: door, bodyLimit: LOCAL_SECRETS_BODY_LIMIT },
    async (req, reply) => {
      if (!tests()) return busy(reply);
      const parsed = target.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
      return secrets.test(parsed.data.group, parsed.data.path);
    },
  );
  const signInPatch = z
    .object({
      // Empty: back to the default address. Otherwise an http(s) address, never a bare path.
      publicUrl: z
        .string()
        .trim()
        .max(300)
        .refine((v) => v === '' || (URL.canParse(v) && /^https?:$/.test(new URL(v).protocol)))
        .optional(),
      provider: z.string().min(1).max(40).optional(),
      enabled: z.boolean().optional(),
      clientId: z.string().trim().max(300).optional(),
      teamId: z.string().trim().max(100).optional(),
      keyId: z.string().trim().max(100).optional(),
    })
    .strict();
  app.get('/local-admin/sign-in', { onRequest: door }, async (_req, reply) => {
    if (!reads()) return busy(reply);
    return secrets.signIn();
  });
  app.post(
    '/local-admin/sign-in/settings',
    { onRequest: door, bodyLimit: LOCAL_SECRETS_BODY_LIMIT },
    async (req, reply) => {
      if (!writes()) return busy(reply);
      const parsed = signInPatch.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
      const result = await secrets.saveSignIn(parsed.data);
      if (result.ok) return { ...result.signIn, clearedSecrets: result.clearedSecrets };
      const code = { not_found: 404, invalid: 400, conflict: 409 }[result.error];
      return reply.code(code).send({ error: result.error, issues: result.issues });
    },
  );
}
