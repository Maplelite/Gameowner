import { secret } from '@mmorpg/sdk';
import { z } from 'zod';
import { isLoopbackHost } from './platform/smtp.js';

const rolesSchema = z.record(z.string(), z.array(z.string()));
const rateLimitSchema = z.object({
  perSecond: z.number().positive().describe('Requests allowed per second, on average.'),
  burst: z
    .number()
    .positive()
    .optional()
    .describe('How many may come at once (default: per second).'),
});

/**
 * How the server sends mail (B4.2c). `log` writes each mail to the server log instead of
 * sending it (development); `smtp` sends it through a mail server. Read at each send.
 */
const mailSchema = z.object({
  mode: z
    .enum(['log', 'smtp'])
    .default('log')
    .describe('log: write mail to the server log (development). smtp: send it.'),
  from: z
    .string()
    .default('')
    .describe('The sender, for example "Sample Realm <no-reply@example.com>".'),
  host: z.string().default('').describe('The mail server, for example smtp.example.com.'),
  port: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(587)
    .describe('587 for starttls, 465 for tls.'),
  security: z
    .enum(['starttls', 'tls', 'none'])
    .default('starttls')
    .describe('How the connection is encrypted. none only for a mail server on this machine.'),
  user: z.string().default('').describe('The user name to sign in with; empty for none.'),
});

/**
 * Server configuration. Process-level settings come from the environment; game rules
 * and content live in the database.
 */
export const serverConfigSchema = z.object({
  databaseUrl: z.string().min(1),
  /**
   * The key that encrypts the secrets entered in the settings screen (B4.2c): 32 random
   * bytes as base64 or hex. Environment only, never stored; without it no secret can be
   * stored. The previous key, while rotating: secrets stored with it are moved to the new one.
   */
  secretsKey: z.string().optional(),
  secretsKeyPrevious: z.string().optional(),
  host: z.string().default('0.0.0.0'),
  port: z.coerce.number().int().min(0).max(65535).default(3000),
  gameId: z.coerce.number().int().positive().default(1),
  /**
   * A test server (to build and try the game) or a live one (for players), B4.8b. The
   * environment sets it (SERVER_ROLE), never the settings screen. A server that is not told
   * says it is a test server, so a live one is never taken for a test one by mistake the
   * other way round: the test banner shows until someone sets `live`.
   */
  serverRole: z.enum(['test', 'live']).default('test'),
  worldId: z.coerce.number().int().positive().default(1),
  channelId: z.coerce.number().int().positive().default(1),
  tickRate: z.coerce
    .number()
    .int()
    .min(1)
    .max(60)
    .default(20)
    .describe('Simulation steps per second.'),
  /** When false, the caller drives ticks with runTick (tests, tools). */
  autoTick: z.boolean().default(true),
  minClientBuild: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe(
      'The oldest game client build that may connect; older ones are asked to update. A build of the web client has its number in its build.json.',
    ),
  logLevel: z
    .enum(['debug', 'info', 'warn', 'error', 'silent'])
    .default('info')
    .describe('How much the server writes to its log.'),
  defaultLocale: z
    .string()
    .default('en')
    .describe('The language text falls back to, for example en.'),
  /**
   * What each role may do. designer edits content and plays it from the editor, publisher
   * also publishes and rolls back (design 2.26.8, B4.8b); moving a whole game between
   * servers (`game.transfer`) is admin's only. accounts counts these roles only after
   * two-factor sign-in in production.
   */
  roles: rolesSchema.default({
    admin: ['*'],
    gm: ['gm.*'],
    designer: ['editor.view', 'editor.edit', 'editor.play'],
    publisher: ['editor.*'],
  }),
  resetClock: z
    .object({
      timezone: z
        .string()
        .default('UTC')
        .describe('The time zone of the resets, for example Europe/Berlin.'),
      dailyTime: z.string().default('00:00').describe('Local time of the daily reset, HH:MM.'),
      weeklyDay: z
        .number()
        .int()
        .min(0)
        .max(6)
        .default(1)
        .describe('Day of the weekly reset: 0 is Sunday, 1 Monday.'),
    })
    .prefault({})
    .describe('When daily and weekly limits reset.'),
  interest: z
    .object({
      /** 16 tiles of 32 pixels (design 2.6). */
      cellSize: z.number().positive().default(512).describe('Size of one cell, in pixels.'),
      radiusCells: z
        .number()
        .int()
        .nonnegative()
        .default(3)
        .describe('How many cells around a player it sees.'),
    })
    .prefault({})
    .describe('What each player is sent about: the cells around them.'),
  writeBehindMs: z
    .number()
    .int()
    .positive()
    .default(30_000)
    .describe('How often changed game state is saved, in milliseconds.'),
  handshakeTimeoutMs: z
    .number()
    .int()
    .positive()
    .default(10_000)
    .describe('How long a new connection has to say hello, in milliseconds.'),
  /**
   * A connection that sends nothing for this long is dropped (B3.10b), so a phone that lost
   * its signal leaves the world instead of staying connected. Clients ping every few seconds
   * when they have nothing else to send. Sessions count the time since the last word toward
   * the combat logout time, so 10 s keeps a fighter that lost its signal still for 10 s
   * (owner, phone-interruptions), not 10 s more after this.
   */
  connectionTimeoutMs: z
    .number()
    .int()
    .nonnegative()
    .default(10_000)
    .describe(
      'A connection that sends nothing for this long is dropped, in milliseconds; 0 never.',
    ),
  /**
   * Gateway limits (design 2.6, B3.1b). A violation (a malformed frame, an unknown type, a
   * rate-limited message, a module's reportViolation) adds 1 to the connection's score; the
   * score falls by `violationDecayPerSecond`, so honest lag fades. At `flagViolations` the
   * connection is flagged for staff; at `maxViolations` it is closed. An account's
   * connections share one score, kept across reconnects.
   */
  maxViolations: z
    .number()
    .int()
    .positive()
    .default(20)
    .describe('Bad messages (a score that fades) at which a connection is closed.'),
  flagViolations: z
    .number()
    .positive()
    .default(10)
    .describe('The score at which a connection is flagged for staff.'),
  violationDecayPerSecond: z
    .number()
    .nonnegative()
    .default(0.5)
    .describe('How fast the score fades, per second, so honest lag is forgiven.'),
  /** Each message type's limit per connection, unless the message sets its own. */
  defaultRateLimit: rateLimitSchema
    .default({ perSecond: 30, burst: 60 })
    .describe('Each message type, per connection, unless it sets its own. New connections.'),
  /** One budget per connection over every module message type together. */
  connectionRateLimit: rateLimitSchema
    .default({ perSecond: 100, burst: 200 })
    .describe('All messages of one connection together. New connections.'),
  /** New connections per remote address, and how many may be open at once (0: no cap). */
  connectRateLimit: rateLimitSchema
    .default({ perSecond: 5, burst: 20 })
    .describe('New connections from one address. Addresses seen after the change.'),
  maxConnectionsPerAddress: z
    .number()
    .int()
    .nonnegative()
    .default(64)
    .describe('Connections one address may have open at once; 0 for no cap.'),
  /**
   * HTTP route limits that replace a route's own, by `METHOD /api/<module><path>`, for
   * example `{ "POST /api/accounts/register": { "perSecond": 1, "burst": 50 } }` for a
   * school behind one address, or a load test.
   */
  routeRateLimits: z
    .record(z.string(), rateLimitSchema)
    .prefault({})
    .describe('Limits that replace a route\'s own, by "METHOD /api/<module><path>".'),
  /**
   * Proxies in front of the server whose X-Forwarded-For is trusted for the client address
   * (HTTP and WebSocket). 0 trusts none; behind one TLS proxy, 1 (design 22.1).
   */
  trustProxy: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe(
      'Proxies in front of the server (0: none, 1: one TLS proxy). Too high lets players fake their address.',
    ),
  maxPayloadBytes: z
    .number()
    .int()
    .positive()
    .default(65_536)
    .describe('The largest message a game client may send, in bytes.'),
  /**
   * Sustained overload (design 2.26.3): ticks over `tickMs` for `seconds` stop logins and
   * shed work by category, one more category for each further period of overload.
   */
  overload: z
    .object({
      tickMs: z.number().positive().default(100).describe('A tick slower than this is late.'),
      seconds: z.number().positive().default(10).describe('Late ticks for this long are overload.'),
      shedOrder: z
        .array(z.string())
        .default(['fx', 'cosmetic', 'ai'])
        .describe('Work dropped first, one more for each further period.'),
    })
    .prefault({})
    .describe('Under overload, logins stop and work is shed.'),
  /** Maintenance mode lets only these roles log in (design 2.26.3). */
  maintenance: z
    .object({
      enabled: z.boolean().default(false).describe('Only the roles below can log in to play.'),
      roles: z
        .array(z.string())
        .default(['admin', 'gm'])
        .describe('Who can log in during maintenance.'),
    })
    .prefault({}),
  sessionHeartbeatMs: z
    .number()
    .int()
    .positive()
    .default(10_000)
    .describe('How often this server says its players are still here, in milliseconds.'),
  sessionStaleMs: z
    .number()
    .int()
    .positive()
    .default(30_000)
    .describe('A player whose server has not said so for this long is free to log in again.'),
  mail: mailSchema.prefault({}),
  /**
   * A database with no published content gets the modules' seeds, published, at start
   * (B9.0b: the deploy image sets it, so a new server has a world to walk in). Content
   * already published is never touched. Off by default: `pnpm db:seed` does it by hand.
   */
  seedEmpty: z.boolean().default(false),
  /**
   * Built web apps the server serves on its own port (B9.0b): the game client at `/` and
   * the editor at `/editor/`, beside the API and the WebSocket, so all of it is one
   * origin. Folders with an index.html (`vite build` output); empty: not served, as in
   * development, where Vite serves them. A relative folder is from the working directory.
   */
  clientDir: z.string().default(''),
  editorDir: z.string().default(''),
  /**
   * The website at the front of this address (W0w, owner, 11 November): `/` is the game's own
   * website (packages/site, net/site.ts, owner, 14 November: "an all new website"), the game is at
   * `/play`, the editor stays at `/editor/`, and the website's sign-in is the game's own accounts.
   * Off by default: the game is at `/` and no website route exists, as
   * before. A saved change applies after a restart.
   */
  website: z
    .boolean()
    .default(false)
    .describe(
      "Website at the front of this address: the game's own website at /, the game at /play. Off: the game is at /. Applies after a restart.",
    ),
  /** Where the game's own website is (packages/site); empty: found from the server's files. */
  siteDir: z.string().default(''),
  /** Where Painter is (packages/painter, W0k); empty: found from the server's files. */
  painterDir: z.string().default(''),
  /**
   * Painter at /painter/ (W0x, owner, 11 November): the art tool, signed in with the editor's
   * account. On by default, with or without the website; off (env PAINTER=0) takes its address
   * and its place in the creator hub away. A saved change applies after a restart.
   */
  painter: z
    .boolean()
    .default(true)
    .describe('Painter, the art tool, at /painter/ on this server. Applies after a restart.'),
  /**
   * Turns on the local admin door the server app uses (H1, local-admin.ts): a secret the
   * app passes in the environment. Empty: no door. Environment only, never the settings screen.
   */
  adminToken: z.string().optional(),
  /**
   * W0s1: where the server app that started this game listens (its control panel, on this
   * computer) and the token it made for this start. With both, the website's Server page can
   * run the server for the owner (net/site-server.ts). Environment only; empty: no server tools (a cloud deploy).
   */
  panelUrl: z.string().optional(),
  panelToken: z.string().optional(),
  /**
   * W0s2, which process this is (environment only, SERVER_MODE). `single`: the one process that
   * runs the game and the website together, as before (a cloud deploy, the tests, a game run by
   * hand). `hub`: only the accounts module and the website with its Server page, on the public
   * port; it passes everything else to the game (net/hub.ts), and stays up while the
   * game is stopped. `game`: every module as in `single`, but meant to sit behind a hub on this
   * computer: it does not serve the website, and it answers the hub's own questions.
   */
  mode: z.enum(['single', 'hub', 'game']).default('single'),
  /**
   * Hub only: where the game listens when it is not found through the server app's panel (a
   * fixed address such as http://127.0.0.1:3001; the tests use it). Empty: the panel says.
   */
  gameUrl: z.string().optional(),
  /**
   * Hub and game: a secret that only the two share (the server app makes it at its start). The
   * game answers the hub's questions (who is online) only with it.
   */
  hubToken: z.string().optional(),
});

export type ServerConfigInput = z.input<typeof serverConfigSchema>;
export type ServerConfig = z.output<typeof serverConfigSchema>;

/**
 * The server config the settings screen edits (B4.2c), over the environment's values. The
 * rest stays in the environment: the database address, the secrets key, host and port,
 * the game, world and channel ids, the server role (test or live), and the roles (they decide who may open the screen).
 */
export const serverSettingsSchema = z.object({
  // Applied at once.
  minClientBuild: serverConfigSchema.shape.minClientBuild,
  maintenance: serverConfigSchema.shape.maintenance,
  mail: mailSchema
    .extend({
      password: secret('The mail server password or API key. Stored encrypted.').optional(),
    })
    .prefault({}),
  handshakeTimeoutMs: serverConfigSchema.shape.handshakeTimeoutMs,
  connectionTimeoutMs: serverConfigSchema.shape.connectionTimeoutMs,
  maxViolations: serverConfigSchema.shape.maxViolations,
  flagViolations: serverConfigSchema.shape.flagViolations,
  violationDecayPerSecond: serverConfigSchema.shape.violationDecayPerSecond,
  defaultRateLimit: serverConfigSchema.shape.defaultRateLimit,
  connectionRateLimit: serverConfigSchema.shape.connectionRateLimit,
  connectRateLimit: serverConfigSchema.shape.connectRateLimit,
  maxConnectionsPerAddress: serverConfigSchema.shape.maxConnectionsPerAddress,
  // Applied after a restart (SERVER_RESTART).
  routeRateLimits: serverConfigSchema.shape.routeRateLimits,
  trustProxy: serverConfigSchema.shape.trustProxy,
  maxPayloadBytes: serverConfigSchema.shape.maxPayloadBytes,
  tickRate: serverConfigSchema.shape.tickRate,
  overload: serverConfigSchema.shape.overload,
  interest: serverConfigSchema.shape.interest,
  writeBehindMs: serverConfigSchema.shape.writeBehindMs,
  resetClock: serverConfigSchema.shape.resetClock,
  sessionHeartbeatMs: serverConfigSchema.shape.sessionHeartbeatMs,
  sessionStaleMs: serverConfigSchema.shape.sessionStaleMs,
  logLevel: serverConfigSchema.shape.logLevel,
  defaultLocale: serverConfigSchema.shape.defaultLocale,
});

export type ServerSettings = z.output<typeof serverSettingsSchema>;

/** Whether a name is an IANA time zone this machine knows, such as Europe/Berlin. */
function knownTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * What the schema cannot check in the server settings (B4.2c): values that would stop the
 * server from starting, or that do not fit together. A save with any is refused, and a
 * saved config with any is not used at start.
 */
export function serverSettingsProblems(s: ServerSettings): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  if (!knownTimeZone(s.resetClock.timezone)) {
    out.push({ path: 'resetClock.timezone', message: 'not a known time zone' });
  }
  const daily = /^(\d{2}):(\d{2})$/.exec(s.resetClock.dailyTime);
  if (!daily || Number(daily[1]) > 23 || Number(daily[2]) > 59) {
    out.push({ path: 'resetClock.dailyTime', message: 'a time from 00:00 to 23:59' });
  }
  // A process that says so every heartbeat must never look gone in between.
  if (s.sessionStaleMs < s.sessionHeartbeatMs * 2) {
    out.push({ path: 'sessionStaleMs', message: 'must be at least twice sessionHeartbeatMs' });
  }
  const mail = s.mail;
  if (mail.mode === 'smtp') {
    if (!mail.host) out.push({ path: 'mail.host', message: 'smtp needs the mail server' });
    if (!mail.from) out.push({ path: 'mail.from', message: 'smtp needs a sender' });
    // A password never goes unencrypted to another machine.
    if (mail.security === 'none' && mail.user && mail.host && !isLoopbackHost(mail.host)) {
      out.push({
        path: 'mail.security',
        message: 'none sends the password unencrypted: only for a mail server on this machine',
      });
    }
  }
  return out;
}

/**
 * Server settings read only when the server starts: a saved change applies after a
 * restart. The others (the rate limits for new connections, the minimum build, the
 * violation scores, maintenance and mail) apply at once.
 */
export const SERVER_RESTART = [
  'routeRateLimits',
  'trustProxy',
  'maxPayloadBytes',
  'tickRate',
  'overload',
  'interest',
  'writeBehindMs',
  'resetClock',
  'sessionHeartbeatMs',
  'sessionStaleMs',
  'logLevel',
  'defaultLocale',
];

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const json = <T>(name: string): T | undefined => {
    const raw = env[name];
    if (raw === undefined || raw === '') return undefined;
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new Error(`${name} must be JSON`);
    }
  };
  const num = (name: string): number | undefined => {
    const raw = env[name];
    if (raw === undefined || raw === '') return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
    return n;
  };
  const text = (name: string) => (env[name] === '' ? undefined : env[name]);
  const flag = (name: string): boolean | undefined => {
    const raw = env[name];
    if (raw === undefined || raw === '') return undefined;
    if (/^(1|true|yes|on)$/i.test(raw)) return true;
    if (/^(0|false|no|off)$/i.test(raw)) return false;
    throw new Error(`${name} must be 1 or 0`);
  };
  return serverConfigSchema.parse({
    databaseUrl: env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/mmorpg',
    secretsKey: text('SECRETS_KEY'),
    secretsKeyPrevious: text('SECRETS_KEY_PREVIOUS'),
    host: env.HOST,
    port: env.PORT,
    gameId: env.GAME_ID,
    serverRole: text('SERVER_ROLE'),
    worldId: env.WORLD_ID,
    channelId: env.CHANNEL_ID,
    tickRate: env.TICK_RATE,
    minClientBuild: env.MIN_CLIENT_BUILD,
    connectionTimeoutMs: num('CONNECTION_TIMEOUT_MS'),
    logLevel: env.LOG_LEVEL,
    defaultLocale: env.DEFAULT_LOCALE,
    // On a VPS install the game sits behind Caddy (the install sets KICHI_SITE_MIRROR): with no
    // TRUST_PROXY given, one proxy is trusted, or every player would share Caddy's address
    // (security audit, 19 November). Port 3000 is closed to the outside there.
    trustProxy: env.TRUST_PROXY ?? (env.KICHI_SITE_MIRROR ? '1' : undefined),
    // Gateway limits (B3.1b); rate limits are JSON like {"perSecond":5,"burst":20}.
    maxViolations: num('MAX_VIOLATIONS'),
    flagViolations: num('FLAG_VIOLATIONS'),
    violationDecayPerSecond: num('VIOLATION_DECAY_PER_SECOND'),
    defaultRateLimit: json('DEFAULT_RATE_LIMIT'),
    connectionRateLimit: json('CONNECTION_RATE_LIMIT'),
    connectRateLimit: json('CONNECT_RATE_LIMIT'),
    maxConnectionsPerAddress: num('MAX_CONNECTIONS_PER_ADDRESS'),
    routeRateLimits: json('ROUTE_RATE_LIMITS'),
    roles: json('ROLES'),
    resetClock: {
      timezone: env.RESET_TIMEZONE,
      dailyTime: env.RESET_DAILY_TIME,
      weeklyDay: env.RESET_WEEKLY_DAY === undefined ? undefined : Number(env.RESET_WEEKLY_DAY),
    },
    mail: {
      mode: text('MAIL_MODE'),
      from: text('MAIL_FROM'),
      host: text('SMTP_HOST'),
      port: text('SMTP_PORT'),
      security: text('SMTP_SECURITY'),
      user: text('SMTP_USER'),
    },
    // The deploy image (B9.0b).
    seedEmpty: flag('SEED_EMPTY'),
    clientDir: text('CLIENT_DIR'),
    editorDir: text('EDITOR_DIR'),
    website: flag('WEBSITE'),
    siteDir: text('SITE_DIR'),
    painterDir: text('PAINTER_DIR'),
    painter: flag('PAINTER'),
    adminToken: text('ADMIN_TOKEN'),
    panelUrl: text('PANEL_URL'),
    panelToken: text('PANEL_TOKEN'),
    mode: text('SERVER_MODE'),
    gameUrl: text('GAME_URL'),
    hubToken: text('HUB_TOKEN'),
  });
}
